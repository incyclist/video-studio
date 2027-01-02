import type { ExportItem, ExportJob } from '../main/exporter'
import { routeStamp } from './handover'
import { quickSettings } from './presets'
import { blursIn, type FilePart, partsOf } from './privacy'
import { recordedVideo, videoKey } from './reuse'
import { textsOf, yearsOf } from './rights'
import { usesRoads } from './roadMatch'
import { buildRoute, fileBases, type Fps, outputFps, type Piece, planPieces } from './route'
import { findJoins, type Join, keptIntervals } from './suggest'
import type { Placement } from './sync'
import type { RideTrack } from './track'
import type { Candidate, ExportSettings, Interval, Project } from './types'

/** Finds the file and the time within it for a ride time. `start`: ride time at which the file would begin */
export const locate = (placements: Placement[], t: number) => {
    for (const { rec, t0, t1 } of placements) {
        if (t < t0 || t >= t1) continue
        const chapter = rec.chapters.findLast(c => t - t0 >= c.start) ?? rec.chapters[0]
        return { rec, chapter, time: t - t0 - chapter.start + (chapter.offset ?? 0), start: t0 + chapter.start - (chapter.offset ?? 0) }
    }
    return undefined
}

const chapterOf = (placements: Placement[], file: string) => {
    for (const p of placements) { const chapter = p.rec.chapters.find(c => c.path === file); if (chapter) return { chapter, start: p.t0 + chapter.start - (chapter.offset ?? 0) } }
    return undefined
}
/** the other way round: ride time of a moment of a file, undefined: the file is not in the project any more */
export const rideTime = (placements: Placement[], file: string, at: number) => { const c = chapterOf(placements, file); return c && c.start + at }
export const fileTime = (placements: Placement[], file: string, t: number) => { const c = chapterOf(placements, file); return c && t - c.start }

/** `gpx`: not for a route without positions */
export const exportedFiles = (base: string, gpx = true) => [`${base}.xml`, ...gpx ? [`${base}.gpx`] : [], `${base}.mp4`, `${base}_preview.jpg`]
/** the video has to be computed, that can take hours */
export const isEncoded = (item: ExportItem) => !item.reuse && item.video !== 'keep' && item.video !== 'none'

export interface CandidatePlan { kept: Interval[], joins: Join[], pieces: Piece[], fps: Fps }

/** What of the ride gets into the video of a candidate. The preview in the editor uses the same plan as the export. */
export const planCandidate = (range: Interval, project: Pick<Project, 'cuts' | 'markers' | 'privacy'> & { exportSettings?: Pick<ExportSettings, 'fps'> }, placements: Placement[], track: RideTrack): CandidatePlan => {
    const kept = keptIntervals(range, placements, project.cuts)
    const joins = findJoins(kept, track, placements, project.cuts, project.markers)
    // all videos of a ride get the same frame rate
    const fps = outputFps(placements[0]?.rec.chapters[0].fps ?? 30, project.exportSettings?.fps)
    const pieces = planPieces(kept, placements, fps, joins).map(piece => {
        const blurs = blursIn(project.privacy, partsOf([piece], fps.num / fps.den)[0])
        return blurs ? { ...piece, blurs } : piece
    })
    return { kept, joins, fps, pieces }
}

export const planRoute = (plan: CandidatePlan, track: RideTrack) => {
    try { return plan.pieces.length ? buildRoute(plan.pieces, track, plan.fps) : undefined }
    catch { return undefined }
}

/** The part of the file around the picture that becomes the preview image. Undefined: it is an imported image */
export const previewPart = (c: Candidate, placements: Placement[]): FilePart | undefined => {
    const at = c.previewImage ? undefined : locate(placements, c.previewT)
    if (!at) return undefined
    const { chapter: { path, offset = 0, duration }, time } = at
    return { file: path, from: Math.max(offset, time - 1), to: Math.min(offset + duration, time + 1) }
}
/** All that others can see of a video: its pictures and the preview image */
export const visibleParts = (c: Candidate, project: Project, placements: Placement[], track: RideTrack): FilePart[] => {
    const { pieces, fps } = planCandidate(c, { ...project, privacy: undefined }, placements, track), preview = previewPart(c, placements)
    return [...partsOf(pieces, fps.num / fps.den), ...preview ? [preview] : []]
}

