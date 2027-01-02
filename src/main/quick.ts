import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { nextVideoName } from '../core/handover'
import { exportCandidates, type ExportedRoute, type ExportJob, type ExportProgress } from './exporter'

const OURS = '_quick.xml'

/** the folder of a route */
export const quickDir = (root: string, id: string) => path.join(root, id.replaceAll(/[^\w-]/g, '_').slice(0, 80))

/**
 * Quick previews are always in the same place, with a folder for each video. A new one replaces the last one: its files keep their names, also if the title has changed,
 * only the video gets a new one. Incyclist may still play the last one, so `Incyclist` in the main process deletes it.
 */
export const exportQuick = async (job: ExportJob, root: string, onProgress: (p: ExportProgress) => void, signal?: AbortSignal, onRoute?: (r: ExportedRoute) => unknown, onEncoder?: (name: string) => void): Promise<ExportedRoute[]> => {
    const items = await Promise.all(job.items.map(async item => {
        const dir = quickDir(root, item.id), files = await readdir(dir).catch(() => []), base = files.find(f => f.endsWith(OURS))?.slice(0, -4) ?? item.base
        return { ...item, dir, base, videoName: nextVideoName(base, files) }
    }))
    return exportCandidates({ ...job, dir: root, items }, onProgress, signal, onRoute, onEncoder)
}
