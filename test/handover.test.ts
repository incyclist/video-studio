import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { handoverProblem, handoverStep, nextVideoName, routeStamp, videoFile } from '../src/core/handover'
import { fileBases } from '../src/core/route'
import type { StudioEvent } from '../src/core/usage'
import { Incyclist } from '../src/main/incyclist'

describe('paths', () => {
    test.each([
        ['file:///C:%5CVideos%5CCol%20%C3%A4.mp4', 'C:\\Videos\\Col ä.mp4'], ['file:///C:\\Videos\\a.mp4', 'C:\\Videos\\a.mp4'], ['file:///C:/Videos/a.mp4', 'C:\\Videos\\a.mp4'],
        ['file://nas/share/a%20b.mp4', '\\\\nas\\share\\a b.mp4'], ['file://%5C%5Cnas%5Cshare%5Ca.mp4', '\\\\nas\\share\\a.mp4'], ['video:///C:/a.mp4', 'C:\\a.mp4'], ['C:\\a.mp4', 'C:\\a.mp4'], ['https://example.com/a.mp4', undefined]
    ])('%s on Windows', (url, file) => expect(videoFile(url, 'win32')).toBe(file))
    test.each([['file:///home/a%20b/100%25.mp4', '/home/a b/100%.mp4'], ['video:///mnt/nas/a.mp4', '/mnt/nas/a.mp4'], ['file:///100%.mp4', '/100%.mp4'], ['http://x/a.mp4', undefined], ['file://nas/a.mp4', undefined]])('%s on Linux', (url, file) => expect(videoFile(url, 'linux')).toBe(file))

    test('the next name is never one that was there', () => {
        expect(nextVideoName('Col', [])).toBe('Col.mp4')
        expect(nextVideoName('Col', ['Col.mp4', 'Col.xml', 'Colle_v7.mp4'])).toBe('Col_v2.mp4')
        expect(nextVideoName('Col', ['COL_V3.MP4'])).toBe('Col_v4.mp4')
    })

    test('Incyclist needs all files in one folder that it can open', () => {
        expect(handoverProblem('/a/x.xml', '/a/x.mp4', false, 'linux')).toBeUndefined()
        expect(handoverProblem('/a/x.xml', '/b/x.mp4', true, 'linux')).toBe('OTHER_FOLDER')
        expect(handoverProblem('\\\\nas\\v\\x.xml', '\\\\nas\\v\\x.mp4', false, 'win32')).toBe('NETWORK_PATH')
        expect(handoverProblem('\\\\nas\\v\\x.xml', '\\\\NAS\\v\\x.mp4', true, 'win32')).toBeUndefined()
    })

    test('a route that Incyclist has keeps its names', () => expect(fileBases([{ name: 'Neu', country: 'DE', base: 'DE_Alt' }, { name: 'Alt', country: 'DE' }])).toEqual(['DE_Alt', 'DE_Alt_2']))
})

describe('what is next', () => {
    const at = new Date(100_000).toISOString(), full = { video: '/a/x.mp4', stamp: 's', quick: false }
    const step = (state: Partial<Parameters<typeof handoverStep>[0] & object>, stamp = 's', quick = false, now = 200_000) => handoverStep({ unused: [], ...state }, stamp, '/a/x.mp4', quick, now)
    test('install, wait, open, update, retry', () => {
        expect(step({})).toBe('install')
        expect(step({ request: { ...full, at } }, 's', false, 101_000)).toBe('answer')
        expect(step({ request: { ...full, at } })).toBe('wait')
        expect(step({ request: { ...full, at, waiting: 'RIDE' } }, 's', false, 101_000)).toBe('wait')
        expect(step({ request: { ...full, at, waiting: 'FOLDER_NOT_REACHABLE' } })).toBe('retry')
        expect(step({ installed: { ...full, at } })).toBe('open')
        expect(step({ installed: { ...full, at } }, 'changed')).toBe('update')
        expect(step({ installed: { ...full, at, video: '/a/x_v1.mp4' } })).toBe('update')
        expect(step({ installed: { quick: false, video: '/a/x.mp4' } })).toBe('update')
        expect(step({ failed: { reason: 'INVALID_ROUTE', quick: false }, installed: { ...full, at } })).toBe('retry')
    })
    test('the quick preview is independent of the full quality', () => {
        expect(step({ installed: { ...full, at, quick: true } })).toBe('install')
        expect(step({ installed: { ...full, at } }, 's', true)).toBe('install')
        expect(step({ failed: { reason: 'UNKNOWN', quick: true } })).toBe('install')
    })
})

