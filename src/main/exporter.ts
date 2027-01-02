import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { exportedFiles, isEncoded } from '../core/job'
import type { HeadTrack } from '../core/heads'
import { encodedPieces } from '../core/reuse'
import { crfAsH264 } from '../core/presets'
import { distanceAt, rideOf } from '../core/program'
import { copyrightTag, type Years } from '../core/rights'
import { buildRoute, type Fps, type Piece, pointAtRideTime, toRouteGpx, toRouteXml } from '../core/route'
import type { RideTrack } from '../core/track'
import { placeTexts } from '../core/texts'
import type { Candidate, ExportSettings, InfoText, Interval, Program, Rights, RoutePart } from '../core/types'
import { createBlur } from './blur'
import { CancelledError, runDecoding, runFfmpeg } from './ffmpeg'
import { readCopyright, readVideoInfo, seekArgs, squarePixels } from './media'
import { PREVIEW_CROP, previewPicture } from './picture'

export interface ExportItem {
    id: string
    /** if it is another one than that of the job */
    dir?: string
    /** describes the content of the video, see `videoKey` */
    key?: string
    /** The video that exists already, only the files next to it are written. `move`: it is an earlier export in the same folder, its other files are replaced. `keep`: it also stays where it is, with its own name */
    reuse?: { video: string, base: string, size: number, frames: number[], move: boolean, keep?: boolean }
    /** What happens with the video if it is not reused. By default it is encoded, but never over an existing file. `keep`: the file with this name stays as it is. `none`: only the files next to it are written, the video follows later */
    video?: 'replace' | 'keep' | 'none'
    /** if the video has another name than the files next to it: Incyclist still plays the older one */
    videoName?: string
    /** older videos, Incyclist changes to the new one and they can be deleted then */
    replaces?: string[]
    /** see `routeStamp` */
    stamp?: string
    title: string
    /** file name without extension */
    base: string
    country: string
    description: string
    next?: string
    fps: Fps
    pieces: Piece[]
    /** video or image file */
    preview: { path: string, time: number, blurs?: HeadTrack[] }
    parts: RoutePart[]
    /** of the video in the ride */
    range: Interval
    /** of the whole ride */
    texts: InfoText[]
    localized?: Candidate['localized']
    rights?: { fields: Rights, years: Years }
    /** the track was matched to the roads of OpenStreetMap */
    roads?: boolean
    /** a route without positions */
    program?: Program
}

export interface ExportJob {
    dir: string
    /** a quick preview, see `createQuickJob` */
    quick?: boolean
    settings: ExportSettings
    items: ExportItem[]
    /** ids of the routes that Incyclist gets as soon as they are complete */
    handover?: string[]
    /** are never overwritten */
    recordings?: string[]
    track: RideTrack
}

export interface ExportProgress {
    item: number
    step: 'video' | 'finish'
    /** of this video, 0 to 1 */
    progress: number
    /** of all videos, 0 to 1 */
    overall: number
    /** size of all videos so far */
    bytes: number
}
/** `missing`: there is no video yet */
export interface ExportedRoute { missing?: boolean, dir: string, base: string, key?: string, stamp?: string, frames: number[], size: number, id: string, title: string, xml: string, video: string, preview: string, distance: number, ascent: number, duration: number }

type EncoderArgs = (s: ExportSettings) => string[]
const rate = (s: ExportSettings) => ['-b:v', `${s.bitrate}M`, '-maxrate', `${s.bitrate * 1.5}M`, '-bufsize', `${s.bitrate * 2}M`]
/** hvc1: players of Apple and Chromium do not accept the default tag of ffmpeg */
const format = (s: ExportSettings) => s.codec === 'av1' ? [] : s.codec === 'h265' ? ['-profile:v', 'main', '-tag:v', 'hvc1'] : ['-profile:v', 'high']
const name = (s: ExportSettings) => s.codec === 'h265' ? 'hevc' : s.codec
/** graphics cards have about the same scale for AV1 as for H.264 */
const level = (s: ExportSettings) => s.codec === 'av1' ? Math.round(crfAsH264(s)) : s.crf

