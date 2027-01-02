import type { Position } from './types'

/** A road, a track or a path as it is in OpenStreetMap */
export interface Road {
    line: Position[]
    /** how unlikely it is to ride there, compared to a normal road */
    penalty: number
}

export const ROAD_ZOOM = 14
const TILES = 2 ** ROAD_ZOOM
/** kinds that can be ridden with a bike. Motorways, railways and steps are left out. */
const PENALTY: Record<string, number> = {
    trunk: 0.5, primary: 0, secondary: 0, tertiary: 0, unclassified: 0, residential: 0, living_street: 0, busway: 1, service: 0.3,
    cycleway: 0, track: 0.3, path: 0.5, pedestrian: 0.5, footway: 1.5
}

const tileX = (lng: number) => (lng + 180) / 360 * TILES
const tileY = (lat: number) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * TILES
const position = (x: number, y: number): Position => [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / TILES))) * 180 / Math.PI, x / TILES * 360 - 180]

/** the tiles that contain everything within `margin` metres of the positions */
export const roadTiles = (positions: Position[], margin: number): { x: number, y: number }[] => {
    const res = new Map<string, { x: number, y: number }>()
    for (const [lat, lng] of positions) {
        const m = margin / (40_075_017 * Math.cos(lat * Math.PI / 180)) * TILES
        for (const dx of [-m, m]) for (const dy of [-m, m]) {
            const x = Math.floor(tileX(lng) + dx), y = Math.floor(tileY(lat) + dy)
            res.set(`${x}/${y}`, { x, y })
        }
    }
    return [...res.values()]
}

// ---- vector tiles are protocol buffers, see https://github.com/mapbox/vector-tile-spec -----------------------

type Field = [id: number, value: number | Uint8Array]

const varint = (b: Uint8Array, at: { i: number }) => {
    let value = 0, factor = 1
    for (;;) {
        if (at.i >= b.length) throw new Error('Road data is damaged')
        const byte = b[at.i++]
        value += (byte & 127) * factor
        if (byte < 128) return value
        factor *= 128
    }
}
const fields = (b: Uint8Array): Field[] => {
    const res: Field[] = [], at = { i: 0 }
    while (at.i < b.length) {
        const key = varint(b, at), type = key & 7
        if (type === 0) { res.push([key >>> 3, varint(b, at)]); continue }
        const fixed = type === 5 ? 4 : 8, length = type === 2 ? varint(b, at) : fixed, end = at.i + length
        if (end > b.length) throw new Error('Road data is damaged')
        res.push([key >>> 3, b.subarray(at.i, end)])
        at.i = end
    }
    return res
}
const numbers = (b: Uint8Array) => {
    const res: number[] = [], at = { i: 0 }
    while (at.i < b.length) res.push(varint(b, at))
    return res
}
const all = <T>(list: Field[], id: number) => list.filter(f => f[0] === id).map(f => f[1] as T)
const text = (b: Uint8Array) => new TextDecoder().decode(b)
const zigzag = (n: number) => n % 2 ? -(n + 1) / 2 : n / 2

/** the part of a line within the square from 0 to 1: neighbouring tiles contain the same road up to a bit behind the edge */
const clip = ([x0, y0]: number[], [x1, y1]: number[]) => {
    let from = 0, to = 1
    const dx = x1 - x0, dy = y1 - y0
    for (const [d, room] of [[-dx, x0], [dx, 1 - x0], [-dy, y0], [dy, 1 - y0]]) {
        if (d === 0) { if (room < 0) return undefined }
        else if (d < 0) from = Math.max(from, room / d)
        else to = Math.min(to, room / d)
    }
    return from < to ? [[x0 + dx * from, y0 + dy * from], [x0 + dx * to, y0 + dy * to]] : undefined
}

/** the parts of a line that are within the tile */
const partsWithin = (line: number[][]): number[][][] => {
    const parts: number[][][] = []
    for (let k = 1; k < line.length; k++) {
        const c = clip(line[k - 1], line[k])
        if (!c) continue
        const last = parts.at(-1)?.at(-1)
        if (last?.[0] === c[0][0] && last[1] === c[0][1]) parts.at(-1)!.push(c[1])
        else parts.push(c)
    }
    return parts
}

/** the lines of a feature, in parts of the tile */
const linesOf = (geometry: number[], extent: number): number[][][] => {
    const lines: number[][][] = []
    let px = 0, py = 0, i = 0
    while (i < geometry.length) {
        const command = geometry[i] & 7, count = geometry[i] >> 3
        i++
        if (command === 7) continue
        for (let k = 0; k < count; k++) {
            px += zigzag(geometry[i]); py += zigzag(geometry[i + 1])
            i += 2
            if (command === 1 || !lines.length) lines.push([])
            lines.at(-1)!.push([px / extent, py / extent])
        }
    }
    return lines
}

const valueOf = (v: Uint8Array) => {
    const [id, value] = fields(v)[0] ?? []
    if (id === 1) return text(value as Uint8Array)
    return id === 7 ? !!value : undefined
}

/** undefined: nothing that can be ridden with a bike */
const penaltyOf = (tag: Record<string, string | boolean | undefined>): number | undefined => {
    const penalty = PENALTY[String(tag.kind)]
    if (penalty === undefined || tag.rail === true) return undefined
    return penalty + (tag.bicycle === 'no' ? 2 : 0)
}

/** Roads of a tile in the Shortbread schema */
export const readRoads = (tile: Uint8Array, x: number, y: number): Road[] => {
    const res: Road[] = []
    for (const layer of all<Uint8Array>(fields(tile), 3).map(fields)) {
        if (text(all<Uint8Array>(layer, 1)[0]) !== 'streets') continue
        const extent = all<number>(layer, 5)[0] ?? 4096, keys = all<Uint8Array>(layer, 3).map(text), values = all<Uint8Array>(layer, 4).map(valueOf)
        for (const feature of all<Uint8Array>(layer, 2).map(fields)) {
            const tags = numbers(all<Uint8Array>(feature, 2)[0] ?? new Uint8Array()), geometry = numbers(all<Uint8Array>(feature, 4)[0] ?? new Uint8Array())
            const penalty = penaltyOf(Object.fromEntries(Array.from({ length: tags.length >> 1 }, (_, i) => [keys[tags[2 * i]], values[tags[2 * i + 1]]])))
            if (penalty === undefined) continue
            for (const part of linesOf(geometry, extent).flatMap(partsWithin)) res.push({ penalty, line: part.map(p => position(x + p[0], y + p[1])) })
        }
    }
    return res
}
