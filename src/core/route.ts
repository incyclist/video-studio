import { distanceBetween } from './geo'
import { escapeXml } from './gpx'
import type { HeadTrack } from './heads'
import type { Join } from './suggest'
import type { Placement } from './sync'
import { rightsFields, type Years } from './rights'
import { type RideTrack, sampleTrack } from './track'
import { wrap } from './texts'
import type { Candidate, Interval, LocalizedText, Rights, Translations, Program } from './types'

export interface Fps { num: number, den: number }

/** A part of a source file that goes into the video */
export interface Piece {
    path: string
    /** seconds within the file */
    start: number
    frames: number
    /** ride time of the first frame */
    t: number
    /** the position changes here and Incyclist has to know: a <cut> in the XML */
    marker?: boolean
    /** made unrecognizable, times are seconds within the file */
    blurs?: HeadTrack[]
}

export interface RoutePoint {
    /** milliseconds within the video */
    ms: number
    lat: number
    lng: number
    ele: number
    /** metres, as Incyclist calculates them from the positions */
    distance: number
    /** ride time */
    t: number
    cut: boolean
}

export interface Route {
    distance: number
    ascent: number
    duration: number
    frames: number
    points: RoutePoint[]
}

/** Incyclist uses a slightly larger earth */
const incyclistDistance = (a: { lat: number, lng: number }, b: { lat: number, lng: number }) => distanceBetween(a, b) * 6378.1 / 6371.0088
/** Incyclist ignores points that are closer than 1 m to the previous one */
const MIN_STEP = 1.2
const RATES: Fps[] = [{ num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 }, { num: 30, den: 1 }]

/** Incyclist changes the playback speed all the time, so more than 30 fps only costs decoder performance, unless the user wants it */
export const outputFps = (source: number, wanted = 0): Fps => {
    let fps = source || 30
    // more frames than there are would only be copies
    if (wanted && wanted <= fps * 1.01) return wanted % 25 && Math.abs(fps - Math.round(fps)) > 0.01 ? { num: wanted * 1000, den: 1001 } : { num: wanted, den: 1 }
    while (fps > 35) fps /= 2
    return RATES.reduce((best, r) => Math.abs(r.num / r.den - fps) < Math.abs(best.num / best.den - fps) ? r : best, RATES[0])
}

export const planPieces = (kept: Interval[], placements: Placement[], fps: Fps, joins: Join[] = []): Piece[] => {
    const rate = fps.num / fps.den
    const pieces: Piece[] = []
    for (const [i, k] of kept.entries()) {
        let t = k.t0, marker = !!joins[i - 1]?.marker
        for (const { rec, t0 } of placements) {
            for (const ch of rec.chapters) {
                const from = t0 + ch.start, to = from + ch.duration
                if (to <= t || from >= k.t1) continue
                const a = Math.max(t, from), b = Math.min(k.t1, to)
                const frames = Math.floor((b - a) * rate + 1e-6)
                if (frames > 0) { pieces.push({ path: ch.path, start: a - from + (ch.offset ?? 0), frames, t: a, marker }); marker = false }
                t = b
            }
        }
    }
    return pieces
}

/** m/s that nobody notices */
const SPREAD_SPEED = 0.8
const MIN_SPREAD = 10

/**
 * Without a marker Incyclist takes the metres that are skipped as ridden within one second. They are spread over the seconds
 * around `index`, the first point behind the cut, so that the speed hardly changes.
 */
const spreadJump = (points: RoutePoint[], index: number) => {
    const step = (i: number) => distanceBetween(points[i - 1], points[i])
    const seconds = (i: number, k: number) => Math.abs(points[k].ms - points[i].ms) / 1000
    if (index < 2 || index > points.length - 2) return
    const speed = Math.min(step(index - 1) / seconds(index - 2, index - 1), step(index + 1) / seconds(index, index + 1))
    const extra = step(index) - speed * seconds(index - 1, index)
    if (extra < 1) return
    const wanted = Math.max(MIN_SPREAD, extra / SPREAD_SPEED / 2)
    let a = index - 1, b = index
    while (a > 0 && !points[a].cut && seconds(a, index) < wanted) a--
    while (b < points.length - 1 && !points[b + 1].cut && seconds(b, index) < wanted) b++
    const part = points.slice(a, b + 1).map(p => ({ ...p })), along = [0]
    for (let i = 1; i < part.length; i++) along.push(along[i - 1] + distanceBetween(part[i - 1], part[i]))
    const total = part.at(-1)!.ms - part[0].ms
    let k = 0
    for (let i = 1; i < part.length - 1; i++) {
        const s = along[i] - (a + i >= index ? extra : 0) + extra * (part[i].ms - part[0].ms) / total
        while (k < part.length - 2 && along[k + 1] < s) k++
        const u = along[k + 1] > along[k] ? (s - along[k]) / (along[k + 1] - along[k]) : 0
        const between = (key: 'lat' | 'lng' | 'ele') => part[k][key] + (part[k + 1][key] - part[k][key]) * u
        Object.assign(points[a + i], { lat: between('lat'), lng: between('lng'), ele: between('ele') })
    }
}

