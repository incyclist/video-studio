/** Making faces unrecognizable: what is searched, what is found, the blur in the export and the add-on. All pictures are generated */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ADDON_VERSION } from '../src/core/addon'
import { type Box, clipTrack, HeadFinder, headAt } from '../src/core/heads'
import { STANDARD } from '../src/core/presets'
import { blursIn, divide, type Find, lengthOf, missingParts, privacyState, withFinds } from '../src/core/privacy'
import { videoKey } from '../src/core/reuse'
import { outputFps, type Piece } from '../src/core/route'
import { buildTrack } from '../src/core/track'
import { defaultProject, type Privacy, readProject } from '../src/core/types'
import { Addon } from '../src/main/addon'
import { exportCandidates } from '../src/main/exporter'
import { search } from '../src/main/faceModels'
import { runFfmpeg, setFfmpegPath } from '../src/main/ffmpeg'
import { readVideoInfo } from '../src/main/media'
import { previewPicture } from '../src/main/picture'
import { makeFakeAddon } from './fakeAddon.mjs'

const dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-privacy-')), file = (name: string) => path.join(dir, name)
beforeAll(() => setFfmpegPath(ffmpeg as unknown as string))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const box = (x: number, y: number, w: number, h: number, score = 0.9): Box => ({ x, y, w, h, score })

describe('following heads', () => {
    // somebody comes closer and leaves the picture on the right
    const person = (i: number) => { const h = 200 + i * 20; return box(900 + i * 40, 560, h * 0.4, h) }
    const face = (i: number) => { const p = person(i); return box(p.x, p.y - p.h * 0.42, p.h * 0.1, p.h * 0.12) }
    const run = (seen: (i: number) => boolean, hasFace: (i: number) => boolean) => {
        const finder = new HeadFinder(1920)
        for (let i = 0; i < 25; i++) finder.add(i / 10, hasFace(i) && seen(i) ? [face(i)] : [], seen(i) ? [person(i)] : [])
        return finder.finish(0, 2.4)
    }

    test('one find, also while the face or the person is not detected for a moment', () => {
        const heads = run(i => i !== 9 && i !== 10, i => i % 3 === 0)
        expect(heads).toHaveLength(1)
        for (let i = 0; i < 25; i++) {
            const head = headAt(heads[0], i / 10)!, f = face(i)
            expect(Math.abs(head.x * 1920 - f.x), `x of picture ${i}`).toBeLessThan(0.3 * head.size * 1080)
            expect(Math.abs(head.y * 1080 - f.y), `y of picture ${i}`).toBeLessThan(0.3 * head.size * 1080)
            expect(head.size * 1080).toBeGreaterThan(f.h)
        }
    })
    test('the cover begins earlier and ends later', () => {
        const [head] = run(i => i >= 8 && i <= 14, () => true)
        expect(head.path[0][0]).toBeCloseTo(0.5)
        expect(head.path.at(-1)![0]).toBeCloseTo(1.7)
        expect(headAt(head, 0.4)).toBeUndefined()
    })
    test('no face, no find: a sign on a pole or somebody seen from behind', () => expect(run(() => true, () => false)).toEqual([]))
    test('a face without a person is not blurred', () => {
        const finder = new HeadFinder(1920)
        for (let i = 0; i < 10; i++) finder.add(i / 10, [box(500, 500, 30, 30)], [])
        expect(finder.finish(0, 1)).toEqual([])
    })
    test('two people who pass each other both stay covered', () => {
        const finder = new HeadFinder(1920), x = (who: number, i: number) => who ? 1100 - i * 15 : 800 + i * 15, y = (who: number) => who ? 380 : 400
        for (let i = 0; i < 25; i++) finder.add(i / 10, [0, 1].map(who => box(x(who, i), y(who), 28, 36, who ? 0.95 : 0.5)), [0, 1].map(who => box(x(who, i), y(who) + 130, 160, 310)))
        const heads = finder.finish(0, 2.4)
        for (let i = 0; i < 25; i++) for (const who of [0, 1]) expect(heads.some(h => { const s = headAt(h, i / 10); return s && Math.abs(s.x * 1920 - x(who, i)) < 8 }), `person ${who} in picture ${i}`).toBe(true)
    })
})

