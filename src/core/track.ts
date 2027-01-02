import { LocalPlane } from './geo'
import type { Correction, Interval, NewCorrection, RoadPart, TrackPoint, TrackSettings } from './types'

/** longest time without GPS point that is bridged by the filter, longer gaps become a straight line */
const MAX_BRIDGE = 30
/** white noise acceleration of a cyclist, (m/s²)²·s */
const ACCELERATION = 0.8
/** innovations beyond this many standard deviations are GPS errors ... */
const OUTLIER_SIGMA = 8
/** ... unless they persist for this many points */
const MAX_OUTLIERS = 2
/** the bike stands if it gets less than this many metres away within the window (seconds): the position only drifts */
const STANDSTILL = 9
const STANDSTILL_WINDOW = 20
/** resolution of the elevation profile, metres */
export const BIN = 5

export interface TerrainSample { t: number, ele: number }

/** Cleaned recording, sampled once per second */
export interface RideTrack {
    t0: number
    t1: number
    lat: Float64Array
    lng: Float64Array
    ele: Float64Array
    /** metres since t0, never decreasing */
    dist: Float64Array
    /** m/s */
    speed: Float64Array
    /** elevation every `BIN` metres of `dist` */
    profile: Float64Array
    /** times without GPS data */
    gaps: Interval[]
    stats: { rawDistance: number, distance: number, rawAscent: number, ascent: number, outliers: number, hasElevation: boolean }
}

/**
 * Finds positions that do not fit to the points around them. Every pair of neighbours predicts the position in between:
 * in a sharp turn at least the closest pairs are right, next to a single wrong point at least one of three pairs is.
 */
const findOutliers = (ts: number[], xs: number[], ys: number[]): Set<number> => {
    const res = new Set<number>()
    const middle = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1]
    for (let i = 1; i < ts.length - 1; i++) {
        const errors: number[] = [], steps: number[] = []
        for (let k = 1; k <= 3 && i - k >= 0 && i + k < ts.length; k++) {
            const a = i - k, b = i + k
            if (ts[b] - ts[a] > MAX_BRIDGE) break
            const u = (ts[i] - ts[a]) / (ts[b] - ts[a])
            errors.push(Math.hypot(xs[i] - xs[a] - (xs[b] - xs[a]) * u, ys[i] - ys[a] - (ys[b] - ys[a]) * u))
            steps.push(Math.hypot(xs[b] - xs[a], ys[b] - ys[a]) / (2 * k))
        }
        if (errors.length && middle(errors) > 15 + middle(steps) * 0.7) res.add(i)
    }
    return res
}

/** Constant velocity Kalman filter with backward (RTS) smoothing for x and y, which share the covariance. */
const smoothRun = (ts: number[], xs: number[], ys: number[], sigma: number) => {
    const n = ts.length
    const r = sigma * sigma
    // state x, vx, y, vy and covariance p00, p01, p11, filtered (f) and predicted (p)
    const f = Array.from({ length: n }, () => new Float64Array(7))
    const p = Array.from({ length: n }, () => new Float64Array(7))
    let outliers = 0, inRow = 0

    f[0].set([xs[0], 0, ys[0], 0, r, 0, 100])
    p[0].set(f[0])
    for (let i = 1; i < n; i++) {
        const dt = ts[i] - ts[i - 1]
        const [x, vx, y, vy, a, b, c] = f[i - 1]
        const px = x + vx * dt, py = y + vy * dt
        let p00 = a + 2 * dt * b + dt * dt * c + ACCELERATION * dt ** 3 / 3
        let p01 = b + dt * c + ACCELERATION * dt * dt / 2
        let p11 = c + ACCELERATION * dt
        const ix = xs[i] - px, iy = ys[i] - py

        if (ix * ix + iy * iy > OUTLIER_SIGMA ** 2 * (p00 + r)) {
            inRow++
            if (inRow <= MAX_OUTLIERS) {
                outliers++
                p[i].set([px, vx, py, vy, p00, p01, p11])
                f[i].set(p[i])
                continue
            }
            // the "error" persists: the filter was wrong, start over from here
            p00 += ix * ix + iy * iy; p11 += 100
        }
        inRow = 0
        p[i].set([px, vx, py, vy, p00, p01, p11])
        const s = p00 + r, k0 = p00 / s, k1 = p01 / s
        f[i].set([px + k0 * ix, vx + k1 * ix, py + k0 * iy, vy + k1 * iy, (1 - k0) * p00, (1 - k0) * p01, p11 - k1 * p01])
    }

    const s = f.map(v => v.slice())
    for (let i = n - 2; i >= 0; i--) {
        const dt = ts[i + 1] - ts[i]
        const [, , , , a, b, c] = f[i]
        const [px, pvx, py, pvy, q00, q01, q11] = p[i + 1]
        // gain = P F' (P_pred)^-1
        const det = q00 * q11 - q01 * q01
        const m00 = a + dt * b, m01 = b, m10 = b + dt * c, m11 = c
        const g00 = (m00 * q11 - m01 * q01) / det, g01 = (m01 * q00 - m00 * q01) / det
        const g10 = (m10 * q11 - m11 * q01) / det, g11 = (m11 * q00 - m10 * q01) / det
        const dx = s[i + 1][0] - px, dvx = s[i + 1][1] - pvx, dy = s[i + 1][2] - py, dvy = s[i + 1][3] - pvy
        s[i][0] = f[i][0] + g00 * dx + g01 * dvx
        s[i][1] = f[i][1] + g10 * dx + g11 * dvx
        s[i][2] = f[i][2] + g00 * dy + g01 * dvy
        s[i][3] = f[i][3] + g10 * dy + g11 * dvy
    }
    return { states: s, outliers }
}