/**
 * One point per second of the video. Incyclist takes distances and speeds from these points, so they have to follow its rules:
 * a cut must be at the time of a point, and the distance across a cut results from the speed behind it.
 */
export const buildRoute = (pieces: Piece[], track: RideTrack, fps: Fps): Route => {
    const rate = fps.num / fps.den
    const points: RoutePoint[] = [], unmarked: number[] = []
    let frames = 0

    pieces.forEach((piece, index) => {
        const start = frames / rate, duration = piece.frames / rate, isLast = index === pieces.length - 1
        const times: number[] = []
        for (let s = 0; s < duration - 0.5; s++) times.push(s)
        if (isLast) times.push(duration)
        times.forEach((s, i) => {
            const { lat, lng, ele } = sampleTrack(track, piece.t + s)
            const point: RoutePoint = { ms: Math.round((start + s) * 1000), lat, lng, ele, distance: 0, t: piece.t + s, cut: false }
            const previous = points.at(-1)
            const step = previous ? distanceBetween(previous, point) : Infinity
            if (step >= MIN_STEP) points.push({ ...point, cut: !!piece.marker && i === 0 && !!previous })
            // standing at the end of a piece: the last point has to be there, otherwise the time until the cut would count as riding
            else if (i === times.length - 1 && points.length > 1 && !previous!.cut) points[points.length - 1] = { ...point, cut: false }
        })
        const first = points.findIndex(p => p.ms >= Math.round(start * 1000))
        if (index && !piece.marker && first > 0) unmarked.push(first)
        frames += piece.frames
    })
    unmarked.forEach(i => spreadJump(points, i))

    const seconds = (a: RoutePoint, b: RoutePoint) => (b.ms - a.ms) / 1000
    let ascent = 0
    points.forEach((p, i) => {
        if (!i) return
        const previous = points[i - 1], next = points[i + 1]
        if (p.cut && !next) p.cut = false
        p.distance = previous.distance + (p.cut ? incyclistDistance(p, next) / seconds(p, next) * seconds(previous, p) : incyclistDistance(previous, p))
        if (!p.cut) ascent += Math.max(0, p.ele - previous.ele)
    })
    const distance = points.at(-1)?.distance ?? 0
    if (distance < 20) throw new Error('The candidate is too short')
    return { distance, ascent, duration: frames / rate, frames, points }
}

/** first point of the route that is not before the ride time */
export const pointAtRideTime = (route: Route, t: number): RoutePoint => route.points.find(p => p.t >= t) ?? route.points.at(-1)!

/** File names are used in URLs by Incyclist, therefore plain ASCII only */
export const fileBase = (name: string): string => {
    const plain = name.replaceAll('ß', 'ss').replaceAll(/[äöüÄÖÜ]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' })[c]!)
        .normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '')
    return plain.replaceAll(/[^A-Za-z0-9]+/g, '_').replaceAll(/^_|_$/g, '') || 'route'
}

/** Names must be unique within one export */
export const fileBases = (candidates: Pick<Candidate, 'name' | 'country' | 'base'>[]): string[] => {
    const used = new Set<string>()
    return candidates.map(c => {
        const base = c.base ?? `${c.country ? c.country + '_' : ''}${fileBase(c.name)}`
        let name = base, n = 2
        while (used.has(name.toLowerCase())) name = `${base}_${n++}`
        used.add(name.toLowerCase())
        return name
    })
}

/** Incyclist compares the time of a cut with the time of the point for equality: it must not change by rounding */
export const cutTime = (ms: number): string => {
    const parse = (s: string) => { const [h, m, sec] = s.split(':').map(Number); return sec + m * 60 + h * 3600 }
    const text = (h: number, m: number, rest: number) => `${h}:${String(m).padStart(2, '0')}:${(rest / 1000).toFixed(3).padStart(6, '0').replace(/\.000$/, '')}`
    const nice = text(Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, ms % 60_000)
    return parse(nice) === ms / 1000 ? nice : text(0, 0, ms)
}