describe('parts', () => {
    const find = (id: string, from: number, to: number, x = 0.5): Find => ({ id, file: 'a', kind: 'face', path: [[from, x, 0.5, 0.1], [to, x, 0.5, 0.1]] })
    const empty: Privacy = { blur: true, finds: [], searched: [] }

    test('only what is missing is searched, and only once', () => {
        expect(missingParts([{ file: 'a', from: 0, to: 100 }, { file: 'a', from: 50, to: 120 }, { file: 'b', from: 0, to: 5 }], [{ file: 'a', from: 20, to: 40 }]))
            .toEqual([{ file: 'a', from: 0, to: 20 }, { file: 'a', from: 40, to: 100 }, { file: 'a', from: 100, to: 120 }, { file: 'b', from: 0, to: 5 }])
        expect(missingParts([{ file: 'a', from: 0, to: 10 }], [{ file: 'a', from: 0.05, to: 9.95 }])).toEqual([])
    })
    test('long parts are divided without gaps', () => {
        const parts = divide([{ file: 'a', from: 10, to: 610 }])
        expect(parts).toHaveLength(5)
        expect(lengthOf(parts)).toBeCloseTo(600)
        expect(lengthOf(missingParts([{ file: 'a', from: 10, to: 610 }], parts))).toBe(0)
    })
    test('somebody on the edge of two parts is one find', () => {
        const first = withFinds(empty, { file: 'a', from: 0, to: 10, model: '1' }, [find('x', 8, 10), find('far', 9, 10, 0.1)])
        const both = withFinds(first, { file: 'a', from: 10, to: 20, model: '1' }, [find('y', 10, 11), find('z', 15, 16)])
        expect(both.finds.map(f => [f.id, f.path[0][0], f.path.at(-1)![0]])).toEqual([['x', 8, 11], ['far', 9, 10], ['z', 15, 16]])
        expect(both.searched).toEqual([{ file: 'a', from: 0, to: 20, model: '1' }])
        // searched again: only the finds of this part are replaced
        const again = withFinds(both, { file: 'a', from: 10, to: 20, model: '2' }, [find('new', 12, 13)])
        expect(again.finds.map(f => [f.id, f.path[0][0], f.path.at(-1)![0]])).toEqual([['x', 8, 10], ['far', 9, 10], ['new', 12, 13]])
        expect(again.searched.map(s => s.model)).toEqual(['1', '2'])
    })
    test('state and blurs', () => {
        const privacy = withFinds(empty, { file: 'a', from: 0, to: 10, model: '1' }, [find('x', 2, 3), { ...find('y', 5, 6), off: true }])
        expect(privacyState(privacy, [{ file: 'a', from: 0, to: 15 }])).toEqual({ blur: true, found: 2, blurred: 1, missing: 5, total: 15, searched: true })
        expect(privacyState(undefined, [{ file: 'a', from: 0, to: 15 }])).toEqual({ blur: false, found: 0, blurred: 0, missing: 15, total: 15, searched: false })
        expect(blursIn(privacy, { file: 'a', from: 0, to: 10 })).toHaveLength(1)
        expect(blursIn({ ...privacy, blur: false }, { file: 'a', from: 0, to: 10 })).toBeUndefined()
        expect(blursIn(privacy, { file: 'a', from: 7, to: 10 })).toBeUndefined()
    })
    test('a track is cut with a point at each edge', () => {
        const track = { path: [[0, 0, 0, 0.1], [10, 1, 1, 0.1]] as [number, number, number, number][] }
        expect(clipTrack(track, 2, 4)[0].path).toEqual([[2, 0.2, 0.2, 0.1], [4, 0.4, 0.4, 0.1]])
        expect(clipTrack(track, 10.5, 12)).toEqual([])
    })
    test('blurs need a new video, a project without them does not', () => {
        const piece: Piece = { path: 'a', start: 0, frames: 30, t: 0 }, fps = outputFps(30, STANDARD.fps), blurs = [{ path: find('x', 0, 1).path }]
        expect(videoKey([piece], fps, STANDARD)).not.toBe(videoKey([{ ...piece, blurs }], fps, STANDARD))
        expect(videoKey([piece], fps, STANDARD)).toBe(videoKey([{ ...piece, blurs: undefined }], fps, STANDARD))
        const project = defaultProject()
        expect(readProject(JSON.stringify(project))!.privacy).toBeUndefined()
        expect(readProject(JSON.stringify({ ...project, privacy: empty }))!.privacy).toEqual(empty)
    })
})

