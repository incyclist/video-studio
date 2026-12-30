import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ADDON_VERSION, addonFor, type AddonProblem, type AddonState } from '../core/addon'
import { CancelledError } from './ffmpeg'
import { unpack } from './ffmpegSetup'

export class AddonError extends Error { constructor(readonly problem: AddonProblem, cause?: unknown) { super(`ADDON_${problem.toUpperCase()}`, { cause }) } }

interface Installed { version: string, rate: number }

/** unpacked, and the download next to it */
const SPACE = 5

export const sha256 = async (file: string) => {
    const hash = createHash('sha256')
    await pipeline(createReadStream(file), hash)
    return hash.digest('hex')
}

/** Downloads, checks and removes the add-on. `dir`: folder of the app, `measure`: starts it once and returns how fast it is on this computer, `fixed`: use this folder instead of a download, e.g. in tests */
export class Addon {
    private readonly root: string
    private current: Installed | undefined | null = null

    constructor(dir: string, private readonly measure: (folder: string) => Promise<number>, private readonly fetchFile: (url: string, signal: AbortSignal) => Promise<Response>,
        private readonly file = addonFor(process.platform, process.arch), private readonly fixed?: string) { this.root = path.join(dir, 'privacy') }

    get folder() { return this.fixed ?? path.join(this.root, 'addon') }
    private get info() { return path.join(this.root, 'addon.json') }

    private async installed(): Promise<Installed | undefined> {
        if (this.current === null) {
            const saved = await readFile(this.info, 'utf8').then(text => JSON.parse(text) as Installed, () => undefined)
            this.current = saved?.version && await stat(path.join(this.folder, 'package.json')).then(() => true, () => false) ? saved : undefined
        }
        return this.current
    }

    async state(): Promise<AddonState> {
        const found = await this.installed()
        if (found) return { state: 'on', ...found }
        return this.file || this.fixed ? { state: 'off', size: this.file?.size ?? 0 } : { state: 'unavailable' }
    }

    /** the speed of the last search is a better estimate than the first one */
    async setRate(rate: number) {
        const found = await this.installed()
        if (!found) return
        this.current = { ...found, rate }
        await writeFile(this.info, JSON.stringify(this.current))
    }

    async install(onProgress: (bytes: number) => void, signal: AbortSignal): Promise<AddonState> {
        const { file } = this
        await mkdir(this.root, { recursive: true })
        if (this.fixed) return this.use(await this.measure(this.fixed))
        if (!file) return this.state()
        const temp = await mkdtemp(path.join(this.root, 'download-'))
        const stop = () => { if (signal.aborted) throw new CancelledError() }
        try {
            const { bavail, bsize } = await statfs(temp)
            if (bavail * bsize < file.size * SPACE) throw new AddonError('space')
            const archive = path.join(temp, file.name), content = path.join(temp, 'addon')
            const res = await this.fetchFile(file.url, signal).catch(err => { stop(); throw new AddonError('offline', err) })
            if (!res.ok || !res.body) throw new AddonError('server')
            let bytes = 0
            const count = new Transform({ transform(chunk: Buffer, _, done) { bytes += chunk.length; onProgress(bytes); done(bytes > file.size ? new AddonError('damaged') : null, chunk) } })
            await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), count, createWriteStream(archive), { signal })
                .catch(err => { stop(); throw err instanceof AddonError ? err : new AddonError(err?.code === 'ENOSPC' ? 'space' : 'offline', err) })
            if (await sha256(archive) !== file.sha256) throw new AddonError('damaged')
            stop()
            await mkdir(content)
            if (!await unpack(archive, content)) throw new AddonError('damaged')
            const rate = await this.measure(content).catch(err => { throw new AddonError('start', err) })
            stop()
            // what was there before is only replaced by something that works
            await rm(this.folder, { recursive: true, force: true })
            await rename(content, this.folder)
            return await this.use(rate)
        }
        finally { await rm(temp, { recursive: true, force: true }) }
    }

    private async use(rate: number) {
        this.current = { version: ADDON_VERSION, rate }
        await writeFile(this.info, JSON.stringify(this.current))
        return this.state()
    }

    async remove(): Promise<AddonState> {
        await rm(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        this.current = undefined
        return this.state()
    }
}
