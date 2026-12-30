import type { MatchResult, RidePoint } from './match'
import type { Problem } from './problems'
import { intersect } from './intervals'
import type { RideTrack } from './track'
import type { Correction, Interval, Project, RoadChoice } from './types'

export type RoadCorrection = Extract<Correction, { kind: 'road' }>
export const isRoad = (c: Correction): c is RoadCorrection => c.kind === 'road'
const overlaps = (a: Interval, b: Interval) => a.t0 < b.t1 && a.t1 > b.t0

/** seconds around a video: from the GPS to the road, before it starts */
const AROUND = 20
/** m/s: nobody rides that fast, the ride goes on somewhere else */
const JUMP = 50

export const aroundVideo = (video: Interval): Interval => ({ t0: video.t0 - AROUND, t1: video.t1 + AROUND })

export interface RoadPlan extends Interval {
    /** those before the match: it is made for the track that results from them */
    before: Correction[]
    after: Correction[]
    choices: RoadChoice[]
}

/** A match in the range replaces those that are there already, but the roads chosen by the user stay */
export const planMatch = (corrections: Correction[], range: Interval): RoadPlan => {
    const old: RoadCorrection[] = []
    let { t0, t1 } = range
    // every one that is included can make the range longer
    for (let more = true; more;) {
        more = false
        for (const c of corrections) if (isRoad(c) && !old.includes(c) && overlaps(c, { t0, t1 })) { old.push(c); t0 = Math.min(t0, c.t0); t1 = Math.max(t1, c.t1); more = true }
    }
    const index = corrections.findIndex(c => old.includes(c as RoadCorrection)), rest = (list: Correction[]) => list.filter(c => !old.includes(c as RoadCorrection))
    return { t0, t1, before: rest(index < 0 ? corrections : corrections.slice(0, index)), after: index < 0 ? [] : rest(corrections.slice(index)), choices: old.flatMap(c => c.choices) }
}

/** the ride, once per second, divided where the way is unknown */
export const ridesIn = (track: RideTrack, { t0, t1 }: Interval): RidePoint[][] => {
    const res: RidePoint[][] = [[]]
    for (let i = Math.max(0, Math.ceil(t0 - track.t0)); i < track.lat.length && track.t0 + i <= t1; i++) {
        const t = track.t0 + i
        if (i && track.dist[i] - track.dist[i - 1] > JUMP || track.gaps.some(g => t > g.t0 && t < g.t1)) { if (res.at(-1)!.length) res.push([]) }
        if (!track.gaps.some(g => t > g.t0 && t < g.t1)) res.at(-1)!.push({ t, lat: track.lat[i], lng: track.lng[i] })
    }
    return res.filter(r => r.length > 1)
}

export const withMatch = (plan: RoadPlan, id: string, { lost, ...match }: MatchResult): Correction[] =>
    [...plan.before, { id, kind: 'road', t0: plan.t0, t1: plan.t1, ...match, choices: plan.choices.filter(c => !lost.some(l => l.id === c.id)) }, ...plan.after]

/** places where the user should look which road it was */
export const roadProblems = (corrections: Correction[], kept: Interval[]): Problem[] => corrections.filter(isRoad).flatMap(c => c.uncertain)
    .filter(u => intersect(kept, u).length && !corrections.some(c => c.kind === 'gps' && overlaps(c, u)))
    .map(u => ({ id: `road-${Math.round(u.t0)}`, kind: 'road', t0: u.t0, t1: u.t1, value: u.away, road: { t: u.t, lat: u.other[0], lng: u.other[1] } }))

/** the exported positions contain data of OpenStreetMap, which has to be named */
export const usesRoads = ({ corrections }: Pick<Project, 'corrections'>, range: Interval) => corrections.some(c => isRoad(c) && c.parts.length > 0 && overlaps(c, range))