/** `ready`: ids of the videos that do not have to be encoded. Without `dir` they stay in the folder where they are. `installed`: Incyclist has these routes, in the same folder their files keep their names */
export const createExportJob = (project: Project, placements: Placement[], track: RideTrack, dir: string | undefined, only?: string, ready: string[] = [], installed: string[] = []): ExportJob => {
    // the names must not depend on what is exported this time
    const all = [...project.candidates].sort((a, b) => a.t0 - b.t0), keeps = (c: Candidate) => { const r = installed.includes(c.id) ? project.exports?.[c.id] : undefined; return r && (!dir || r.dir === dir) ? r.base : undefined }
    // these names are taken first
    const order = [...all].sort((a, b) => Number(!keeps(a)) - Number(!keeps(b))), names = fileBases(order.map(c => ({ name: c.name, country: c.country, base: keeps(c) ?? c.base }))), bases = all.map(c => names[order.indexOf(c)])
    const item = (c: Candidate): ExportItem => {
        const { kept, pieces, fps } = planCandidate(c, project, placements, track)
        const frame = locate(placements, c.previewT) ?? (kept[0] && locate(placements, kept[0].t0))
        const preview = c.previewImage ? { path: c.previewImage, time: 0 } : frame && {
            path: frame.chapter.path, time: frame.time, blurs: blursIn(project.privacy, { file: frame.chapter.path, from: frame.time - 1, to: frame.time + 1 })
        }
        if (!pieces.length || !preview) throw new Error(`"${c.name}": nothing was filmed in this part`)
        const record = ready.includes(c.id) ? project.exports?.[c.id] : undefined, target = dir ?? record?.dir
        if (!target) throw new Error('No folder')
        const made: ExportItem = {
            dir: target, key: videoKey(pieces, fps, project.exportSettings),
            ...record ? { reuse: { video: recordedVideo(record), base: record.base, size: record.size, frames: record.frames, move: record.dir === target, keep: record.dir === target && !!record.video } } : {},
            id: c.id, title: c.name, base: bases[all.indexOf(c)], country: c.country, description: c.description, fps, pieces, preview,
            next: all.some(o => o.id === c.next) ? c.next : c.nextOutside, localized: c.localized,
            parts: c.parts, range: { t0: c.t0, t1: c.t1 }, texts: textsOf(c, project), ...project.rights ? { rights: { fields: project.rights, years: yearsOf(project.created?.[c.id]) } } : {}, roads: usesRoads(project, c),
            ...project.imported?.program ? { program: project.imported.program } : {}
        }
        return { ...made, stamp: routeStamp(made, track) }
    }
    const items = all.filter(c => only ? c.id === only : c.enabled).map(item)
    return { dir: dir ?? items[0].dir!, track, settings: project.exportSettings, items, recordings: placements.flatMap(p => p.rec.chapters.map(c => c.path)) }
}

/** A small and fast version of the same videos. `main` decides on the folder, there is only one preview per video */
export const createQuickJob = (project: Project, placements: Placement[], track: RideTrack, only?: string): ExportJob => {
    const job = createExportJob({ ...project, exportSettings: quickSettings(project.exportSettings) }, placements, track, 'quick', only)
    // the camera has written a small version of the same recording
    const small = new Map(placements.flatMap(p => p.rec.chapters.flatMap(c => c.lrv ? [[c.path, c.lrv] as const] : [])))
    const mark = (title: string) => `${title} (Preview)`
    return {
        ...job, quick: true,
        items: job.items.map(({ dir: _, key: __, ...item }) => ({
            ...item, base: `${item.base}_quick`, title: mark(item.title), pieces: item.pieces.map(p => ({ ...p, path: small.get(p.path) ?? p.path })),
            ...item.localized?.title ? { localized: { ...item.localized, title: { ...item.localized.title, all: Object.fromEntries(Object.entries(item.localized.title.all).map(([l, v]) => [l, mark(v)])) } } } : {}
        }))
    }
}