/** cubic interpolation from positions and velocities */
const hermite = (p0: number, v0: number, p1: number, v1: number, dt: number, u: number) => {
    const u2 = u * u, u3 = u2 * u
    return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * dt * v0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * dt * v1
}

/** Locally linear, gaussian weighted regression over equidistant bins: keeps gradients, also at both ends */
const smoothBins = (values: Float64Array, weights: Float64Array, sigma: number): Float64Array => {
    const n = values.length, half = Math.ceil(3 * sigma / BIN)
    const kernel = Array.from({ length: half + 1 }, (_, k) => Math.exp(-0.5 * (k * BIN / sigma) ** 2))
    return values.map((value, i) => {
        let s0 = 0, s1 = 0, s2 = 0, v0 = 0, v1 = 0
        for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) {
            const d = k - i, w = weights[k] * kernel[Math.abs(d)]
            s0 += w; s1 += w * d; s2 += w * d * d; v0 += w * values[k]; v1 += w * d * values[k]
        }
        const det = s0 * s2 - s1 * s1
        return det > 1e-9 * s0 * s2 ? (s2 * v0 - s1 * v1) / det : value
    })
}

/** removes single elevation values which are far away from their neighbours */
const removeEleSpikes = (points: TrackPoint[]): TerrainSample[] => {
    const list = points.filter(p => p.ele !== undefined) as (TrackPoint & { ele: number })[]
    return list.filter((p, i) => {
        const near = list.slice(Math.max(0, i - 7), i + 8).map(q => q.ele).sort((a, b) => a - b)
        const median = near[near.length >> 1]
        const spread = near.map(e => Math.abs(e - median)).sort((a, b) => a - b)[near.length >> 1]
        return Math.abs(p.ele - median) <= Math.max(5, 4 * spread)
    })
}

const ascentOf = (values: ArrayLike<number>) => {
    let sum = 0
    for (let i = 1; i < values.length; i++) sum += Math.max(0, values[i] - values[i - 1])
    return sum
}

const lookup = (values: Float64Array, pos: number) => {
    const i = Math.min(values.length - 2, Math.max(0, Math.floor(pos)))
    const u = Math.min(1, Math.max(0, pos - i))
    return values.length < 2 ? values[0] : values[i] + (values[i + 1] - values[i]) * u
}

/** `known`: whether the bike stands (2) or not (1), 0 where that has to be found out */
const accumulate = (x: Float64Array, y: Float64Array, known?: Uint8Array) => {
    const dist = new Float64Array(x.length), speed = new Float64Array(x.length)
    const moved = (a: number, b: number) => Math.hypot(x[b] - x[a], y[b] - y[a])
    const standing = new Uint8Array(x.length)
    for (let i = 0; i + STANDSTILL_WINDOW < x.length; i++) {
        const mid = i + STANDSTILL_WINDOW / 2, end = i + STANDSTILL_WINDOW
        if (moved(i, end) < STANDSTILL && moved(i, mid) < STANDSTILL && moved(mid, end) < STANDSTILL) standing.fill(1, i + 1, end + 1)
    }
    known?.forEach((k, i) => { if (k) standing[i] = k - 1 })
    for (let i = 1; i < x.length; i++) dist[i] = dist[i - 1] + (standing[i] ? 0 : moved(i - 1, i))
    for (let i = 0; i < x.length; i++) {
        const a = Math.max(0, i - 1), b = Math.min(x.length - 1, i + 1)
        speed[i] = b > a ? (dist[b] - dist[a]) / (b - a) : 0
    }
    return { dist, speed, standing }
}

