import { type Check, every, flag, isObject, list, number, numbers, object, oneOf, or, record, text, unique, where } from './check'
import { readSettings } from './presets'
import type { Find, Searched } from './privacy'
import { LICENCES } from './rights'
import type { Candidate, Correction, Cut, Decision, ExportRecord, ImportedVideo, InfoText, Interval, Privacy, Project, ReferencePoint, Rights, StopSettings, SyncState, TrackSettings } from './types'

const num = number(), positive = number(0)
const none = () => []
const interval = { t0: num, t1: num }
const inOrder = (v: Interval) => v.t0 <= v.t1
const translations = record(text)

const correction: Check<Correction> = (v, lost) => {
    const position = numbers(2), line = every(position), range = { id: text, ...interval }, kind = isObject(v) ? v.kind : undefined
    const kinds: Record<string, Check<Correction>> = {
        road: object({ ...range, parts: list(object({ line, at: every(position) })), choices: or(list(object({ id: text, t: num, lat: num, lng: num })), none),
            uncertain: or(list(object({ ...interval, t: num, other: position, away: num, line })), none), missing: or(num, () => 0) }),
        gps: object(range), straight: object(range), 'speed-linear': object(range), 'ele-linear': object(range),
        move: object({ id: text, t: num, radius: positive, east: num, north: num }),
        'climb-start': object({ id: text, t: num, from: num }), 'climb-end': object({ id: text, t: num, from: num }),
        'ele-shift': object({ ...range, delta: num }), 'ele-smooth': object({ ...range, length: positive }), 'ele-limit': object({ ...range, max: positive })
    }
    if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) return undefined
    return where(kinds[kind], c => !('t0' in c) || inOrder(c))(v, lost)
}

const localized = object({ lang: text, all: translations })
const candidate = where(object<Candidate>({ ...interval, id: text, name: or(text, () => ''), country: or(text, () => ''), description: or(text, () => ''), parts: or(unique(list(where(object<Interval & { id: string }>({ ...interval, id: text, name: or(text, () => '') }), inOrder))), none) },
    { previewT: num, previewImage: text, next: text, nextOutside: text, base: text, suggested: flag, localized: object({}, { title: localized, description: localized }) }), c => c.t0 < c.t1)

const path = where(every(numbers(4), 1), p => p.every(([at], i) => !i || at >= p[i - 1][0]))
const find = object<Find>({ id: text, file: text, kind: oneOf(['face', 'manual']), path }, { off: flag, changed: flag, points: every(num), from: num, to: num })
const searched = where(object<Searched>({ file: text, from: num, to: num, model: text }), s => s.from <= s.to)
const knownPrivacy = object<Privacy>({ blur: or(flag, () => true), finds: or(unique(list(find)), none), searched: or(list(searched), none) }, { unfinished: flag })
/** If a find is lost, its face would be visible although everything has been searched: then it has to be searched again */
const privacy: Check<Privacy> = (v, lost) => {
    const res = knownPrivacy(v, lost), finds = isObject(v) ? v.finds : undefined
    return res && !(Array.isArray(finds) && finds.length === res.finds.length) ? { ...res, searched: [] } : res
}

const point = object({ t: num, lat: num, lng: num }, { ele: num })
const imported = object<ImportedVideo>({ name: text, points: every(point, 2), chunks: every(object({ at: num, duration: positive, t0: num }), 1) }, { foreign: flag })
const program = object({ fps: where(positive, v => v > 0), mappings: every(object({ frame: num }, { distance: num, dpf: num })), altitudes: every(numbers(2)) }, { start: num, end: num })

const sync = object<SyncState>({
    clockOffset: or(num, () => 0), nudge: or(num, () => 0), adjust: or(record(num), () => ({})), references: or(list(object<ReferencePoint>({ recId: text, at: num, t: num })), none)
})
const track = (base: TrackSettings) => object<TrackSettings>({
    gpsNoise: or(positive, () => base.gpsNoise), eleSmoothing: or(positive, () => base.eleSmoothing), eleSource: or(oneOf(['recorded', 'combined', 'terrain']), () => base.eleSource)
})
const stops = (base: StopSettings) => object<StopSettings>({
    stopSpeed: or(positive, () => base.stopSpeed), slowSpeed: or(positive, () => base.slowSpeed), minDuration: or(positive, () => base.minDuration)
})
const decision = object<Decision>({ ...interval, id: text, kind: oneOf(['gradient', 'speed', 'slow', 'gps', 'jump', 'join', 'road']), value: or(num, () => 0),
    solutions: or(list(oneOf(['smooth', 'limit', 'constant', 'linear', 'cut', 'marker', 'keep', 'other', 'gps'])), none), created: or(list(text), none) })
const infoText = object<InfoText>({ id: text, t: num, text: or(translations, () => ({})) }, { rights: object({ video: text }, { start: flag, edited: text }) })
const rights = object<Rights>({}, { holder: text, licence: oneOf(LICENCES), custom: object({ name: text }, { text }) })
const exported = object<ExportRecord>({ dir: text, base: text, key: text, frames: every(num), size: num }, { video: text, stamp: text, imported: flag })

/**
 * Makes a project of the content of a file, whatever it is. What is missing gets a value of `base`, what is wrong is left out and reported with `lost`.
 * undefined: the file cannot be used at all
 */
export const checkProject = (saved: Record<string, unknown>, base: Project, lost: () => void): Project | undefined => {
    const project = object<Project>({
        videoFiles: list(text), sync: or(sync, () => base.sync), track: or(track(base.track), () => base.track), stops: or(stops(base.stops), () => base.stops),
        corrections: or(unique(list(correction)), none), cuts: or(unique(list(where(object<Cut>({ ...interval, id: text, source: or(oneOf(['stop', 'manual']), () => 'manual'), enabled: or(flag, () => true) }, { edited: flag }), inOrder))), none),
        markers: or(record(flag), () => ({})), decisions: or(unique(list(decision)), none), candidates: or(unique(list(candidate)), none), infoTexts: or(unique(list(infoText)), none)
    }, { gpxFile: text, rights, created: record(num), textLanguages: list(text), privacy, exports: record(exported) })(saved, lost)
    if (!project) return undefined
    // without them there is nothing to work on
    if (project.imported && !imported(project.imported, () => {})) return undefined
    if (project.imported?.program && !program(project.imported.program, () => {})) return undefined
    return { ...project, version: 2, candidates: project.candidates.map(c => ({ ...c, previewT: c.previewT ?? c.t0 })), exportSettings: readSettings(project.exportSettings) }
}
