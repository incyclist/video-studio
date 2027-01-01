import { describe, expect, test } from 'vitest'
import { distanceBetween } from '../src/core/geo'
import { parseGpx } from '../src/core/gpx'
import { listIssues, reopen, solve } from '../src/core/issues'
import { matchRoads, type RidePoint } from '../src/core/match'
import { aroundVideo, planMatch, ridesIn, roadProblems, withMatch } from '../src/core/roadMatch'
import { readRoads, type Road, roadTiles } from '../src/core/roads'
import { buildRoute, toRouteGpx } from '../src/core/route'
import { findProblems } from '../src/core/problems'
import { keptIntervals, suggestCuts } from '../src/core/suggest'
import { buildTrack, nearestTime, sampleTrack } from '../src/core/track'
import { type Correction, defaultProject, type RoadChoice } from '../src/core/types'
// @ts-expect-error plain JavaScript
import { gpxOf, recordGps, simulate } from '../scripts/ride-model.mjs'
// @ts-expect-error plain JavaScript
import { BESIDE, encodeTile, PATH, testRoads } from './road-tiles.mjs'

const settings = defaultProject().track, ride = simulate(), points = parseGpx(gpxOf(recordGps(ride))).points, track = buildTrack(points, settings)
const lines: { kind: string, line: [number, number][] }[] = testRoads()
const tiles = roadTiles(lines.flatMap(l => l.line), 100), roads: Road[] = tiles.flatMap(({ x, y }) => readRoads(encodeTile(lines, x, y), x, y))
const whole = { t0: track.t0, t1: track.t1 }

const match = (corrections: Correction[] = [], range = whole, add: RoadChoice[] = []) => {
    const plan = planMatch(corrections, range)
    plan.choices = [...plan.choices, ...add]
    const result = matchRoads({ rides: ridesIn(buildTrack(points, settings, plan.before), plan), choices: plan.choices }, roads)
    return { result, corrections: withMatch(plan, 'match', result) }
}
/** metres to the line */
const away = (p: { lat: number, lng: number }, line: [number, number][]) => {
    const kx = 111195 * Math.cos(p.lat * Math.PI / 180), xy = line.map(([lat, lng]) => [(lng - p.lng) * kx, (lat - p.lat) * 111195])
    return Math.min(...xy.slice(1).map(([bx, by], i) => {
        const [ax, ay] = xy[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, u = l ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l)) : 0
        return Math.hypot(ax + dx * u, ay + dy * u)
    }))
}
const timeOf = (s: number) => { let t = track.t0; while (ride.at(t).s < s) t++; return t }
const [road, path] = lines.map(l => l.line)

