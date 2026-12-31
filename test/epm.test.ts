// Routes in the format EPM/EPP: read, converted and loaded again with the parsers of Incyclist
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createExportJob, createQuickJob } from '../src/core/job'
import { distanceAt, parseEpp, rideOf, timeAt } from '../src/core/program'
import { parseRouteFile, projectOfRoute } from '../src/core/routeImport'
import { placeRecordings } from '../src/core/sync'
import { buildTrack } from '../src/core/track'
import { defaultProject, type Project, readProject } from '../src/core/types'
import { exportCandidates } from '../src/main/exporter'
import { setFfmpegPath } from '../src/main/ffmpeg'
import { readCopyright, readVideoInfo, scanVideos } from '../src/main/media'
import { exportQuick } from '../src/main/quick'
import { readRouteFiles } from '../src/main/routeFiles'

const require = createRequire(import.meta.url), lib = path.join(path.resolve(import.meta.dirname, '..'), 'node_modules/incyclist-services/lib/cjs')
const SECONDS = 40, FPS = 25

/** an entry every 50 m, and one of another kind */
const epp = (heights: number[], version = 7) => {
    const data = Buffer.alloc(388 + (heights.length + 1) * 12)
    data.write('EW2_EUP ', 0, 'latin1'); data.writeUInt32LE(version, 8); data.write('Test', 20, 'latin1'); data.writeUInt32LE(50, 360)
    heights.forEach((h, i) => { const at = 388 + i * 12; data.writeUInt32LE(50, at); data.writeFloatLE(h, at + 4) })
    data.writeUInt32LE(7, 388 + heights.length * 12)
    return data
}
const HEIGHTS = [100, 102, 105, 104, 104, 108, 110, 111, 112, 113, 114]
const epm = (video: string, content = '', mappings = '<mapping frame="0" dpf="0.4" /><mapping frame="250" dpf="0.2" /><mapping frame="500" dpf="0.4" /><mapping frame="501" dpf="0.4" />') => `\uFEFF<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<roadmovie><name>DE_Old Film</name><id>abc123</id><fileId /><video-file-path>C:\\films\\${video}</video-file-path><framerate>25</framerate><start-frame>0</start-frame><end-frame>77</end-frame>
<mappings>${mappings}</mappings><segments><segment name="Climb" start="60" end="180" /></segments><marks /><informations><information distance="120" text="Castle\\non the left" /></informations>${content}</roadmovie>`
const positions = (comma: boolean) => `<positions>${Array.from({ length: 38 }, (_, i) => `<position distance="${i * 10}" lat="${(50 + i * 10 / 111_319.5).toFixed(8)}" lon="8.5" height="0" />`).join('')}</positions>`.replaceAll(comma ? '.' : '\0', ',')

/** loads a file with the code of the Incyclist app */
const importRoute = async (file: string) => {
    const { getBindings } = require(path.join(lib, 'api'))
    getBindings().path = path
    getBindings().fs = { existsFile: async (f: string) => existsSync(f) }
    getBindings().loader = { open: async (info: any) => ({ data: readFileSync(info.filename) }) }
    const ext = path.extname(file).slice(1), type = ext === 'epm' ? 'epm' : readFileSync(file, 'utf8').includes('<kwt>') ? 'kwt' : 'incyclist'
    const parsers = require(path.join(lib, `routes/base/parsers/${type}`)), base = path.basename(file)
    return await new parsers[{ epm: 'EPMParser', kwt: 'KWTParser', incyclist: 'IncyclistXMLParser' }[type]]().import({ type: 'file', filename: file, url: undefined, name: base, base, ext, dir: path.dirname(file), delimiter: '/' })
}

describe('reading', () => {
    test('EPP: elevation every 50 m', () => {
        expect(parseEpp(epp(HEIGHTS))).toEqual(HEIGHTS.map((h, i) => [i * 50, h]))
        expect(() => parseEpp(epp(HEIGHTS, 6))).toThrow('only version 7')
        expect(() => parseEpp(Buffer.from('something else'))).toThrow('Not an EPP file')
    })

    test('EPM: distance and time in the video', () => {
        const route = parseRouteFile(epm('a.avi'), parseEpp(epp(HEIGHTS)))
        expect(route).toMatchObject({ id: 'abc123', title: 'Old Film', country: 'DE', foreign: true, texts: [{ distance: 120, text: { en: 'Castle\non the left' } }], segments: [{ name: 'Climb', start: 60, end: 180 }] })
        const ride = rideOf(route.program!, SECONDS)
        // 10 m/s, then 5 m/s, then 10 m/s until the end of the video
        expect([5, 10, 20, 30, 40].map(t => Math.round(distanceAt(ride, t)))).toEqual([50, 100, 150, 250, 350])
        expect([0, 125, 350, 999].map(d => Math.round(timeAt(ride, d)))).toEqual([0, 15, 40, 40])
        const metres = rideOf({ ...route.program!, mappings: [{ frame: 0, distance: 0 }, { frame: 250, distance: 100 }, { frame: 275, distance: 120 }] }, 20)
        expect(metres.at(-1)).toEqual({ time: 20, distance: 300 })
        // the last one is wrong in some files
        expect(parseRouteFile(epm('a.avi', '', '<mapping frame="0" distance="0" /><mapping frame="250" distance="100" /><mapping frame="77" distance="105" />'), [[0, 1], [50, 2]]).program!.mappings).toHaveLength(2)
    })

    test('says what is missing', () => {
        expect(() => parseRouteFile(epm('a.avi', '', ''), [[0, 1], [50, 2]])).toThrow('how fast')
        expect(() => parseRouteFile(epm('a.avi'), [])).toThrow('elevation')
    })
})

