/**
 * Complete run with the files of `npm run testdata` (simulated ride, every frame carries its true time as barcode)
 * and, if available, the public GoPro samples (github.com/gopro/gpmf-parser/samples) in testdata/gopro.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { distanceBetween } from '../src/core/geo'
import { parseGpx } from '../src/core/gpx'
import { createExportJob, createQuickJob } from '../src/core/job'
import { projectOfRoute } from '../src/core/routeImport'
import { suggestCandidates, suggestCuts } from '../src/core/suggest'
import { autoSync, placeRecordings } from '../src/core/sync'
import { buildTrack } from '../src/core/track'
import { defaultProject, type Project } from '../src/core/types'
import { exportCandidates, type ExportedRoute } from '../src/main/exporter'
import { setFfmpegPath } from '../src/main/ffmpeg'
import { exportQuick } from '../src/main/quick'
import { readRouteFiles } from '../src/main/routeFiles'
import { createProxy, expandFolders, measureMotion, readCopyright, readVideoInfo, scanVideos } from '../src/main/media'
// @ts-expect-error plain JavaScript, shared with the generator script
import { BLOCKS, decodeTime, simulate } from '../scripts/ride-model.mjs'

const root = path.resolve(import.meta.dirname, '..')
const data = process.env.TESTDATA ?? path.join(root, 'testdata')
const gopro = process.env.GOPRO_SAMPLES ?? path.join(data, 'gopro')
const lib = path.join(root, 'node_modules/incyclist-services/lib/cjs')
const require = createRequire(import.meta.url)

setFfmpegPath(ffmpeg as unknown as string)

describe.skipIf(!existsSync(path.join(gopro, 'hero5.mp4')))('GoPro samples', () => {
    test('GPS, clock and accelerometer are read', async () => {
        const files = readdirSync(gopro).filter(f => f.endsWith('.mp4')).map(f => path.join(gopro, f))
        const { recordings, errors } = await scanVideos(files)
        expect(errors).toEqual([])
        expect(recordings).toHaveLength(files.length)
        for (const rec of recordings) {
            expect(rec.motion?.source, rec.name).toBe('accelerometer')
            expect(Math.abs(rec.motion!.values.length - rec.duration), rec.name).toBeLessThan(3)
        }
        const hero5 = recordings.find(r => r.name === 'hero5.mp4')!
        expect(hero5.gps!.length).toBeGreaterThan(50)
        // Encinitas/Carlsbad, California; the camera clock was set to local time (UTC-7)
        expect(distanceBetween(hero5.gps![0], { lat: 33.127, lng: -117.327 })).toBeLessThan(500)
        expect(Math.abs(hero5.gpsStart! - hero5.created - 7 * 3600)).toBeLessThan(120)
    })
})

describe.skipIf(!existsSync(path.join(data, 'truth.json')))('simulated ride', () => {
    const ride = simulate()
    const out = mkdtempSync(path.join(os.tmpdir(), 'incyclist-test-'))
    let routes: ExportedRoute[], progress: number[] = []
    let project = defaultProject()
    let placements: ReturnType<typeof placeRecordings>

    beforeAll(async () => {
        // shows where the time goes if a slow computer runs into the timeout
        const start = Date.now(), done = (step: string) => console.log(`${step}: ${((Date.now() - start) / 1000).toFixed(1)} s`)
        const files = await expandFolders([data])
        expect(files.filter(f => f.endsWith('.gpx'))).toHaveLength(1)
        const { recordings, errors } = await scanVideos(files.filter(f => f.endsWith('.MP4')))
        expect(errors).toEqual([])
        expect(recordings.map(r => r.chapters.length)).toEqual([2, 1])

        await Promise.all(recordings.map(async rec => {
            // asked for twice at the same time, as it happens when files are added one after the other
            const [proxies] = await Promise.all([0, 1].map(() => Promise.all(rec.chapters.map(c => createProxy(c.path, c.duration, path.join(out, 'proxy'))))))
            done(`preview of ${rec.name}`)
            rec.motion = await measureMotion(proxies)
            done(`motion of ${rec.name}`)
        }))
        const track = buildTrack(parseGpx(readFileSync(path.join(data, 'activity_garmin.gpx'), 'utf8')).points, project.track)
        const res = autoSync(recordings, track, () => 7200)
        expect(res.method).toBe('motion')
        placements = placeRecordings(recordings, res.sync)
        const cuts = suggestCuts(track, placements, project.stops)
        const candidates = suggestCandidates(track, placements, cuts, 'Testfahrt Lahn & Ohm', () => 'DE')
        // the last one goes on over the time in which the camera was off, to have a large jump
        const [t0, t1] = [candidates[0].t1 - 80, candidates[1].t0 + 80]
        const all = { ...candidates[0], id: 'all', name: 'Alles', t0, t1, next: undefined, parts: [{ id: 'p', name: 'Mitte', t0: t0 + 10, t1: t0 + 60 }] }
        project = { ...project, cuts, candidates: [...candidates, all] }
        project.exportSettings = { ...project.exportSettings, height: 720, crf: 26 }
        project.rights = { holder: '"A & B" <C>', licence: 'CC-BY-NC-SA-4.0' }
        project.created = { all: 2020 }
        // only the second video has two texts
        project.infoTexts = [...project.candidates.map(c => ({ id: `r-${c.id}`, t: c.t0, text: {}, rights: { video: c.id, start: true } })), { id: 'i', t: candidates[1].t0 + 30, text: { de: 'Links: das Schloss\naus dem 13. Jahrhundert', en: 'On the left: the castle' } }]
        routes = await exportCandidates(createExportJob(project, placements, track, path.join(out, 'export')), p => {
            if (p.step === 'finish') done(`video ${p.item + 1}`)
            progress.push(p.progress)
        })
    }, 180_000)

    afterAll(() => rmSync(out, { recursive: true, force: true }))

    test('synchronises within a second', () => {
        placements.forEach((p, i) => expect(Math.abs(p.t0 - ride.clips[i].t0)).toBeLessThan(1.5))
    })

    test('writes XML, GPX, MP4 and preview per candidate and nothing else', async () => {
        const bases = ['DE_Alles', 'DE_Testfahrt_Lahn_Ohm_1', 'DE_Testfahrt_Lahn_Ohm_2']
        expect(readdirSync(path.join(out, 'export')).sort()).toEqual(bases.flatMap(b => [`${b}.gpx`, `${b}.mp4`, `${b}.xml`, `${b}_preview.jpg`]))
        expect(Math.max(...progress)).toBe(1)
        // width and height in the header of the JPEG
        const jpg = readFileSync(routes[0].preview), sof = jpg.indexOf(Buffer.from([0xff, 0xc0]))
        expect([jpg.readUInt16BE(sof + 7), jpg.readUInt16BE(sof + 5)]).toEqual([384, 216])
    })

    /** loads the exported file with the code of the Incyclist app */
    const importRoute = async (file: string) => {
        const { getBindings } = require(path.join(lib, 'api'))
        getBindings().path = path
        getBindings().fs = { existsFile: async (f: string) => existsSync(f) }
        getBindings().loader = { open: async (info: any) => ({ data: readFileSync(info.filename) }) }
        const { IncyclistXMLParser } = require(path.join(lib, 'routes/base/parsers/incyclist'))
        const base = path.basename(file)
        return await new IncyclistXMLParser().import({ type: 'file', filename: file, name: base, base, ext: 'xml', dir: path.dirname(file), delimiter: '/' })
    }

    test('Incyclist imports the routes', async () => {
        const byName = (part: string) => routes.find(r => r.xml.includes(part))!
        const [first, second, all] = await Promise.all(['Ohm_1', 'Ohm_2', 'Alles'].map(n => importRoute(byName(n).xml)))
        expect(first.data).toMatchObject({ id: project.candidates[0].id, title: 'Testfahrt Lahn & Ohm 1', country: 'DE', videoFormat: 'mp4', hasVideo: true, hasGpx: true })
        expect(first.data.previewUrl).toContain('DE_Testfahrt_Lahn_Ohm_1_preview.jpg')
        expect(first.data.videoUrl).toContain('DE_Testfahrt_Lahn_Ohm_1.mp4')
        expect(first.details.video.next).toBe(second.data.id)
        expect(second.details.video.next).toBeUndefined()

        // every cut of the file is applied: Incyclist skips those it does not understand
        for (const [route, parsed] of [[byName('Ohm_1'), first], [byName('Ohm_2'), second], [byName('Alles'), all]] as const) {
            const cuts = readFileSync(route.xml, 'utf8').match(/<cut /g)?.length ?? 0
            expect(parsed.details.points.filter((p: any) => p.isCut), route.title).toHaveLength(cuts)
            expect(Math.abs(parsed.data.distance - route.distance), route.title).toBeLessThan(1)
            for (const p of parsed.details.points) expect(Math.abs(p.slope)).toBeLessThan(25)
            // Incyclist does not calculate the speed of the last one
            for (const m of parsed.details.video.mappings.slice(0, -1)) expect(m.videoSpeed).toBeLessThan(65)
        }
        expect(all.details.points.some((p: any) => p.isCut)).toBe(true)
        expect(all.data.distance).toBeLessThan(160 * 12)
        const [part] = all.data.segments
        expect(part.name).toBe('Mitte')
        expect(Number(part.end)).toBeGreaterThan(Number(part.start) + 150)
    })

    test('Incyclist shows the info texts at their places', async () => {
        const year = new Date().getFullYear(), licence = { distance: 0, localizedText: { en: String.raw`© ${year} "A & B" <C>\nLicence: CC BY-NC-SA 4.0`, de: String.raw`© ${year} "A & B" <C>\nLizenz: CC BY-NC-SA 4.0` } }
        const texts = async (id: string) => (await importRoute(routes.find(r => r.id === id)!.xml)).details.infoTexts
        expect(await texts(project.candidates[0].id)).toMatchObject([licence])
        const second = await texts(project.candidates[1].id)
        expect(second).toHaveLength(2)
        expect(second[0]).toMatchObject(licence)
        expect(second[1].distance).toBeGreaterThan(50)
        // Incyclist makes line breaks of the two characters
        expect(second[1].localizedText).toEqual({ de: String.raw`Links: das Schloss\naus dem 13. Jahrhundert`, en: 'On the left: the castle' })
    })

    test('a finished route can be opened again and updated, its video stays the same', async () => {
        const dir = path.join(out, 'again'), old = routes.find(r => r.title === 'Alles')!
        mkdirSync(dir)
        for (const f of [old.xml, old.xml.replace(/xml$/, 'gpx'), old.video, old.preview]) copyFileSync(f, path.join(dir, path.basename(f)))
        const files = await readRouteFiles(path.join(dir, path.basename(old.xml)))
        const { recordings: [rec] } = await scanVideos([files.video!])
        const res = projectOfRoute(defaultProject(), files, rec, old.size, 'de'), [c] = res.project.candidates
        expect(c).toMatchObject({ id: 'all', name: 'Alles', country: 'DE', previewImage: path.join(dir, path.basename(old.preview)) })
        expect(res.project.infoTexts).toHaveLength(2)
        // not a text of the user, it goes on following the fields
        expect(res.project).toMatchObject({ rights: project.rights, created: { all: 2020 }, infoTexts: [{ text: {}, rights: { video: 'all', start: true } }, {}] })
        const changed = { ...res.project, candidates: [{ ...c, name: 'Neuer Titel' }] }
        const track = buildTrack(changed.imported!.points, changed.track)
        const [updated] = await exportCandidates(createExportJob(changed, placeRecordings(res.recordings, changed.sync), track, undefined, undefined, [c.id]), () => {})
        expect(readdirSync(dir)).toHaveLength(4)
        expect(readFileSync(updated.video).equals(readFileSync(old.video))).toBe(true)

        const [before, after] = [await importRoute(old.xml), await importRoute(updated.xml)]
        expect(after.data).toMatchObject({ id: 'all', title: 'Neuer Titel', country: 'DE' })
        expect(Math.abs(after.data.distance / before.data.distance - 1)).toBeLessThan(0.01)
        expect(updated.duration).toBeCloseTo(old.duration, 1)
        const cuts = (file: string) => readFileSync(file, 'utf8').match(/<cut .*>/g)
        const times = (r: any) => r.details.points.flatMap((p: any, i: number) => p.isCut ? [r.details.video.mappings[i].time] : [])
        expect(cuts(updated.xml)).toHaveLength(cuts(old.xml)!.length)
        times(after).forEach((t: number, i: number) => expect(Math.abs(t - times(before)[i])).toBeLessThan(0.05))
        expect(Math.abs(after.details.infoTexts[1].distance - before.details.infoTexts[1].distance)).toBeLessThan(15)
        // the same picture at the same place
        const at = (r: any, time: number) => r.details.points[r.details.video.mappings.findIndex((m: any) => m.time >= time)]
        for (let time = 5; time < old.duration - 5; time += 5) expect(distanceBetween(at(before, time), at(after, time)), `${time} s`).toBeLessThan(12)
    }, 60_000)

    test('Incyclist plays the video: the new one gets another name, the other files keep theirs', async () => {
        const dir = path.join(out, 'installed'), track = buildTrack(parseGpx(readFileSync(path.join(data, 'activity_garmin.gpx'), 'utf8')).points, project.track), [c] = project.candidates
        const jobOf = (p: Project, ready: string[] = []) => createExportJob({ ...p, exportSettings: { ...p.exportSettings, height: 480, speed: 'ultrafast' } }, placements, track, dir, c.id, ready, [c.id])
        const [first] = await exportCandidates(jobOf(project), () => {}), before = readFileSync(first.video)
        const installed = { ...project, candidates: project.candidates.map(o => o === c ? { ...o, name: 'Neu' } : o), exports: { [c.id]: { dir, base: first.base, key: first.key!, frames: first.frames, size: first.size } } }
        const job = jobOf(installed), videoName = `${first.base}_v2.mp4`
        const [second] = await exportCandidates({ ...job, items: job.items.map(i => ({ ...i, videoName })) }, () => {})
        expect(readdirSync(dir).sort()).toEqual([`${first.base}.gpx`, `${first.base}.mp4`, `${first.base}.xml`, `${first.base}_preview.jpg`, videoName].sort())
        expect(readFileSync(first.video).equals(before)).toBe(true)
        expect(second.stamp).not.toBe(first.stamp)
        expect((await importRoute(second.xml)).data).toMatchObject({ title: 'Neu', id: c.id, videoUrl: expect.stringContaining(videoName) })
        // only the description has changed, and the route is not in Incyclist any more: the older video stays as well
        const removed = { ...installed, exports: { [c.id]: { ...installed.exports[c.id], video: second.video, frames: second.frames, size: second.size } } }
        const last = createExportJob({ ...removed, exportSettings: job.settings }, placements, track, undefined, c.id, [c.id])
        await exportCandidates(last, () => {})
        expect(readdirSync(dir).sort()).toEqual(['DE_Neu.gpx', 'DE_Neu.xml', 'DE_Neu_preview.jpg', `${first.base}.mp4`, videoName].sort())
    }, 60_000)

    test('every video that is written says who owns it, the original stays as it is', async () => {
        const year = new Date().getFullYear(), tag = (from: string) => `© ${from}${year} "A & B" <C>. Licence: CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/`
        const old = routes.find(r => r.title === 'Alles')!, before = readFileSync(old.video)
        expect(await readCopyright(old.video)).toBe(tag('2020–'))
        expect(await readCopyright(routes.find(r => r.title !== 'Alles')!.video)).toBe(tag(''))

        const files = await readRouteFiles(old.xml), { recordings: [rec] } = await scanVideos([files.video!])
        const res = projectOfRoute(defaultProject(), files, rec, old.size, 'de'), dir = path.join(out, 'copy')
        const copy = async (rights: Project['rights']) => {
            const changed = { ...res.project, rights }, track = buildTrack(changed.imported!.points, changed.track)
            return (await exportCandidates(createExportJob(changed, placeRecordings(res.recordings, changed.sync), track, dir, undefined, ['all']), () => {}))[0]
        }
        const jane = await copy({ holder: 'Jane = Doe; #1' })
        expect(await readCopyright(jane.video)).toBe(`© 2020–${year} Jane = Doe; #1`)
        expect((await readVideoInfo(jane.video)).video!.frames).toBe((await readVideoInfo(old.video)).video!.frames)
        expect(jane.duration).toBeCloseTo(old.duration, 1)
        // nothing was chosen: the copy is the same file
        rmSync(dir, { recursive: true })
        expect(readFileSync((await copy(project.rights)).video).equals(before)).toBe(true)
        expect(readFileSync(old.video).equals(before)).toBe(true)
    }, 60_000)

    test('quick preview: small, with its own names, replaced by the next one', async () => {
        const root = path.join(out, 'quick'), id = project.candidates[0].id, track = buildTrack(parseGpx(readFileSync(path.join(data, 'activity_garmin.gpx'), 'utf8')).points, project.track)
        // the small version that the camera writes
        const lrv = path.join(out, 'GL.LRV'), chapter = placements[0].rec.chapters[0]
        execFileSync(ffmpeg as unknown as string, ['-v', 'error', '-i', chapter.path, '-vf', 'scale=-2:240', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'mp4', lrv])
        const withLrv = placements.map((p, i) => i ? p : { ...p, rec: { ...p.rec, chapters: p.rec.chapters.map((c, k) => k ? c : { ...c, lrv }) } })
        const quick = async (name: string) => {
            const job = createQuickJob({ ...project, candidates: project.candidates.map(c => c.id === id ? { ...c, name } : c) }, withLrv, track, id)
            expect(job.items[0].pieces.some(p => p.path === lrv)).toBe(true)
            expect(job.items[0].preview.path).not.toBe(lrv)
            return (await exportQuick(job, root, () => {}))[0]
        }
        const first = await quick('Alt'), folder = path.dirname(first.xml)
        writeFileSync(path.join(folder, 'note.txt'), 'of the user')
        const route = await quick('Neu')
        // Incyclist may still play the first one: nothing is written over it
        expect(readdirSync(folder).sort()).toEqual(['DE_Alt_quick.gpx', 'DE_Alt_quick.mp4', 'DE_Alt_quick.xml', 'DE_Alt_quick_preview.jpg', 'DE_Alt_quick_v2.mp4', 'note.txt'])
        expect(readFileSync(route.xml, 'utf8')).toContain('<video-file-path>DE_Alt_quick_v2.mp4</video-file-path>')
        expect(readdirSync(root)).toHaveLength(1)
        expect((await readVideoInfo(route.video)).video!.height).toBeLessThanOrEqual(480)
        const full = routes.find(r => r.id === id)!, [a, b] = [await importRoute(full.xml), await importRoute(route.xml)]
        expect(b.data).toMatchObject({ id, title: 'Neu (Preview)' })
        expect(route.duration).toBeCloseTo(full.duration, 1)
        expect(Math.abs(b.data.distance / a.data.distance - 1)).toBeLessThan(0.01)
        expect(b.details.infoTexts).toEqual(a.details.infoTexts)
    }, 60_000)

    test('position in the route fits to the picture for the whole video', async () => {
        const { VideoSyncHelper } = require(path.join(lib, 'video/VideoSyncHelper'))
        for (const route of routes) {
            const { data: description, details } = await importRoute(route.xml)
            const helper = new VideoSyncHelper({ description, details, points: details.points }, 0, {})
            const info = await readVideoInfo(route.video)
            expect(info.video!.frames / info.video!.fps).toBeCloseTo(route.duration, 1)

            // read the barcode of one frame per second
            const raw = execFileSync(ffmpeg as unknown as string, ['-v', 'error', '-i', route.video, '-vf', `select='not(mod(n,30))',crop=iw:4:0:6,scale=${BLOCKS * 8}:1:flags=area,format=gray`,
                '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 })
            const errors: number[] = [], jumps: number[] = []
            let last: number | undefined
            for (let i = 0; i < raw.length / (BLOCKS * 8); i++) {
                const bits = Array.from({ length: BLOCKS }, (_, b) => raw[i * BLOCKS * 8 + b * 8 + 4] > 128 ? 1 : 0)
                const t = decodeTime(bits)
                expect(t, `barcode of frame ${i * 30}`).toBeDefined()
                const videoTime = i * 30 * 1001 / 30000
                const distance = helper.getPositionByVideoTime(videoTime)
                const point = details.points.reduce((b: any, p: any) => Math.abs(p.routeDistance - distance) < Math.abs(b.routeDistance - distance) ? p : b)
                // less than a second before a cut the closest point can be the one behind it
                const cut = details.points.some((p: any) => p.isCut && details.video.mappings[p.cnt].time - videoTime > 0 && details.video.mappings[p.cnt].time - videoTime < 1.6)
                if (!cut) errors.push(distanceBetween(point, ride.at(t)))
                if (last !== undefined && t! - last > 2) jumps.push(t! - last)
                last = t
                expect(ride.at(t).v, 'no standing bike in the video').toBeGreaterThan(0.3)
            }
            errors.sort((a, b) => a - b)
            console.info(`${path.basename(route.video)}: ${route.distance.toFixed(0)} m, ${errors.length} s, ${jumps.length} cuts, position error median ${errors[errors.length >> 1].toFixed(1)} m, max ${errors.at(-1)!.toFixed(1)} m`)
            expect(errors[errors.length >> 1]).toBeLessThan(10)
            expect(errors.at(-1)!).toBeLessThan(25)
        }
    }, 60_000)
})
