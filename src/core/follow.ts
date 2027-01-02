/**
 * Follows a box that the user has drawn, by comparing the pictures. It knows nothing about faces, so it also works for a number plate
 * and without the add-on. The method is a correlation filter: it learns what distinguishes the box and what is around it (shoulders, the
 * back of a car) from its surroundings, and is corrected a little with every picture.
 */

import type { PathPoint } from './heads'

/** Pictures in shades of grey, each half as large as the one before */
export interface Pyramid { width: number, height: number, data: Uint8Array }
export const pyramidOf = (data: Uint8Array, width: number, height: number): Pyramid[] => {
    const res = [{ width, height, data }]
    for (let last = res[0]; last.width > 64 && last.height > 64 && res.length < 6; last = res.at(-1)!) {
        const w = last.width >> 1, h = last.height >> 1, half = new Uint8Array(w * h), { data: d, width: lw } = last
        for (let y = 0; y < h; y++) for (let x = 0, i = 2 * y * lw, o = y * w; x < w; x++, i += 2, o++) half[o] = (d[i] + d[i + 1] + d[i + lw] + d[i + lw + 1] + 2) >> 2
        res.push({ width: w, height: h, data: half })
    }
    return res
}

/** centre and size (width) in pixels */
export interface Spot { x: number, y: number, size: number }

/** the middle of the box is still in the picture */
export const isInside = ({ x, y }: Spot, width: number, height: number) => x > 0 && y > 0 && x < width && y < height

/** the surroundings are compared as a grid with this number of cells in each direction, a power of 2 */
const N = 64
/** how much of the surroundings, in sizes of the box. For something small at least this number of pixels: it moves further in relation to its size */
const AROUND = 3, SMALLEST = 110
const DIRECTIONS = 6, CHANNELS = DIRECTIONS + 1
/** what is seen in a new picture counts this much */
const LEARN = 0.03
const SCALES = [1, 0.96, 1.04]
/** another size has to be clearly better, otherwise the box trembles */
const SAME_SIZE = 1.01
/** how much the best place has to stand out */
const CERTAIN = 6
/** and how similar it has to be, compared with the pictures before: something that vanishes leaves a place that stands out as well */
const SIMILAR = 0.3
/** pictures in a row that may be blurred or covered */
const PATIENCE = 5

const COS = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = Float32Array.from({ length: N / 2 }, (_, i) => Math.sin(2 * Math.PI * i / N))
const BITS = Math.log2(N), REVERSED = Array.from({ length: N }, (_, i) => {
    let r = 0
    for (let b = 0; b < BITS; b++) if (i >> b & 1) r |= 1 << (BITS - 1 - b)
    return r
})

/** Fourier transform of one row or column, in place */
const line = (re: Float32Array, im: Float32Array, start: number, step: number, sign: number) => {
    for (let i = 0; i < N; i++) {
        const j = REVERSED[i]
        if (j <= i) continue
        const a = start + i * step, b = start + j * step, r = re[a], m = im[a]
        re[a] = re[b]; im[a] = im[b]; re[b] = r; im[b] = m
    }
    for (let size = 2; size <= N; size *= 2) {
        const half = size / 2, turn = N / size
        for (let k = 0; k < half; k++) {
            const c = COS[k * turn], s = sign * SIN[k * turn]
            for (let i = k; i < N; i += size) {
                const a = start + i * step, b = a + half * step, r = re[b] * c - im[b] * s, m = re[b] * s + im[b] * c
                re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m
            }
        }
    }
}
const transform = (re: Float32Array, im: Float32Array, sign: -1 | 1) => {
    for (let y = 0; y < N; y++) line(re, im, y * N, 1, sign)
    for (let x = 0; x < N; x++) line(re, im, x, N, sign)
}
interface Waves { re: Float32Array, im: Float32Array }

/** nothing at the edges: the transform continues the grid on the other side */
const WINDOW = Float32Array.from({ length: N * N }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * (i % N + 0.5) / N)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (Math.floor(i / N) + 0.5) / N)))
/** what is learned: the box, and only a little of what is around it. Otherwise it stays with the background when they separate */
const FOCUS = 0.4
const focusOf = (size: number, cell: number) => {
    const spread = FOCUS * size / cell
    return Float32Array.from({ length: N * N }, (_, i) => WINDOW[i] * Math.exp(-((i % N + 0.5 - N / 2) ** 2 + (Math.floor(i / N) + 0.5 - N / 2) ** 2) / (2 * spread ** 2)))
}
/** what the filter should answer: only the middle */
const WANTED = (() => {
    const near = (i: number) => Math.min(i, N - i) ** 2, re = Float32Array.from({ length: N * N }, (_, i) => Math.exp(-(near(i % N) + near(Math.floor(i / N))) / (2 * 2 ** 2))), im = new Float32Array(N * N)
    transform(re, im, -1)
    return re
})()

const cellOf = (size: number) => Math.max(size * AROUND, SMALLEST) / N

