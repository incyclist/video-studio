import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/** What the user interface needs to know about the ffmpeg of the user, which is not part of this app */
export type FfmpegState =
    /** `copied`: the own copy of this app, unpacked from an archive which is not needed any more */
    | { state: 'ok', path: string, version: string, h265: boolean, av1: boolean, copied?: boolean }
    | { state: 'missing' }
    /** `not-ffmpeg`: does not start or is something else, `blocked`: the system does not allow to start it, `no-encoder`: cannot write H.264 */
    | { state: 'not-ffmpeg' | 'blocked' | 'too-old' | 'no-encoder' | 'no-ffmpeg-in-archive' | 'unreadable', path: string, version?: string }

/** the first version with all options that are used here */
const MIN_MAJOR = 5
const TIMEOUT = 20_000
const UNPACK_TIMEOUT = 300_000
const ARCHIVE = /\.(zip|7z|tar|tgz|txz|tar\.(xz|gz|bz2))$/i
const NAME = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'

const isFile = (file: string) => stat(file).then(s => s.isFile(), () => false)

/** undefined: could not be started or did not end */
const run = (file: string, args: string[], timeout = TIMEOUT) => new Promise<{ code: number | null, signal: NodeJS.Signals | null, out: string } | NodeJS.ErrnoException>(resolve => {
    const start = () => spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout, killSignal: 'SIGKILL' })
    let p: ReturnType<typeof start>
    // Windows: a file that is not a program is not reported with the event `error`
    try { p = start() }
    catch (err) { resolve(err as NodeJS.ErrnoException); return }
    let out = ''
    p.stdout.setEncoding('utf8').on('data', (text: string) => { if (out.length < 1e6) out += text })
    p.on('error', resolve)
    p.on('close', (code, signal) => resolve({ code, signal, out }))
})

/** Builds from the development branch have a number like N-129895-g2e35c08f41 and are always newer */
export const parseVersion = (text: string) => {
    const version = /^ffmpeg version (\S+)/.exec(text)?.[1]
    if (!version) return undefined
    const major = /^n?(\d+)\./.exec(version)?.[1]
    return { version: version.replace(/^n(?=\d)/, ''), recent: major === undefined || Number(major) >= MIN_MAJOR }
}

export const checkFfmpeg = async (file: string): Promise<FfmpegState> => {
    const info = await run(file, ['-hide_banner', '-version'])
    if (info instanceof Error) return { state: ['EACCES', 'EPERM'].includes((info as NodeJS.ErrnoException).code ?? '') ? 'blocked' : 'not-ffmpeg', path: file }
    // macOS kills a program that it does not trust
    if (info.signal === 'SIGKILL' && process.platform === 'darwin') return { state: 'blocked', path: file }
    const parsed = info.code === 0 ? parseVersion(info.out) : undefined
    if (!parsed) return { state: 'not-ffmpeg', path: file }
    const { version, recent } = parsed
    if (!recent) return { state: 'too-old', path: file, version }
    const list = await run(file, ['-hide_banner', '-encoders'])
    const has = (encoder: string) => !(list instanceof Error) && new RegExp(String.raw`^ V\S+ +${encoder} `, 'm').test(list.out)
    return has('libx264') ? { state: 'ok', path: file, version, h265: has('libx265'), av1: has('libsvtav1') || has('libaom-av1') } : { state: 'no-encoder', path: file, version }
}

/** where other apps keep their data */
const dataFolder = (platform: string, env: NodeJS.ProcessEnv, home: string): string | undefined => {
    if (platform === 'win32') return env.APPDATA
    return platform === 'darwin' ? path.posix.join(home, 'Library/Application Support') : env.XDG_CONFIG_HOME || path.posix.join(home, '.config')
}

/** Where ffmpeg is usually found if it has been installed */
export const usualPlaces = (platform = process.platform, env = process.env, home = os.homedir()): string[] => {
    const p = platform === 'win32' ? path.win32 : path.posix, name = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    // an empty or relative entry would mean the current folder
    const dirs = (env.PATH ?? env.Path ?? '').split(p.delimiter).filter(d => p.isAbsolute(d))
    // an app that is started from the desktop does not get the PATH of the terminal
    if (platform === 'darwin') dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin')
    else if (platform === 'linux') dirs.push('/usr/local/bin', '/usr/bin', '/snap/bin', p.join(home, '.local/bin'))
    // the Indoor Cycling app has its own copy
    const data = dataFolder(platform, env, home)
    if (data) dirs.push(p.join(data, 'Incyclist', 'bin'))
    return [...new Set(dirs)].map(d => p.join(d, name))
}

