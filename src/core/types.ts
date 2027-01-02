import { isObject } from './check'
import { STANDARD } from './presets'
import type { Find, Searched } from './privacy'
import { checkProject } from './projectFile'
import type { LicenceId } from './rights'

/**
 * All times named `t` are "ride time": seconds since the epoch, on the clock of the GPS recording.
 * Video-local times (seconds from the start of a recording or file) are always named explicitly.
 */

export interface TrackPoint {
    t: number
    lat: number
    lng: number
    ele?: number
}

/** One file of a recording. GoPro splits long recordings into several files ("chapters"). */
export interface Chapter {
    path: string
    /** start within the recording, seconds */
    start: number
    duration: number
    fps: number
    width: number
    height: number
    codec: string
    /** low resolution file for the editor, if there is one already (GoPro .LRV) */
    lrv?: string
    /** seconds in the file where it begins: an imported video is divided at its cuts */
    offset?: number
}

/** Motion level of the camera at 1 Hz, from the start of the recording. Only relative values matter. */
export interface MotionSignal {
    source: 'accelerometer' | 'image'
    values: number[]
}

/** Everything filmed between pressing the shutter twice */
export interface Recording {
    id: string
    name: string
    chapters: Chapter[]
    duration: number
    /** creation time as written by the camera: usually *local* time that claims to be UTC */
    created: number
    /** GPS samples of the camera; `t` is the time within the recording */
    gps?: TrackPoint[]
    /** ride time of the first frame, from the GPS clock of the camera */
    gpsStart?: number
    motion?: MotionSignal
}

/** "This picture was taken there", set by the user. Counts more than any automatic synchronisation. */
export interface ReferencePoint {
    recId: string
    /** seconds within the recording */
    at: number
    t: number
}

export interface SyncState {
    /** added to `Recording.created` for recordings without GPS clock */
    clockOffset: number
    /** manual correction for all recordings */
    nudge: number
    /** manual correction of single recordings, by id */
    adjust: Record<string, number>
    /** at most one per recording */
    references: ReferencePoint[]
}

export interface Interval { t0: number, t1: number }

export interface Cut extends Interval {
    id: string
    source: 'stop' | 'manual'
    enabled: boolean
    /** start or end was changed by hand: a new search must not overwrite it */
    edited?: boolean
}

/** A part of a route that can be selected in Incyclist */
export interface RoutePart extends Interval { id: string, name: string }

export interface LocalizedText { lang: string, all: Record<string, string> }

/** A part of the ride that becomes a video */
export interface Candidate extends Interval {
    /** used as Incyclist route id, must stay the same when it is exported again */
    id: string
    name: string
    /** always true: before version 0.4 a video could be left out of the export */
    enabled: boolean
    /** two letters */
    country: string
    description: string
    /** ride time of the frame used as preview image ... */
    previewT: number
    /** ... unless there is an image file */
    previewImage?: string
    /** id of the candidate that follows as Next-Video */
    next?: string
    /** the same for a route that is not in this project */
    nextOutside?: string
    parts: RoutePart[]
    /** name of the exported files, if it must not follow the title */
    base?: string
    /** of an imported route: the title in other languages, `lang` is the one that is edited */
    localized?: { title?: LocalizedText, description?: LocalizedText }
    /** found automatically and not changed by the user since */
    suggested?: boolean
}

export type Position = [lat: number, lng: number]
/** `at`: the ride is at the time `t` about `s` metres behind the start of the line */
export interface RoadPart { line: Position[], at: [t: number, s: number][] }
/** the user knows where the road is at this time */
export interface RoadChoice { id: string, t: number, lat: number, lng: number }
/** Another road is almost as likely in this range: `line`, which is `away` metres from the chosen one at the time `t` */
export interface UncertainRoad extends Interval { t: number, other: Position, away: number, line: Position[] }
export interface RoadMatch extends Interval { parts: RoadPart[], choices: RoadChoice[], uncertain: UncertainRoad[], /** metres without a road on the map */ missing: number }