test('the stamp changes with everything that Incyclist gets to know, not with the names of files', () => {
    const values = (f: (i: number) => number) => Float64Array.from({ length: 20 }, (_, i) => f(i))
    const track = { t0: 1000, t1: 1019, lat: values(i => 50 + i / 1e4), lng: values(() => 8), ele: values(() => 100), dist: values(i => i * 10) } as Parameters<typeof routeStamp>[1]
    const item = { id: 'a', title: 'A', base: 'A', country: 'DE', description: '', fps: { num: 30, den: 1 }, pieces: [{ path: '/x/1.mp4', start: 0, frames: 300, t: 1000 }], preview: { path: '/x/1.mp4', time: 1 }, parts: [], range: { t0: 1000, t1: 1010 }, texts: [] } as unknown as Parameters<typeof routeStamp>[0]
    const stamp = routeStamp(item, track)
    expect(routeStamp({ ...item, base: 'B', videoName: 'B_v2.mp4', dir: '/y', pieces: [{ ...item.pieces[0], path: '/moved/1.mp4' }] }, track)).toBe(stamp)
    expect(routeStamp({ ...item, title: 'B' }, track)).not.toBe(stamp)
    expect(routeStamp(item, { ...track, ele: values(i => i === 5 ? 100.1 : 100) })).not.toBe(stamp)
    expect(routeStamp(item, { ...track, ele: values(i => i === 15 ? 100.1 : 100) })).toBe(stamp)
})

