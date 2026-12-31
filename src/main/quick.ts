import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { exportedFiles } from '../core/job'
import { exportCandidates, type ExportedRoute, type ExportJob, type ExportProgress } from './exporter'

const OURS = /_quick(\.(xml|gpx|mp4)|_preview\.jpg)$/

/** Quick previews are always in the same place, with a folder for each video. A new one replaces the last one, also if the title has changed. */
export const exportQuick = async (job: ExportJob, root: string, onProgress: (p: ExportProgress) => void, signal?: AbortSignal, onRoute?: (r: ExportedRoute) => void): Promise<ExportedRoute[]> => {
    const items = job.items.map(item => ({ ...item, dir: path.join(root, item.id.replaceAll(/[^\w-]/g, '_').slice(0, 80)) })), done: ExportedRoute[] = []
    try { return await exportCandidates({ ...job, dir: root, items }, onProgress, signal, r => { done.push(r); onRoute?.(r) }) }
    finally {
        for (const { dir, base } of done) for (const f of await readdir(dir)) if (OURS.test(f) && !exportedFiles(base).includes(f)) await rm(path.join(dir, f), { force: true })
    }
}