export type Correction =
    /** moves the points onto the roads of OpenStreetMap, without changing the speed. Where there is no part, the GPS is kept. */
    | { id: string, kind: 'road' } & RoadMatch
    /** the GPS is used here although there is a road */
    | { id: string, kind: 'gps', t0: number, t1: number }
    /** moves the track by east/north metres at `t`, fading out over `radius` seconds */
    | { id: string, kind: 'move', t: number, radius: number, east: number, north: number }
    /** replaces the positions in the range by a straight line */
    | { id: string, kind: 'straight', t0: number, t1: number }
    /** moves the points along the road until the speed changes gently from the start to the end */
    | { id: string, kind: 'speed-linear', t0: number, t1: number }
    /** a climb starts/ends at `t`, but the recording has that at `from` */
    | { id: string, kind: 'climb-start' | 'climb-end', t: number, from: number }
    /** constant gradient in the range (tunnel, bridge) */
    | { id: string, kind: 'ele-linear', t0: number, t1: number }
    /** raises/lowers the middle of the range by `delta` metres */
    | { id: string, kind: 'ele-shift', t0: number, t1: number, delta: number }
    /** smooths over `length` metres */
    | { id: string, kind: 'ele-smooth', t0: number, t1: number, length: number }
    /** no gradient above `max` percent, start and end keep their height */
    | { id: string, kind: 'ele-limit', t0: number, t1: number, max: number }

type WithoutId<C> = C extends Correction ? Omit<C, 'id'> : never
export type NewCorrection = WithoutId<Correction>

export type ElevationSource = 'recorded' | 'combined' | 'terrain'

export interface TrackSettings {
    /** expected GPS error in metres: higher values smooth more */
    gpsNoise: number
    /** length of the elevation smoothing in metres */
    eleSmoothing: number
    eleSource: ElevationSource
}

export interface StopSettings {
    /** below this speed (km/h) the bike is considered to be stopped */
    stopSpeed: number
    /** the cut is extended until this speed (km/h) is reached */
    slowSpeed: number
    /** shorter stops (seconds) are ignored */
    minDuration: number
}

export interface ExportSettings {
    codec: 'h264' | 'h265' | 'av1'
    /** 0: as recorded */
    height: 0 | 480 | 720 | 1080 | 1440 | 2160
    /** 0: that of the recording, halved until it is 30 at most */
    fps: 0 | 24 | 25 | 30 | 50 | 60
    /** constant quality (`crf`, lower is better, every codec has its own scale), or average `bitrate` in Mbit/s */
    mode: 'quality' | 'bitrate'
    crf: number
    bitrate: number
    /** distance of the key frames in seconds. Shorter: faster jumps within the video */
    keyframes: 1 | 2 | 5.4 | 10
    /** slower: smaller file with the same quality. Only for the software encoder. */
    speed: 'ultrafast' | 'fast' | 'medium' | 'slow'
    encoder: 'software' | 'hardware'
    cropTo16x9: boolean
}

export type ProblemKind = 'gradient' | 'speed' | 'slow' | 'gps' | 'jump' | 'join' | 'road'
export type Solution = 'smooth' | 'limit' | 'constant' | 'linear' | 'cut' | 'marker' | 'keep' | 'other' | 'gps'

/** What the user has done about a problem */
export interface Decision extends Interval {
    id: string
    kind: ProblemKind
    value: number
    /** one after the other, the last one counts */
    solutions: Solution[]
    /** ids of the corrections and cuts, or keys of the markers that were added */
    created: string[]
}

/** by language, codes of two or three letters. Any language, not only those of this app */
export type Translations = Record<string, string>
/** Shown in Incyclist for some seconds at a place of the ride */
export interface InfoText {
    id: string
    t: number
    text: Translations
    /** It is about copyright and licence and only appears in this video. `start`: at its beginning, whatever `t` is. `edited`: the user has changed the wording when the fields were like this (`rightsKey`), without it `text` is empty and follows the fields */
    rights?: { video: string, start?: boolean, edited?: string }
}
/** Who owns the videos and what others may do with them. `text`: a sentence or a link */
export interface Rights { holder?: string, licence?: LicenceId, custom?: { name: string, text?: string } }

/** A video that was exported: as long as its content is the same, it does not have to be encoded again */
export interface ExportRecord {
    dir: string
    /** name of all files, without extension */
    base: string
    /** see `videoKey` */
    key: string
    /** of every piece, as they were encoded */
    frames: number[]
    /** bytes, to notice that it is another file */
    size: number
    /** if it has another name */
    video?: string
    /** of the files next to the video, see `routeStamp`. Undefined: of an older version */
    stamp?: string
    /** the files were not written by this project */
    imported?: boolean
}

