// Road data for the simulated ride, in the format of the tile server: the road that is ridden, and a cycle path next to a part of it
import { simulate } from '../scripts/ride-model.mjs'

const ZOOM = 14, EXTENT = 4096
const varint = n => { const res = []; while (n > 127) { res.push(n % 128 + 128); n = Math.floor(n / 128) } return [...res, n] }
const bytes = (id, content) => [...varint(id << 3 | 2), ...varint(content.length), ...content]
const text = s => [...new TextEncoder().encode(s)]
const zigzag = n => n < 0 ? -2 * n - 1 : 2 * n

/** `lines`: { kind, line: [lat, lng][] } */
export const encodeTile = (lines, x, y) => {
    const local = ([lat, lng]) => [((lng + 180) / 360 * 2 ** ZOOM - x) * EXTENT, ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** ZOOM - y) * EXTENT].map(Math.round)
    const features = lines.map(({ line }, i) => {
        let px = 0, py = 0
        const move = p => { const [a, b] = local(p), d = [...varint(zigzag(a - px)), ...varint(zigzag(b - py))]; px = a; py = b; return d }
        const geometry = [...varint(1 | 1 << 3), ...move(line[0]), ...varint(2 | (line.length - 1) << 3), ...line.slice(1).flatMap(move)]
        return bytes(2, [...bytes(2, [0, i]), 3 << 3, 2, ...bytes(4, geometry)])
    })
    return new Uint8Array(bytes(3, [...bytes(1, text('streets')), ...features.flat(), ...bytes(3, text('kind')), ...lines.flatMap(l => bytes(4, bytes(1, text(l.kind)))), 5 << 3, ...varint(EXTENT), 15 << 3, 2]))
}

/** metres from the start of the ride: the cycle path is there, `BESIDE` metres to the north */
export const PATH = { from: 4000, to: 4700 }, BESIDE = 14

export const testRoads = () => {
    const ride = simulate(), road = []
    let last = -Infinity
    for (let t = ride.clips[0].t0 - 12; t <= ride.end; t += 0.1) { const p = ride.at(t); if (p.s - last >= 10) { road.push(p); last = p.s } }
    const beside = road.filter(p => p.s >= PATH.from && p.s <= PATH.to), at = (p, north = 0) => [p.lat + north / 111195, p.lng]
    return [{ kind: 'secondary', line: road.map(p => at(p)) }, { kind: 'cycleway', line: [at(beside[0]), ...beside.slice(2, -2).map(p => at(p, BESIDE)), at(beside.at(-1))] }]
}