/** metres between two values of the shift along the road, and how much it resists to change */
const SHIFT_STEP = 60, SHIFT_STIFFNESS = 10
/** metres: the picture of the video has to fit to the place on the map. Where the way on the road is that much longer or shorter than the ride, or the rider would get that far ahead or behind, the GPS is kept. */
const DETOUR = 20, OUT_OF_SYNC = 10
/** seconds: shorter parts between two places without a road are not worth it */
const MIN_ON_ROAD = 20
/** metres: a place that does not fit better than this has less influence */
const SHIFT_ERROR = 8

/**
 * Metres that the ride is ahead of what the recorded speed says, as a function of the distance: it does not change while the bike stands.
 * It follows the road, but only slowly, because Incyclist takes the speed of the video from the distances between the points.
 */
const shiftAlong = (at: [dist: number, shift: number][], length: number) => {
    const m = Math.floor(length / SHIFT_STEP) + 2, weights = at.map(() => 1)
    let nodes = new Float64Array(m)
    for (let round = 0; round < 8; round++) {
        const diagonal = new Float64Array(m).fill(1e-9), beside = new Float64Array(m), right = new Float64Array(m)
        for (let k = 0; k < m - 1; k++) { diagonal[k] += SHIFT_STIFFNESS; diagonal[k + 1] += SHIFT_STIFFNESS; beside[k] -= SHIFT_STIFFNESS }
        at.forEach(([d, shift], j) => {
            const k = Math.floor(d / SHIFT_STEP), u = d / SHIFT_STEP - k, w = weights[j]
            diagonal[k] += w * (1 - u) ** 2; diagonal[k + 1] += w * u * u; beside[k] += w * u * (1 - u)
            right[k] += w * (1 - u) * shift; right[k + 1] += w * u * shift
        })
        for (let k = 1; k < m; k++) { const f = beside[k - 1] / diagonal[k - 1]; diagonal[k] -= f * beside[k - 1]; right[k] -= f * right[k - 1] }
        nodes = new Float64Array(m)
        for (let k = m - 1; k >= 0; k--) nodes[k] = (right[k] - (k < m - 1 ? beside[k] * nodes[k + 1] : 0)) / diagonal[k]
        at.forEach(([d, shift], j) => { weights[j] = 1 / Math.max(1, Math.abs(lookup(nodes, d / SHIFT_STEP) - shift) / SHIFT_ERROR) })
    }
    // no bends at the nodes
    return (d: number) => [-0.4, -0.2, 0, 0.2, 0.4].reduce((sum, u) => sum + lookup(nodes, d / SHIFT_STEP + u), 0) / 5
}

/** the pieces of a part that are left between the ranges */
const withoutRanges = (part: RoadPart, ranges: Interval[]): RoadPart[] => {
    const res: RoadPart['at'][] = [[]]
    for (const place of part.at) {
        if (!ranges.some(r => place[0] >= r.t0 && place[0] <= r.t1)) res.at(-1)!.push(place)
        else if (res.at(-1)!.length) res.push([])
    }
    return res.filter(at => at.length > 1).map(at => ({ ...part, at }))
}

/** seconds: from the GPS to the road at the ends of a part, more if it is more than some metres away */
const ROAD_FADE = 10, FADE_PER_METRE = 1.5

/** Metres since the start, with the last ones before a stop and the first ones behind it, which do not count as riding: they belong to the way on the road as well */
const distanceWithStops = (x: Float64Array, y: Float64Array) => {
    const { standing } = accumulate(x, y), dist = new Float64Array(x.length)
    let i = 1
    while (i < x.length) {
        if (!standing[i]) {
            dist[i] = dist[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1])
            i++
            continue
        }
        const from = i - 1
        let to = i
        while (to < x.length - 1 && standing[to + 1]) to++
        const dx = x[to] - x[from], dy = y[to] - y[from], length = Math.hypot(dx, dy)
        // only forwards: everything else is the drift of the position
        for (; i <= to; i++) dist[i] = Math.max(dist[i - 1], dist[from] + (length ? Math.min(length, ((x[i] - x[from]) * dx + (y[i] - y[from]) * dy) / length) : 0))
    }
    return { dist, standing }
}

/** seconds: during a longer break the position drifts away and comes back, metres: it is still the same break */
const LONG_BREAK = 60, SAME_BREAK = 25

const findBreaks = (standing: Uint8Array, dist: Float64Array) => {
    const res: [from: number, to: number][] = []
    standing.forEach((s, i) => {
        if (!s) return
        const last = res.at(-1)
        if (last && dist[i] - dist[last[1]] < SAME_BREAK) last[1] = i
        else res.push([i, i])
    })
    return res.filter(([from, to]) => to - from >= LONG_BREAK)
}

/** the line of a road, `along`: metres since its start */
interface RoadLine { x: number[], y: number[], along: number[] }

const roadLine = (line: RoadPart['line'], plane: LocalPlane): RoadLine => {
    const x = line.map(p => plane.x(p[1])), y = line.map(p => plane.y(p[0])), along = [0]
    for (let i = 1; i < x.length; i++) along.push(along[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]))
    return { x, y, along }
}

