import { XMLParser } from 'fast-xml-parser'
import type { TrackPoint } from './types'

export interface GpxTrack { name?: string, points: TrackPoint[] }

export const asArray = <T>(v: T | T[] | undefined): T[] => {
    if (v === undefined) return []
    return Array.isArray(v) ? v : [v]
}

export const parseXml = (xml: string) => new XMLParser({
    ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, parseAttributeValue: false, removeNSPrefix: true
}).parse(xml.replace(/^\uFEFF/, ''))

interface RawPoint { lat: unknown, lng: unknown, time: string, ele: string }

const readPoints = (format: string, raw: RawPoint[]): TrackPoint[] => {
    const points: TrackPoint[] = []
    let untimed = 0
    for (const p of raw) {
        const lat = Number(p.lat), lng = Number(p.lng), t = Date.parse(p.time) / 1000
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue
        if (!Number.isFinite(t)) { untimed++; continue }
        const ele = Number.parseFloat(p.ele)
        points.push({ t, lat, lng, ele: Number.isFinite(ele) ? ele : undefined })
    }
    if (points.length < 2)
        throw new Error(untimed ? `The ${format} file has no timestamps - a recorded activity is needed, not a planned route` : `The ${format} file contains no track`)

    points.sort((a, b) => a.t - b.t)
    return points.filter((p, i) => i === 0 || p.t > points[i - 1].t)
}

const readGpx = (gpx: any): GpxTrack => ({
    name: asArray(gpx.trk)[0]?.name?.toString() ?? gpx.metadata?.name?.toString(),
    points: readPoints('GPX', asArray(gpx.trk).flatMap(trk => asArray(trk?.trkseg)).flatMap(seg => asArray<any>(seg?.trkpt)).map(p => ({ lat: p.lat, lng: p.lon, time: p.time, ele: p.ele })))
})

/** Garmin: activities consist of laps. Points without position (e.g. in a tunnel) only have a heart rate. */
const readTcx = (tcx: any): GpxTrack => {
    // a planned course has times as well, but nobody has ridden it
    if (!tcx.Activities?.Activity && tcx.Courses) throw new Error('The TCX file is a planned course - a recorded activity is needed')
    return {
        points: readPoints('TCX', asArray(tcx.Activities?.Activity).flatMap(a => asArray(a?.Lap)).flatMap(lap => asArray(lap?.Track)).flatMap(track => asArray<any>(track?.Trackpoint))
            .map(p => ({ lat: p.Position?.LatitudeDegrees, lng: p.Position?.LongitudeDegrees, time: p.Time, ele: p.AltitudeMeters })))
    }
}

/** A recorded ride: GPX or TCX, whatever the name of the file says */
export const parseGpx = (xml: string): GpxTrack => {
    const { gpx, TrainingCenterDatabase: tcx } = parseXml(xml) ?? {}
    if (gpx) return readGpx(gpx)
    if (tcx) return readTcx(tcx)
    throw new Error('Not a GPX or TCX file')
}

export const escapeXml = (s: string) => s
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
