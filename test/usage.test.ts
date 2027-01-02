import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanEvent, cleanText, logServer, type StudioEvent } from '../src/core/usage'
import { Usage } from '../src/main/usage'

describe('error messages do not contain anything of the user', () => {
    test.each([
        `ENOENT: no such file or directory, open '/home/secret/My secret ride.mp4'`,
        `ENOENT: no such file or directory, rename 'C:\\Users\\secret\\a.mp4' -> 'D:\\secret\\b.mp4'`,
        `ffmpeg: [in#0 @ 0x55] Error opening input: No such file or directory / Error opening input file /home/secret/My secret: ride.mp4. / Error opening input files: No such file or directory`,
        `ffmpeg: C:\\Users\\secret name\\Videos\\secret ride.MP4: Invalid data found when processing input`,
        `\\\\secret\\share\\secret ride: not found`,
        `my secret ride.mov: moov atom not found`,
        `"Secret "pass" secret": the export would overwrite a recording, please choose another folder`,
        `"Secret\nsecret": no video`,
        `„Secret“ ist schon im Ordner.`,
        `“Secret” is already in the folder.`,
        `Cannot read file:///home/secret/a%20b.gpx`,
        `fetch failed https://vector.openstreetmap.org/secret/14/8500/5500.mvt`,
        `/Volumes/secret disk/secret`,
        `no road at 48.13743, 11.57549`
    ])('%s', text => {
        const clean = cleanText(text)
        expect(clean).not.toMatch(/secret|48[.]13|11[.]57|8500/i)
        expect(clean.length).toBeGreaterThan(3)
    })
    test('what helps to find a defect stays', () => {
        expect(cleanText(`ffmpeg: /home/x/My ride.mp4: Invalid data found when processing input`)).toBe('ffmpeg: <path>: Invalid data found when processing input')
        expect(cleanText('ffmpeg: [h264_nvenc @ 0x5f] No capable devices found / exit code 1')).toBe('ffmpeg: [h264_nvenc @ 0x5f] No capable devices found / exit code 1')
        expect(cleanText(`Can't read property of undefined`)).toBe(`Can't read property of undefined`)
    })
    test('a stack has only functions and places in our files', () => {
        const { stack } = cleanEvent({ message: 'error', error: 'x', stack: `Error: secret ride\n    at exportRoute (file:///home/secret/app/out/main/index.js:12:34)\n    at async C:\\Users\\secret\\out\\main\\index.js:5:6\n    at node:internal/fs:1:2` })!
        expect(stack).toBe('exportRoute@index.js:12:34 @index.js:5:6')
    })
})

test('only known events and fields are sent', () => {
    expect(cleanEvent({ message: 'something else' } as unknown as StudioEvent)).toBeUndefined()
    expect(cleanEvent({ message: 'export finished', title: 'secret', encoder: 'libx264', size: NaN, duration: 1.26, codec: '/home/secret', videos: '3' } as unknown as StudioEvent)).toEqual({ message: 'export finished', encoder: 'libx264', duration: 1.3 })
})

test('the server of Incyclist is only used by the installed app, and never instead of a chosen one', () => {
    expect(logServer(undefined, true)).toBe('https://analytics.incyclist.com')
    expect(logServer(undefined, false)).toBeUndefined()
    for (const packaged of [true, false]) {
        expect(logServer('http://localhost:4000/', packaged)).toBe('http://localhost:4000')
        for (const off of ['off', '', 'false', 'logs.example.org', 'file:///tmp']) expect(logServer(off, packaged)).toBeUndefined()
    }
})

