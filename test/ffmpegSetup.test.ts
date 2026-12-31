import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { checkFfmpeg, FfmpegSetup, parseVersion, programFolder, usualPlaces } from '../src/main/ffmpegSetup'

const NAME = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const real = ffmpeg as unknown as string
// ffmpeg is large, and Windows scans every new copy before it starts
vi.setConfig({ testTimeout: 60_000 })
let dir: string, used: string[]
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-setup-')); used = [] })
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

const setup = (places: string[] = []) => new FfmpegSetup(path.join(dir, 'data'), f => used.push(f), places)

test('versions of the usual builds', () => {
    const of = (v: string) => parseVersion(`ffmpeg version ${v} Copyright (c) 2000-2026 the FFmpeg developers`)
    expect(of('9.1-essentials_build-www.gyan.dev')).toEqual({ version: '9.1-essentials_build-www.gyan.dev', recent: true })
    expect(of('n9.1-3-gabcdef')).toEqual({ version: '9.1-3-gabcdef', recent: true })
    expect(of('N-129895-g2e35c08f41')).toMatchObject({ recent: true })
    expect(of('4.4.2-0ubuntu0.22.04.1')).toMatchObject({ recent: false })
    expect(parseVersion('ffprobe version 9.1')).toBeUndefined()
})