/** Metres on the road for every second. `at`: known ones, `breaks`: the rides before and after a long break do not influence each other */
const metresOnRoad = (dist: Float64Array, at: [i: number, s: number][], breaks: [from: number, to: number][]) => {
    const n = dist.length, res = new Float64Array(n)
    let from = 0, shift = (_: number) => 0
    for (const [stop, go] of [...breaks, [n - 1, n - 1]]) {
        const zero = dist[from], places = at.filter(([i]) => i >= from && i <= stop).map(([i, s]): [number, number] => [dist[i] - zero, s - dist[i]])
        if (places.length) { const own = shiftAlong(places, dist[stop] - zero); shift = d => own(d - zero) }
        for (let i = from; i <= stop; i++) res[i] = Math.max(i > from ? res[i - 1] : -Infinity, dist[i] + shift(dist[i]))
        from = go
    }
    for (const [stop, go] of breaks) for (let i = stop + 1; i < go; i++) res[i] = res[stop] + (res[go] - res[stop]) * (i - stop) / (go - stop)
    return res
}

/** the places on the road that are so many metres behind its start */
const placesOnRoad = ({ x, y, along }: RoadLine, metres: Float64Array) => {
    const rx = new Float64Array(metres.length), ry = new Float64Array(metres.length)
    let k = 0
    for (const [i, s] of metres.entries()) {
        while (k < along.length - 2 && along[k + 1] < s) k++
        while (k > 0 && along[k] > s) k--
        const u = (s - along[k]) / Math.max(0.01, along[k + 1] - along[k])
        rx[i] = x[k] + (x[k + 1] - x[k]) * u
        ry[i] = y[k] + (y[k + 1] - y[k]) * u
    }
    return { rx, ry }
}

/** when the rider would be ahead or behind, in the direction of the road. `x`, `y`: the ride, its first second is `t0` */
const outOfSync = (x: Float64Array, y: Float64Array, rx: Float64Array, ry: Float64Array, t0: number): Interval[] => {
    const n = rx.length, wrong: Interval[] = []
    for (let i = 0; i < n; i++) {
        const before = Math.max(0, i - 2), after = Math.min(n - 1, i + 2)
        const dx = rx[after] - rx[before], dy = ry[after] - ry[before], length = Math.hypot(dx, dy)
        if (length < 1 || Math.abs((rx[i] - x[i]) * dx + (ry[i] - y[i]) * dy) / length <= OUT_OF_SYNC) continue
        const t = t0 + i, last = wrong.at(-1)
        if (last && t - last.t1 < 10) last.t1 = t + 2
        else wrong.push({ t0: t - 2, t1: t + 2 })
    }
    return wrong
}

/** Moves a part onto the road. `known` gets the times of standing as they were before, because on the road they cannot be recognised as well. If the rider would get ahead or behind somewhere nothing is moved, and the result tells when */
const placeOnRoad = (x: Float64Array, y: Float64Array, t0: number, part: RoadPart, plane: LocalPlane, known: Uint8Array) => {
    const a = Math.max(0, Math.round(part.at[0][0] - t0)), b = Math.min(x.length - 1, Math.round(part.at.at(-1)![0] - t0)), n = b - a + 1
    if (n < 3 || part.line.length < 2) return []
    // views: what is written to them changes the ride
    const px = x.subarray(a, b + 1), py = y.subarray(a, b + 1)
    const { dist, standing } = distanceWithStops(px, py), breaks = findBreaks(standing, dist)
    for (const [from, to] of breaks) standing.fill(1, from, to + 1)
    const at = part.at.map(([t, s]): [i: number, s: number] => [Math.min(n - 1, Math.max(0, Math.round(t - t0) - a)), s])
    const { rx, ry } = placesOnRoad(roadLine(part.line, plane), metresOnRoad(dist, at, breaks))
    const wrong = outOfSync(px, py, rx, ry, t0 + a)
    if (wrong.length) return wrong
    standing.forEach((s, i) => { known[a + i] = s + 1 })
    const fade = (i: number) => Math.min(n / 2, Math.max(ROAD_FADE, FADE_PER_METRE * Math.hypot(rx[i] - px[i], ry[i] - py[i])))
    // nothing to come from at the ends of the ride
    const start = a === 0 ? 0 : fade(0), end = b === x.length - 1 ? 0 : fade(n - 1)
    for (let i = 0; i < n; i++) {
        const w = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, start ? i / start : 1, end ? (n - 1 - i) / end : 1))
        px[i] += (rx[i] - px[i]) * w
        py[i] += (ry[i] - py[i]) * w
    }
    return []
}