describe('in the picture', () => {
    // fine stripes, and a magenta "head" with a black line through it that moves from left to right within 4 s
    const clip = file('clip.mp4'), X = (at: number) => (200 + at * 200) / 1280
    beforeAll(async () => {
        mkdirSync(file('shots'))
        await runFfmpeg(['-y', '-f', 'lavfi', '-i', "color=gray:s=1280x720:r=30:d=4,geq=lum='if(mod(floor(X/2),2),200,40)':cb=128:cr=128", '-f', 'lavfi', '-i', 'color=magenta:s=60x60:r=30:d=4,drawbox=x=26:w=8:h=60:color=black:t=fill',
            '-filter_complex', "[0:v][1:v]overlay=x='170+200*t':y=220", '-pix_fmt', 'yuv420p', '-crf', '12', clip])
    }, 60_000)
    /** brightness of one row of the picture at this time */
    const row = async (video: string, at: number, y: number, size = '1280:720') => {
        const chunks: Buffer[] = [], [width] = size.split(':').map(Number)
        await runFfmpeg(['-ss', String(at), '-i', video, '-frames:v', '1', '-vf', `scale=${size},format=gray`, '-f', 'rawvideo', 'pipe:1'], { onData: c => chunks.push(c) })
        return Buffer.concat(chunks).subarray(y * width, (y + 1) * width)
    }
    /** difference between neighbours: high for stripes, low where it is soft */
    const detail = (line: Buffer, x: number, radius: number) => { let sum = 0; for (let i = Math.round(x - radius); i < x + radius; i++) sum += Math.abs(line[i] - line[i + 2]); return sum / (2 * radius) }

    test('the search follows it', async () => {
        const heads = await search({ ffmpeg: ffmpeg as unknown as string, addon: makeFakeAddon(file('fake')), runtime: file('fake'), file: clip, from: 0, to: 4, width: 1280, height: 720, fps: 30, hardware: false }, () => {})
        expect(heads).toHaveLength(1)
        for (const at of [0, 0.55, 2, 3.33, 3.95]) expect(headAt(heads[0], at)!.x, `at ${at} s`).toBeCloseTo(X(at), 2)
    }, 60_000)

    test('one longer picture does not change the frame rate', async () => {
        const gap = file('gap.mp4')
        await runFfmpeg(['-y', '-i', clip, '-vf', "select='not(eq(n,50))'", '-fps_mode', 'passthrough', '-bf', '0', gap])
        expect((await readVideoInfo(gap)).video).toMatchObject({ frames: 119, fps: 30 })
    }, 60_000)

    test('the export blurs it, and nothing else', async () => {
        const points = Array.from({ length: 12 }, (_, i) => ({ t: 1000 + i, lat: 50 + i * 8 / 111_195, lng: 8, ele: 200 })), track = buildTrack(points, defaultProject().track)
        const fps = outputFps(30, STANDARD.fps), blurs = [{ path: [[1, X(1), 250 / 720, 0.14], [3, X(3), 250 / 720, 0.14]] as [number, number, number, number][] }]
        // the second piece begins in the middle
        await exportCandidates({
            dir: file('x'), settings: { ...STANDARD, height: 720, speed: 'fast' }, track, items: [{
                id: 'x', title: 'x', base: 'x', country: 'DE', description: '', fps, parts: [], range: { t0: 1000, t1: 1012 }, texts: [], preview: { path: clip, time: 2, blurs },
                pieces: [{ path: clip, start: 0, frames: 60, t: 1000, blurs }, { path: clip, start: 2, frames: 60, t: 1005, marker: true, blurs }]
            }]
        }, () => {})
        const out = readdirSync(file('x'), { recursive: true }).map(f => file(`x/${f}`)).find(f => f.endsWith('.mp4'))!
        // no picture is lost, otherwise the blur is beside the head
        expect((await readVideoInfo(out)).video!.duration).toBeCloseTo(4, 2)
        for (const [at, source, hidden] of [[0.5, 0.5, false], [1.5, 1.5, true], [1.95, 1.95, true], [2.5, 2.5, true], [2.9, 2.9, true], [3.5, 3.5, false]] as const) {
            const line = await row(out, at, 250), before = await row(clip, source, 250), x = X(source) * 1280
            if (hidden) expect(detail(line, x, 14), `hidden at ${at} s`).toBeLessThan(detail(before, x, 14) / 4)
            else expect(detail(line, x, 14), `visible at ${at} s`).toBeGreaterThan(detail(before, x, 14) * 0.6)
            // the surroundings stay as they are
            expect(detail(line, x + 200, 40)).toBeGreaterThan(detail(before, x + 200, 40) * 0.6)
        }
        const picture = file('preview.jpg')
        writeFileSync(picture, await previewPicture(clip, 2, undefined, blurs))
        expect(detail(await row(picture, 0, 75, '384:216'), X(2) * 384, 5)).toBeLessThan(15)
        expect(readFileSync(out.replace('.mp4', '_preview.jpg')).equals(readFileSync(picture))).toBe(true)
    }, 120_000)
})

