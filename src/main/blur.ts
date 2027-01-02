import { type HeadTrack, pictureTime } from '../core/heads'
import { headsAt } from '../core/privacy'

/**
 * ffmpeg does the work with the pictures, it only gets a small mask for each of them. The strength depends on the size of the head: about six patches
 * of colour remain across it at most. There is one level for each channel of the mask, up to this part of the height of the picture.
 */
const LEVELS = [0.025, 0.075, 0.225, 1]
const PATCHES = 6
const MASK_HEIGHT = 360
/** the edge fades out around the head, not on it */
const FADE = 0.3

export interface Shape { width: number, height: number, fps: number, crop: boolean }

export interface Blur {
    /** of the mask, which is a second input */
    input: string[]
    /** puts the blur onto the pictures from `[in]` */
    graph: string
    frames(): Iterable<Buffer>
}

/** `shape`: the recording, `outHeight`: of the pictures that are written, `format`: what is done with them at the end. `at`: seconds in the file of the first picture */
export const createBlur = (blurs: HeadTrack[], { width, height, crop, ...source }: Shape, outHeight: number, at: number, fps: { num: number, den: number }, count: number, format = 'format=yuv420p'): Blur => {
    // the part of the recording that is used, like PREVIEW_CROP
    const w = crop ? Math.min(width, height * 16 / 9) : width, h = crop ? Math.min(height, width * 9 / 16) : height
    const H = Math.round(outHeight / 2) * 2, W = Math.round(outHeight * w / h / 2) * 2, mh = Math.min(MASK_HEIGHT, H), mw = Math.round(mh * w / h / 2) * 2
    const level = (size: number) => LEVELS.findIndex(l => size <= l || l === 1)
    const used = LEVELS.map((_, i) => i).filter(i => blurs.some(b => b.path.some((p, k) => {
        const next = b.path[k + 1] ?? p, sizes = [p[3], next[3]].map(s => level(s * height / h))
        return i >= Math.min(...sizes) && i <= Math.max(...sizes)
    })))

    const draw = (mask: Buffer, time: number) => {
        for (const head of headsAt(blurs, time)) {
            const x = ((head.x - 0.5) * width / w + 0.5) * mw, y = ((head.y - 0.5) * height / h + 0.5) * mh, size = head.size * height / h, d = Math.max(3, size * mh)
            const rx = d * 0.5, ry = d * 0.58, edge = 1 + FADE, channel = level(size)
            for (let v = Math.max(0, Math.floor(y - ry * edge)); v <= Math.min(mh - 1, y + ry * edge); v++) {
                for (let u = Math.max(0, Math.floor(x - rx * edge)); u <= Math.min(mw - 1, x + rx * edge); u++) {
                    const r = Math.hypot((u + 0.5 - x) / rx, (v + 0.5 - y) / ry), value = Math.round(255 * Math.min(1, Math.max(0, (edge - r) / FADE))), o = (v * mw + u) * 4 + channel
                    if (value > mask[o]) mask[o] = value
                }
            }
        }
    }
    const empty = Buffer.alloc(mw * mh * 4)
    const frames = function* () {
        for (let i = 0; i < count; i++) {
            // the filter fps takes the nearest picture
            const time = pictureTime(at + (i + 0.49) * fps.den / fps.num, source.fps, at)
            if (!headsAt(blurs, time).length) { yield empty; continue }
            const mask = Buffer.alloc(empty.length)
            draw(mask, time)
            yield mask
        }
    }

    const n = used.length, names = (prefix: string) => used.map(i => `[${prefix}${i}]`).join('')
    // Both are counted, so that the times of the recording cannot shift them. That loses the frame rate: without it ffmpeg would leave out pictures.
    const rate = `fps=${fps.num}/${fps.den}`, counted = `settb=${fps.den}/${fps.num},setpts=N`
    const below = (k: number) => k ? `o${used[k - 1]}` : 'base', after = (k: number) => k === n - 1 ? `,${rate},${format}[out]` : `[o${used[k]}]`
    const graph = [
        // the overlay loses the last picture of a recording: that one is doubled. The number of pictures to write is limited anyway
        `[in]tpad=stop=1:stop_mode=clone,${counted},split=${n + 1}[base]${names('v')}`,
        `[1:v]${counted},format=gbrap,extractplanes=${used.map(i => 'rgba'[i]).join('+')}${names('p')}`,
        ...used.flatMap((i, k) => {
            const cell = Math.max(2, LEVELS[i] * H / PATCHES), small = (v: number) => Math.max(2, Math.round(v / cell))
            return [
                `[v${i}]scale=${small(W)}:${small(H)}:flags=area,scale=${W}:${H}:flags=bicubic[s${i}]`, `[p${i}]scale=${W}:${H}:flags=bilinear,format=gray[m${i}]`,
                `[s${i}][m${i}]alphamerge[b${i}]`, `[${below(k)}][b${i}]overlay=format=yuv420${after(k)}`
            ]
        })
    ].join(';')
    return { input: ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${mw}x${mh}`, '-r', `${fps.num}/${fps.den}`, '-i', 'pipe:0'], graph, frames }
}