/** the road between the places where it is longer or shorter than the ride: a way around that nobody has ridden */
const withoutDetours = (x: Float64Array, y: Float64Array, t0: number, part: RoadPart): RoadPart[] => {
    const { dist } = distanceWithStops(x, y), index = (t: number) => Math.min(x.length - 1, Math.max(0, Math.round(t - t0))), res: RoadPart['at'][] = [[]]
    part.at.forEach((place, i) => {
        const before = part.at[i - 1]
        if (before && Math.abs(place[1] - before[1] - dist[index(place[0])] + dist[index(before[0])]) > DETOUR) res.push([])
        res.at(-1)!.push(place)
    })
    return res.filter(worthwhile).map(at => ({ ...part, at }))
}
const worthwhile = (at: RoadPart['at']) => at.length > 1 && at.at(-1)![0] - at[0][0] >= MIN_ON_ROAD

/** Moves the ride onto the road where it stays in sync with the video, everywhere else the GPS is kept */
const followRoad = (x: Float64Array, y: Float64Array, t0: number, part: RoadPart, plane: LocalPlane, known: Uint8Array) => {
    const open = withoutDetours(x, y, t0, part)
    for (let p = open.pop(); p; p = open.pop()) {
        const wrong = placeOnRoad(x, y, t0, p, plane, known)
        if (wrong.length) open.push(...withoutRanges(p, wrong).filter(({ at }) => worthwhile(at) && at.length < p!.at.length))
    }
}

/** a straight line from `a` to `b`, with the speed as it was */
const straighten = (x: Float64Array, y: Float64Array, a: number, b: number) => {
    const { dist } = accumulate(x.slice(a, b + 1), y.slice(a, b + 1))
    const total = dist[b - a]
    const [xa, ya, xb, yb] = [x[a], y[a], x[b], y[b]]
    for (let i = a + 1; i < b; i++) {
        const u = total > 0 ? dist[i - a] / total : (i - a) / (b - a)
        x[i] = xa + (xb - xa) * u
        y[i] = ya + (yb - ya) * u
    }
}

/** the same way from `a` to `b`, with a speed that changes evenly */
const evenSpeed = (x: Float64Array, y: Float64Array, a: number, b: number) => {
    const px = x.slice(a, b + 1), py = y.slice(a, b + 1), n = b - a
    const { dist } = accumulate(px, py)
    const near = accumulate(x.slice(Math.max(0, a - 3), b + 4), y.slice(Math.max(0, a - 3), b + 4)).speed
    const v0 = Math.max(0.5, near[Math.min(3, a)]), v1 = Math.max(0.5, near[Math.min(3, a) + n])
    const mean = (v0 + v1) / 2, missing = dist[n] - n * mean
    // must not become so slow in the middle that the bike stands
    const gentle = Math.min(v0, v1) + missing / n * Math.PI / 2 > 1.5
    let k = 0
    for (let i = 1; i < n; i++) {
        const u = i / n
        const even = v0 * u + (v1 - v0) * u * u / 2
        // the range keeps its length: what is missing or too much is added in the middle, without a jump at the ends
        const s = gentle ? n * even + missing * (1 - Math.cos(Math.PI * u)) / 2 : dist[n] * even / mean
        while (k < n - 1 && dist[k + 1] <= s) k++
        const w = dist[k + 1] > dist[k] ? (s - dist[k]) / (dist[k + 1] - dist[k]) : 0
        x[a + i] = px[k] + (px[k + 1] - px[k]) * w
        y[a + i] = py[k] + (py[k + 1] - py[k]) * w
    }
}

/** moves one place, and everything around it a little less. `t`: of that place, in seconds since the start */
const movePlace = (x: Float64Array, y: Float64Array, t: number, { radius, east, north }: Extract<Correction, { kind: 'move' }>) => {
    const second = (i: number) => Math.min(x.length - 1, Math.max(0, Math.round(i)))
    for (let i = second(t - radius); i <= second(t + radius); i++) {
        const w = 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, Math.abs(i - t) / radius))
        x[i] += east * w
        y[i] += north * w
    }
}

const correctPositions = (x: Float64Array, y: Float64Array, t0: number, corrections: Correction[], plane: LocalPlane) => {
    const n = x.length, known = new Uint8Array(n)
    const index = (t: number) => Math.min(n - 1, Math.max(0, Math.round(t - t0)))
    const gps = corrections.filter(c => c.kind === 'gps')
    for (const c of corrections) {
        if (c.kind === 'road') {
            for (const part of c.parts.flatMap(p => withoutRanges(p, gps))) followRoad(x, y, t0, part, plane, known)
        }
        else if (c.kind === 'straight' || c.kind === 'speed-linear') {
            const a = index(c.t0), b = index(c.t1), correct = c.kind === 'straight' ? straighten : evenSpeed
            if (b - a >= 2) correct(x, y, a, b)
        }
        else if (c.kind === 'move') movePlace(x, y, c.t - t0, c)
    }
    return known
}

