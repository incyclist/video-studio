import { distanceBetween } from './geo'
import { asArray, parseXml } from './gpx'
import { planCandidate } from './job'
import { recordedVideo, videoKey } from './reuse'
import { readRights, rightsText, yearsOf } from './rights'
import { newCandidate, newId } from './suggest'
import { distanceAt, heightAt, placeOf, profileOf, readAltitudes, readPositions, readProgram, rideOf, type RoutePosition, timeAt } from './program'
import { placeRecordings } from './sync'
import { buildTrack } from './track'
import type { Candidate, ExportRecord, ImportedVideo, InfoText, Interval, Program, Project, Recording, Rights, RoutePart, TrackPoint, Translations } from './types'

/** Reads a video route of Incyclist, so that it can be improved. Times and distances follow the rules of Incyclist, see `buildRoute`. */

const LATIN = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest '
    + 'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig '
    + 'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ')
const NAMED: Record<string, string> = { ...Object.fromEntries(LATIN.map((n, i) => [n, String.fromCodePoint(160 + i)])), euro: '€', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„' }
/** written by hand, many of these files contain the names of HTML */
const withoutEntities = (xml: string) => xml.replaceAll(/&([A-Za-z]+\d*);/g, (all, name) => NAMED[name] ?? all)

export interface RouteFile {
    id?: string
    name: string
    country: string
    title: string | Translations
    description: string | Translations
    video: string
    gpx?: string
    preview?: string
    next?: string
    /** seconds in the video */
    cuts: number[]
    /** of the video, seconds */
    duration?: number
    elevationShift: number
    /** metres */
    texts: { distance: number, text: Translations }[]
    segments: { name: string, start: number, end: number }[]
    rights?: Rights
    /** first year of the copyright */
    created?: number
    /** last one */
    updated?: number
    /** instead of a GPX file */
    program?: Program
    positions?: RoutePosition[]
    /** a RoadMovie route (EPM), not one of Incyclist */
    foreign?: boolean
}

const OLD_FORMAT = 'This older format (kwt) cannot be opened yet, only routes with a GPX file'
const seconds = (time: string) => time.split(':').reduce((s, p) => s * 60 + Number(p), 0)
const translated = (v: string | Record<string, string> | null | undefined): string | Translations => {
    if (typeof v === 'string' || !v) return v || ''
    const { '#text': plain, ...all } = v
    return Object.keys(all).length ? all : plain ?? ''
}

/** `profile`: from the EPP file that belongs to an EPM file */
export const parseRouteFile = (xml: string, profile?: Program['altitudes']): RouteFile => {
    const { 'gpx-import': own, kwt, roadmovie } = parseXml(withoutEntities(xml)) ?? {}, r = own ?? kwt ?? roadmovie
    if (!r) throw new Error(kwt === '' ? OLD_FORMAT : 'Not an Incyclist video route')
    const positions = own ? [] : readPositions(r)
    // those that this app writes have no positions
    if (kwt && (positions.length || !r.mappings || !r.altitudes)) throw new Error(OLD_FORMAT)
    const text = (key: string): string | undefined => { const v = translated(r[key]); return typeof v === 'string' ? v.trim() || undefined : undefined }
    const name = text('name') ?? '', video = text('video-file-path')
    if (!video) throw new Error('The route has no video')
    const frames = Number(text('end-frame')), fps = Number(text('framerate'))
    return {
        id: text('id'), name, video, gpx: text('gpx-file-path'), preview: text('preview'), next: text('next-video'),
        country: (text('country') ?? /^([A-Za-z]{2})[-_]/.exec(name)?.[1] ?? '').toUpperCase(),
        title: translated(r.title) || name.replace(/^[A-Za-z]{2}[-_]/, ''), description: translated(r.description1),
        cuts: asArray<any>(r.cuts?.cut).map(c => seconds(String(c?.time))).filter(Number.isFinite).sort((a, b) => a - b),
        duration: frames > 0 && fps > 0 ? frames / fps : Number(text('duration')) || undefined,
        elevationShift: Math.max(0, Math.round(Number(text('elevation-shift')) || 0)),
        texts: asArray<any>(r.informations?.information).map(({ distance, ...text }) => ({ distance: Number(distance), text: Object.fromEntries(Object.entries<string>(text).map(([l, v]) => [l === 'text' ? 'en' : l, v.replaceAll(String.raw`\n`, '\n')])) })).filter(x => Number.isFinite(x.distance)),
        segments: asArray<any>(r.segments?.segment).map(s => ({ name: String(s.name ?? ''), start: Number(s.start), end: Number(s.end) })).filter(s => s.end > s.start),
        ...readRights(text), updated: Number(/\d{4}$/.exec(text('copyright-years') ?? '')?.[0]) || undefined,
        ...own ? {} : { program: readProgram(r, profile ?? readAltitudes(r)), positions }, ...roadmovie ? { foreign: true } : {}
    }
}

/** a part of the video in which nothing was cut */
export interface Chunk { /** seconds in the video */ at: number, duration: number, /** ride time */ t0: number }

export interface ImportedRoute {
    points: TrackPoint[]
    chunks: Chunk[]
    candidate: Candidate
    texts: InfoText[]
}

/** Incyclist uses a slightly larger earth, and ignores points that are closer than 1 m */
const metres = (a: TrackPoint, b: TrackPoint) => distanceBetween(a, b) * 6378.1 / 6371.0088
/** ride time of routes without any time, 2000-01-01 */
const NO_DATE = 946_684_800
/** a point may be some time away from the cut if the file was not written precisely */
const NEAR_CUT = 2
const MIN_GAP = 2

/** The ride is sampled once per second: without another point its last fraction of a second would be lost every time */
const goOn = (points: TrackPoint[]) => {
    const [a, b] = points.slice(-2), further = (key: 'lat' | 'lng') => b[key] + (b[key] - a[key]) / (b.t - a.t)
    points.push({ ...b, t: b.t + 1, lat: further('lat'), lng: further('lng') })
}

/** metres of one degree, for Incyclist */
const DEGREE = 6_378_100 * Math.PI / 180
/** Without positions the ride goes to the north on a line in the Atlantic, in no country. Only distance and elevation are right */
const NOWHERE = -30

const importProgram = (route: RouteFile, video: { duration: number }, lang: string): ImportedRoute => {
    const program = route.program!, positions = route.positions ?? [], ride = rideOf(program, video.duration), { duration } = video, profile = profileOf(program.altitudes)
    const end = positions.length ? Math.min(duration, timeAt(ride, positions.at(-1)!.distance)) : duration
    const times = Array.from({ length: Math.ceil(end) }, (_, i) => i).filter(t => end - t > 0.2)
    const points = [...times, end].map((time): TrackPoint => {
        const distance = distanceAt(ride, time)
        return { t: NO_DATE + time, ele: heightAt(profile, distance), ...positions.length ? placeOf(positions, distance) : { lat: distance / DEGREE, lng: NOWHERE } }
    })
    if (points.length < 3) throw new Error('The video is too short')
    goOn(points)
    return { points, chunks: [{ at: 0, duration, t0: NO_DATE }], ...describe(route, { t0: NO_DATE, t1: NO_DATE + end }, d => NO_DATE + Math.min(end, timeAt(ride, d)), lang) }
}

export const importRoute = (route: RouteFile, gpx: string, video: { duration: number }, lang: string): ImportedRoute => {
    if (route.program) return importProgram(route, video, lang)
    const raw = asArray<any>(parseXml(gpx)?.gpx?.trk).slice(0, 1).flatMap(trk => asArray<any>(trk?.trkseg)).flatMap(seg => asArray<any>(seg?.trkpt))
    let ele = 0
    const all = raw.map(p => {
        const own = Number.parseFloat(p.ele)
        if (Number.isFinite(own)) ele = own
        return { lat: Number(p.lat), lng: Number(p.lon), t: Date.parse(p.time) / 1000, ele }
    }).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    const timed = all.length > 0 && all.every(p => Number.isFinite(p.t)), start = timed ? all[0].t : NO_DATE
    const points: TrackPoint[] = []
    for (const p of all) if (!points.length || (metres(points.at(-1)!, p) >= 1 && (!timed || p.t > points.at(-1)!.t))) points.push(p)
    if (points.length < 3) throw new Error('The GPX file contains no track')

    // without times the video is distributed evenly over the distance
    const lengths = points.map((p, i) => i ? metres(points[i - 1], p) : 0), total = lengths.reduce((s, v) => s + v, 0)
    let sum = 0
    const inVideo = points.map((p, i) => {
        sum += lengths[i]
        return timed ? p.t - start : sum / total * (route.duration ?? video.duration)
    })

    const last = points.length - 1, cuts = new Set<number>()
    for (const cut of route.cuts) {
        const i = inVideo.reduce((best, time, k) => Math.abs(time - cut) < Math.abs(inVideo[best] - cut) ? k : best, 0)
        if (i > 0 && i < last && Math.abs(inVideo[i] - cut) <= NEAR_CUT && inVideo[i] < video.duration) cuts.add(i)
    }
    // within one part, as Incyclist does it
    if (route.elevationShift) {
        const height = points.map(p => p.ele!), ends = [...[...cuts].map(i => i - 1), last].sort((a, b) => a - b)
        points.forEach((p, i) => { p.ele = height[Math.min(i + route.elevationShift, ends.find(e => e >= i)!)] })
    }

    const distances = [0], chunks: Chunk[] = [{ at: 0, duration: 0, t0: start }]
    let gap = 0
    const placed = points.map((p, i) => {
        if (i) {
            const between = inVideo[i] - inVideo[i - 1]
            let step = lengths[i]
            if (cuts.has(i)) {
                // the bike was riding while nothing was filmed: otherwise the jump looks like a wrong position
                const speed = Math.max(2, lengths[i + 1] / (inVideo[i + 1] - inVideo[i]))
                step = lengths[i + 1] / (inVideo[i + 1] - inVideo[i]) * between
                gap += Math.max(MIN_GAP, lengths[i] / speed - between)
                chunks.at(-1)!.duration = inVideo[i] - chunks.at(-1)!.at
                chunks.push({ at: inVideo[i], duration: 0, t0: start + inVideo[i] + gap })
            }
            distances.push(distances[i - 1] + step)
        }
        return { t: start + inVideo[i] + gap, lat: p.lat, lng: p.lng, ele: p.ele }
    })
    chunks.at(-1)!.duration = Math.max(1, video.duration - chunks.at(-1)!.at)

    const timeAt = (distance: number) => placed[distances.reduce((best, d, i) => Math.abs(d - distance) < Math.abs(distances[best] - distance) ? i : best, 0)].t
    const end = chunks.at(-1)!, range = { t0: start, t1: Math.min(end.t0 + end.duration, placed[last].t) }
    goOn(placed)
    return { points: placed, chunks, ...describe(route, range, timeAt, lang) }
}

/** title, texts and everything else that is not about the track. `timeAt`: ride time of a distance */
const describe = (route: RouteFile, range: Interval, timeAt: (distance: number) => number, lang: string): Pick<ImportedRoute, 'candidate' | 'texts'> => {
    const choose = (v: string | Translations) => {
        if (typeof v === 'string') return { lang: undefined, value: v }
        const key = [lang, 'en', ...Object.keys(v)].find(l => v[l]?.trim())
        return { lang: key, value: key ? v[key] : '' }
    }
    const title = choose(route.title), description = choose(route.description)
    const parts: RoutePart[] = route.segments.map(s => ({ id: newId(), name: s.name, t0: timeAt(s.start), t1: timeAt(s.end) })).filter(p => p.t1 > p.t0)
    const candidate: Candidate = {
        ...newCandidate(range, title.value, /^[A-Z]{2}$/.test(route.country) ? route.country : ''), ...route.id ? { id: route.id } : {}, description: description.value, parts,
        ...route.next ? { nextOutside: route.next } : {},
        ...title.lang || description.lang ? { localized: { ...title.lang ? { title: { lang: title.lang, all: route.title as Translations } } : {}, ...description.lang ? { description: { lang: description.lang, all: route.description as Translations } } : {} } } : {}
    }
    return {
        candidate,
        texts: route.texts.map(x => {
            const text: InfoText = { id: newId(), t: timeAt(x.distance), text: x.text }
            // it has never been changed: it goes on following the fields
            return isDefault(route, x.text) ? { ...text, text: {}, rights: { video: candidate.id, ...x.distance ? {} : { start: true } } } : text
        }),
    }
}

/** the wording that comes from copyright and licence: only the line breaks can be others */
const isDefault = ({ rights, created, updated }: RouteFile, text: Translations) => {
    const plain = (x: Translations) => JSON.stringify(Object.entries(x).map(([l, v]) => [l, v.replaceAll(/\s+/g, ' ').trim()]).sort(([a], [b]) => a.localeCompare(b)))
    return !!rights && plain(rightsText(rights, yearsOf(created, updated))) === plain(text)
}

/** the parts of the video take the place of recordings */
export const importedRecordings = ({ name, chunks }: ImportedVideo, file: Recording): Recording[] => chunks.map(({ at, duration, t0 }, i) => ({
    id: `${name}#${i + 1}`, name: chunks.length > 1 ? `${name} · ${i + 1}` : name, duration, created: file.created, gpsStart: t0, motion: { source: 'image', values: [] },
    chapters: [{ ...file.chapters[0], start: 0, duration, offset: at }]
}))

/** the frame rate of the file, not half of it */
const keptFps = (source: number, standard: Project['exportSettings']['fps']): Project['exportSettings']['fps'] => {
    if (source > 55) return 60
    return source > 35 ? 50 : standard
}

/** A new project with the settings of `base`. The video is a finished export already, it is encoded again only if that is necessary. */
export const projectOfRoute = (base: Project, files: { dir: string, base: string, route: RouteFile, gpx?: string, preview?: string }, file: Recording, size: number, lang: string): { project: Project, recordings: Recording[] } => {
    const video = file.chapters[0], { points, chunks, candidate, texts } = importRoute(files.route, files.gpx ?? '', video, lang), { program, positions, foreign } = files.route
    // Incyclist cannot play it
    const convert = /\.avi$/i.test(video.path), whole = !!program && !positions?.length
    const imported: ImportedVideo = { // without its end Incyclist would not know how long the route is
        ...whole ? { program: { ...program, end: program.end ?? Math.round(video.duration * program.fps) } } : {}, ...foreign ? { foreign } : {}, name: file.name, chunks, points: points.map(p => ({ t: Math.round(p.t * 1000) / 1000, lat: Math.round(p.lat * 1e8) / 1e8, lng: Math.round(p.lng * 1e8) / 1e8, ele: Math.round(p.ele! * 1000) / 1000 })) }
    const recordings = importedRecordings(imported, file)
    const languages = [...new Set(texts.flatMap(x => Object.keys(x.text)))].filter(l => l !== 'en')
    const project: Project = {
        ...base, imported, videoFiles: [video.path], gpxFile: undefined, rights: files.route.rights, ...files.route.created ? { created: { [candidate.id]: files.route.created } } : {},
        // the positions have been cleaned already
        track: { ...base.track, gpsNoise: 1, eleSmoothing: 20 },
        candidates: [{ ...candidate, ...foreign ? {} : { base: files.base }, previewImage: files.preview }], infoTexts: texts, ...languages.length ? { textLanguages: languages } : {},
        markers: Object.fromEntries(recordings.slice(1).map(r => [`off:${r.id}`, true])),
        // the picture stays as it is
        exportSettings: { ...base.exportSettings, ...program ? { cropTo16x9: false } : {}, fps: keptFps(video.fps, base.exportSettings.fps) }
    }
    if (convert) return { project, recordings }
    const { pieces, fps } = planCandidate(candidate, project, placeRecordings(recordings, project.sync), buildTrack(imported.points, project.track, [])), rate = fps.num / fps.den
    const record: ExportRecord = {
        dir: files.dir, base: files.base, key: videoKey(pieces, fps, project.exportSettings), size, imported: true,
        // without gaps: the video is one file
        frames: pieces.map((p, i) => Math.round(pieces[i + 1]?.start * rate || p.start * rate + p.frames) - Math.round(p.start * rate))
    }
    // with the path it always stays where it is, also if the title changes
    if (foreign || recordedVideo(record) !== video.path) record.video = video.path
    return { project: { ...project, exports: { [candidate.id]: record } }, recordings }
}
