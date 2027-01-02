import { spawn } from 'node:child_process'
import { pictureTime } from '../core/heads'

/** `from`, `to`: seconds in the file, `width`, `height`: of the pictures that are wanted, `fps`: of the recording */
export interface PicturesOf { ffmpeg: string, file: string, from: number, to: number, width: number, height: number, fps: number, hardware: boolean }

/** Pictures of a recording at a steady rate, with their real time. `image` is only valid until the next one is asked for. */
export const pictures = async function* ({ ffmpeg, file, from, to, width, height, fps, hardware }: PicturesOf, rate: number, format: 'bgr24' | 'gray'): AsyncGenerator<{ n: number, time: number, image: Buffer }> {
    const bytes = width * height * (format === 'gray' ? 1 : 3)
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', ...hardware ? ['-hwaccel', 'auto'] : [], '-ss', from.toFixed(6), '-i', file, '-t', (to - from).toFixed(4), '-map', '0:v:0',
        '-vf', `fps=${rate}:round=up:start_time=0,scale=${width}:${height}:flags=area,setsar=1`, '-pix_fmt', format, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let errors = '', complete = false
    p.stderr.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-1000) })
    const ended = new Promise<number | null>((resolve, reject) => { p.on('error', reject); p.on('close', resolve) })
    ended.catch(() => { /* reported below */ })
    const image = Buffer.allocUnsafe(bytes)
    let filled = 0, n = 0
    try {
        for await (const chunk of p.stdout as AsyncIterable<Buffer>) {
            for (let at = 0; at < chunk.length;) {
                const part = Math.min(bytes - filled, chunk.length - at)
                chunk.copy(image, filled, at, at + part)
                filled += part; at += part
                if (filled < bytes) continue
                filled = 0
                yield { n, time: pictureTime(from + n / rate, fps, from), image }
                n++
            }
        }
        complete = true
    }
    finally { if (!complete) p.kill('SIGKILL') }
    const code = await ended
    if (code !== 0) throw new Error(`ffmpeg: ${errors.trim() || 'exit code ' + code}`)
    if (!n) throw new Error('No picture could be read')
}