/** brightness, and how strong the edges are in each direction */
const look = (picture: Pyramid[], x: number, y: number, cell: number, window = WINDOW): Waves[] => {
    const level = Math.min(picture.length - 1, Math.max(0, Math.round(Math.log2(cell)))), f = 1 / 2 ** level, { width, height, data } = picture[level], W = N + 2, grey = new Float32Array(W * W)
    for (let v = 0, o = 0; v < W; v++) {
        const py = Math.min(height - 1.001, Math.max(0, (y + (v - W / 2 + 0.5) * cell) * f - 0.5)), y0 = Math.floor(py), fy = py - y0
        for (let u = 0; u < W; u++, o++) {
            const px = Math.min(width - 1.001, Math.max(0, (x + (u - W / 2 + 0.5) * cell) * f - 0.5)), x0 = Math.floor(px), fx = px - x0, i = y0 * width + x0
            grey[o] = (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + width] * (1 - fx) + data[i + width + 1] * fx) * fy
        }
    }
    const res = Array.from({ length: CHANNELS }, () => ({ re: new Float32Array(N * N), im: new Float32Array(N * N) })), energy = new Float32Array(N * N)
    let mean = 0, power = 0, strength = 0
    for (const g of grey) mean += g / grey.length
    for (const g of grey) power += (g - mean) ** 2 / grey.length
    const scale = 0.25 / Math.sqrt(power + 25)
    for (let v = 0, o = 0; v < N; v++) for (let u = 0; u < N; u++, o++) {
        const i = (v + 1) * W + u + 1, dx = grey[i + 1] - grey[i - 1], dy = grey[i + W] - grey[i - W]
        energy[o] = Math.hypot(dx, dy)
        strength += energy[o] / (N * N)
        const direction = (Math.atan2(dy, dx) / Math.PI + 1) % 1 * DIRECTIONS, d = Math.floor(direction) % DIRECTIONS, part = direction - Math.floor(direction)
        res[0].re[o] = (grey[i] - mean) * scale * window[o]
        res[d + 1].re[o] = 1 - part; res[(d + 1) % DIRECTIONS + 1].re[o] = part
    }
    for (let o = 0; o < N * N; o++) {
        // strong edges must not outshine everything else
        const e = energy[o] / (energy[o] + strength + 2) * window[o]
        for (let k = 1; k < CHANNELS; k++) res[k].re[o] *= e
    }
    for (const { re, im } of res) transform(re, im, -1)
    return res
}

export class Follower {
    private readonly above: Waves[]
    private readonly below = new Float32Array(N * N)
    private missed = 0
    private usual = 1
    private speed = { x: 0, y: 0 }

    constructor(picture: Pyramid[], public spot: Spot) {
        this.above = Array.from({ length: CHANNELS }, () => ({ re: new Float32Array(N * N), im: new Float32Array(N * N) }))
        this.learn(picture, 1)
    }

    private learn(picture: Pyramid[], rate: number) {
        const cell = cellOf(this.spot.size), seen = look(picture, this.spot.x, this.spot.y, cell, focusOf(this.spot.size, cell)), power = new Float32Array(N * N)
        seen.forEach(({ re, im }, k) => {
            const a = this.above[k]
            for (let i = 0; i < N * N; i++) {
                a.re[i] += rate * (WANTED[i] * re[i] - a.re[i]); a.im[i] += rate * (-WANTED[i] * im[i] - a.im[i])
                power[i] += re[i] * re[i] + im[i] * im[i]
            }
        })
        for (let i = 0; i < N * N; i++) this.below[i] += rate * (power[i] - this.below[i])
    }

    /** where the filter answers strongest, `sure`: how much that stands out */
    private find(picture: Pyramid[], x: number, y: number, cell: number) {
        const seen = look(picture, x, y, cell), re = new Float32Array(N * N), im = new Float32Array(N * N)
        seen.forEach((s, k) => {
            const a = this.above[k]
            for (let i = 0; i < N * N; i++) { re[i] += a.re[i] * s.re[i] - a.im[i] * s.im[i]; im[i] += a.re[i] * s.im[i] + a.im[i] * s.re[i] }
        })
        for (let i = 0; i < N * N; i++) { const f = 1 / (this.below[i] + 0.01 * N) / (N * N); re[i] *= f; im[i] *= f }
        transform(re, im, 1)
        let best = 0
        for (let i = 1; i < N * N; i++) if (re[i] > re[best]) best = i
        const u = best % N, v = Math.floor(best / N), at = (a: number, b: number) => re[(b + N) % N * N + (a + N) % N], top = re[best]
        let sum = 0, square = 0, n = 0
        for (let i = 0; i < N * N; i++) {
            const du = Math.abs(i % N - u), dv = Math.abs(Math.floor(i / N) - v)
            if (Math.min(du, N - du) < 6 && Math.min(dv, N - dv) < 6) continue
            sum += re[i]; square += re[i] ** 2; n++
        }
        const between = (a: number, b: number) => a + b >= 2 * top ? 0 : (a - b) / (2 * (a + b - 2 * top)), signed = (i: number) => i > N / 2 ? i - N : i
        return { top, sure: (top - sum / n) / Math.sqrt(square / n - (sum / n) ** 2 + 1e-9), x: x + (signed(u) + between(at(u - 1, v), at(u + 1, v))) * cell, y: y + (signed(v) + between(at(u, v - 1), at(u, v + 1))) * cell }
    }