const HARDWARE: EncoderArgs[] = [
    s => ['-c:v', `${name(s)}_videotoolbox`, ...(s.mode === 'bitrate' ? rate(s) : ['-q:v', String(110 - 2 * s.crf)]), '-allow_sw', '0'],
    s => ['-c:v', `${name(s)}_nvenc`, '-preset', s.speed === 'ultrafast' ? 'p1' : 'p5', '-rc', 'vbr', ...(s.mode === 'bitrate' ? rate(s) : ['-cq', String(level(s) + 1), '-b:v', '0'])],
    s => ['-c:v', `${name(s)}_qsv`, ...(s.mode === 'bitrate' ? rate(s) : ['-global_quality', String(level(s) + 1)])],
    s => ['-c:v', `${name(s)}_amf`, ...(s.mode === 'bitrate' ? ['-rc', 'vbr_peak', ...rate(s)] : ['-rc', 'cqp', ...s.codec === 'av1' ? ['-qp_i', String(s.crf * 4), '-qp_p', String(Math.min(255, s.crf * 4 + 8))] : ['-qp_i', String(s.crf), '-qp_p', String(s.crf + 2)]])]
]
/** The best first. Many builds for Windows have libaom only: it would need days for a ride if it were not in its fast mode */
const SOFTWARE_AV1: EncoderArgs[] = [
    // does not accept a maximum together with a bitrate
    s => ['-c:v', 'libsvtav1', '-preset', { ultrafast: '12', fast: '10', medium: '8', slow: '6' }[s.speed], ...(s.mode === 'bitrate' ? ['-b:v', `${s.bitrate}M`] : ['-crf', String(s.crf)])],
    s => ['-c:v', 'libaom-av1', '-usage', 'realtime', '-cpu-used', { ultrafast: '8', fast: '8', medium: '7', slow: '6' }[s.speed], '-row-mt', '1', '-tiles', '4x2', ...(s.mode === 'bitrate' ? rate(s) : ['-crf', String(s.crf), '-b:v', '0'])]
]
const software: EncoderArgs = s => ['-c:v', s.codec === 'h265' ? 'libx265' : 'libx264', '-preset', s.speed, ...(s.mode === 'bitrate' ? rate(s) : ['-crf', String(s.crf)]),
    ...(s.codec === 'h265' ? ['-x265-params', 'log-level=error:open-gop=0'] : [])]

/** the first encoder that really works on this computer */
const chooseEncoder = async (settings: ExportSettings, signal?: AbortSignal): Promise<string[]> => {
    const av1 = settings.codec === 'av1'
    for (const encoder of [...settings.encoder === 'hardware' ? HARDWARE : [], ...av1 ? SOFTWARE_AV1 : []]) {
        const args = [...encoder(settings), ...format(settings)]
        try {
            await runFfmpeg(['-f', 'lavfi', '-i', 'color=gray:s=1280x720:r=30:d=0.3', '-pix_fmt', 'yuv420p', ...args, '-f', 'null', '-'], { signal, stallTimeout: 15_000 })
            return args
        }
        catch (err) { if (signal?.aborted) throw err }
    }
    if (av1) throw new Error('This ffmpeg cannot write AV1')
    return [...software(settings), ...format(settings)]
}

const filters = (s: ExportSettings) => [
    ...(s.cropTo16x9 ? [PREVIEW_CROP] : []),
    `scale=-2:'${s.height ? `min(${s.height},ih)` : 'trunc(ih/2)*2'}':flags=${s.speed === 'ultrafast' ? 'fast_bilinear' : 'lanczos'}:out_range=tv`, 'setsar=1', 'format=yuv420p'
]

/** what `filters` makes of the height */
const writtenHeight = ({ width, height }: { width: number, height: number }, s: ExportSettings) => {
    const used = s.cropTo16x9 ? Math.min(height, width * 9 / 16) : height
    return s.height ? Math.min(s.height, used) : used
}

/** other apps never see half of a file */
const write = async (file: string, content: string | Buffer) => {
    await writeFile(`${file}.tmp`, content)
    await rename(`${file}.tmp`, file)
}

