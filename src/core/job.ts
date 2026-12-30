import type { ExportItem, ExportJob } from '../main/exporter'
import { recordedVideo, videoKey } from './reuse'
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

export const exportedFiles = (base: string) => [`${base}.xml`, `${base}.gpx`, `${base}.mp4`, `${base}_preview.jpg`]
/** the video has to be computed, that can take hours */
export const isEncoded = (item: ExportItem) => !item.reuse && item.video !== 'keep' && item.video !== 'none'

export interface CandidatePlan { kept: Interval[], joins: Join[], pieces: Piece[], fps: Fps }

/** What of the ride gets into the video of a candidate. The preview in the editor uses the same plan as the export. */
export const planCandidate = (range: Interval, project: Pick<Project, 'cuts' | 'markers'> & { exportSettings?: Pick<ExportSettings, 'fps'> }, placements: Placement[], track: RideTrack): CandidatePlan => {
    const kept = keptIntervals(range, placements, project.cuts)
    const joins = findJoins(kept, track, placements, project.cuts, project.markers)
    // all videos of a ride get the same frame rate
    const fps = outputFps(placements[0]?.rec.chapters[0].fps ?? 30, project.exportSettings?.fps)
    return { kept, joins, fps, pieces: planPieces(kept, placements, fps, joins) }
}

export const planRoute = (plan: CandidatePlan, track: RideTrack) => {
    try { return plan.pieces.length ? buildRoute(plan.pieces, track, plan.fps) : undefined }
    catch { return undefined }
}

/** `ready`: ids of the videos that do not have to be encoded. Without `dir` they stay in the folder where they are */
export const createExportJob = (project: Project, placements: Placement[], track: RideTrack, dir: string | undefined, only?: string, ready: string[] = []): ExportJob => {
    // the names must not depend on what is exported this time
    const all = [...project.candidates].sort((a, b) => a.t0 - b.t0), bases = fileBases(all)
    const item = (c: Candidate): ExportItem => {
        const { kept, pieces, fps } = planCandidate(c, project, placements, track)
        const frame = locate(placements, c.previewT) ?? (kept[0] && locate(placements, kept[0].t0))
        const preview = c.previewImage ? { path: c.previewImage, time: 0 } : frame && { path: frame.chapter.path, time: frame.time }
        if (!pieces.length || !preview) throw new Error(`"${c.name}": nothing was filmed in this part`)
        const record = ready.includes(c.id) ? project.exports?.[c.id] : undefined, target = dir ?? record?.dir
        if (!target) throw new Error('No folder')
        return {
            dir: target, key: videoKey(pieces, fps, project.exportSettings),
            ...record ? { reuse: { video: recordedVideo(record), base: record.base, size: record.size, frames: record.frames, move: record.dir === target, keep: record.dir === target && !!record.video } } : {},
            id: c.id, title: c.name, base: bases[all.indexOf(c)], country: c.country, description: c.description, fps, pieces, preview,
            next: all.some(o => o.id === c.next) ? c.next : c.nextOutside, localized: c.localized,
            parts: c.parts, range: { t0: c.t0, t1: c.t1 }, texts: project.infoTexts, licence: project.licence, roads: usesRoads(project, c)
        }
    }
    const items = all.filter(c => only ? c.id === only : c.enabled).map(item)
    return { dir: dir ?? items[0].dir!, track, settings: project.exportSettings, items, recordings: placements.flatMap(p => p.rec.chapters.map(c => c.path)) }
}
