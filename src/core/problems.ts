import { intersect } from './intervals'
import type { Join } from './suggest'
import { gradientAt, type RideTrack, sampleTrack } from './track'
import type { Interval, ProblemKind } from './types'

export interface Problem extends Interval {
    id: string
    kind: ProblemKind
    /** percent, km/h or metres */
    value: number
    /** gradient: what is plausible there, percent */
    limit?: number
    /** jump: key of the join */
    marker?: string
    /** road: a place on the other one */
    road?: { t: number, lat: number, lng: number }
}

/** a gradient differs from the road around it by this much (percent): elevation error */
const GRADIENT_SPIKE = 7
/** m/s²: nobody accelerates or brakes like this */
const MAX_ACCELERATION = 2, MAX_BRAKING = 3.5
/** km/h within `WINDOW` seconds: errors of the GPS are often spread over some seconds. Incyclist plays the video faster or slower there. */
const WINDOW = 3, MAX_FASTER = 12, MAX_SLOWER = 20
/** km/h: difference between the speeds before and after a cut */
const MAX_JOIN = 8
/** seconds: how far a cut is extended at most to have a similar speed on both sides */
const MAX_LONGER = 30
/** Incyclist does not play videos of slower rides (km/h) */
const MIN_SPEED = 5
/** seconds before and after a problem that a correction needs. Closer ones are one problem, so that two never overlap. */
const GRADIENT_MARGIN = 12, SPEED_MARGIN = 6

const runs = (n: number, test: (i: number) => boolean, maxGap: number): [number, number][] => {
    const res: [number, number][] = []
    for (let i = 0; i < n; i++) {
        if (!test(i)) continue
        const last = res.at(-1)
        if (last && i - last[1] <= maxGap) last[1] = i
        else res.push([i, i])
    }
    return res
}

/** seconds of the ride that are in the video */
const visibleSeconds = (t0: number, n: number, kept: Interval[]) => {
    const res = new Uint8Array(n)
    for (const k of kept) res.fill(1, Math.max(0, Math.ceil(k.t0 - t0)), Math.max(0, Math.floor(k.t1 - t0) + 1))
    return res
}

const strongest = (a: number, b: number, value: (i: number) => number) => {
    let max = 0
    for (let i = a; i <= b; i++) if (Math.abs(value(i)) > Math.abs(max)) max = value(i)
    return max
}

/** the last second that is too fast. A position that is wrong for some seconds: too fast and then too slow, so the correction needs both */
const endOfJump = (speed: Float64Array, a: number, b: number) => {
    const n = speed.length, to = Math.min(n - 1, b + WINDOW), from = speed[Math.max(0, a - 1)]
    let end = to
    while (end < n - 1 && end - to < MAX_LONGER && speed[end] - from > MAX_FASTER / 2 / 3.6) end++
    return end - to >= MAX_LONGER ? b : Math.max(b, end)
}

/** different speeds on both sides */
const joinProblem = (track: RideTrack, j: Join): Omit<Problem, 'id'> | undefined => {
    const before = sampleTrack(track, j.t0).speed, after = sampleTrack(track, j.t1).speed
    if (Math.abs(after - before) * 3.6 <= MAX_JOIN) return undefined
    // the slower side is still braking or starting: cut until it is about as fast as the other one
    const step = after < before ? 1 : -1, slow = after < before ? j.t1 : j.t0, wanted = Math.max(before, after) - MAX_JOIN / 2 / 3.6
    let s = 1
    while (s < MAX_LONGER && sampleTrack(track, slow + s * step).speed < wanted) s++
    return { t0: Math.min(slow, slow + s * step), t1: Math.max(slow, slow + s * step), kind: 'join', value: Math.abs(after - before) * 3.6 }
}

/** What would look wrong when riding the video */
export const findProblems = (track: RideTrack, kept: Interval[], joins: Join[]): Problem[] => {
    const { t0, speed, dist } = track, n = speed.length
    const visible = visibleSeconds(t0, n, kept)
    const problems: Omit<Problem, 'id'>[] = []
    const range = (a: number, b: number, margin: number): Interval => ({ t0: t0 + Math.max(0, a - margin), t1: t0 + Math.min(n - 1, b + margin) })

    const gradient = Float64Array.from({ length: n }, (_, i) => visible[i] ? gradientAt(track, dist[i], 20) : 0)
    for (const [a, b] of runs(n, i => !!visible[i] && Math.abs(gradient[i] - gradientAt(track, dist[i], 200)) > GRADIENT_SPIKE, 2 * GRADIENT_MARGIN)) {
        const limit = Math.ceil(Math.abs(strongest(a, b, i => gradientAt(track, dist[i], 200)))) + 3
        problems.push({ ...range(a, b, GRADIENT_MARGIN), kind: 'gradient', value: strongest(a, b, i => gradient[i]), limit })
    }

    const acceleration = (i: number) => (speed[Math.min(n - 1, i + 1)] - speed[Math.max(0, i - 1)]) / 2
    const change = (i: number) => (speed[Math.min(n - 1, i + WINDOW)] - speed[i]) * 3.6
    const jumps = (i: number) => acceleration(i) > MAX_ACCELERATION || acceleration(i) < -MAX_BRAKING
        || (!!visible[Math.min(n - 1, i + WINDOW)] && (change(i) > MAX_FASTER || change(i) < -MAX_SLOWER))
    for (const [a, b] of runs(n, i => !!visible[i] && jumps(i), 2 * SPEED_MARGIN))
        problems.push({ ...range(a, endOfJump(speed, a, b), SPEED_MARGIN), kind: 'speed', value: strongest(a, Math.min(n - 1, b + WINDOW), i => speed[i] * 3.6) })

    for (const [a, b] of runs(n, i => !!visible[i] && speed[i] * 3.6 < MIN_SPEED, 3)) {
        if (b - a < 3) continue
        problems.push({ ...range(a, b, 1), kind: 'slow', value: speed[(a + b) >> 1] * 3.6 })
    }

    for (const gap of track.gaps.filter(g => intersect(kept, g).length)) problems.push({ ...gap, kind: 'gps', value: gap.t1 - gap.t0 })
    problems.push(...joins.flatMap(j => joinProblem(track, j) ?? []))
    for (const j of joins.filter(j => !j.marker && j.automatic)) problems.push({ t0: j.t0, t1: j.t1, kind: 'jump', value: j.distance, marker: j.key })

    return problems.toSorted((a, b) => a.t0 - b.t0).map(p => ({ ...p, id: `${p.kind}-${Math.round(p.t0)}` }))
}
