/** Follows a box through a recording, in both directions. Used by the worker. */
import { type Followed, Follower, followPart, type Pyramid, pyramidOf } from '../core/follow'
import type { PathPoint } from '../core/heads'
import { pictures, type PicturesOf } from './pictures'

/** `from`, `to`: limits in seconds, `box`: like a point of a path, its time is the picture in which it was drawn */
export interface FollowTask extends PicturesOf { follow: true, box: PathPoint }

const HEIGHT = 1080, RATE = 30
/** seconds that are followed, and then checked, at once */
const PART = 1

interface Picture { time: number, picture: Pyramid[] }

export const followBox = async (task: FollowTask, onProgress: (at: number) => void): Promise<Followed> => {
    const { box: [at, x, y, size], from, to, fps } = task, height = HEIGHT, width = Math.round(task.width / task.height * height / 2) * 2, rate = Math.min(RATE, fps), frame = 1 / fps
    const read = async function* (from: number, to: number): AsyncGenerator<Picture> {
        let last = -1
        // begins a little before the picture, so that rounding does not skip it. The first one can come twice then
        for await (const { time, image } of pictures({ ...task, from: Math.max(0, from - frame / 4), to, width, height }, rate, 'gray')) {
            if (time > last) yield { time, picture: pyramidOf(new Uint8Array(image), width, height) }
            last = time
        }
    }
    /** `parts`: pictures in the order in which they are followed */
    const along = async (first: Pyramid[], parts: AsyncIterable<Picture[]>) => {
        const follower = new Follower(first, { x: x * width, y: y * height, size: size * height }), path: PathPoint[] = []
        let last = first
        for await (const part of parts) {
            const { spots, end } = followPart(follower, last, part.map(p => p.picture))
            path.push(...spots.map((s, i): PathPoint => [part[i].time, s.x / width, s.y / height, s.size / height]))
            onProgress(part.at(-1)!.time)
            if (end) return { path, lost: end === 'lost' }
            last = part.at(-1)!.picture
        }
        return { path, lost: false }
    }

    const forward = read(at, Math.max(to, at + 1.5 / rate)), first = (await forward.next()).value as Picture
    onProgress(first.time)
    const after = await along(first.picture, (async function* () {
        let part: Picture[] = []
        for await (const p of forward) {
            if (p.time > to) break
            part.push(p)
            if (part.length >= PART * rate) { yield part; part = [] }
        }
        if (part.length) yield part
    })())
    await forward.return(undefined)
    const before = await along(first.picture, (async function* () {
        for (let end = first.time; end - from > frame / 2;) {
            const start = Math.max(from, end - PART), part: Picture[] = []
            for await (const p of read(start, end)) if (p.time < end - frame / 2) part.push(p)
            if (part.length) yield part.toReversed()
            end = start
        }
    })())
    return { before: before.path, after: after.path, lostBefore: before.lost, lostAfter: after.lost }
}
