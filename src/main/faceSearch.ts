import { fork } from 'node:child_process'
import path from 'node:path'
import type { Followed } from '../core/follow'
import { clipTrack, type HeadTrack, type PathPoint } from '../core/heads'
import type { FilePart } from '../core/privacy'
import { CancelledError } from './ffmpeg'
import type { FollowTask } from './followBox'
import type { MeasureTask, SearchReply, SearchTask } from './faceModels'
import { readVideoInfo } from './media'

/** around the part, seconds: people are followed beyond its edges, so that nobody is uncovered where two parts meet */
const AROUND = 1.5
/** without any progress for this time (ms) a search has failed: a hardware decoder can hang without an error */
const STALLED = 60_000

/** Starts the worker for one task. It has ended when this returns, so that its files can be replaced. */
const work = (worker: string, task: SearchTask | MeasureTask | FollowTask, signal?: AbortSignal, onProgress?: (at: number) => void) => new Promise<Extract<SearchReply, { type: 'done' | 'measured' | 'followed' }>>((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError())
    const child = fork(worker, [], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: [] })
    let errors = '', timer: NodeJS.Timeout | undefined, result: (() => void) | undefined
    const stop = () => { child.kill('SIGKILL') }
    const end = (fn: () => void) => { result ??= fn; stop() }
    const watch = () => { clearTimeout(timer); timer = setTimeout(() => end(() => reject(new Error('The search does not continue'))), STALLED) }
    const finish = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        if (signal?.aborted) reject(new CancelledError())
        else if (result) result()
        else reject(new Error(errors.trim() || 'The search has ended unexpectedly'))
    }
    child.stderr?.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-500) })
    child.on('error', err => { result ??= () => reject(err); if (child.pid === undefined) finish() })
    child.on('exit', finish)
    child.on('message', (reply: SearchReply) => {
        watch()
        if (reply.type === 'progress') onProgress?.(reply.at)
        else if (reply.type === 'error') end(() => reject(new Error(reply.message)))
        else end(() => resolve(reply))
    })
    signal?.addEventListener('abort', stop, { once: true })
    watch()
    child.send(task)
})

/** Uses the models once and returns how many seconds it needs for each second of a recording */
export const measureSearch = async (addon: string, runtime: string, worker: string): Promise<number> => {
    const reply = await work(worker, { measure: true, addon, runtime })
    if (reply.type !== 'measured') throw new Error('Unexpected reply')
    return reply.rate
}

/** not every computer can decode every recording with its hardware */
const withHardware = async <T>(codec: string, run: (hardware: boolean) => Promise<T>): Promise<T> => {
    if (codec === 'avc1') return run(false)
    try { return await run(true) }
    catch (err) {
        if (err instanceof CancelledError) throw err
        return run(false)
    }
}

/** Searches one part of a recording. `worker`: the program that runs in a process of its own */
export const searchHeads = async (part: FilePart, { ffmpeg, addon, runtime, worker, signal, onProgress }: { ffmpeg: string, addon: string, runtime: string, worker: string, signal?: AbortSignal, onProgress?: (at: number) => void }): Promise<HeadTrack[]> => {
    const { video } = await readVideoInfo(part.file)
    if (!video) throw new Error('No video')
    const run = async (hardware: boolean) => {
        const task: SearchTask = { ffmpeg, addon, runtime, file: part.file, from: Math.max(0, part.from - AROUND), to: Math.min(video.duration, part.to + AROUND), width: video.width, height: video.height, fps: video.fps, hardware }
        const reply = await work(worker, task, signal, at => onProgress?.(Math.min(part.to, Math.max(part.from, at))))
        return reply.type === 'done' ? reply.heads : []
    }
    const heads = await withHardware(video.codec, run)
    return heads.flatMap(h => clipTrack(h, part.from, Math.min(part.to, video.duration)))
}

/** Follows a box in both directions, not beyond `from` and `to`. It needs no models. */
export const followBox = async ({ file, from, to, box }: FilePart & { box: PathPoint }, { ffmpeg, worker, signal }: { ffmpeg: string, worker: string, signal?: AbortSignal }): Promise<Followed> => {
    const { video } = await readVideoInfo(file)
    if (!video) throw new Error('No video')
    const { width, height, fps, duration } = video
    const run = async (hardware: boolean) => {
        const reply = await work(worker, { follow: true, ffmpeg, file, from: Math.max(0, from), to: Math.min(duration, to), box, width, height, fps, hardware }, signal)
        if (reply.type !== 'followed') throw new Error('Unexpected reply')
        return reply.followed
    }
    return withHardware(video.codec, run)
}

/** next to the main program */
export const workerFile = () => path.join(import.meta.dirname, 'faceWorker.js')