test('usual places: no relative entries of PATH, the copy of the Indoor Cycling app comes last', () => {
    expect(usualPlaces('linux', { PATH: '.::/usr/bin:/opt/x' }, '/home/me')).toEqual(['/usr/bin/ffmpeg', '/opt/x/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg', '/home/me/.local/bin/ffmpeg', '/home/me/.config/Incyclist/bin/ffmpeg'])
    expect(usualPlaces('win32', { Path: 'C:\\tools;tools', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'C:\\Users\\me')).toEqual(['C:\\tools\\ffmpeg.exe', 'C:\\Users\\me\\AppData\\Roaming\\Incyclist\\bin\\ffmpeg.exe'])
    expect(usualPlaces('darwin', { PATH: '/usr/bin' }, '/Users/me')).toContain('/opt/homebrew/bin/ffmpeg')
})

test('nothing installed', async () => {
    expect(await setup([path.join(dir, 'no', NAME)]).state()).toEqual({ state: 'missing' })
    expect(used).toEqual([])
})

test('an installed one is used, something else with this name is not', async () => {
    const other = path.join(dir, NAME)
    writeFileSync(other, 'text')
    chmodSync(other, 0o755)
    expect(await setup([other]).state()).toMatchObject({ state: 'not-ffmpeg', path: other })
    expect(await setup([other, real]).state()).toMatchObject({ state: 'ok', path: real, h265: true })
    expect(used).toEqual([real])
})

test('the choice of the user is remembered and comes first', async () => {
    const mine = path.join(dir, NAME)
    copyFileSync(real, mine)
    chmodSync(mine, 0o755)
    const first = setup([real])
    expect(await first.select(mine)).toMatchObject({ state: 'ok', path: mine })
    expect(await first.state()).toMatchObject({ path: mine })
    expect(await setup([real]).state()).toMatchObject({ path: mine })
    // deleted by the user: go on with the installed one
    rmSync(mine)
    expect(await setup([real]).state()).toMatchObject({ path: real })
})

test('where the dialog for an installed program starts', () => {
    expect(programFolder('linux', {}, () => true)).toBe('/usr/bin')
    expect(programFolder('darwin', {}, d => d === '/usr/local/bin')).toBe('/usr/local/bin')
    expect(programFolder('win32', { ProgramFiles: 'D:\\Programs' }, d => d.startsWith('D:'))).toBe('D:\\Programs')
    expect(programFolder('linux', {}, () => false)).toBeUndefined()
})

test('a program that is chosen by hand is used where it is', async () => {
    const mine = path.join(dir, NAME)
    copyFileSync(real, mine)
    chmodSync(mine, 0o755)
    const res = await setup().select(mine)
    expect(res).toMatchObject({ state: 'ok', path: mine })
    expect(res).not.toHaveProperty('copied')
    expect(readdirSync(path.join(dir, 'data'))).toEqual(['ffmpeg.json'])
    expect(await setup().state()).toMatchObject({ path: mine })
    // gone, and there is no other one
    rmSync(mine)
    expect(await setup().state()).toEqual({ state: 'missing' })
})

test('found after it has been installed', async () => {
    const later = path.join(dir, NAME), s = setup([later])
    expect((await s.state()).state).toBe('missing')
    copyFileSync(real, later)
    chmodSync(later, 0o755)
    expect((await s.state()).state).toBe('missing')
    expect((await s.state(true)).state).toBe('ok')
})

// the tar of Linux cannot write zip files, so there it is only tested with a tar file
describe.each(process.platform === 'linux' ? ['ffmpeg.tar.xz', 'ffmpeg 100%.tar.gz'] : ['ffmpeg.zip', 'ffmpeg.tar.gz'])('archive %s', name => {
    const pack = (file: string, content: string) => {
        const build = path.join(dir, 'build'), bin = path.join(build, 'ffmpeg-9.1', 'bin'), archive = path.join(dir, name)
        mkdirSync(bin, { recursive: true })
        copyFileSync(content, path.join(bin, file))
        const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar'
        execFileSync(tar, ['-a', '-cf', archive, '-C', build, 'ffmpeg-9.1'])
        return archive
    }

    test('is unpacked, and may be deleted afterwards', async () => {
        const archive = pack(NAME, real), res = await setup().select(archive)
        const own = path.join(dir, 'data', 'bin', NAME)
        expect(res).toMatchObject({ state: 'ok', path: own })
        rmSync(archive)
        expect(await setup().state()).toMatchObject({ state: 'ok', path: own, copied: true })
        expect(readdirSync(path.join(dir, 'data')).sort()).toEqual(['bin', 'ffmpeg.json'])
    })

    test('without ffmpeg changes nothing', async () => {
        const s = setup([real])
        await s.state()
        expect(await s.select(pack('readme.txt', import.meta.filename))).toMatchObject({ state: 'no-ffmpeg-in-archive' })
        expect(await s.state()).toMatchObject({ state: 'ok', path: real })
        expect(existsSync(path.join(dir, 'data', 'ffmpeg.json'))).toBe(false)
    })

    test('that is damaged', async () => {
        const archive = path.join(dir, name)
        writeFileSync(archive, 'half a download')
        expect(await setup().select(archive)).toMatchObject({ state: 'unreadable' })
    })
})

// shell scripts in place of ffmpeg, which Windows cannot start
describe.skipIf(process.platform === 'win32')('builds that cannot be used', () => {
    const script = (text: string, mode = 0o755) => {
        const file = path.join(dir, 'ffmpeg')
        writeFileSync(file, `#!/bin/sh\n${text}\n`)
        chmodSync(file, mode)
        return file
    }
    const found = (file: string, places: string[] = []) => {
        mkdirSync(path.join(dir, 'data'), { recursive: true })
        writeFileSync(path.join(dir, 'data', 'ffmpeg.json'), JSON.stringify({ path: file }))
        return setup(places).state()
    }
    test('the remembered one does not pass any more: search again', async () => {
        const old = script('echo "ffmpeg version 4.2.7 Copyright"')
        expect(await found(old, [real])).toMatchObject({ state: 'ok', path: real })
        expect(await found(old)).toMatchObject({ state: 'too-old', path: old, version: '4.2.7' })
    })
    test('chosen by hand, but not usable: nothing is remembered', async () => {
        expect(await setup().select(script('echo "ffmpeg version 9.1 Copyright"'))).toMatchObject({ state: 'no-encoder', version: '9.1' })
        expect(existsSync(path.join(dir, 'data', 'ffmpeg.json'))).toBe(false)
    })
    test('too old', async () => { expect(await checkFfmpeg(script('echo "ffmpeg version 4.2.7 Copyright"'))).toMatchObject({ state: 'too-old', version: '4.2.7' }) })
    test('without H.264', async () => { expect(await checkFfmpeg(script('echo "ffmpeg version 9.1 Copyright"; echo " V....D libx264rgb  x"'))).toMatchObject({ state: 'no-encoder' }) })
    test('without H.265', async () => { expect(await checkFfmpeg(script('echo "ffmpeg version 9.1 Copyright"; echo " V....D libx264  x"'))).toMatchObject({ state: 'ok', h265: false, av1: false }) })
    test('with one of the encoders for AV1', async () => { for (const name of ['libsvtav1', 'libaom-av1']) expect(await checkFfmpeg(script(`echo "ffmpeg version 9.1 Copyright"; echo " V....D libx264  x"; echo " V..... ${name}  x"`))).toMatchObject({ state: 'ok', av1: true }) })
    test('blocked archive: the unpacked file stays where it is until it is allowed', async () => {
        // the system refuses the interpreter of the script: the same error as for a blocked program
        const shell = path.join(dir, 'shell'), folder = path.join(dir, 'blocked'), archive = path.join(dir, 'blocked.tar'), own = path.join(dir, 'data', 'bin', NAME)
        copyFileSync('/bin/sh', shell); chmodSync(shell, 0o644)
        mkdirSync(folder); writeFileSync(path.join(folder, NAME), `#!${shell}\necho "ffmpeg version 9.1 Copyright"; echo " V....D libx264  x"\n`)
        execFileSync('tar', ['-cf', archive, '-C', folder, NAME])
        const s = setup()
        expect(await s.select(archive)).toEqual({ state: 'blocked', path: own })
        expect(used).toEqual([])
        chmodSync(shell, 0o755)
        // also after a restart
        expect(await setup().state()).toMatchObject({ state: 'ok', path: own, copied: true })
        expect(await s.select(own)).toMatchObject({ state: 'ok', path: own, copied: true })
    })
    test('may not be started', async () => { expect(await checkFfmpeg(script('exit 0', 0o644))).toMatchObject({ state: 'blocked' }) })
    test('ends with an error', async () => { expect(await checkFfmpeg(script('exit 1'))).toMatchObject({ state: 'not-ffmpeg' }) })
})
