import { asArray } from './gpx'
import type { Program } from './types'

/** Routes that say in which frame the rider is how far, instead of having a time for every position. The rules are those of Incyclist. */

/** some files have decimal commas */
const decimal = (v: string | number | null | undefined) => v === undefined || v === null || v === '' ? Number.NaN : Number.parseFloat(String(v).replace(',', '.'))
const optional = (v: number) => Number.isFinite(v) ? v : undefined

export interface RoutePosition { distance: number, lat: number, lng: number }

/** The values of the files without the positions. In some files the end is wrong, also that of the last mapping: it lies before the others. `r` is the element that contains all others */
export const readProgram = (r: any, altitudes: Program['altitudes']): Program => {
    const mappings: Program['mappings'] = []
    for (const m of asArray<any>(r.mappings?.mapping)) {
        const frame = Math.trunc(decimal(m.frame))
        if (!Number.isFinite(frame) || (mappings.length && frame <= mappings.at(-1)!.frame)) continue
        const distance = optional(Math.trunc(decimal(m.distance))), dpf = optional(decimal(m.dpf))
        mappings.push({ frame, ...distance === undefined ? {} : { distance }, ...dpf === undefined ? {} : { dpf } })
    }
    const fps = decimal(r.framerate), start = optional(decimal(r['start-frame'])), end = optional(decimal(r['end-frame']))
    if (Number.isNaN(fps) || fps <= 0 || mappings.length < 2) throw new Error('The route does not say how fast the video was ridden')
    if (altitudes.length < 2) throw new Error('The route has no elevation profile')
    return { fps, ...start === undefined ? {} : { start }, ...end === undefined || end < mappings.at(-1)!.frame ? {} : { end }, mappings, altitudes }
}

export const readAltitudes = (r: any): Program['altitudes'] =>
    asArray<any>(r.altitudes?.altitude).map((a): [number, number] => [decimal(a.distance), decimal(a.height)]).filter(a => a.every(Number.isFinite))

export const readPositions = (r: any): RoutePosition[] => {
    const res: RoutePosition[] = []
    for (const p of asArray<any>(r.positions?.position)) {
        const distance = decimal(p.distance), lat = decimal(p.lat), lng = decimal(p.lon), valid = [distance, lat, lng].every(Number.isFinite) && (lat || lng)
        if (valid && (!res.length || distance > res.at(-1)!.distance)) res.push({ distance: res.length ? distance : 0, lat, lng })
    }
    return res.length > 2 ? res : []
}

const HEADER = 388, ENTRY = 12
/** Elevation profile of an EPP file, written by software for ergometers */
export const parseEpp = (data: Uint8Array): Program['altitudes'] => {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    if (data.length < HEADER || String.fromCodePoint(...data.subarray(0, 8)) !== 'EW2_EUP ') throw new Error('Not an EPP file')
    const version = view.getUint32(8, true)
    if (version !== 7) throw new Error(`Version ${version} of the EPP format cannot be read, only version 7`)
    const rate = view.getUint32(360, true), res: Program['altitudes'] = []
    // other entries have another meaning
    for (let at = HEADER; at + ENTRY <= data.length; at += ENTRY) if (view.getUint32(at, true) === rate) res.push([res.length * rate, view.getFloat32(at + 4, true)])
    return res
}

/** where the rider is: seconds in the video and metres */
export type Ride = { time: number, distance: number }[]

/** until the end of the video, there it goes on with the last speed */
export const rideOf = ({ fps, mappings }: Program, duration: number): Ride => {
    const ride: Ride = [{ time: 0, distance: mappings[0].distance ?? 0 }]
    let previous = mappings[0]
    for (const m of mappings.slice(1)) {
        const frames = m.frame - previous.frame, { time, distance } = ride.at(-1)!
        if (m.distance === undefined && previous.dpf === undefined) throw new Error('The route does not say how fast the video was ridden')
        // a file with an error must not go backwards
        ride.push({ time: time + frames / fps, distance: Math.max(distance, m.distance ?? distance + previous.dpf! * frames) })
        previous = m
    }
    const last = ride.at(-1)!, before = ride.at(-2)
    if (!before && previous.dpf === undefined) throw new Error('The route does not say how fast the video was ridden')
    const speed = previous.dpf === undefined ? (last.distance - before!.distance) / (last.time - before!.time) : previous.dpf * fps
    if (duration > last.time) ride.push({ time: duration, distance: last.distance + speed * (duration - last.time) })
    return ride
}

const interpolate = <A extends string, B extends string>(list: Record<A | B, number>[], by: A, wanted: B, value: number): number => {
    // the first entry that is not before the value
    let i = 0
    for (let end = list.length; i < end;) { const middle = (i + end) >> 1; if (list[middle][by] < value) i = middle + 1; else end = middle }
    if (i === list.length) return list.at(-1)![wanted]
    if (!i || list[i][by] === value) return list[i][wanted]
    const a = list[i - 1], b = list[i]
    return a[wanted] + (b[wanted] - a[wanted]) * (value - a[by]) / (b[by] - a[by])
}
export const distanceAt = (ride: Ride, time: number) => interpolate(ride, 'time', 'distance', time)
export const timeAt = (ride: Ride, distance: number) => interpolate(ride, 'distance', 'time', distance)
export const placeOf = (positions: RoutePosition[], distance: number) => ({ lat: interpolate(positions, 'distance', 'lat', distance), lng: interpolate(positions, 'distance', 'lng', distance) })
export const profileOf = (altitudes: Program['altitudes']) => altitudes.map(([distance, height]) => ({ distance, height }))
export const heightAt = (profile: ReturnType<typeof profileOf>, distance: number) => interpolate(profile, 'distance', 'height', distance)