// the Windows computers of GitHub are slow
describe('roads', { timeout: 60_000 }, () => {
    test('reads the tiles, neighbours fit together', () => {
        expect(tiles.length).toBeGreaterThan(1)
        const length = (list: [number, number][]) => list.reduce((sum, [lat, lng], i) => sum + (i ? distanceBetween({ lat: list[i - 1][0], lng: list[i - 1][1] }, { lat, lng }) : 0), 0)
        const total = roads.reduce((sum, r) => sum + length(r.line), 0), wanted = length(road) + length(path)
        expect(Math.abs(total / wanted - 1)).toBeLessThan(0.01)
        expect(readRoads(new Uint8Array(), 0, 0)).toEqual([])
        expect(() => readRoads(encodeTile(lines, tiles[0].x, tiles[0].y).slice(0, 200), 0, 0)).toThrow('damaged')
    })

    test('the ride lies on the road and keeps its speed', () => {
        const { corrections, result } = match(), matched = buildTrack(points, settings, corrections)
        expect(result.lost).toEqual([])
        const cuts = suggestCuts(track, [whole], defaultProject().stops), jumps = (t: typeof track) => findProblems(t, visible, []).filter(p => p.kind === 'speed').length
        const visible = keptIntervals(whole, [whole], cuts)
        const offs: number[] = [], before: number[] = [], changes: number[] = []
        for (let i = 60; i < track.lat.length - 60; i += 3) {
            const t = track.t0 + i, s = ride.at(t).s
            if (s > PATH.from - 50 && s < PATH.to + 50) continue
            offs.push(away(sampleTrack(matched, t), road)); before.push(away(sampleTrack(track, t), road))
            const was = track.dist[i + 5] - track.dist[i], is = matched.dist[i + 5] - matched.dist[i]
            if (was > 15 && visible.some(v => t >= v.t0 && t + 5 <= v.t1)) changes.push(Math.abs(is / was - 1))
        }
        const part = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.floor(q * (list.length - 1))]
        console.info(`metres beside the road: ${part(before, 0.95).toFixed(1)} -> ${part(offs, 0.95).toFixed(1)}, change of speed: ${(part(changes, 0.95) * 100).toFixed(1)} %, at most ${(part(changes, 1) * 100).toFixed(1)} %`)
        // not everywhere: where the ride would get out of sync with the video the GPS is kept
        expect(part(offs, 0.85)).toBeLessThan(1)
        expect(part(changes, 0.95)).toBeLessThan(0.12)
        expect(part(changes, 1)).toBeLessThan(0.35)
        expect(Math.abs(matched.stats.distance / ride.at(track.t1).s - 1)).toBeLessThan(0.02)
        expect(jumps(matched)).toBeLessThanOrEqual(jumps(track))
        // the same again changes nothing
        expect(match(corrections).corrections.filter(c => c.kind === 'road')).toHaveLength(1)
    })

    /** metres that the rider is ahead or behind at every second, measured in the direction of the ride */
    const aheadOf = (matched: typeof track) => Array.from({ length: track.lat.length - 4 }, (_, k) => {
        const i = k + 2, kx = 111195 * Math.cos(track.lat[i] * Math.PI / 180), dx = (track.lng[i + 2] - track.lng[i - 2]) * kx, dy = (track.lat[i + 2] - track.lat[i - 2]) * 111195, length = Math.hypot(dx, dy)
        return length < 4 ? 0 : Math.abs((matched.lng[i] - track.lng[i]) * kx * dx + (matched.lat[i] - track.lat[i]) * 111195 * dy) / length
    })

    test('the ride stays in sync with the video', () => {
        expect(Math.max(...aheadOf(buildTrack(points, settings, match().corrections)))).toBeLessThan(11)
    })

    test('a way around on the map does not move the ride ahead or behind', () => {
        // the road goes 40 m to the side and back again
        const at = road.findIndex(([lat, lng]) => nearestTime(track, lat, lng) > track.t0 + 300), [lat, lng] = road[at]
        const around: Road = { penalty: 0, line: [...road.slice(0, at), [lat + 40 / 111195, lng], [lat + 40 / 111195, lng + 1e-5], ...road.slice(at + 1)] }
        const plan = planMatch([], whole), result = matchRoads({ rides: ridesIn(track, plan), choices: [] }, [around]), matched = buildTrack(points, settings, withMatch(plan, 'match', result))
        expect(Math.max(...aheadOf(matched))).toBeLessThan(11)
        // and the rest of the ride is on the road
        expect(away(sampleTrack(matched, track.t0 + 150), road)).toBeLessThan(1)
        expect(away(sampleTrack(matched, track.t0 + 450), road)).toBeLessThan(1)
    })

    test('the user chooses the other road, and changes the mind', () => {
        const t = Math.round(timeOf((PATH.from + PATH.to) / 2)), place = ride.at(t), choice = { id: 'x', t, lat: place.lat + BESIDE / 111195, lng: place.lng }
        const chosen = match([], whole, [choice]), on = (corrections: Correction[], line: [number, number][]) => away(sampleTrack(buildTrack(points, settings, corrections), t), line)
        expect(chosen.result.lost).toEqual([])
        expect(on(chosen.corrections, path)).toBeLessThan(1)
        expect(on(chosen.corrections, road)).toBeGreaterThan(8)
        // it stays when a part is matched again
        const again = match(chosen.corrections, { t0: track.t0 + 50, t1: track.t0 + 200 })
        expect(on(again.corrections, path)).toBeLessThan(1)
        expect(again.corrections[0]).toMatchObject({ choices: [choice], t0: whole.t0, t1: whole.t1 })
        const back = match([], whole, [{ ...choice, lat: place.lat }])
        expect(on(back.corrections, road)).toBeLessThan(1)
        // decided: no question any more
        expect(back.result.uncertain.filter(u => u.t0 < t && u.t1 > t)).toEqual([])
        expect(match([], whole, [{ ...choice, lat: place.lat + 0.002 }]).result.lost).toEqual([{ id: 'x', reason: 'none' }])
    })

    test('two roads that are equally likely are a task', () => {
        // exactly between both
        const a = timeOf(PATH.from), b = timeOf(PATH.to)
        const rides: RidePoint[][] = [Array.from({ length: Math.floor(track.t1 - track.t0) }, (_, i) => { const t = track.t0 + i, p = ride.at(t); return { t, lat: p.lat + (t > a && t < b ? BESIDE / 2 / 111195 : 0), lng: p.lng } })]
        const result = matchRoads({ rides, choices: [] }, roads)
        expect(result.uncertain).toHaveLength(1)
        const [u] = result.uncertain
        expect(u.away).toBeGreaterThan(6)
        expect(u.t0).toBeLessThan(a + 30)
        expect(u.t1).toBeGreaterThan(b - 30)

        const corrections = withMatch(planMatch([], whole), 'match', result)
        let project = { ...defaultProject(), corrections }
        const list = () => listIssues(roadProblems(project.corrections, [whole]), project, whole)
        expect(list()).toMatchObject([{ kind: 'road', state: 'open', recommended: 'keep', options: ['other', 'gps', 'keep'] }])
        project = { ...project, ...solve(project, list()[0], 'keep') }
        expect(list()).toMatchObject([{ state: 'kept' }])
        // nothing is left of it without the match
        expect(listIssues([], { ...project, corrections: [] }, whole)).toEqual([])
        project = { ...project, ...solve(project, list()[0], 'gps') }
        expect(list()).toMatchObject([{ state: 'solved', tried: ['gps'] }])
        project = { ...project, ...reopen(project, list()[0]) }
        expect(list()).toMatchObject([{ state: 'open' }])
    })

    test('the GPS is kept where the user wants it, and where there is no road', () => {
        const { corrections } = match(), keep = { t0: track.t0 + 100, t1: track.t0 + 160 }
        const matched = buildTrack(points, settings, [...corrections, { id: 'g', kind: 'gps', ...keep }])
        for (let t = keep.t0; t <= keep.t1; t += 5) expect(distanceBetween(sampleTrack(matched, t), sampleTrack(track, t))).toBeLessThan(0.01)
        expect(away(sampleTrack(matched, keep.t1 + 60), road)).toBeLessThan(1)
        // no jump on the way back to the road
        for (let t = keep.t0 - 40; t < keep.t1 + 40; t++) expect(Math.abs(sampleTrack(matched, t).speed - sampleTrack(track, t).speed)).toBeLessThan(2.5)

        const end = road.findIndex(([lat, lng]) => nearestTime(track, lat, lng) > track.t0 + 300)
        const short = matchRoads({ rides: ridesIn(track, whole), choices: [] }, [{ line: road.slice(0, end), penalty: 0 }])
        expect(short.parts.at(-1)!.at.at(-1)![0]).toBeLessThan(track.t0 + 330)
        expect(short.missing).toBeGreaterThan(4000)
        expect(matchRoads({ rides: ridesIn(track, whole), choices: [] }, []).parts).toEqual([])
    })

    test('a video is on the road from its first second, and the export names the source', () => {
        const video = { t0: track.t0 + 120, t1: track.t0 + 300 }, matched = buildTrack(points, settings, match([], aroundVideo(video)).corrections)
        for (let t = video.t0; t <= video.t1; t += 5) expect(away(sampleTrack(matched, t), road)).toBeLessThan(1)
        expect(sampleTrack(matched, video.t1 + 60)).toEqual(expect.objectContaining({ lat: sampleTrack(track, video.t1 + 60).lat }))
        const fps = { num: 30, den: 1 }, route = buildRoute([{ path: 'a.mp4', start: 0, frames: 180 * 30, t: video.t0 }], matched, fps)
        expect(parseGpx(toRouteGpx('A', route, true)).points).toHaveLength(route.points.length)
        expect(toRouteGpx('A', route, true)).toContain('OpenStreetMap contributors')
        expect(toRouteGpx('A', route)).not.toContain('OpenStreetMap')
    })
})
