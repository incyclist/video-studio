import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { net } from 'electron'
import { type MatchRequest, type MatchResult, matchRoads } from '../core/match'
import { readRoads, ROAD_ZOOM, roadTiles } from '../core/roads'

/** Vector tiles of OpenStreetMap, see https://operations.osmfoundation.org/policies/vector/ */
const SERVER = 'https://vector.openstreetmap.org/shortbread_v1'
/** ms */
const MAX_AGE = 30 * 86_400_000
/** metres around the ride */
const MARGIN = 100

/** the user interface has a text for these */
export const OFFLINE = 'ROADS_OFFLINE', UNAVAILABLE = 'ROADS_UNAVAILABLE'

const loadTile = async (x: number, y: number, dir: string, signal: AbortSignal): Promise<Uint8Array> => {
    const file = path.join(dir, `${ROAD_ZOOM}-${x}-${y}.mvt`), age = await stat(file).then(s => Date.now() - s.mtimeMs, () => undefined)
    if (age !== undefined && age < MAX_AGE) return readFile(file)
    try {
        const res = await net.fetch(`${SERVER}/${ROAD_ZOOM}/${x}/${y}.mvt`, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }).catch(err => { throw new Error(err.name === 'TimeoutError' ? UNAVAILABLE : OFFLINE) })
        // nothing is mapped there, e.g. on the sea
        if (!res.ok && res.status !== 404) throw new Error(UNAVAILABLE)
        const data = res.ok ? new Uint8Array(await res.arrayBuffer()) : new Uint8Array()
        await mkdir(dir, { recursive: true })
        await writeFile(file, data)
        return data
    }
    catch (err) {
        // an old one is better than none
        if (age !== undefined && !signal.aborted) return readFile(file)
        throw err
    }
}

/** Only the area is sent to the server, the comparison with the ride happens here. undefined: cancelled */
export const findRoads = async (request: MatchRequest, dir: string, signal: AbortSignal): Promise<MatchResult | undefined> => {
    try {
        const tiles = roadTiles(request.rides.flat().map(p => [p.lat, p.lng]), MARGIN), data: Uint8Array[] = []
        // a few at a time, to be nice to the server
        for (let i = 0; i < tiles.length; i += 4) data.push(...await Promise.all(tiles.slice(i, i + 4).map(t => loadTile(t.x, t.y, dir, signal))))
        return matchRoads(request, tiles.flatMap((t, i) => readRoads(data[i], t.x, t.y)))
    }
    catch (err) {
        if (signal.aborted) return undefined
        throw err
    }
}
