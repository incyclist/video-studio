// Gives routes to the Incyclist app on the same computer. The files stay where they were exported, Incyclist only gets to know where they are.
import type { ExportItem } from '../main/exporter'
import type { RideTrack } from './track'

/** why Incyclist did not take a route, or not yet */
export type HandoverReason = 'FOLDER_NOT_REACHABLE' | 'NO_PERMISSION' | 'VIDEO_NOT_FOUND' | 'INVALID_ROUTE' | 'NOT_LOCAL' | 'NOT_SAVED' | 'ROUTE_NOT_FOUND' | 'RIDE' | 'UNSUPPORTED_VERSION' | 'UNKNOWN'

/** `old`: it cannot take routes yet, or was not started since its last update */
export type IncyclistApp = 'missing' | 'old' | 'ready'

/** a route that Incyclist is to take */
export interface HandoverRoute {
    id: string
    xml: string
    video: string
    /** see `routeStamp` */
    stamp?: string
    /** a quick preview */
    quick?: boolean
}

/** What is known of a route. Times are ISO timestamps */
export interface RouteState {
    /** Incyclist has it. Without `at` somebody has imported it by hand */
    installed?: { at?: string, video?: string, stamp?: string, quick: boolean }
    /** Incyclist did not answer yet, or has to wait */
    request?: { at: string, video: string, stamp?: string, quick: boolean, waiting?: HandoverReason }
    /** the last attempt, Incyclist has not changed anything */
    failed?: { reason: HandoverReason, quick: boolean }
    /** older videos of this route that Video Studio has written and Incyclist does not use any more */
    unused: { file: string, size: number }[]
}

export interface IncyclistState {
    app: IncyclistApp
    /** it can play from `\\server\share` */
    networkPaths: boolean
    routes: Record<string, RouteState>
}

/** Who uses a video in Incyclist. `this`: the route itself, `foreign`: also, but this app has not written the video and never deletes it. `asked`: Incyclist was asked to take it, without an answer yet */
export type VideoUse = 'none' | 'this' | 'foreign' | 'other' | 'asked'

/** `launched`: the program has been started or was running, otherwise the user has to open it */
export interface OpenReply { launched: boolean, answered?: boolean, reason?: HandoverReason }

/** Incyclist answers within this time if it is running, ms */
export const ANSWER_TIME = 10_000

const folderOf = (file: string) => file.slice(0, Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')))

/** Incyclist only takes a route whose files are in one folder that it can reach */
export const handoverProblem = (xml: string, video: string, networkPaths: boolean, platform: string): 'OTHER_FOLDER' | 'NETWORK_PATH' | undefined => {
    const plain = (dir: string) => platform === 'win32' ? dir.replaceAll('\\', '/').toLowerCase() : dir
    if (plain(folderOf(xml)) !== plain(folderOf(video))) return 'OTHER_FOLDER'
    return platform === 'win32' && /^[\\/]{2}/.test(xml) && !networkPaths ? 'NETWORK_PATH' : undefined
}

/** drives that are often taken off. On Windows they cannot be told apart from others */
export const isRemovable = (file: string, platform: string) => platform === 'linux' ? /^\/(media|run\/media)\//.test(file) : platform === 'darwin' && file.startsWith('/Volumes/')

/** The path of a video in the list of routes of Incyclist. Undefined: it is not a file on this computer or in its network */
export const videoFile = (url: string, platform: string): string | undefined => {
    if (/^(https?|blob|data):/i.test(url)) return undefined
    const rest = /^(?:file|video):\/\/(.*)$/is.exec(url)?.[1]
    let file = rest ?? url
    if (rest !== undefined) { try { file = decodeURIComponent(rest) } catch { /* not encoded */ } }
    if (platform !== 'win32') return file.startsWith('/') ? file : undefined
    if (/^[\\/]?[a-z]:/i.test(file)) return file.replace(/^[\\/]/, '').replaceAll('/', '\\')
    if (/^[\\/]{2}/.test(file)) return file.replaceAll('/', '\\')
    // the server is the host of the address
    return rest && !/^[\\/]/.test(file) ? `\\\\${file.replaceAll('/', '\\')}` : undefined
}

/** `Col.mp4` is followed by `Col_v2.mp4`. Never goes back: also `_v2` has been used if there is a `_v3` */
export const nextVideoName = (base: string, taken: string[]): string => {
    const numbers = taken.flatMap(name => {
        const [stem, version] = [name.slice(0, base.length), name.slice(base.length)], n = /^(?:_v(\d+))?\.mp4$/i.exec(version)
        return stem.toLowerCase() === base.toLowerCase() && n ? [Number(n[1] ?? 1)] : []
    })
    const next = Math.max(0, ...numbers) + 1
    return next === 1 ? `${base}.mp4` : `${base}_v${next}.mp4`
}

/** not for security, only to notice a change */
const hash = () => {
    let a = 0xdeadbeef, b = 0x41c6ce57
    const add = (n: number) => { a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677) }
    return {
        text: (s: string) => { for (let i = 0; i < s.length; i++) add(s.charCodeAt(i)) },
        number: (v: number) => { add(v | 0); add(Math.round(v * 1e7) | 0) },
        end: () => (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
    }
}
/** a folder can end with a separator, and Windows accepts both */
const samePath = (a: string | undefined, b: string) => a?.replaceAll(/[\\/]+/g, '/') === b.replaceAll(/[\\/]+/g, '/')
const fileName = (file: string) => file.split(/[\\/]/).at(-1)!

/** Everything that decides what Incyclist gets to know of a route, apart from the names of its files. Changes as soon as an update would make a difference */
export const routeStamp = (item: ExportItem, track: RideTrack): string => {
    const { id, title, country, description, next, fps, pieces, preview, parts, range, texts, localized, rights, roads, program } = item, h = hash()
    h.text(JSON.stringify([id, title, country, description, next, fps, pieces.map(p => [fileName(p.path), p.start, p.t, p.frames, p.marker]), { ...preview, path: fileName(preview.path) }, parts.map(({ name, t0, t1 }) => [name, t0, t1]), range, texts, localized, rights, roads, program]))
    const from = Math.max(0, Math.floor(range.t0 - track.t0)), to = Math.min(track.dist.length - 1, Math.ceil(range.t1 - track.t0))
    for (let i = from; i <= to; i++) for (const values of [track.lat, track.lng, track.ele, track.dist]) h.number(values[i])
    return h.end()
}

export type HandoverStep = 'install' | 'update' | 'retry' | 'wait' | 'open'
/** What is next for a route whose video is ready. `stamp`: of the route as it is now */
export const handoverStep = (state: RouteState | undefined, stamp: string | undefined, video: string, quick = false, now = Date.now()): HandoverStep | 'answer' => {
    const { installed, request, failed } = state ?? {}
    const same = (s: { stamp?: string, video?: string, quick: boolean }) => s.quick === quick && samePath(s.video, video) && !!stamp && s.stamp === stamp
    // `answer`: it has just been asked
    if (request?.waiting && request.waiting !== 'RIDE' && request.quick === quick) return 'retry'
    if (request && same(request)) return !request.waiting && now - Date.parse(request.at) < ANSWER_TIME ? 'answer' : 'wait'
    if (failed?.quick === quick) return 'retry'
    if (installed && same(installed)) return 'open'
    return installed && installed.quick === quick ? 'update' : 'install'
}
