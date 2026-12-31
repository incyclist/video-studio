import { open } from 'node:fs/promises'
import type { HeadTrack } from '../core/heads'
import { createBlur } from './blur'
import { runFfmpeg } from './ffmpeg'
import { readVideoInfo } from './media'

export const PREVIEW_CROP = "crop='min(iw,ih*16/9)':'min(ih,iw*9/16)'"

/** by content: the extension is often wrong, and ffmpeg takes a % in the name of an image as a pattern */
const imageFormat = async (file: string): Promise<string | undefined> => {
    const handle = await open(file)
    try {
        const head = Buffer.alloc(12)
        await handle.read(head, 0, 12, 0)
        const text = head.toString('latin1')
        return text.startsWith('\xff\xd8\xff') ? 'jpeg_pipe' : text.startsWith('\x89PNG') ? 'png_pipe' : text.startsWith('RIFF') && text.endsWith('WEBP') ? 'webp_pipe' : undefined
    }
    finally { await handle.close() }
}

/** Preview image (JPEG, 384×216) of an image file, or of a frame of a video */
export const previewPicture = async (file: string, time: number, signal?: AbortSignal, blurs?: HeadTrack[]): Promise<Buffer> => {
    const format = await imageFormat(file)
    if (!format && !/\.(mp4|mov|lrv)$/i.test(file)) throw new Error('This image format is not supported, please use JPG, PNG or WebP')
    // ffmpeg returns nothing, without an error, for a time behind the last frame. The same happens with any -ss for a JPEG
    const inputs = format ? [['-f', format]] : [time, time - 1, 0].map(t => ['-ss', Math.max(0, t).toFixed(3)])
    for (const input of inputs) {
        const chunks: Buffer[] = []
        const video = !format && blurs?.length ? (await readVideoInfo(file)).video : undefined, full = 'out_range=pc,format=yuvj420p', scale = `${PREVIEW_CROP},scale=384:216:flags=lanczos`
        const blur = video && createBlur(blurs!, { ...video, crop: true }, 216, Number(input[1]), { num: 1000, den: 1 }, 1, `scale=${full}`)
        await runFfmpeg([...input, '-i', file, ...blur ? [...blur.input, '-filter_complex', `[0:v:0]${scale},format=yuv420p[in];${blur.graph}`, '-map', '[out]'] : ['-map', '0:v:0', '-vf', `${scale}:${full}`], '-frames:v', '1',
            '-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2pipe', 'pipe:1'], { signal, input: blur && blur.frames, onData: c => chunks.push(c) })
        if (chunks.length) return Buffer.concat(chunks)
    }
    throw new Error('The preview image could not be read')
}
