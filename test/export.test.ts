/** Preview images and export formats, with a short generated clip */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { STANDARD } from '../src/core/presets'
import { outputFps } from '../src/core/route'
import { buildTrack } from '../src/core/track'
import { defaultProject, type ExportSettings } from '../src/core/types'
import { exportCandidates, type ExportProgress } from '../src/main/exporter'
import { runFfmpeg, setFfmpegPath } from '../src/main/ffmpeg'
import { readVideoInfo } from '../src/main/media'
import { previewPicture } from '../src/main/picture'

const dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-formats-'))
const file = (name: string) => path.join(dir, name)
const clip = file('clip.mp4')

beforeAll(async () => {
    setFfmpegPath(ffmpeg as unknown as string)
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=60:d=9', '-pix_fmt', 'yuv420p', clip])
    await runFfmpeg(['-y', '-i', clip, '-frames:v', '1', '-update', '1', file('photo.jpg')])
    await runFfmpeg(['-y', '-i', clip, '-frames:v', '1', '-update', '1', file('photo.png')])
}, 60_000)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const size = (jpg: Buffer) => { const sof = jpg.indexOf(Buffer.from([0xff, 0xc0])); return [jpg.readUInt16BE(sof + 7), jpg.readUInt16BE(sof + 5)] }