describe('add-on', () => {
    const folder = file('user'), content = ['first model', 'and the second one'].map(text => Buffer.from(text))
    const files = content.map((c, i) => ({ name: `${i}.onnx`, url: `https://example.org/${i}.onnx`, size: c.length, sha256: createHash('sha256').update(c).digest('hex') })), size = files[0].size + files[1].size
    const create = (reply: (url: string) => Promise<Response>, measure = async (_: string) => 1.5, available = true) => new Addon(folder, measure, reply, () => available, undefined, files)
    const good = async (url: string) => new Response(new Uint8Array(content[files.findIndex(f => f.url === url)]))
    const install = (addon: Addon, signal = new AbortController().signal) => addon.install(() => {}, signal)
    const left = () => existsSync(path.join(folder, 'privacy')) ? readdirSync(path.join(folder, 'privacy')).sort() : []

    test('nothing is left after a problem', async () => {
        await expect(install(create(async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED') }))).rejects.toMatchObject({ problem: 'offline' })
        await expect(install(create(async () => new Response('', { status: 404 })))).rejects.toMatchObject({ problem: 'server' })
        // the first one is fine
        await expect(install(create(async url => url === files[0].url ? good(url) : new Response('', { status: 404 })))).rejects.toMatchObject({ problem: 'server' })
        await expect(install(create(async () => new Response(new Uint8Array(files[0].size))))).rejects.toMatchObject({ problem: 'damaged' })
        await expect(install(create(async () => new Response(new Uint8Array(files[0].size + 1))))).rejects.toMatchObject({ problem: 'damaged' })
        await expect(install(create(good, async () => { throw new Error('blocked') }))).rejects.toMatchObject({ problem: 'start' })
        const cancelled = new AbortController()
        cancelled.abort()
        await expect(install(create(good), cancelled.signal)).rejects.toThrow('cancelled')
        expect(left()).toEqual([])
    })
    test('download, next start of the app, removal', async () => {
        const measured: string[] = [], sizes: number[] = []
        const addon = create(good, async folder => { measured.push(folder); return 1.5 })
        expect(await addon.state()).toEqual({ state: 'off', size })
        expect(await addon.install(n => sizes.push(n), new AbortController().signal)).toEqual({ state: 'on', version: ADDON_VERSION, rate: 1.5 })
        expect(sizes.at(-1)).toBe(size)
        expect(measured).toHaveLength(1)
        expect(existsSync(path.join(addon.folder, '1.onnx'))).toBe(true)
        expect(await create(good, undefined, false).state()).toEqual({ state: 'unavailable' })
        expect(left()).toEqual(['addon', 'addon.json'])
        await addon.setRate(2)
        const next = create(good)
        expect(await next.state()).toEqual({ state: 'on', version: ADDON_VERSION, rate: 2 })
        expect(await next.remove()).toEqual({ state: 'off', size })
        expect(left()).toEqual([])
    })
})
