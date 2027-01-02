/** Reader for GoPro telemetry (GPMF): GPS (GPS5: Hero 5-11, GPS9: Hero 11 and 13) and accelerometer. */

export interface GpsSample { lat: number, lng: number, ele: number, speed: number, fix: number, dop: number, utc?: number }
export interface TelemetryPayload { gps: GpsSample[], /** UTC of the first GPS sample, seconds */ utc?: number, /** spread of the acceleration, m/s² */ vibration?: number }

interface Klv { key: string, type: string, size: number, repeat: number, start: number, end: number }

const EPOCH_2000 = Date.UTC(2000, 0, 1) / 1000

const parseKlv = (bytes: Uint8Array, start: number, end: number): Klv[] => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const res: Klv[] = []
    let pos = start
    while (pos + 8 <= end) {
        const key = String.fromCodePoint(...bytes.subarray(pos, pos + 4))
        if (key === '\0\0\0\0') break
        const size = bytes[pos + 5], repeat = dv.getUint16(pos + 6)
        const length = size * repeat
        if (pos + 8 + length > end) break
        res.push({ key, type: bytes[pos + 4] ? String.fromCodePoint(bytes[pos + 4]) : '', size, repeat, start: pos + 8, end: pos + 8 + length })
        pos += 8 + Math.ceil(length / 4) * 4
    }
    return res
}

const TYPE_SIZE: Record<string, number> = { b: 1, B: 1, s: 2, S: 2, l: 4, L: 4, f: 4, d: 8, j: 8, J: 8 }

const readNumber = (dv: DataView, type: string, o: number): number => {
    switch (type) {
        case 'b': return dv.getInt8(o)
        case 'B': return dv.getUint8(o)
        case 's': return dv.getInt16(o)
        case 'S': return dv.getUint16(o)
        case 'l': return dv.getInt32(o)
        case 'L': return dv.getUint32(o)
        case 'f': return dv.getFloat32(o)
        case 'd': return dv.getFloat64(o)
        case 'j': return Number(dv.getBigInt64(o))
        case 'J': return Number(dv.getBigUint64(o))
        default: return Number.NaN
    }
}

/** Reads all rows of an element. `complex` is the field list of elements with type '?'. */
const readRows = (bytes: Uint8Array, k: Klv, complex?: string): number[][] => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const types = k.type === '?' ? [...(complex ?? '')] : new Array<string>(Math.floor(k.size / (TYPE_SIZE[k.type] ?? k.size))).fill(k.type)
    const rows: number[][] = []
    for (let r = 0; r < k.repeat; r++) {
        let o = k.start + r * k.size
        rows.push(types.map(type => {
            const value = readNumber(dv, type, o)
            o += TYPE_SIZE[type] ?? 0
            return value
        }))
    }
    return rows
}

const text = (bytes: Uint8Array, k: Klv) => String.fromCodePoint(...bytes.subarray(k.start, k.end)).replaceAll('\0', '')

/** yymmddhhmmss.sss */
const parseGpsu = (s: string): number | undefined => {
    const m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d(?:\.\d+)?)/.exec(s)
    if (!m) return undefined
    const [yy, mo, dd, hh, mi] = m.slice(1, 6).map(Number)
    return Date.UTC(2000 + yy, mo - 1, dd, hh, mi) / 1000 + Number(m[6])
}

const vibrationOf = (rows: number[][], scale: number): number | undefined => {
    const norms = rows.map(r => Math.hypot(...r) / scale).filter(Number.isFinite)
    if (norms.length < 10) return undefined
    // difference of consecutive samples: insensitive to gravity and slow movements of the bike
    let sum = 0
    for (let i = 1; i < norms.length; i++) sum += (norms[i] - norms[i - 1]) ** 2
    return Math.sqrt(sum / (norms.length - 1))
}

/** one kind of measurement with everything that describes it */
interface Stream {
    bytes: Uint8Array
    get(key: string): Klv | undefined
    scales: number[]
    scaled(row: number[]): number[]
}

const readStreams = (bytes: Uint8Array): Stream[] =>
    parseKlv(bytes, 0, bytes.length).filter(k => k.key === 'DEVC')
        .flatMap(device => parseKlv(bytes, device.start, device.end).filter(k => k.key === 'STRM'))
        .map(stream => {
            const items = parseKlv(bytes, stream.start, stream.end)
            const get = (key: string) => items.find(i => i.key === key)
            const scaleItem = get('SCAL')
            const scales = scaleItem ? readRows(bytes, scaleItem).flat() : [1]
            return { bytes, get, scales, scaled: row => row.map((v, i) => v / (scales[i] ?? scales[0] ?? 1)) }
        })

const readGps9 = ({ bytes, get, scaled }: Stream, gps9: Klv): GpsSample[] => {
    const type = get('TYPE')
    return readRows(bytes, gps9, type ? text(bytes, type) : 'lllllllSS').map(row => {
        const [lat, lng, ele, speed, , days, secs, dop, fix] = scaled(row)
        return { lat, lng, ele, speed, fix, dop, utc: EPOCH_2000 + days * 86400 + secs }
    })
}

const readGps5 = ({ bytes, get, scaled }: Stream, gps5: Klv): TelemetryPayload => {
    const fixItem = get('GPSF'), dopItem = get('GPSP'), utcItem = get('GPSU')
    const fix = fixItem ? readRows(bytes, fixItem)[0]?.[0] ?? 0 : 0
    const dop = dopItem ? (readRows(bytes, dopItem)[0]?.[0] ?? 9999) / 100 : 99
    const gps = readRows(bytes, gps5).map(row => {
        const [lat, lng, ele, speed] = scaled(row)
        return { lat, lng, ele, speed, fix, dop }
    })
    return { gps, ...utcItem ? { utc: parseGpsu(text(bytes, utcItem)) } : {} }
}

export const parseTelemetry = (bytes: Uint8Array): TelemetryPayload => {
    const res: TelemetryPayload = { gps: [] }
    // the Hero 11 writes both. GPS5 has one time and one fix for all samples, so they must not be mixed
    let old: TelemetryPayload = { gps: [] }
    const precise: GpsSample[] = []
    for (const stream of readStreams(bytes)) {
        const gps5 = stream.get('GPS5'), gps9 = stream.get('GPS9'), accl = stream.get('ACCL')
        if (gps9) precise.push(...readGps9(stream, gps9))
        else if (gps5 && !old.gps.length) old = { ...old, ...readGps5(stream, gps5) }
        if (accl) res.vibration = vibrationOf(readRows(bytes, accl), stream.scales[0] || 1)
    }
    const fixed = precise.find(p => p.fix >= 2)
    return { ...res, ...(fixed || !old.gps.length ? { gps: precise, utc: fixed?.utc } : old) }
}