describe('preview image', () => {
    test('of a JPG, PNG, video, and behind the end of a video', async () => {
        const folder = file('Bilder ü 100%d')
        mkdirSync(folder)
        // ffmpeg would look for a numbered sequence
        const odd = path.join(folder, 'img%03d.JPG'), wrong = file('really-png.jpg')
        writeFileSync(odd, readFileSync(file('photo.jpg')))
        writeFileSync(wrong, readFileSync(file('photo.png')))
        for (const [f, time] of [[file('photo.jpg'), 0], [file('photo.png'), 0], [odd, 0], [wrong, 0], [clip, 3], [clip, 9.5]] as const) expect(size(await previewPicture(f, time)), f).toEqual([384, 216])
    })

    test('says what is wrong with other files', async () => {
        writeFileSync(file('photo.heic'), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic0000')]))
        await expect(previewPicture(file('photo.heic'), 0)).rejects.toThrow('not supported')
        writeFileSync(file('damaged.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500)]))
        await expect(previewPicture(file('damaged.jpg'), 0)).rejects.toThrow()
        await expect(previewPicture(file('missing.jpg'), 0)).rejects.toThrow()
    })
})

describe('export formats', () => {
    const points = Array.from({ length: 12 }, (_, i) => ({ t: 1000 + i, lat: 50 + i * 8 / 111_195, lng: 8, ele: 200 }))
    const track = buildTrack(points, defaultProject().track)
    const run = async (name: string, change: Partial<ExportSettings>, image?: string) => {
        const settings = { ...STANDARD, height: 720 as const, speed: 'fast' as const, ...change }, fps = outputFps(60, settings.fps), frames = 3 * Math.round(fps.num / fps.den)
        const [route] = await exportCandidates({
            dir: file(name), settings, track, items: [{
                id: name, title: name, base: name, country: 'DE', description: '', fps, parts: [], range: { t0: 1000, t1: 1012 }, texts: [], preview: { path: image ?? clip, time: 0 },
                pieces: [{ path: clip, start: 0, frames, t: 1000 }, { path: clip, start: 5, frames, t: 1005, marker: true }]
            }]
        }, () => {})
        // every frame has to be readable across the place where the pieces are joined
        const decoded: string[] = []
        await runFfmpeg(['-xerror', '-i', route.video, '-f', 'framemd5', 'pipe:1'], { onData: c => decoded.push(c.toString()) })
        const { video } = await readVideoInfo(route.video)
        expect(decoded.join('').split('\n').filter(l => /^\d/.test(l)), name).toHaveLength(2 * frames)
        expect(video!.frames, name).toBe(2 * frames)
        expect(size(readFileSync(route.preview)), name).toEqual([384, 216])
        const data = readFileSync(route.video)
        return { ...video!, bytes: data.length, keyframes: data.readUInt32BE(data.indexOf('stss') + 8) }
    }

    test('H.264, H.265, AV1, frame rate, bitrate, and the graphics card if there is one', async () => {
        const standard = await run('standard', {}, file('photo.jpg'))
        // two pieces of 3 seconds
        expect(standard).toMatchObject({ codec: 'avc1', height: 360, fps: 30, keyframes: 6 })
        expect(await run('h265', { codec: 'h265' })).toMatchObject({ codec: 'hvc1', height: 360, fps: 30 })
        expect(await run('original', { height: 0, fps: 60 })).toMatchObject({ codec: 'avc1', height: 360, fps: 60 })
        expect(await run('av1', { codec: 'av1', crf: 50, keyframes: 2 })).toMatchObject({ codec: 'av01', height: 360, fps: 30, keyframes: 4 })
        expect((await run('av1-bitrate', { codec: 'av1', mode: 'bitrate', bitrate: 1 })).bytes * 8 / 6).toBeLessThan(1.5e6)
        expect(await run('hardware-av1', { encoder: 'hardware', codec: 'av1', crf: 30 })).toMatchObject({ codec: 'av01' })
        const small = await run('bitrate', { mode: 'bitrate', bitrate: 1 })
        expect(small.bytes * 8 / 6).toBeLessThan(1.5e6)
        expect(await run('hardware', { encoder: 'hardware' })).toMatchObject({ codec: 'avc1' })
        expect(await run('hardware-h265', { encoder: 'hardware', codec: 'h265' })).toMatchObject({ codec: 'hvc1' })
    }, 120_000)

    test('a missing preview image is reported before any video is encoded', async () => {
        const progress = run('missing', {}, file('missing.jpg'))
        await expect(progress).rejects.toThrow('"missing"')
        expect(existsSync(file('missing'))).toBe(false)
    })

    const two = (name: string, second: string) => {
        const fps = outputFps(60, 0)
        const item = (id: string, image: string) => ({ id, title: id, base: id, country: 'DE', description: '', fps, parts: [], range: { t0: 1000, t1: 1012 }, texts: [], preview: { path: image, time: 0 }, pieces: [{ path: clip, start: 0, frames: 90, t: 1000 }] })
        return { dir: file(name), settings: { ...STANDARD, height: 720 as const, speed: 'fast' as const }, track, items: [item('one', file('photo.jpg')), item('two', second)] }
    }

    test('two videos: nothing is encoded if the second preview image is missing, otherwise the progress is that of both', async () => {
        const steps: ExportProgress[] = []
        await expect(exportCandidates(two('both-missing', file('missing.jpg')), p => steps.push(p))).rejects.toThrow('"two"')
        expect([steps, existsSync(file('both-missing'))]).toEqual([[], false])

        await exportCandidates(two('both', clip), p => steps.push(p))
        expect(readdirSync(file('both')).sort()).toEqual(['one', 'two'].flatMap(b => [`${b}.gpx`, `${b}.mp4`, `${b}.xml`, `${b}_preview.jpg`]))
        steps.slice(1).forEach((p, i) => expect(p.overall).toBeGreaterThanOrEqual(steps[i].overall))
        expect(steps.filter(p => p.step === 'finish').map(p => p.overall)).toEqual([0.5, 1])
        const size = ['one', 'two'].reduce((s, b) => s + readFileSync(path.join(file('both'), `${b}.mp4`)).length, 0)
        expect(steps.at(-1)!.bytes / size).toBeCloseTo(1, 1)
    }, 60_000)

    test('an exported video gets another title, other cut markers and a preview image without being encoded again', async () => {
        const dir = file('update'), first = two('update', clip)
        const done = await exportCandidates(first, () => {}), before = done.map(d => readFileSync(d.video))
        const again = (names: string[], to = dir) => ({
            ...first, dir: to, items: first.items.map((item, i) => ({ ...item, title: names[i], base: names[i], preview: { path: file('photo.png'), time: 0 },
                reuse: { video: done[i].video, base: done[i].base, size: done[i].size, frames: done[i].frames, move: to === dir } }))
        })
        // the first one gets the old name of the second one
        const updated = await exportCandidates(again(['two', 'three']), () => {})
        expect(readdirSync(dir).sort()).toEqual(['three', 'two'].flatMap(b => [`${b}.gpx`, `${b}.mp4`, `${b}.xml`, `${b}_preview.jpg`]))
        updated.forEach((u, i) => expect(readFileSync(u.video).equals(before[i])).toBe(true))
        expect(readFileSync(updated[0].xml, 'utf8')).toContain('<title>two</title>')
        expect(readFileSync(updated[0].xml, 'utf8')).toContain('two.mp4')

        await expect(exportCandidates(again(['a', 'b']), () => {})).rejects.toThrow('changed or moved')
        // nothing is lost if it fails
        expect(readdirSync(dir)).toHaveLength(8)
        const copy = { ...first, dir: file('copy'), items: first.items.map((item, i) => ({ ...item, reuse: { video: updated[i].video, base: updated[i].base, size: updated[i].size, frames: updated[i].frames, move: false } })) }
        const copied = await exportCandidates(copy, () => {})
        expect(readFileSync(copied[0].video).equals(before[0])).toBe(true)
        expect(readdirSync(dir)).toHaveLength(8)
    }, 60_000)

    test('a recording is never overwritten', async () => {
        const job = two('source', clip)
        await expect(exportCandidates({ ...job, dir: path.dirname(clip), items: [{ ...job.items[0], base: path.basename(clip, '.mp4') }] }, () => {})).rejects.toThrow('another folder')
        // nor one that is not in this video
        const other = file('other.mp4')
        writeFileSync(other, 'recording')
        await expect(exportCandidates({ ...job, dir, recordings: [clip, other], items: [{ ...job.items[0], base: 'other', video: 'replace' }] }, () => {})).rejects.toThrow('another folder')
        expect(readFileSync(other, 'utf8')).toBe('recording')
    })

    test('without the video, and next to a video that is there already', async () => {
        const job = two('without', clip), [one] = job.items, video = path.join(job.dir, 'one.mp4')
        const [first] = await exportCandidates({ ...job, items: [{ ...one, video: 'none' }] }, () => {})
        expect(first).toMatchObject({ missing: true, size: 0, duration: 3 })
        expect(readdirSync(job.dir).sort()).toEqual(['one.gpx', 'one.xml', 'one_preview.jpg'])
        const xml = readFileSync(first.xml, 'utf8'), gpx = readFileSync(path.join(job.dir, 'one.gpx'), 'utf8')
        expect(xml).toContain('<video-file-path>one.mp4<')

        writeFileSync(video, 'made with another program')
        const [kept] = await exportCandidates({ ...job, items: [{ ...one, video: 'keep' }] }, () => {})
        expect([kept.missing, kept.size, readFileSync(video, 'utf8')]).toEqual([undefined, 25, 'made with another program'])
        await expect(exportCandidates({ ...job, items: [one] }, () => {})).rejects.toThrow('exists already')

        // the video that is made later belongs to the same route
        await exportCandidates({ ...job, items: [{ ...one, video: 'replace' }] }, () => {})
        expect((await readVideoInfo(video)).video!.frames).toBe(90)
        expect([readFileSync(first.xml, 'utf8'), readFileSync(path.join(job.dir, 'one.gpx'), 'utf8')]).toEqual([xml, gpx])
    }, 60_000)

    test('a finished video is known, also if the next one is cancelled', async () => {
        const abort = new AbortController(), done: string[] = []
        await expect(exportCandidates(two('half', clip), () => {}, abort.signal, r => { done.push(r.id); abort.abort() })).rejects.toThrow('cancelled')
        expect(done).toEqual(['one'])
        expect(readdirSync(file('half')).sort()).toEqual(['one.gpx', 'one.mp4', 'one.xml', 'one_preview.jpg'])
    }, 60_000)

    test('can be cancelled before the first video', async () => {
        const abort = new AbortController()
        const job = exportCandidates(two('cancelled', clip), () => {}, abort.signal)
        abort.abort()
        await expect(job).rejects.toThrow('cancelled')
        expect(existsSync(file('cancelled'))).toBe(false)
    })
})