const buildProfile = (samples: TerrainSample[], dist: Float64Array, t0: number, bins: number, sigma: number) => {
    const sum = new Float64Array(bins), count = new Float64Array(bins)
    for (const s of samples) {
        const pos = s.t - t0
        if (pos < 0 || pos > dist.length - 1) continue
        const bin = Math.min(bins - 1, Math.round(lookup(dist, pos) / BIN))
        sum[bin] += s.ele
        count[bin]++
    }
    // parts without measurement: straight line, with less influence on the smoothing
    const weights = new Float64Array(bins).fill(1)
    let last = -1
    for (let i = 0; i < bins; i++) {
        if (!count[i]) { weights[i] = 0.2; continue }
        sum[i] /= count[i]
        for (let k = last + 1; k < i; k++) sum[k] = last < 0 ? sum[i] : sum[last] + (sum[i] - sum[last]) * (k - last) / (i - last)
        last = i
    }
    if (last >= 0) sum.fill(sum[last], last + 1)
    return smoothBins(sum, weights, sigma)
}

/**
 * Marked starts and ends of climbs shift the profile along the road. The result tells for a distance where its elevation comes from.
 * The shift fades out on both sides, but never reaches the next mark: a climb lies exactly between its two marks.
 */
const climbShift = (corrections: Correction[], dist: Float64Array, t0: number) => {
    const total = dist.at(-1)!
    const marks = corrections.flatMap(c => {
        if (c.kind !== 'climb-start' && c.kind !== 'climb-end') return []
        const to = lookup(dist, c.t - t0), from = lookup(dist, c.from - t0)
        return [{ to, from, fade: Math.max(100, 3 * Math.abs(to - from)) }]
    }).sort((a, b) => a.to - b.to)
    const nodes = [{ to: 0, from: 0 }]
    const add = (to: number, from: number) => { if (to > nodes.at(-1)!.to && from > nodes.at(-1)!.from) nodes.push({ to, from }) }
    marks.forEach((m, i) => {
        const previous = marks[i - 1], start = m.to - m.fade
        if (start > (previous ? previous.to + previous.fade : 0)) {
            if (previous) add(previous.to + previous.fade, previous.to + previous.fade)
            add(start, start)
        }
        add(m.to, m.from)
    })
    const last = marks.at(-1)
    if (last) add(last.to + last.fade, last.to + last.fade)
    add(Math.max(total, nodes.at(-1)!.to + 1), Math.max(total, nodes.at(-1)!.from + 1))
    return (d: number) => {
        const i = Math.max(1, nodes.findIndex(n => n.to >= d)), a = nodes[i - 1], b = nodes[i] ?? a
        return b.to > a.to ? a.from + (b.from - a.from) * Math.min(1, (d - a.to) / (b.to - a.to)) : d
    }
}

/** keeps the gradient between -limit and limit (metres per bin) and the height at both ends */
const limitGradient = (part: Float64Array, limit: number) => {
    const n = part.length - 1, total = part[n] - part[0]
    const steps = Array.from({ length: n }, (_, i) => part[i + 1] - part[i])
    for (let round = 0; round < 50; round++) {
        steps.forEach((s, i) => { steps[i] = Math.min(limit, Math.max(-limit, s)) })
        const rest = total - steps.reduce((sum, s) => sum + s, 0)
        if (Math.abs(rest) < 1e-3) break
        const free = steps.filter(s => rest > 0 ? s < limit : s > -limit).length
        // steeper than allowed even on average
        if (!free) { steps.fill(total / n); break }
        steps.forEach((s, i) => { if (rest > 0 ? s < limit : s > -limit) steps[i] = s + rest / free })
    }
    for (let i = 0; i < n - 1; i++) part[i + 1] = part[i] + steps[i]
}

const smoothRange = (profile: Float64Array, a: number, b: number, length: number) => {
    const smooth = smoothBins(profile, new Float64Array(profile.length).fill(1), Math.max(BIN, length / 3))
    const edge = Math.max(1, Math.min((b - a) / 3, 10))
    for (let i = a; i <= b; i++) profile[i] += (smooth[i] - profile[i]) * Math.min(1, (i - a) / edge, (b - i) / edge)
}

/** a straight line, or higher or lower in the middle */
const bendRange = (profile: Float64Array, a: number, b: number, c: Extract<Correction, { kind: 'ele-linear' | 'ele-shift' }>) => {
    const from = profile[a], to = profile[b]
    for (let i = a; i <= b; i++) {
        const u = (i - a) / (b - a)
        if (c.kind === 'ele-linear') profile[i] = from + (to - from) * u
        else profile[i] += c.delta * (0.5 - 0.5 * Math.cos(2 * Math.PI * u))
    }
}