/** An existing route instead of recordings and a ride. Kept here, because its files can be replaced by an export */
export interface ImportedVideo {
    name: string
    points: TrackPoint[]
    chunks: { at: number, duration: number, t0: number }[]
    /** It has no positions, only this is known. `points` are on a line somewhere in the sea then, and neither the video nor the track can be changed */
    program?: Program
    /** it comes from another program and is converted */
    foreign?: boolean
}
/** Speed and elevation as they are in the file. `distance`: metres until this frame, `dpf`: metres per frame from here on */
export interface Program { fps: number, start?: number, end?: number, mappings: { frame: number, distance?: number, dpf?: number }[], altitudes: [distance: number, height: number][] }

/** What is made unrecognizable. `blur`: in the preview and in the export, `unfinished`: the last search has not reached its end */
export interface Privacy { blur: boolean, finds: Find[], searched: Searched[], unfinished?: boolean }

export interface Project {
    version: 2
    videoFiles: string[]
    gpxFile?: string
    imported?: ImportedVideo
    sync: SyncState
    track: TrackSettings
    stops: StopSettings
    corrections: Correction[]
    cuts: Cut[]
    /** Whether a cut is written to the XML, by `Join.key`. Without entry it depends on the distance that is skipped. */
    markers: Record<string, boolean>
    decisions: Decision[]
    candidates: Candidate[]
    infoTexts: InfoText[]
    rights?: Rights
    /** year of the first export, by id of the candidate. Not part of undo */
    created?: Record<string, number>
    /** languages of the texts besides English. Undefined: not chosen yet */
    textLanguages?: string[]
    exportSettings: ExportSettings
    /** undefined: never used */
    privacy?: Privacy
    /** by id of the candidate. Not part of undo */
    exports?: Record<string, ExportRecord>
}

export const defaultProject = (): Project => ({
    version: 2,
    videoFiles: [],
    sync: { clockOffset: 0, nudge: 0, adjust: {}, references: [] },
    track: { gpsNoise: 3, eleSmoothing: 80, eleSource: 'recorded' },
    stops: { stopSpeed: 3, slowSpeed: 9, minDuration: 3 },
    corrections: [],
    cuts: [],
    markers: {},
    decisions: [],
    candidates: [],
    infoTexts: [],
    exportSettings: STANDARD
})

/** Reads a project file, also those of version 0.1. The user may have edited it: what is missing or wrong never gets into the project. `onLost` gets the number of entries that were left out */
export const readProject = (json: string, onLost?: (count: number) => void): Project | undefined => {
    let saved: any
    try { saved = JSON.parse(json) } catch { return undefined }
    if (![1, 2].includes(saved?.version) || !Array.isArray(saved.videoFiles)) return undefined
    const { chain, loop, country = '', description = '' } = saved.exportSettings ?? {}, { segments, licence, ...rest } = saved
    if (saved.version === 1) {
        const old: { id?: unknown }[] = Array.isArray(segments) ? segments.filter(isObject) : []
        const nextOf = (i: number) => old[i + 1]?.id ?? (loop && i ? old[0].id : undefined)
        rest.candidates = old.map((s, i) => ({ ...s, country, description, parts: [], next: chain ? nextOf(i) : undefined }))
    }
    let lost = 0
    const project = checkProject(rest, defaultProject(), () => { lost++ })
    if (!project) return undefined
    // a suggestion that was left out had been replaced by a video of the user
    project.candidates = project.candidates.filter(c => c.enabled || !c.suggested).map(c => ({ ...c, enabled: true }))
    // up to version 0.4 there was one text at the beginning of all videos
    const text = isObject(licence?.text) ? Object.fromEntries(Object.entries(licence.text).filter((e): e is [string, string] => typeof e[1] === 'string')) : {}
    if (licence?.enabled && Object.values(text).some(v => v.trim()))
        project.infoTexts = [...project.candidates.map(c => ({ id: `rights-${c.id}`, t: c.t0, text, rights: { video: c.id, start: true, edited: '' } })), ...project.infoTexts]
    if (lost) onLost?.(lost)
    return project
}