/** where the dialog for an installed program starts */
export const programFolder = (platform = process.platform, env = process.env, exists: (dir: string) => boolean = existsSync) => {
    let dirs = ['/usr/bin']
    if (platform === 'win32') dirs = [String.raw`C:\ffmpeg\bin`, env.ProgramFiles ?? String.raw`C:\Program Files`]
    else if (platform === 'darwin') dirs = ['/opt/homebrew/bin', '/usr/local/bin']
    return dirs.find(d => exists(d))
}

const findIn = async (dir: string, depth = 4): Promise<string | undefined> => {
    const entries = await readdir(dir, { withFileTypes: true })
    // no links: an archive must not lead to a file outside of it
    if (entries.some(e => e.isFile() && e.name.toLowerCase() === NAME)) return path.join(dir, entries.find(e => e.isFile() && e.name.toLowerCase() === NAME)!.name)
    if (depth > 0) {
        for (const e of entries.filter(e => e.isDirectory())) {
            const found = await findIn(path.join(dir, e.name), depth - 1)
            if (found) return found
        }
    }
    return undefined
}

/** The tar of Windows and macOS also reads zip files, the one of Linux only tar files */
export const unpack = async (archive: string, dir: string): Promise<boolean> => {
    // not the tar of Git for Windows, which takes C: for the name of a computer
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'tar.exe') : 'tar'
    const [program, args] = process.platform === 'linux' && /\.zip$/i.test(archive) ? ['unzip', ['-q', '-o', archive, '-d', dir]] : [tar, ['-xf', archive, '-C', dir]]
    const res = await run(program, args, UNPACK_TIMEOUT)
    return !(res instanceof Error) && res.code === 0
}

/** Finds, checks and remembers the ffmpeg that is used. `dir` is a folder of this app. */
export class FfmpegSetup {
    private readonly settings: string
    private current: Promise<FfmpegState> | undefined

    /** `fixed`: use only this file, e.g. in tests */
    constructor(private readonly dir: string, private readonly onFound: (file: string) => void, private readonly places = usualPlaces(), private readonly fixed?: string) {
        this.settings = path.join(dir, 'ffmpeg.json')
    }

    /** where an unpacked archive is kept */
    private get own() { return path.join(this.dir, 'bin', NAME) }

    /** `again`: also if it has been found already, e.g. after the user has installed it */
    state(again = false): Promise<FfmpegState> {
        if (!this.current || again) this.current = this.locate()
        return this.current
    }

    /** A program, or the archive as it was downloaded. What was used before stays in use if this one does not work. */
    async select(file: string): Promise<FfmpegState> {
        const res = ARCHIVE.test(file) ? await this.fromArchive(file) : await checkFfmpeg(file)
        if (res.state !== 'ok') return res
        if (res.path === this.own) res.copied = true
        await mkdir(this.dir, { recursive: true })
        await writeFile(this.settings, JSON.stringify({ path: res.path }))
        return this.use(res)
    }

    private use(state: FfmpegState) {
        this.current = Promise.resolve(state)
        if (state.state === 'ok') this.onFound(state.path)
        return state
    }

    private async locate(): Promise<FfmpegState> {
        const saved = this.fixed ?? await readFile(this.settings, 'utf8').then(text => JSON.parse(text).path, () => undefined)
        let problem: FfmpegState | undefined
        for (const file of [...(typeof saved === 'string' ? [saved] : []), ...(this.fixed ? [] : [this.own, ...this.places])]) {
            if (!await isFile(file)) continue
            const res = await checkFfmpeg(file)
            if (res.state === 'ok') { this.onFound(file); return file === this.own ? { ...res, copied: true } : res }
            problem ??= res
        }
        return problem ?? { state: 'missing' }
    }

    private async fromArchive(archive: string): Promise<FfmpegState> {
        await mkdir(this.dir, { recursive: true })
        const temp = await mkdtemp(path.join(this.dir, 'ffmpeg-'))
        try {
            if (!await unpack(archive, temp)) return { state: 'unreadable', path: archive }
            const found = await findIn(temp)
            if (!found) return { state: 'no-ffmpeg-in-archive', path: archive }
            await chmod(found, 0o755)
            const res = await checkFfmpeg(found)
            const target = this.own
            // A blocked one is kept as well: the user allows exactly this file, and it is checked again there
            if (res.state !== 'ok' && (res.state !== 'blocked' || await isFile(target))) return res.state === 'missing' ? res : { ...res, path: archive }
            await mkdir(path.dirname(target), { recursive: true })
            // replaced in one step, the old one may be in use
            const next = `${target}.new`
            await copyFile(found, next)
            await chmod(next, 0o755)
            await rename(next, target)
            return res.state === 'ok' ? { ...res, path: target, copied: true } : { ...res, path: target }
        }
        finally { await rm(temp, { recursive: true, force: true }) }
    }
}