const shiftClimbs = (profile: Float64Array, dist: Float64Array, t0: number, corrections: Correction[]) => {
    if (!corrections.some(c => c.kind === 'climb-start' || c.kind === 'climb-end')) return
    const original = profile.slice(), source = climbShift(corrections, dist, t0)
    for (let i = 0; i < profile.length; i++) profile[i] = lookup(original, source(i * BIN) / BIN)
}

const correctProfile = (profile: Float64Array, dist: Float64Array, t0: number, corrections: Correction[]) => {
    shiftClimbs(profile, dist, t0, corrections)
    const bin = (t: number) => Math.min(profile.length - 1, Math.max(0, Math.round(lookup(dist, t - t0) / BIN)))
    for (const c of corrections) {
        if (c.kind !== 'ele-smooth' && c.kind !== 'ele-limit' && c.kind !== 'ele-linear' && c.kind !== 'ele-shift') continue
        const a = bin(c.t0), b = bin(c.t1)
        if (c.kind === 'ele-linear' || c.kind === 'ele-shift') {
            if (b - a >= 2) bendRange(profile, a, b, c)
        }
        else if (b - a >= 3) {
            if (c.kind === 'ele-limit') limitGradient(profile.subarray(a, b + 1), c.max / 100 * BIN)
            else smoothRange(profile, a, b, c.length)
        }
    }
}

/** the position at the end of a part, `t` in ride time */
interface End { t: number, x: number, y: number }

/** a straight line from one part of the recording to the next one */
const fillGap = (x: Float64Array, y: Float64Array, t0: number, from: End, to: End) => {
    for (let i = Math.max(0, Math.ceil(from.t - t0)); i < x.length && t0 + i <= to.t; i++) {
        const u = (t0 + i - from.t) / (to.t - from.t)
        x[i] = from.x + (to.x - from.x) * u
        y[i] = from.y + (to.y - from.y) * u
    }
}

/** the smoothed positions of a part, once per second */
const fillRun = (x: Float64Array, y: Float64Array, t0: number, ts: number[], states: ReturnType<typeof smoothRun>['states']) => {
    let k = 0
    for (let i = Math.ceil(ts[0] - t0); i < x.length && t0 + i <= ts.at(-1)!; i++) {
        while (k < ts.length - 2 && ts[k + 1] < t0 + i) k++
        const a = states[k], b = states[Math.min(k + 1, ts.length - 1)]
        const dt = (ts[k + 1] ?? ts[k] + 1) - ts[k], u = (t0 + i - ts[k]) / dt
        x[i] = hermite(a[0], a[1], b[0], b[1], dt, u)
        y[i] = hermite(a[2], a[3], b[2], b[3], dt, u)
    }
}

const chooseProfile = (recorded: TerrainSample[], terrain: TerrainSample[] | undefined, dist: Float64Array, t0: number, settings: TrackSettings): Float64Array => {
    const hasElevation = recorded.length > 1
    const bins = Math.max(2, Math.ceil(dist.at(-1)! / BIN) + 1)
    const sigma = Math.max(BIN, settings.eleSmoothing / 3)
    const profile: Float64Array = hasElevation ? buildProfile(recorded, dist, t0, bins, sigma) : new Float64Array(bins)
    if (!terrain?.length || (settings.eleSource === 'recorded' && hasElevation)) return profile

    const ground = buildProfile(terrain, dist, t0, bins, Math.max(sigma, 40))
    if (settings.eleSource !== 'combined' || !hasElevation) return ground
    // short term from the barometer, long term from the terrain model
    const diff = ground.map((e, i) => e - profile[i])
    const drift = smoothBins(diff, new Float64Array(bins).fill(1), 400)
    return profile.map((e, i) => e + drift[i])
}

