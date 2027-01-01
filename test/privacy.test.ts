/** Making faces unrecognizable: what is searched, what is found, the blur in the export and the add-on. All pictures are generated */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ADDON_VERSION } from '../src/core/addon'
import { type Box, clipTrack, HeadFinder, headAt, isFace } from '../src/core/heads'
import { STANDARD } from '../src/core/presets'
import { bestMoment, blursIn, divide, type Find, lengthOf, missingParts, privacyState, span, withBox, withCorrections, withEdge, withFinds } from '../src/core/privacy'
import { videoKey } from '../src/core/reuse'
import { outputFps, type Piece } from '../src/core/route'
import { buildTrack } from '../src/core/track'
import { defaultProject, type Privacy, readProject } from '../src/core/types'
import { Addon } from '../src/main/addon'
import { exportCandidates } from '../src/main/exporter'
import { search } from '../src/main/faceModels'
import { followBox } from '../src/main/followBox'
import { runFfmpeg, setFfmpegPath } from '../src/main/ffmpeg'
import { readVideoInfo } from '../src/main/media'
import { detailPicture, previewPicture } from '../src/main/picture'
import { makeFakeAddon } from './fakeAddon.mjs'

const dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-privacy-')), file = (name: string) => path.join(dir, name)
beforeAll(() => setFfmpegPath(ffmpeg as unknown as string))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const box = (x: number, y: number, w: number, h: number, score = 0.9): Box => ({ x, y, w, h, score })

