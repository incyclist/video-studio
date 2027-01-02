/** Existing Incyclist routes, as people have written them by hand or with other programs */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { createExportJob, planCandidate, planRoute } from '../src/core/job'
import { exportState, videoKey } from '../src/core/reuse'
import { importedRecordings, importRoute, parseRouteFile, projectOfRoute } from '../src/core/routeImport'
import { placeRecordings } from '../src/core/sync'
import { buildTrack } from '../src/core/track'
import { defaultProject, type Recording } from '../src/core/types'
import { decodeXml, readRouteFiles } from '../src/main/routeFiles'

const xml = (content: string) => `<?xml version="1.0" encoding="utf-8"?>\n<gpx-import><name>DE_Somewhere</name><video-file-path>video.mp4</video-file-path>${content}</gpx-import>`
/** 1° of latitude: 111.19 km */
const lat = (metres: number) => 50 + metres / 111_195
/** one point per second at 10 m/s, `jump` metres are missing at second 60 */
const gpx = ({ timed = true, jump = 0, n = 120 } = {}) => `<gpx><trk><trkseg>${Array.from({ length: n + 1 }, (_, i) =>
    `<trkpt lat="${lat(i * 10 + (i >= 60 ? jump : 0))}" lon="8"><ele>${100 + i / 10}</ele>${timed ? `<time>${new Date(Date.UTC(2024, 5, 1, 8) + i * 1000).toISOString()}</time>` : ''}</trkpt>`).join('')}</trkseg></trk></gpx>`
const video = (duration = 120): Recording => ({ id: 'v', name: 'video.mp4', created: 0, duration, chapters: [{ path: '/r/video.mp4', start: 0, duration, fps: 30, width: 1920, height: 1080, codec: 'avc1' }] })

describe('reading', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ivs-route-'))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    test('names of HTML, translations, texts, segments and cuts', () => {
        const r = parseRouteFile(xml(`<id>x1</id><title en="The Rh&ocirc;ne &amp; more" fr="Le Rhône" /><description1>D&eacute;part</description1><next-video>other</next-video>
            <framerate>30</framerate><end-frame>3600</end-frame><elevation-shift>5</elevation-shift><cuts><cut time="0:01:00.5" /></cuts>
            <informations><information distance="120" en="Left\\nright" de="Links" /></informations><segments><segment name="Climb" start="100" end="400" /></segments>`))
        expect(r).toMatchObject({
            id: 'x1', name: 'DE_Somewhere', country: 'DE', title: { en: 'The Rhône & more', fr: 'Le Rhône' }, description: 'Départ', next: 'other', duration: 120, elevationShift: 5, cuts: [60.5],
            texts: [{ distance: 120, text: { en: 'Left\nright', de: 'Links' } }], segments: [{ name: 'Climb', start: 100, end: 400 }]
        })
        expect(parseRouteFile(xml('')).title).toBe('Somewhere')
        expect(() => parseRouteFile('<kwt><name>a</name></kwt>')).toThrow('older format')
        expect(() => parseRouteFile('<other/>')).toThrow('Not an Incyclist')
    })

    test('encodings', () => {
        const text = '<?xml version="1.0" encoding="utf-16"?><a>ä</a>'
        expect(decodeXml(Buffer.from(text))).toContain('ä')
        expect(decodeXml(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))).toContain('ä')
        expect(decodeXml(Buffer.from(text.replace('utf-16', 'iso-8859-1'), 'latin1'))).toContain('ä')
    })

    test('finds the files, also with other capital letters or in another folder', async () => {
        const file = path.join(dir, 'Route.xml')
        const read = (content: string) => { writeFileSync(file, `<gpx-import><name>a</name>${content}</gpx-import>`); return readRouteFiles(file) }
        mkdirSync(path.join(dir, 'films'))
        writeFileSync(path.join(dir, 'route.GPX'), gpx()); writeFileSync(path.join(dir, 'films', 'a.mp4'), ''); writeFileSync(path.join(dir, 'b.mp4'), '')
        expect(await read(String.raw`<video-file-path>films\A.MP4</video-file-path>`)).toMatchObject({ base: 'Route', dir, gpx: expect.stringContaining('trkpt') })
        expect((await read(String.raw`<video-file-path>films\A.MP4</video-file-path>`)).video!.toLowerCase()).toBe(path.join(dir, 'films', 'a.mp4').toLowerCase())
        expect((await read(String.raw`<video-file-path>file:///D:/old/folder/b.mp4</video-file-path>`)).video).toBe(path.join(dir, 'b.mp4'))
        expect((await read('<video-file-path>https://example.com/b.mp4</video-file-path>')).video).toBeUndefined()
        await expect(read('<video-file-path>b.mp4</video-file-path><gpx-file-path>none.gpx</gpx-file-path>')).rejects.toThrow('not found: none.gpx')
        await expect(read('<video-file-path>b.mp4</video-file-path><gpx-file-path>none.json</gpx-file-path>')).rejects.toThrow('GPX')
    })
})