export const buildTrack = (recording: TrackPoint[], settings: TrackSettings, corrections: Correction[] = [], terrain?: TerrainSample[]): RideTrack => {
    if (recording.length < 2) throw new Error('Track has too few points')

    const plane = new LocalPlane(recording[0].lat, recording[0].lng)
    const rx = recording.map(p => plane.x(p.lng)), ry = recording.map(p => plane.y(p.lat))
    const wrong = findOutliers(recording.map(p => p.t), rx, ry)
    const points = recording.filter((_, i) => !wrong.has(i))
    const px = rx.filter((_, i) => !wrong.has(i)), py = ry.filter((_, i) => !wrong.has(i))
    const t0 = points[0].t
    const n = Math.max(2, Math.floor(points.at(-1)!.t - t0) + 1)
    const x = new Float64Array(n), y = new Float64Array(n)

    const gaps: Interval[] = []
    let outliers = wrong.size
    let prevEnd: End | undefined

    for (let from = 0; from < points.length;) {
        let to = from + 1
        while (to < points.length && points[to].t - points[to - 1].t <= MAX_BRIDGE) to++

        const ts = points.slice(from, to).map(p => p.t)
        const run = smoothRun(ts, px.slice(from, to), py.slice(from, to), settings.gpsNoise)
        outliers += run.outliers
        const first = run.states[0], last = run.states.at(-1)!

        if (prevEnd) {
            gaps.push({ t0: prevEnd.t, t1: ts[0] })
            fillGap(x, y, t0, prevEnd, { t: ts[0], x: first[0], y: first[2] })
        }
        fillRun(x, y, t0, ts, run.states)
        prevEnd = { t: ts.at(-1)!, x: last[0], y: last[2] }
        from = to
    }

    const { dist, speed } = accumulate(x, y, correctPositions(x, y, t0, corrections, plane))

    const recorded = removeEleSpikes(recording)
    const profile = chooseProfile(recorded, terrain, dist, t0, settings)
    correctProfile(profile, dist, t0, corrections)

    const ele = new Float64Array(n), lat = new Float64Array(n), lng = new Float64Array(n)
    for (let i = 0; i < n; i++) {
        ele[i] = lookup(profile, dist[i] / BIN)
        lat[i] = plane.lat(y[i])
        lng[i] = plane.lng(x[i])
    }

    let rawDistance = 0
    for (let i = 1; i < rx.length; i++) rawDistance += Math.hypot(rx[i] - rx[i - 1], ry[i] - ry[i - 1])

    return {
        t0, t1: t0 + n - 1, lat, lng, ele, dist, speed, profile, gaps,
        stats: {
            rawDistance, distance: dist[n - 1], outliers, hasElevation: recorded.length > 1,
            rawAscent: ascentOf(recording.filter(p => p.ele !== undefined).map(p => p.ele!)), ascent: ascentOf(profile)
        }
    }
}

export const sampleTrack = (track: RideTrack, t: number) => {
    const pos = t - track.t0
    return {
        t, lat: lookup(track.lat, pos), lng: lookup(track.lng, pos), ele: lookup(track.ele, pos),
        dist: lookup(track.dist, pos), speed: lookup(track.speed, pos)
    }
}

/** ride time at which the (nearest) position is passed; with several passes the one closest to `near` wins */
export const nearestTime = (track: RideTrack, lat: number, lng: number, near?: number): number => {
    const plane = new LocalPlane(lat, lng)
    let best = 0, bestScore = Infinity
    for (let i = 0; i < track.lat.length; i++) {
        const d = Math.hypot(plane.x(track.lng[i]), plane.y(track.lat[i]))
        const score = d + (near === undefined ? 0 : Math.min(20, Math.abs(track.t0 + i - near) / 60))
        if (score < bestScore) { bestScore = score; best = i }
    }
    return track.t0 + best
}

/** percent, measured over `length` metres around the distance */
export const gradientAt = (track: RideTrack, dist: number, length = 30): number => {
    const { profile } = track, end = (profile.length - 1) * BIN
    const a = Math.max(0, Math.min(dist - length / 2, end - length)), b = Math.min(end, a + length)
    return b > a ? (lookup(profile, b / BIN) - lookup(profile, a / BIN)) / (b - a) * 100 : 0
}

export const timeAtDistance = (track: RideTrack, dist: number): number => {
    let low = 0, high = track.dist.length - 1
    while (high - low > 1) {
        const mid = (low + high) >> 1
        if (track.dist[mid] < dist) low = mid
        else high = mid
    }
    const step = track.dist[high] - track.dist[low]
    return track.t0 + low + (step > 0 ? Math.min(1, Math.max(0, (dist - track.dist[low]) / step)) : 0)
}

/**
 * The user sees in the video that a climb starts/ends at `t`: looks for the bend in the profile that is meant.
 * Undefined if there is none close by.
 */
export const markClimb = (track: RideTrack, corrections: Correction[], t: number, edge: 'start' | 'end'): NewCorrection | undefined => {
    const at = sampleTrack(track, t).dist, end = (track.profile.length - 1) * BIN
    let best = { d: at, score: 0, bend: 0 }
    for (let d = Math.max(0, at - 300); d <= Math.min(end, at + 300); d += BIN) {
        const after = gradientAt(track, d + 40, 80), before = gradientAt(track, d - 40, 80)
        const bend = edge === 'start' ? after - before : before - after
        const score = bend * Math.exp(-(((d - at) / 200) ** 2))
        if (score > best.score) best = { d, score, bend }
    }
    if (best.bend < 0.8) return undefined
    // marks that exist already have shifted the profile
    const source = climbShift(corrections, track.dist, track.t0)(best.d)
    return { kind: edge === 'start' ? 'climb-start' : 'climb-end', t, from: timeAtDistance(track, source) }
}