/** `onRoute`: a route is complete. It stays, also if the export is cancelled later */
export const exportCandidates = async (job: ExportJob, onProgress: (p: ExportProgress) => void, signal?: AbortSignal, onRoute?: (r: ExportedRoute) => unknown, onEncoder?: (name: string) => void): Promise<ExportedRoute[]> => {
    const { settings, track } = job
    const dirOf = (item: ExportItem) => item.dir ?? job.dir
    // find problems before the video is encoded, that can take hours
    for (const item of job.items) {
        const target = path.join(dirOf(item), item.videoName ?? `${item.base}.mp4`), same = (file: string) => path.relative(file, target) === ''
        const written = item.reuse ? !item.reuse.keep && !same(item.reuse.video) : isEncoded(item)
        if (written && [...item.pieces.map(p => p.path), ...job.recordings ?? []].some(same)) throw new Error(`"${item.title}": the export would overwrite a recording, please choose another folder`)
        if (isEncoded(item) && item.video !== 'replace' && await stat(target).catch(() => undefined)) throw new Error(`"${item.title}": ${path.basename(target)} exists already`)
        if (item.reuse && (await stat(item.reuse.video).catch(() => undefined))?.size !== item.reuse.size) throw new Error(`"${item.title}": the exported video has been changed or moved`)
        try { buildRoute(item.reuse ? encodedPieces(item.pieces, item.reuse.frames) : item.pieces, track, item.fps) }
        catch (err) { throw new Error(`"${item.title}": ${(err as Error).message}`) }
    }
    // the preview images as well: an image file can be missing or damaged
    const pictures: Buffer[] = []
    for (const item of job.items) {
        try { pictures.push(await previewPicture(item.preview.path, item.preview.time, signal, item.preview.blurs)) }
        catch (err) { throw signal?.aborted ? new CancelledError() : new Error(`"${item.title}": ${(err as Error).message}`) }
    }
    const encoder = job.items.some(isEncoded) ? await chooseEncoder(settings, signal) : []
    if (encoder.length) onEncoder?.(encoder[1])
    for (const dir of [job.dir, ...job.items.map(dirOf)]) await mkdir(dir, { recursive: true })
    const temp = path.join(job.dir, `.incyclist-export-${process.pid}-${Date.now()}`)
    await mkdir(temp)
    const results: ExportedRoute[] = [], written = new Set<string>()
    // Windows and macOS do not distinguish them: only the case of the title has changed
    const plain = (file: string) => process.platform === 'linux' ? file : file.toLowerCase()
    /** videos that get another name wait here: two of them could have changed names */
    const waiting = new Map<ExportItem, string>()

    try {
        for (const item of job.items) {
            if (!item.reuse?.move || item.reuse.keep || item.reuse.base === item.base) continue
            const file = `${item.reuse.video}.${path.basename(temp)}`
            await rename(item.reuse.video, file)
            waiting.set(item, file)
        }
        const frames = (item: ExportItem) => item.pieces.reduce((s, p) => s + p.frames, 0)
        // copying is not worth mentioning
        const all = Math.max(1, job.items.reduce((s, item) => s + (isEncoded(item) ? frames(item) : 0), 0))
        let before = 0, bytes = 0
        for (const [index, item] of job.items.entries()) {
            const { fps } = item, frameRate = fps.num / fps.den
            const [xml, gpx, standard, preview] = exportedFiles(item.base).map(name => path.join(dirOf(item), name)), video = item.reuse?.keep ? item.reuse.video : item.videoName ? path.join(dirOf(item), item.videoName) : standard
            const encode = isEncoded(item), total = encode ? frames(item) : 0
            const counts = encode ? [] : item.pieces.map(p => p.frames), files: string[] = []
            let done = 0

            for (const [i, piece] of encode ? item.pieces.entries() : []) {
                const file = path.join(temp, `${index}-${i}.mp4`)
                const source = (await readVideoInfo(piece.path)).video
                const blur = piece.blurs && source && createBlur(piece.blurs, { ...source, crop: settings.cropTo16x9 }, writtenHeight(source, settings), piece.start, fps, piece.frames)
                // the first picture is number 0, also if it begins a moment later
                const chain = [`fps=${fps.num}/${fps.den}${blur ? ':start_time=0' : ''}`, ...squarePixels(piece.path), ...filters(settings)].join(',')
                await runDecoding(source?.codec, decoder => ['-y', ...decoder, ...seekArgs(piece.path, piece.start.toFixed(4)), '-i', piece.path,
                    ...blur ? [...blur.input, '-filter_complex', `[0:v:0]${chain}[in];${blur.graph}`, '-map', '[out]'] : ['-map', '0:v:0', '-vf', chain], '-an', '-dn', '-sn', '-map_metadata', '-1',
                    '-frames:v', String(piece.frames), ...encoder,
                    // Incyclist jumps within the video, to key frames it is fastest. No B-frames: the pieces are joined without gaps
                    '-g', String(Math.round(frameRate * settings.keyframes)), '-bf', '0', '-video_track_timescale', String(fps.num), file],
                    { signal, input: blur && blur.frames, onProgress: (s, size) => {
                        const progress = Math.min(1, (done + s * frameRate) / total)
                        onProgress({ item: index, step: 'video', progress, overall: (before + progress * total) / all, bytes: bytes + size })
                    } })
                bytes += (await stat(file)).size

                // the end of a file can have fewer frames than announced: what counts is what is in the video
                const frames = (await readVideoInfo(file)).video?.frames ?? 0
                counts.push(frames)
                if (!frames) continue
                files.push(file)
                done += frames
            }
            const encoded = encodedPieces(item.pieces, item.reuse?.frames ?? counts)
            if (!encoded.length) throw new Error(`No video for "${item.title}"`)

            before += total
            onProgress({ item: index, step: 'finish', progress: 1, overall: all > 1 ? before / all : (index + 1) / job.items.length, bytes })
            const route = buildRoute(encoded, track, fps)
            if (waiting.has(item)) { await rename(waiting.get(item)!, video); waiting.delete(item) }
            else if (item.reuse ? path.relative(item.reuse.video, video) !== '' : encode) {
                const joined = path.join(temp, `${index}.mp4`), copyright = item.rights && copyrightTag(item.rights.fields, item.rights.years), metadata = ['-metadata', `copyright=${copyright ?? ''}`]
                // the original stays as it is, only the copy says who owns it
                if (item.reuse && await readCopyright(item.reuse.video, signal) !== copyright)
                    await runFfmpeg(['-y', '-i', item.reuse.video, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-map_metadata', '0', ...metadata, '-movflags', '+faststart', joined], { signal })
                else if (item.reuse) await copyFile(item.reuse.video, joined)
                else {
                    const list = path.join(temp, `${index}.txt`)
                    await writeFile(list, files.map(f => `file '${path.basename(f)}'`).join('\n'))
                    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-map', '0:v:0', '-c', 'copy', '-video_track_timescale', String(fps.num), ...copyright ? metadata : [], '-movflags', '+faststart', joined], { signal })
                }
                if (signal?.aborted) throw new CancelledError()
                await rename(joined, video)
            }
            await write(preview, pictures[index])
            if (!item.program) await write(gpx, toRouteGpx(item.title, route, item.roads))
            // its distances are not those of the points
            const ride = item.program && rideOf(item.program, route.duration), begin = item.pieces[0].t - item.pieces[0].start
            const metres = (t: number) => ride ? distanceAt(ride, t - begin) : pointAtRideTime(route, t).distance
            await write(xml, toRouteXml({
                ...item, preview: path.basename(preview), video: path.relative(dirOf(item), video).replaceAll('\\', '/'),
                parts: item.parts.map(p => ({ name: p.name, start: metres(p.t0), end: metres(p.t1) })).filter(p => p.end > p.start),
                texts: placeTexts(route, item.range, item.texts).map(p => ride ? { ...p, distance: metres(item.texts.find(x => x.id === p.id)!.t) } : p)
            }, route, fps))
            for (const f of files) await rm(f, { force: true })
            for (const f of [xml, gpx, video, preview]) written.add(plain(f))
            const missing = item.video === 'none'
            results.push({ ...missing ? { missing } : {}, dir: dirOf(item), base: item.base, key: item.key, stamp: item.stamp, frames: item.reuse?.frames ?? counts, size: missing ? 0 : (await stat(video)).size, id: item.id, title: item.title, xml, video, preview, distance: route.distance, ascent: route.ascent, duration: route.duration })
            await onRoute?.(results.at(-1)!)
        }
        // the title has changed: the old files would show the route twice
        for (const item of job.items) {
            if (!item.reuse?.move || item.reuse.base === item.base) continue
            for (const f of exportedFiles(item.reuse.base, !item.program).filter(f => !item.reuse!.keep || !f.endsWith('.mp4')).map(f => path.join(dirOf(item), f))) if (!written.has(plain(f))) await rm(f, { force: true })
        }
        return results
    }
    finally {
        for (const [item, file] of waiting) await rename(file, item.reuse!.video)
        await rm(temp, { recursive: true, force: true })
    }
}