export interface RouteDescription {
    id: string
    title: string
    /** name of all files, without extension */
    base: string
    /** if it has another name */
    video?: string
    preview: string
    country: string
    description: string
    next?: string
    parts: { name: string, start: number, end: number }[]
    texts?: { distance: number, text: Translations }[]
    localized?: NonNullable<Candidate['localized']>
    rights?: { fields: Rights, years: Years }
    /** a route without positions: written in the format that has none */
    program?: Program
}

/** a real line break in an attribute would be lost, Incyclist reads the two characters \n */
const textAttributes = (text: Translations) => {
    const attribute = (lang: string, value: string) => ` ${lang}="${escapeXml(value).replaceAll(/[\u0000-\u001f]/g, ' ')}"`
    return Object.entries(text).filter(([, v]) => v.trim()).sort(([a], [b]) => Number(b === 'en') - Number(a === 'en'))
        .map(([lang, v]) => attribute(lang, wrap(v).join(String.raw`\n`))).join('')
}

/** The points are in the GPX file next to it, unless the route has none */
export const toRouteXml = (d: RouteDescription, route: Route, fps: Fps): string => {
    const { program } = d, root = program ? 'kwt' : 'gpx-import', attributes = (all: object) => Object.entries(all).map(([k, v]) => ` ${k}="${v}"`).join('')
    const tag = (name: string, value: string | number) => `\t<${name}>${escapeXml(String(value))}</${name}>`
    const translated = (name: string, value: string, other?: LocalizedText) => {
        if (!other) return tag(name, value)
        const texts = Object.entries({ ...other.all, [other.lang]: value }).map(([l, v]) => ` ${l}="${escapeXml(v)}"`).join('')
        return `\t<${name}${texts} />`
    }
    const list = (name: string, items: string[]) => items.length ? [`\t<${name}>`, ...items.map(i => `\t\t${i}`), `\t</${name}>`] : []
    return [
        '<?xml version="1.0" encoding="utf-8" standalone="yes"?>',
        `<${root}>`,
        tag('name', d.base),
        tag('id', d.id),
        ...(d.country ? [tag('country', d.country)] : []),
        translated('title', d.title, d.localized?.title),
        ...(d.description ? [translated('description1', d.description, d.localized?.description)] : []),
        tag('video-file-path', d.video ?? `${d.base}.mp4`),
        ...program ? [] : [tag('gpx-file-path', `${d.base}.gpx`)],
        tag('preview', d.preview),
        ...(d.next ? [tag('next-video', d.next)] : []),
        ...(d.rights ? rightsFields(d.rights.fields, d.rights.years).map(([name, value]) => tag(name, value)) : []),
        // the frames of the original file: the time in the video is the same, also if it has another frame rate now
        tag('framerate', program ? program.fps : (fps.num / fps.den).toFixed(6)),
        ...program ? [...program.start === undefined ? [] : [tag('start-frame', program.start)], ...program.end === undefined ? [] : [tag('end-frame', program.end)]] : [tag('start-frame', 0), tag('end-frame', route.frames)],
        ...program ? [...list('mappings', program.mappings.map(m => `<mapping${attributes(m)} />`)), ...list('altitudes', program.altitudes.map(([distance, height]) => `<altitude${attributes({ distance, height: Number(height.toFixed(3)) })} />`))] : [],
        ...list('cuts', program ? [] : route.points.filter(p => p.cut).map(p => `<cut time="${cutTime(p.ms)}" />`)),
        ...list('informations', (d.texts ?? []).map(x => `<information distance="${Math.round(x.distance)}"${textAttributes(x.text)} />`)),
        ...list('segments', d.parts.map(p => `<segment name="${escapeXml(p.name)}" start="${Math.round(p.start)}" end="${Math.round(p.end)}" />`)),
        `</${root}>`, ''
    ].join('\n')
}

/** The time in the GPX file is the time within the video, a new track segment starts at every cut */
/** `roads`: the positions come from OpenStreetMap */
export const toRouteGpx = (title: string, route: Route, roads = false): string => {
    const start = Math.floor(route.points[0].t) * 1000
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="Incyclist Video Studio" xmlns="http://www.topografix.com/GPX/1/1">',
        `<metadata><name>${escapeXml(title)}</name>${roads ? '<copyright author="OpenStreetMap contributors"><license>https://www.openstreetmap.org/copyright</license></copyright>' : ''}</metadata>`,
        `<trk><name>${escapeXml(title)}</name><trkseg>`,
        ...route.points.map(p => `${p.cut ? '</trkseg><trkseg>\n' : ''}<trkpt lat="${p.lat.toFixed(8)}" lon="${p.lng.toFixed(8)}"><ele>${p.ele.toFixed(3)}</ele><time>${new Date(start + p.ms).toISOString()}</time></trkpt>`),
        '</trkseg></trk>', '</gpx>', ''
    ].join('\n')
}
