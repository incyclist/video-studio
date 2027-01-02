import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ADDON_FILES, ADDON_VERSION, type AddonProblem, type AddonState } from '../core/addon'
import { CancelledError } from './ffmpeg'

export class AddonError extends Error { constructor(readonly problem: AddonProblem, cause?: unknown) { super(`ADDON_${problem.toUpperCase()}`, { cause }) } }
/** what went wrong while a file was being loaded */
const asAddonError = (err: unknown) => {
    if (err instanceof AddonError) return err
    return new AddonError((err as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC' ? 'space' : 'offline', err)
}

interface Installed { version: string, rate: number }

/** bytes that must be free, more than the files need */
const SPACE = 50e6

export const sha256 = async (file: string) => {
    const hash = createHash('sha256')
    await pipeline(createReadStream(file), hash)
    return hash.digest('hex')
}

/**
 * Downloads, checks and removes the models. `dir`: folder of the app, `measure`: uses them once and returns how fast they are on this computer,
 * `available`: the program that runs them exists for this computer, `fixed`: use this folder instead of a download, e.g. in tests
 */
export class Addon {
    private readonly root: string
    private current: Installed | undefined | null = null

    constructor(dir: string, private readonly measure: (folder: string) => Promise<number>, private readonly fetchFile: (url: string, signal: AbortSignal) => Promise<Response>,
        private readonly available: () => boolean = () => true, private readonly fixed?: string, private readonly files = ADDON_FILES) { this.root = path.join(dir, 'privacy') }

    get folder() { return this.fixed ?? path.join(this.root, 'addon') }
    private get info() { return path.join(this.root, 'addon.json') }

    private async installed(): Promise<Installed | undefined> {
        if (this.current === null) {
            const saved = await readFile(this.info, 'utf8').then(text => JSON.parse(text) as Installed, () => undefined)
            this.current = typeof saved?.version === 'string' && Number.isFinite(saved.rate) && saved.rate > 0 && await stat(path.join(this.folder, this.files[0].name)).then(() => true, () => false) ? saved : undefined
        }
        return this.current
    }

    async state(): Promise<AddonState> {
        if (!this.available()) return { state: 'unavailable' }
        const found = await this.installed()
        return found ? { state: 'on', ...found } : { state: 'off', size: this.files.reduce((sum, f) => sum + f.size, 0) }
    }

    /** the speed of the last search is a better estimate than the first one */
    async setRate(rate: number) {
        const found = await this.installed()
        if (!found) return
        this.current = { ...found, rate }
        await writeFile(this.info, JSON.stringify(this.current))
    }

    async install(onProgress: (bytes: number) => void, signal: AbortSignal): Promise<AddonState> {
        await mkdir(this.root, { recursive: true })
        if (this.fixed) return this.use(await this.measure(this.fixed))
        const temp = await mkdtemp(path.join(this.root, 'download-')), content = path.join(temp, 'addon')
        const stop = () => { if (signal.aborted) throw new CancelledError() }
        try {
            const { bavail, bsize } = await statfs(temp)
            if (bavail * bsize < SPACE) throw new AddonError('space')
            await mkdir(content)
            let bytes = 0
            for (const { name, url, size, sha256: wanted } of this.files) {
                const target = path.join(content, name), most = bytes + size
                const res = await this.fetchFile(url, signal).catch(err => { stop(); throw new AddonError('offline', err) })
                if (!res.ok || !res.body) throw new AddonError('server')
                const count = new Transform({ transform(chunk: Buffer, _, done) { bytes += chunk.length; onProgress(bytes); done(bytes > most ? new AddonError('damaged') : null, chunk) } })
                await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), count, createWriteStream(target), { signal })
                    .catch(err => { stop(); throw asAddonError(err) })
                if (await sha256(target) !== wanted) throw new AddonError('damaged')
                stop()
            }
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