describe('sending', () => {
    let folder: string
    const post = vi.fn()
    beforeEach(() => { folder = mkdtempSync(path.join(os.tmpdir(), 'ivs-usage-')); post.mockReset().mockResolvedValue(new Response('{}')) })
    afterEach(() => { vi.useRealTimers(); rmSync(folder, { recursive: true, force: true }) })
    const create = (options: { packaged?: boolean, server?: string } = {}) => new Usage({ folder, packaged: true, fields: { version: '1.2.3' }, post, ...options })
    const sent = () => post.mock.calls.flatMap(([, init]) => JSON.parse(init.body).events)

    test('starts after the notice, with the id of the product in every event', async () => {
        const usage = create()
        usage.log({ message: 'app start' })
        await usage.send()
        expect(post).not.toHaveBeenCalled()
        expect(usage.state()).toEqual({ available: true, enabled: true, noticed: false })

        usage.choose(true)
        await vi.waitFor(() => expect(sent()).toHaveLength(1))
        const [url, { headers }] = post.mock.calls[0]
        expect(url).toBe('https://analytics.incyclist.com/api/v1/log')
        expect(sent()[0]).toMatchObject({ context: 'VideoStudio', event: { productId: 'video-studio', message: 'app start', version: '1.2.3', uuid: headers['x-uuid'] } })
        expect(create().state().noticed).toBe(true)
        expect(JSON.parse(readFileSync(path.join(folder, 'usage.json'), 'utf8')).id).toBe(headers['x-uuid'])
    })
    test('turned off: nothing is sent or kept', async () => {
        const usage = create()
        usage.log({ message: 'app start' })
        usage.choose(false)
        usage.log({ message: 'app start' })
        await usage.send()
        usage.start(); usage.stop()
        expect(post).not.toHaveBeenCalled()
        expect(existsSync(path.join(folder, 'usage-events.json'))).toBe(false)
        expect(create().state().enabled).toBe(false)
    })
    test('from the source code nothing is sent, unless a server is chosen', async () => {
        const usage = create({ packaged: false })
        usage.choose(true); usage.log({ message: 'app start' })
        await usage.send()
        expect(usage.state().available).toBe(false)
        expect(post).not.toHaveBeenCalled()
        expect(create({ packaged: false, server: 'http://localhost:4000' }).state().server).toBe('http://localhost:4000')
    })
    test('the server of the settings is used and kept, that of the start counts more', () => {
        writeFileSync(path.join(folder, 'usage.json'), JSON.stringify({ server: 'https://logs.example.org' }))
        create().choose(true)
        expect(create().state()).toEqual({ available: true, enabled: true, noticed: true, server: 'https://logs.example.org' })
        expect(create({ server: 'off' }).state().available).toBe(false)
        writeFileSync(path.join(folder, 'usage.json'), JSON.stringify({ server: 'off' }))
        expect(create().state().available).toBe(false)
    })
    test('waits if the server cannot be reached, and sends the rest after the next start', async () => {
        vi.useFakeTimers()
        create().choose(true)
        const usage = create()
        usage.start()
        post.mockRejectedValue(new Error('offline'))
        await vi.advanceTimersByTimeAsync(10_000)
        expect(post).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(post.mock.calls.length).toBeLessThan(5)
        usage.stop()

        post.mockReset().mockResolvedValue(new Response('{}'))
        const next = create()
        await next.send()
        expect(sent().map(e => e.event.message)).toEqual(['app start', 'app stop'])
        await next.send()
        expect(post).toHaveBeenCalledTimes(1)
    })
    test('a crash is noticed at the next start, and takes nothing away', async () => {
        const first = create()
        first.start()
        first.error(new Error('the last one'), 'main')
        // nothing closes it
        clearInterval((first as unknown as { timer: NodeJS.Timeout }).timer)

        const next = create()
        next.start(); next.choose(true)
        await vi.waitFor(() => expect(sent().map(e => e.event.message)).toEqual(['app start', 'error', 'app crashed', 'app start']))
        expect(sent()[2].event.previousSession).toBe(sent()[0].event.session)
        next.stop()

        post.mockClear()
        const last = create()
        last.start(); await last.send()
        expect(sent().map(e => e.event.message)).toEqual(['app stop', 'app start'])
        last.stop()
    })
    test('what was sent is not sent again after a crash', async () => {
        vi.useFakeTimers()
        create().choose(true)
        const usage = create()
        usage.start()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(post).toHaveBeenCalledTimes(1)
        post.mockClear()
        const next = create()
        next.start(); await next.send()
        expect(sent().map(e => e.event.message)).toEqual(['app crashed', 'app start'])
        usage.stop(); next.stop()
    })
    test('respects how long a busy server wants to be left alone', async () => {
        vi.useFakeTimers()
        const usage = create()
        post.mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '120' } }))
        usage.start(); usage.choose(true)
        await vi.advanceTimersByTimeAsync(110_000)
        expect(post).toHaveBeenCalledTimes(1)
        post.mockResolvedValue(new Response('{}'))
        await vi.advanceTimersByTimeAsync(20_000)
        expect(post).toHaveBeenCalledTimes(2)
        usage.stop()
    })
    test('the same error is reported once', async () => {
        const usage = create()
        usage.error(new Error('damaged'), 'thumbnail'); usage.error(new Error('damaged'), 'thumbnail'); usage.error(new Error('damaged'), 'scan')
        usage.choose(true)
        await vi.waitFor(() => expect(sent().map(e => e.event.origin)).toEqual(['thumbnail', 'scan']))
    })
})