describe('following heads', () => {
    /** every face passes the second look, unless `look` says something else */
    const see = (finder: HeadFinder, at: number, faces: Box[], people: Box[], look = (_: Box) => true) => { for (const { face, confirm } of finder.add(at, faces, people)) if (look(face)) confirm() }
    // somebody comes closer and leaves the picture on the right
    const person = (i: number) => { const h = 200 + i * 20; return box(900 + i * 40, 560, h * 0.4, h) }
    const face = (i: number) => { const p = person(i); return box(p.x, p.y - p.h * 0.42, p.h * 0.1, p.h * 0.12) }
    const run = (seen: (i: number) => boolean, hasFace: (i: number) => boolean) => {
        const finder = new HeadFinder(1920)
        for (let i = 0; i < 25; i++) see(finder, i / 10, hasFace(i) && seen(i) ? [face(i)] : [], seen(i) ? [person(i)] : [])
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
        for (let i = 0; i < 10; i++) see(finder, i / 10, [box(500, 500, 30, 30)], [])
        expect(finder.finish(0, 1)).toEqual([])
    })
    test('what is not a face when it is enlarged is not blurred, and no sign that looks like one', () => {
        const found = (person: number, look: boolean) => {
            const finder = new HeadFinder(1920)
            for (let i = 0; i < 8; i++) see(finder, i / 10, [box(900, 400, 28, 36, 0.8)], [box(900, 530, 120, 310, person)], () => look)
            return finder.finish(0, 1).length
        }
        expect(found(0.9, false)).toBe(0)
        expect(found(0.9, true)).toBe(1)
        expect(found(0.25, true)).toBe(0)
        // scores of a cyclist, a car behind a pole and a parked motorbike
        expect([[0.81, 0.89, 0.88], [0.04, 0.12, 0.19], [0.33, 0.57, 0.85]].map(isFace)).toEqual([true, false, false])
    })
    test('somebody with a bike has two boxes and stays one find, the blur follows the face', () => {
        const finder = new HeadFinder(1920), x = (i: number) => 900 - i * 10
        // the face belongs to one box or the other
        for (let i = 0; i < 20; i++) see(finder, i / 20, [box(x(i), 400, 28, 36)], i % 6 < 3 ? [box(x(i), 530, 100, 310), box(x(i) - 60, 530, 300, 320)] : [box(x(i) - 40, 530, 260, 320)])
        const heads = finder.finish(0, 1)
        expect(heads).toHaveLength(1)
        for (let i = 0; i < 20; i++) expect(Math.abs(headAt(heads[0], i / 20)!.x * 1920 - x(i)), `picture ${i}`).toBeLessThan(6)
    })
    test('two people close together are two finds', () => {
        const finder = new HeadFinder(1920)
        for (let i = 0; i < 20; i++) see(finder, i / 20, [0, 60].map(d => box(900 + d + i, 400, 28, 36)), [0, 60].map(d => box(900 + d + i, 530, 120, 310)))
        expect(finder.finish(0, 1)).toHaveLength(2)
    })
    test('two people who pass each other both stay covered', () => {
        const finder = new HeadFinder(1920), x = (who: number, i: number) => who ? 1100 - i * 15 : 800 + i * 15, y = (who: number) => who ? 380 : 400
        for (let i = 0; i < 25; i++) see(finder, i / 10, [0, 1].map(who => box(x(who, i), y(who), 28, 36, who ? 0.95 : 0.5)), [0, 1].map(who => box(x(who, i), y(who) + 130, 160, 310)))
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
        expect(privacyState(privacy, [{ file: 'a', from: 0, to: 15 }])).toEqual({ blur: true, found: 1, blurred: 1, missing: 5, total: 15, searched: true })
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

describe('corrections', () => {
    type Path = Find['path']
    const find = (id: string, from: number, to: number, more: Partial<Find> = {}, x = 0.5): Find => ({ id, file: 'a', kind: 'face', path: [[from, x, 0.5, 0.1], [to, x, 0.5, 0.1]], ...more })
    const empty: Privacy = { blur: true, finds: [], searched: [] }, ids = (p: Privacy) => p.finds.map(f => f.id)

    test('a new search keeps them', () => {
        const again = (finds: Find[], found: Find[]) => withFinds({ ...empty, finds }, { file: 'a', from: 0, to: 20, model: '2' }, found)
        // taken away: the same place stays away, another person at the same time does not
        const away = again([find('off', 2, 4, { off: true }), find('old', 6, 7)], [find('same', 2.1, 4.2), find('other', 2, 4, {}, 0.8), find('new', 6, 7)])
        expect(ids(away).sort()).toEqual(['new', 'off', 'other'])
        expect(away.finds.find(f => f.id === 'off')!.off).toBe(true)
        // only a short part of it was taken away
        expect(ids(again([find('off', 2, 4, { off: true })], [find('long', 2, 12)]))).toContain('long')
        expect(ids(again([find('short', 2, 3, { changed: true })], [find('same', 2, 5)]))).toEqual(['short'])
        // by hand: only what lies completely below it is not needed
        const hand = find('hand', 2, 6, { kind: 'manual', path: [[2, 0.5, 0.5, 0.3], [6, 0.5, 0.5, 0.3]] })
        expect(ids(again([hand], [find('inside', 3, 5), find('longer', 3, 7)]))).toEqual(['hand', 'longer'])
    })
    test('who is taken away stays away when the search goes on in the next part', () => {
        const next = (off: Partial<Find>) => withFinds({ ...empty, finds: [find('x', 8, 10, off)] }, { file: 'a', from: 10, to: 20, model: '1' }, [find('y', 10, 11)]).finds
        expect(next({ off: true })).toMatchObject([{ id: 'x', off: true, path: [[8], [10], [11]].map(([at]) => expect.arrayContaining([at])) }])
        expect(next({ changed: true }).map(f => f.id)).toEqual(['x', 'y'])
    })
    test('a box is one more fixed point', () => {
        const line = (from: number, to: number, x: (t: number) => number): Path => Array.from({ length: Math.round((to - from) * 10) + 1 }, (_, i) => { const at = Number((from + i / 10).toFixed(3)); return [at, x(at), 0.5, 0.1] })
        const limits = { from: 0, to: 20 }, first = withBox({ id: 'm', file: 'a', kind: 'manual', path: [] }, [5, 0.5, 0.5, 0.1], { before: line(4, 4.9, () => 0.5).reverse(), after: line(5.1, 7, () => 0.5) }, limits)
        // stays a little longer
        expect(span(first)).toEqual([3.7, 7.3])
        expect(first.points).toEqual([5])
        // at 7 s it was wrong: there it is at 0.7, and it can be followed up to 9 s, but back only to 6.5 s
        const second = withBox(first, [7, 0.7, 0.5, 0.1], { before: line(6.5, 6.9, () => 0.7).reverse(), after: line(7.1, 9, () => 0.7) }, limits)
        const x = (at: number) => headAt(second, at)!.x
        expect(second.points).toEqual([5, 7])
        expect(span(second)).toEqual([3.7, 9.3])
        expect([x(4.5), x(5), x(6), x(7), x(8.5)].map(v => Number(v.toFixed(2)))).toEqual([0.5, 0.5, 0.6, 0.7, 0.7])
        expect(second.path.every(([at], i) => !i || at > second.path[i - 1][0])).toBe(true)
        // a face that was found keeps its beginning and end
        const face = withBox(find('f', 0, 10), [5, 0.6, 0.5, 0.2], { before: [], after: [] }, { from: 4.99, to: 5.02 })
        expect(face.path[0]).toEqual([0, 0.5, 0.5, 0.1])
        expect(face.path.at(-1)).toEqual([10, 0.5, 0.5, 0.1])
        expect(headAt(face, 5)).toEqual({ x: 0.6, y: 0.5, size: 0.2 })
        expect(face.changed).toBe(true)
    })
    test('without following it is only this picture', () => {
        const { path } = withBox({ id: 'm', file: 'a', kind: 'manual', path: [] }, [5, 0.5, 0.5, 0.1], { before: [], after: [] }, { from: 4.99, to: 5.023 })
        expect(headAt({ path }, 5)).toEqual({ x: 0.5, y: 0.5, size: 0.1 })
        expect([headAt({ path }, 4.98), headAt({ path }, 5.034)]).toEqual([undefined, undefined])
    })
    test('another beginning and end', () => {
        const f = find('x', 2, 4, { points: [2.5, 3.5] })
        expect(withEdge(f, 'from', 3)).toMatchObject({ from: 3, changed: true, points: [3.5], path: [[3, 0.5, 0.5, 0.1], [4, 0.5, 0.5, 0.1]] })
        expect(span(withEdge(f, 'to', 6))).toEqual([2, 6])
        // something always remains
        expect(span(withEdge(f, 'to', 1))[1]).toBeGreaterThan(2)
        expect(bestMoment({ ...f, path: [[2, 0.5, 0.5, 0.1], [3, 0.9, 0.5, 0.3], [4, 1.1, 0.5, 0.5]] }, [{ file: 'a', from: 0, to: 9 }])).toBe(3)
    })
    test('undo changes what the user did, never what was found', () => {
        const before: Privacy = { ...empty, finds: [find('x', 1, 2)] }, hand = find('hand', 5, 6, { kind: 'manual' })
        const now: Privacy = { ...empty, searched: [{ file: 'a', from: 0, to: 20, model: '1' }], finds: [find('x', 1, 2.5, { off: true }), hand, find('later', 8, 9)] }
        const undone = withCorrections(now, before)!
        expect(ids(undone)).toEqual(['x', 'later'])
        // found further meanwhile: that stays
        expect(undone.finds[0]).toMatchObject({ off: undefined, path: [[1], [2.5]].map(([at]) => expect.arrayContaining([at])) })
        expect(undone.searched).toEqual(now.searched)
        expect(ids(withCorrections(undone, now)!)).toEqual(['x', 'hand', 'later'])
        expect(withCorrections({ ...empty, finds: [hand] }, undefined)).toBeUndefined()
        expect(withCorrections(undefined, now)).toBe(now)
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

    test('a box of the user is followed in both directions, until it is gone', async () => {
        const gone = file('gone.mp4')
        await runFfmpeg(['-y', '-f', 'lavfi', '-i', "color=gray:s=1280x720:r=30:d=4,geq=lum='120+60*sin(X/23)*sin(Y/31)':cb=128:cr=128", '-f', 'lavfi', '-i', 'testsrc=s=60x60:r=30:d=4', '-filter_complex', "[0:v][1:v]overlay=x='170+200*t':y=220:enable='lt(t,3)'", '-pix_fmt', 'yuv420p', '-crf', '12', gone])
        const progress: number[] = [], base = { ffmpeg: ffmpeg as unknown as string, width: 1280, height: 720, fps: 30, hardware: false, follow: true as const }
        const { before, after, lostBefore, lostAfter } = await followBox({ ...base, file: gone, from: 0.5, to: 4, box: [2, X(2), 250 / 720, 60 / 720] }, at => progress.push(at))
        expect([lostBefore, lostAfter]).toEqual([false, true])
        expect(before.at(-1)![0]).toBeCloseTo(0.5, 1)
        expect(after.at(-1)![0]).toBeGreaterThan(2.9)
        expect(after.at(-1)![0]).toBeLessThan(3.1)
        for (const [at, x, y, size] of [...before, ...after].filter(p => p[0] < 2.96)) {
            expect(Math.abs(x - X(at)) * 1280, `x at ${at} s`).toBeLessThan(8)
            expect(Math.abs(y * 720 - 250), `y at ${at} s`).toBeLessThan(8)
            expect(size * 720, `size at ${at} s`).toBeGreaterThan(45)
        }
        expect(progress.length).toBeGreaterThan(2)
        expect((await detailPicture(gone, [2, X(2), 250 / 720, 60 / 720])).subarray(0, 2).toString('hex')).toBe('ffd8')
        // at the edge of the picture as well
        expect((await detailPicture(gone, [2, 0, 1, 0.05])).length).toBeGreaterThan(500)
    }, 90_000)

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