describe('converting', () => {
    let dir: string
    const run = (...args: string[]) => execFileSync(ffmpeg as unknown as string, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=360x288:r=${FPS}:d=${SECONDS}`, ...args])
    beforeAll(() => {
        setFfmpegPath(ffmpeg as unknown as string)
        dir = mkdtempSync(path.join(os.tmpdir(), 'ivs-epm-'))
        // an old film: its pixels are twice as wide as high
        run('-vf', 'setsar=2/1', '-c:v', 'mpeg4', '-q:v', '5', path.join(dir, 'Film.avi'))
        // ffmpeg would skip its first pictures
        run('-c:v', 'libx264', '-preset', 'veryfast', '-bf', '2', '-g', '100', '-pix_fmt', 'yuv420p', path.join(dir, 'Newer.avi'))
        run('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(dir, 'Film.mp4'))
        for (const [name, content] of [['Blind', epm('Film.avi')], ['Gps', epm('newer.avi', positions(true)).replace('dpf="0.2"', 'dpf="0,2"')], ['Ready', epm('Film.mp4')], ['ReadyGps', epm('Film.mp4', positions(false))]]) {
            writeFileSync(path.join(dir, `${name}.epm`), content); writeFileSync(path.join(dir, `${name}.${name === 'Gps' ? 'EPP' : 'epp'}`), epp(HEIGHTS))
        }
    })
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    const open = async (file: string) => {
        const files = await readRouteFiles(file), { recordings: [rec], errors } = await scanVideos([files.video!])
        expect(errors).toEqual([])
        const res = projectOfRoute(defaultProject(), files, rec, readFileSync(files.video!).length, 'de')
        return { ...res, project: readProject(JSON.stringify(res.project))! }
    }
    const jobOf = (project: Project, recordings: Parameters<typeof placeRecordings>[0], to: string | undefined, ready: string[] = [], quick = false) => {
        const track = buildTrack(project.imported!.points, project.track), placements = placeRecordings(recordings, project.sync)
        return quick ? createQuickJob(project, placements, track) : createExportJob(project, placements, track, to, undefined, ready)
    }
    const originals = () => ['Film.avi', 'Film.mp4', 'Blind.epm', 'Blind.epp', 'Ready.epm'].map(f => readFileSync(path.join(dir, f)))

    test('AVI without positions: MP4, and speed and elevation as in the original', async () => {
        const before = originals(), out = path.join(dir, 'blind'), { project, recordings } = await open(path.join(dir, 'Blind.epm'))
        expect((await readVideoInfo(path.join(dir, 'Film.avi'))).video).toMatchObject({ codec: 'mpeg4', width: 720, height: 288, fps: 25, frames: SECONDS * FPS })
        expect(project.exports).toBeUndefined()
        const [c] = project.candidates, changed = { ...project, rights: { holder: 'Jane Doe' }, candidates: [{ ...c, name: 'New title' }] }
        const [res] = await exportCandidates(jobOf(changed, recordings, out), () => {})
        expect(readdirSync(out).sort()).toEqual(['DE_New_title.mp4', 'DE_New_title.xml', 'DE_New_title_preview.jpg'])
        const { video } = await readVideoInfo(res.video)
        expect(video).toMatchObject({ codec: 'avc1', width: 720, height: 288, fps: 25, frames: SECONDS * FPS })
        expect(await readCopyright(res.video)).toContain('Jane Doe')

        const a = await importRoute(path.join(dir, 'Blind.epm')), b = await importRoute(res.xml)
        expect(b.data).toMatchObject({ id: 'abc123', localizedTitle: { en: 'New title' }, country: 'DE', videoFormat: 'mp4' })
        expect(b.data.distance).toBeCloseTo(350, 0)
        expect(b.details.video.mappings.map((m: any) => m.time)).toEqual(a.details.video.mappings.map((m: any) => m.time))
        expect(b.data.points.map((p: any) => p.routeDistance)).toEqual(a.data.points.map((p: any) => p.routeDistance))
        b.data.points.forEach((p: any, i: number) => expect(p.elevation).toBeCloseTo(a.data.points[i].elevation, 2))
        expect(b.details.infoTexts).toMatchObject([{ distance: 120, localizedText: { en: String.raw`Castle\non the left` } }])
        expect(b.data.segments).toMatchObject([{ name: 'Climb', start: '60', end: '180' }])
        expect(originals().every((f, i) => f.equals(before[i]))).toBe(true)

        // and it can be opened again
        const again = await open(res.xml)
        expect(again.project).toMatchObject({ imported: { program: project.imported!.program }, rights: { holder: 'Jane Doe' } })
        expect(again.project.exports?.abc123).toMatchObject({ base: 'DE_New_title', frames: [SECONDS * FPS] })
        const [updated] = await exportCandidates(jobOf(again.project, again.recordings, undefined, ['abc123']), () => {})
        expect(readdirSync(out)).toHaveLength(3)
        expect((await importRoute(updated.xml)).details.video.mappings).toEqual(b.details.video.mappings)
    }, 60_000)

    test('AVI with positions: a normal route', async () => {
        const out = path.join(dir, 'gps'), { project, recordings } = await open(path.join(dir, 'Gps.epm'))
        expect(project.imported!.program).toBeUndefined()
        const [res] = await exportCandidates(jobOf(project, recordings, out), () => {})
        expect(readdirSync(out).sort()).toEqual(['DE_Old_Film.gpx', 'DE_Old_Film.mp4', 'DE_Old_Film.xml', 'DE_Old_Film_preview.jpg'])
        expect((await readVideoInfo(res.video)).video!.frames).toBe(SECONDS * FPS)
        const { data, details } = await importRoute(res.xml)
        expect(data).toMatchObject({ id: 'abc123', hasGpx: true })
        expect(Math.abs(data.distance - 350)).toBeLessThan(5)
        const { mappings } = details.video, at = (time: number) => details.points[mappings.findIndex((m: any) => m.time >= time)]
        for (const [time, distance, height] of [[5, 50, 102], [10, 100, 105], [20, 150, 104], [30, 250, 108]]) {
            expect(Math.abs(at(time).routeDistance - distance), `${time} s`).toBeLessThan(6)
            expect(Math.abs(at(time).elevation - height), `${time} s`).toBeLessThan(1)
        }
        expect(Math.abs(details.infoTexts[0].distance - 120)).toBeLessThan(10)
    }, 60_000)

    test('an MP4 is used as it is and never changed', async () => {
        const before = originals()
        for (const name of ['Ready', 'ReadyGps']) {
            const { project, recordings } = await open(path.join(dir, `${name}.epm`)), [c] = project.candidates
            const record = project.exports![c.id], files = name === 'Ready' ? 3 : 4
            expect(record).toMatchObject({ imported: true, video: path.join(dir, 'Film.mp4') })
            const next = readdirSync(dir).length, job = jobOf(project, recordings, undefined, [c.id])
            const [res] = await exportCandidates(job, () => {})
            expect(res.video).toBe(path.join(dir, 'Film.mp4'))
            // the video is there already
            expect(readdirSync(dir)).toHaveLength(next + files - 1)
            expect((await importRoute(res.xml)).data.videoUrl).toContain('Film.mp4')
            const [copy] = await exportCandidates(jobOf(project, recordings, path.join(dir, `copy${name}`), [c.id]), () => {})
            expect(readdirSync(path.dirname(copy.xml))).toHaveLength(files)
            for (const f of [res.xml, res.preview, res.xml.replace('.xml', '.gpx')]) rmSync(f, { force: true })
        }
        expect(originals().every((f, i) => f.equals(before[i]))).toBe(true)
    }, 60_000)

    test('quick preview', async () => {
        const { project, recordings } = await open(path.join(dir, 'Blind.epm'))
        const [res] = await exportQuick(jobOf(project, recordings, undefined, [], true), path.join(dir, 'quick'), () => {})
        expect(readdirSync(path.dirname(res.xml)).sort()).toEqual(['DE_Old_Film_quick.mp4', 'DE_Old_Film_quick.xml', 'DE_Old_Film_quick_preview.jpg'])
    }, 60_000)

    test('the EPP file has to be there', async () => {
        const alone = path.join(dir, 'alone')
        mkdirSync(alone); copyFileSync(path.join(dir, 'Blind.epm'), path.join(alone, 'Blind.epm'))
        await expect(readRouteFiles(path.join(alone, 'Blind.epm'))).rejects.toThrow('Blind.epp')
    })
})