describe('with Incyclist', () => {
    let root: string, appDir: string, out: string, quick: string, incyclist: Incyclist
    const create = () => new Incyclist(path.join(root, 'config'), path.join(root, 'studio', 'incyclist.json'), quick, '1.2.3', 'linux')
    const start = (info: object = {}, dir = appDir) => {
        mkdirSync(path.join(dir, 'video-studio'), { recursive: true })
        writeFileSync(path.join(dir, 'video-studio', 'app.json'), JSON.stringify({ versions: [1], appVersion: '1', uiVersion: '1', startedAt: new Date().toISOString(), routes: path.join(dir, 'routes', 'db.json'), networkPaths: true, ...info }))
    }
    const list = (routes: Record<string, string>) => {
        mkdirSync(path.join(appDir, 'routes'), { recursive: true })
        writeFileSync(path.join(appDir, 'routes', 'db.json'), JSON.stringify(Object.entries(routes).map(([id, file]) => ({ id, videoUrl: `file://${encodeURI(file)}` }))))
    }
    const requests = () => existsSync(path.join(appDir, 'video-studio', 'requests')) ? readdirSync(path.join(appDir, 'video-studio', 'requests')).map(f => JSON.parse(readFileSync(path.join(appDir, 'video-studio', 'requests', f), 'utf8'))) : []
    /** what the app does with the only request */
    const answer = (status: 'waiting' | 'done' | 'failed', reason?: string) => {
        const [{ requestId }] = requests()
        mkdirSync(path.join(appDir, 'video-studio', 'receipts'), { recursive: true })
        writeFileSync(path.join(appDir, 'video-studio', 'receipts', `${requestId}.json`), JSON.stringify({ version: 1, requestId, status, reason, updatedAt: '2027-01-02T12:00:00.000Z' }))
        if (status !== 'waiting') rmSync(path.join(appDir, 'video-studio', 'requests', `${requestId}.json`))
    }
    const made = (name: string, id = 'r1', dir = out) => {
        mkdirSync(dir, { recursive: true })
        const video = path.join(dir, name), xml = path.join(dir, 'Col.xml')
        writeFileSync(video, name); writeFileSync(xml, `<video-file-path>${name}</video-file-path>`)
        return { id, xml, video, stamp: 's' }
    }
    const installFirst = async () => {
        const route = made('Col.mp4')
        await incyclist.written(route); await incyclist.install(route)
        list({ r1: route.video }); answer('done')
        return route
    }

    beforeEach(() => {
        root = mkdtempSync(path.join(os.tmpdir(), 'handover-')); appDir = path.join(root, 'config', 'Incyclist'); out = path.join(root, 'out'); quick = path.join(root, 'quick')
        mkdirSync(appDir, { recursive: true }); writeFileSync(path.join(appDir, 'settings.json'), '{"user":{"auth":"secret"}}')
        incyclist = create()
    })
    afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }) })

    test('missing, too old, ready', async () => {
        expect((await incyclist.state([])).app).toBe('old')
        start({ versions: [2] })
        expect((await incyclist.state([])).app).toBe('old')
        start()
        expect(await incyclist.state(['r1'])).toEqual({ app: 'ready', networkPaths: true, routes: { r1: { unused: [] } } })
        rmSync(appDir, { recursive: true })
        expect((await incyclist.state([])).app).toBe('missing')
        await expect(incyclist.install(made('Col.mp4'))).rejects.toThrow()
    })

    test('the one that was used last, with its own backend', async () => {
        start({ startedAt: '2026-01-01T00:00:00Z' })
        const dir = path.join(appDir, 'profiles', 'example.org')
        mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'settings.json'), '{}')
        start({}, dir)
        await incyclist.install(made('Col.mp4'))
        expect(readdirSync(path.join(dir, 'video-studio', 'requests'))).toHaveLength(1)
    })

    test('installs, and knows it after a restart', async () => {
        start()
        const route = made('Col ä 100%.mp4')
        await incyclist.install(route)
        expect(requests()).toEqual([{ version: 1, requestId: expect.any(String), createdAt: expect.any(String), studioVersion: '1.2.3', type: 'install', routeId: 'r1', xml: route.xml }])
        expect((await incyclist.state(['r1'])).routes.r1.request).toMatchObject({ video: route.video, quick: false })
        answer('waiting', 'RIDE')
        expect((await incyclist.state(['r1'])).routes.r1.request!.waiting).toBe('RIDE')
        list({ r1: route.video }); answer('done')
        expect((await create().state(['r1'])).routes.r1).toEqual({ installed: { at: '2027-01-02T12:00:00.000Z', video: route.video, stamp: 's', quick: false }, unused: [] })
        expect(readdirSync(path.join(appDir, 'video-studio', 'receipts'))).toEqual([])
    })

    test('one request per route, the last one counts', async () => {
        start()
        await incyclist.install(made('Col.mp4')); await incyclist.install(made('Col_v2.mp4'))
        expect(requests()).toHaveLength(1)
        expect(await incyclist.withdraw(['r1'], true)).toEqual([])
        expect(await incyclist.withdraw(['r1'], false)).toMatchObject([{ id: 'r1', video: path.join(out, 'Col_v2.mp4') }])
        expect(requests()).toEqual([])
        expect((await incyclist.state(['r1'])).routes.r1.request).toBeUndefined()
    })

    test('requests and answers are reported without the names of the files', async () => {
        const events: StudioEvent[] = [], reporting = () => new Incyclist(path.join(root, 'config'), path.join(root, 'studio', 'incyclist.json'), quick, '1.2.3', 'linux', e => events.push(e))
        start()
        const route = made('Col.mp4'), studio = reporting()
        await studio.install(route); list({ r1: route.video }); answer('done'); await studio.state(['r1'])
        await studio.install(route); answer('failed', 'NO_PERMISSION'); await studio.state(['r1'])
        expect(events).toMatchObject([
            { message: 'install requested', wasUpdate: false }, { message: 'install confirmed', wasUpdate: false, requestId: events[0].requestId },
            { message: 'install requested', wasUpdate: true }, { message: 'install failed', wasUpdate: true, errorCode: 'NO_PERMISSION' }
        ])
        expect(JSON.stringify(events)).not.toContain('Col')
    })

    test('failed: nothing has changed', async () => {
        start(); await installFirst(); await incyclist.state([])
        const next = made('Col_v2.mp4')
        await incyclist.written(next, [path.join(out, 'Col.mp4')]); await incyclist.install(next); answer('failed', 'NO_PERMISSION')
        const { r1 } = (await incyclist.state(['r1'])).routes
        expect(r1).toMatchObject({ failed: { reason: 'NO_PERMISSION', quick: false }, installed: { video: path.join(out, 'Col.mp4') } })
        expect(existsSync(path.join(out, 'Col.mp4'))).toBe(true)
    })

    test('deleted in Incyclist, imported by hand, list cannot be read', async () => {
        start(); await installFirst()
        expect((await incyclist.state(['r1'])).routes.r1.installed).toBeDefined()
        writeFileSync(path.join(appDir, 'routes', 'db.json'), '{"half')
        expect((await incyclist.state(['r1'])).routes.r1.installed).toMatchObject({ stamp: 's' })
        expect(await incyclist.installed(['r1', 'r2'])).toEqual(['r1'])
        list({})
        expect((await incyclist.state(['r1'])).routes.r1).toEqual({ unused: [] })
        const other = made('Col.mp4', 'r1', path.join(root, 'elsewhere')).video
        list({ r1: other })
        expect((await incyclist.state(['r1'])).routes.r1).toEqual({ installed: { video: other, quick: false }, unused: [] })
    })

    test('who uses a video', async () => {
        start(); list({ r1: path.join(out, 'Col.mp4'), r2: path.join(out, 'Two.mp4') })
        const files = ['Col.mp4', 'Two.mp4', 'Three.mp4'].map(f => ({ id: 'r1', file: path.join(out, f) }))
        expect(await incyclist.usage(files)).toEqual(['foreign', 'other', 'none'])
        await incyclist.written(made('Col.mp4'))
        expect(await incyclist.usage(files)).toEqual(['this', 'other', 'none'])
        await incyclist.install(made('Three.mp4'))
        expect(await incyclist.usage(files)).toEqual(['this', 'other', 'asked'])
    })

    describe('the old video', () => {
        /** `replace`: the choice of the user */
        const update = async (replace = true) => {
            const next = made('Col_v2.mp4'), time = Date.now() / 1000 + 10
            utimesSync(next.video, time, time)
            await incyclist.written(next, replace ? [path.join(out, 'Col.mp4')] : []); await incyclist.install(next)
            return next
        }
        const old = () => existsSync(path.join(out, 'Col.mp4'))
        beforeEach(async () => { start(); await installFirst(); await incyclist.state([]) })

        test('is deleted only after Incyclist has confirmed the new one', async () => {
            const next = await update()
            await incyclist.state([]); expect(old()).toBe(true)
            // the list is not written yet
            answer('done'); await incyclist.state([]); expect(old()).toBe(true)
            list({ r1: next.video }); await create().state([])
            expect(old()).toBe(false)
            expect(existsSync(next.video)).toBe(true)
        })
        test('stays if another route uses it', async () => {
            const next = await update()
            list({ r1: next.video, r2: path.join(out, 'Col.mp4') }); answer('done'); await incyclist.state([])
            expect(old()).toBe(true)
        })
        test('stays if it has been changed by somebody', async () => {
            const next = await update()
            writeFileSync(path.join(out, 'Col.mp4'), 'another video')
            list({ r1: next.video }); answer('done'); await incyclist.state([])
            expect(old()).toBe(true)
        })
        test('stays if the list cannot be read, or the route is gone', async () => {
            await update(); answer('done')
            writeFileSync(path.join(appDir, 'routes', 'db.json'), ''); await incyclist.state([]); expect(old()).toBe(true)
            list({}); await incyclist.state([]); expect(old()).toBe(true)
        })
        test('stays if this app has not written it', async () => {
            const other = path.join(out, 'Old.mp4'), next = made('Col_v2.mp4')
            writeFileSync(other, 'old')
            await incyclist.written(next, [other]); await incyclist.install(next)
            list({ r1: next.video }); answer('done'); await incyclist.state([])
            expect(existsSync(other)).toBe(true)
        })
        test.skipIf(process.getuid?.() === 0)('is deleted later if that is not possible now', async () => {
            const next = await update()
            list({ r1: next.video }); answer('done'); chmodSync(out, 0o500)
            await incyclist.state([]); expect(old()).toBe(true)
            chmodSync(out, 0o700)
            await create().state([]); expect(old()).toBe(false)
        })
        test('keep both: it stays, and is shown when nobody uses it any more', async () => {
            const next = await update(false)
            expect((await incyclist.state(['r1'])).routes.r1.unused).toEqual([])
            list({ r1: next.video }); answer('done')
            expect((await incyclist.state(['r1'])).routes.r1.unused).toEqual([{ file: path.join(out, 'Col.mp4'), size: 7 }])
            expect(old()).toBe(true)
        })
    })

    test('quick previews: the last one goes when Incyclist has the next one, all of them with the full quality', async () => {
        start()
        const dir = path.join(quick, 'r1'), first = { ...made('Col_quick.mp4', 'r1', dir), quick: true }, old = Date.now() / 1000 - 60
        utimesSync(first.video, old, old)
        await incyclist.written(first); await incyclist.install(first)
        expect(await incyclist.usesQuick('r1')).toBe(true)
        list({ r1: first.video }); answer('done')
        expect((await incyclist.state(['r1'])).routes.r1.installed).toMatchObject({ quick: true })
        expect(await incyclist.usesQuick('r1')).toBe(true)
        const second = { ...made('Col_quick_v2.mp4', 'r1', dir), quick: true }
        await incyclist.written(second); await incyclist.install(second); await incyclist.state([])
        expect(existsSync(first.video)).toBe(true)
        list({ r1: second.video }); answer('done'); await incyclist.state([])
        expect([first, second].map(r => existsSync(r.video))).toEqual([false, true])
        utimesSync(dir, old, old)
        const full = made('Col.mp4')
        await incyclist.written(full); await incyclist.install(full); list({ r1: full.video }); answer('done')
        expect((await incyclist.state(['r1'])).routes.r1).toMatchObject({ installed: { quick: false }, unused: [] })
        expect(existsSync(dir)).toBe(false)
        expect(await incyclist.usesQuick('r1')).toBe(false)
    })

    test('opens a route: starts the program and waits for the answer', async () => {
        const program = path.join(root, 'incyclist.sh'), log = path.join(root, 'log')
        writeFileSync(program, `#!/bin/sh\necho "started $APPIMAGE" > ${log}\n`, { mode: 0o755 })
        start({ launch: program })
        vi.stubEnv('APPIMAGE', '/studio.AppImage')
        const reply = incyclist.open('r1')
        await vi.waitFor(() => expect(requests()).toMatchObject([{ type: 'open', routeId: 'r1' }]))
        answer('failed', 'RIDE')
        expect(await reply).toEqual({ launched: true, answered: true, reason: 'RIDE' })
        await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toBe('started \n'))
        vi.unstubAllEnvs()
        start({ launch: path.join(root, 'gone') })
        expect(await incyclist.open()).toEqual({ launched: false })
    })

    test('suggests the video folder, and nothing else of the settings', async () => {
        expect(await incyclist.videoFolder()).toBeUndefined()
        mkdirSync(path.join(appDir, 'videos'))
        expect(await incyclist.videoFolder()).toBe(path.join(appDir, 'videos'))
        mkdirSync(out); writeFileSync(path.join(appDir, 'settings.json'), JSON.stringify({ videos: { directory: out }, user: 'secret' }))
        expect(await incyclist.videoFolder()).toBe(out)
        rmSync(out, { recursive: true })
        expect(await incyclist.videoFolder()).toBe(path.join(appDir, 'videos'))
        await incyclist.state([])
        expect(JSON.stringify(incyclist)).not.toContain('secret')
    })
})