    /** the place in the next picture, undefined: lost */
    next(picture: Pyramid[]): Spot | undefined {
        const { spot, speed } = this, cell = cellOf(spot.size)
        // far from the middle it is hardly seen: once more around the place that was found
        const rough = this.find(picture, spot.x + speed.x, spot.y + speed.y, cell)
        const tries = SCALES.map(s => { const f = this.find(picture, rough.x, rough.y, cell * s); return { ...f, s, top: s === 1 ? f.top * SAME_SIZE : f.top } })
        const found = tries.reduce((a, b) => b.top > a.top ? b : a, tries[0])
        if (found.sure < CERTAIN || found.top < SIMILAR * this.usual) {
            if (++this.missed > PATIENCE) return undefined
            this.spot = { ...spot, x: spot.x + speed.x, y: spot.y + speed.y }
            return this.spot
        }
        this.missed = 0
        this.usual += 0.1 * (found.top - this.usual)
        const size = spot.size * (1 + (found.s - 1) * 0.6)
        this.speed = { x: 0.5 * (found.x - spot.x), y: 0.5 * (found.y - spot.y) }
        this.spot = { x: found.x, y: found.y, size }
        this.learn(picture, LEARN)
        return this.spot
    }

    /** pictures since it was seen for the last time, without the one in which it was lost */
    get unsure() { return Math.min(this.missed, PATIENCE) }
}

/** the way back may end this far from where it began, in sizes of the box */
const SAME_PLACE = 0.25

/**
 * Follows the box through the next pictures. `last`: the picture in which it was seen before. A filter that has slipped onto the background is
 * sure of itself as well, so the result is followed back: only what leads to the beginning again is true.
 */
export const followPart = (follower: Follower, last: Pyramid[], pictures: Pyramid[][]): { spots: Spot[], end?: 'lost' | 'edge' } => {
    const start = follower.spot, { width, height } = last[0], spots: Spot[] = []
    let end: 'lost' | 'edge' | undefined
    for (const picture of pictures) {
        const spot = follower.next(picture)
        if (!spot) { end = 'lost'; break }
        spots.push(spot)
        if (!isInside(spot, width, height)) { end = 'edge'; break }
    }
    // the last ones may be a guess, also some of the part before
    const seen = Math.max(0, spots.length - follower.unsure)
    if (end === 'lost') spots.length = seen
    const isTrue = (n: number) => {
        const back = new Follower(pictures[n - 1], spots[n - 1])
        for (const picture of [last, ...pictures.slice(0, n - 1)].reverse()) if (!back.next(picture)) return false
        return Math.hypot(back.spot.x - start.x, back.spot.y - start.y) < SAME_PLACE * start.size
    }
    if (!seen || isTrue(seen)) return { spots, end }
    let good = 0, bad = seen
    while (bad - good > 1) { const middle = (good + bad) >> 1; if (isTrue(middle)) good = middle; else bad = middle }
    return { spots: spots.slice(0, good), end: 'lost' }
}

/** Each path begins beside the box and leads away from it. `lost`: it could not be followed up to the limit or the edge of the picture */
export interface Followed { before: PathPoint[], after: PathPoint[], lostBefore: boolean, lostAfter: boolean }

/** the blur stays for this time (s) where something is not followed any further, like for the faces that are found */
const LINGER = 0.3
const round = ([at, ...v]: PathPoint): PathPoint => [Number(at.toFixed(3)), ...v.map(x => Number(x.toFixed(4)))] as PathPoint

/** The whole path. `limits`: of what was followed, seconds */
export const pathOf = (box: PathPoint, { before, after }: Pick<Followed, 'before' | 'after'>, limits: { from: number, to: number }): PathPoint[] => {
    const path = [...before.toReversed(), box, ...after]
    /** where it would be, if it goes on as in the last moments */
    const beyond = (end: PathPoint, inner: PathPoint, at: number): PathPoint => {
        const f = inner[0] === end[0] ? 0 : (at - end[0]) / (end[0] - inner[0])
        return [at, end[1] + (end[1] - inner[1]) * f, end[2] + (end[2] - inner[2]) * f, end[3] * 1.15]
    }
    const first = path[0], last = path.at(-1)!, start = Math.max(limits.from, first[0] - LINGER), end = Math.min(limits.to, last[0] + LINGER)
    return [...start < first[0] ? [beyond(first, path[Math.min(3, path.length - 1)], start)] : [], ...path, ...end > last[0] ? [beyond(last, path[Math.max(0, path.length - 4)], end)] : []].map(round)
}