describe('import', () => {
    test('without times the video is distributed over the distance', () => {
        const { points, chunks } = importRoute(parseRouteFile(xml('<framerate>30</framerate><end-frame>7200</end-frame>')), gpx({ timed: false }), { duration: 240 }, 'en')
        expect(points.at(-2)!.t - points[0].t).toBeCloseTo(240, 3)
        expect(points[60].t - points[0].t).toBeCloseTo(120, 1)
        expect(chunks).toHaveLength(1)
    })

    test('at a cut the ride goes on without video, at the usual speed', () => {
        const { points, chunks, texts } = importRoute(parseRouteFile(xml('<cuts><cut time="0:01:00"/></cuts><informations><information distance="700" en="a"/></informations>')), gpx({ jump: 500 }), { duration: 120 }, 'en')
        expect(chunks.map(c => [c.at, c.duration])).toEqual([[0, 60], [60, 60]])
        const gap = chunks[1].t0 - chunks[0].t0 - 60
        expect(gap).toBeGreaterThan(48)
        expect(gap).toBeLessThan(52)
        expect(points[60].t).toBeCloseTo(chunks[1].t0, 3)
        // Incyclist does not count the metres that were skipped
        expect(texts[0].t).toBeCloseTo(chunks[1].t0 + 10, 1)
    })

    test('elevation shift ends at a cut', () => {
        const { points } = importRoute(parseRouteFile(xml('<elevation-shift>10</elevation-shift><cuts><cut time="60"/></cuts>')), gpx({ jump: 300 }), { duration: 120 }, 'en')
        expect([points[0].ele, points[55].ele, points[60].ele, points[118].ele]).toEqual([101, 105.9, 107, 112])
    })

    const open = (content: string, options?: Parameters<typeof gpx>[0], duration = 120) =>
        projectOfRoute(defaultProject(), { dir: '/r', base: 'My route', route: parseRouteFile(xml(content)), gpx: gpx(options) }, video(duration), 1234, 'de')

    test('the project knows its video: only a change of its content needs encoding', () => {
        const { project, recordings } = open('<title de="Hier" en="Here"/><next-video>other</next-video><cuts><cut time="0:01:00"/></cuts>', { jump: 500 })
        const track = buildTrack(project.imported!.points, project.track, []), placements = placeRecordings(recordings, project.sync), [c] = project.candidates
        const record = project.exports![c.id]
        const state = (p = project) => { const { pieces, fps } = planCandidate(p.candidates[0], p, placements, track); return exportState(record, videoKey(pieces, fps, p.exportSettings), true) }
        expect(state()).toBe('ready')
        expect(record).toMatchObject({ dir: '/r', base: 'My route', video: '/r/video.mp4', imported: true, frames: [1800, 1800] })
        expect(state({ ...project, candidates: [{ ...c, name: 'Anders' }], infoTexts: [{ id: 'a', t: c.t0 + 5, text: { en: 'x' } }] })).toBe('ready')
        expect(state({ ...project, cuts: [{ id: 'k', t0: c.t0 + 20, t1: c.t0 + 30, source: 'manual', enabled: true }] })).toBe('changed')
        expect(state({ ...project, candidates: [{ ...c, t1: c.t1 - 10 }] })).toBe('changed')
        expect(planCandidate(c, project, placements, track).joins.map(j => j.marker)).toEqual([true])
        const [item] = createExportJob(project, placements, track, undefined, undefined, [c.id]).items
        expect(item).toMatchObject({ title: 'Hier', base: 'My route', next: 'other', localized: { title: { lang: 'de' } }, reuse: { keep: true, move: true } })
        // the same after it was saved and loaded
        const loaded = JSON.parse(JSON.stringify(project))
        expect(placeRecordings(importedRecordings(loaded.imported, video()), loaded.sync).map(p => p.t0)).toEqual(placements.map(p => p.t0))
    })

    test('distances and speeds stay the same', () => {
        const { project, recordings } = open('<cuts><cut time="0:01:00"/></cuts>', { jump: 500 })
        const track = buildTrack(project.imported!.points, project.track, [])
        const route = planRoute(planCandidate(project.candidates[0], project, placeRecordings(recordings, project.sync), track), track)!
        expect(Math.abs(route.distance - 1200 * 6378.1 / 6371.0088)).toBeLessThan(6)
        expect(route.points.filter(p => p.cut).map(p => p.ms)).toEqual([60_000])
        const speeds = route.points.slice(1).map((p, i) => (p.distance - route.points[i].distance) / (p.ms - route.points[i].ms) * 1000)
        expect(Math.min(...speeds)).toBeGreaterThan(9)
        expect(Math.max(...speeds)).toBeLessThan(11)
    })
})
