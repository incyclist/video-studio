import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ANSWER_TIME, type HandoverReason, type HandoverRoute, type IncyclistApp, type IncyclistState, type OpenReply, type RouteState, videoFile, type VideoUse } from '../core/handover'
import type { StudioEvent } from '../core/usage'
import { quickDir } from './quick'

const VERSION = 1
/** a folder in the network that is switched off can block for minutes */
const PATIENCE = 3000

interface Installation { dir: string, app: IncyclistApp, networkPaths: boolean, launch?: string, routes: string }
/** of the running app */
interface AppInfo { versions?: number[], startedAt?: string, routes?: string, networkPaths?: boolean, launch?: string }
interface Receipt { requestId: string, status: 'waiting' | 'done' | 'failed', reason?: HandoverReason, updatedAt?: string }
interface Request extends HandoverRoute { requestId: string, dir: string, at: string, waiting?: HandoverReason }
interface RouteRecord { installed?: HandoverRoute & { at: string }, request?: Request, failed?: { reason: HandoverReason, quick: boolean } }
/** a video that this app has written */
interface Written { route: string, size: number, changed: number, quick?: boolean }
/** Kept independently of the projects: a file can still be in use when its project is not open */
interface Records { version: number, routes: Record<string, RouteRecord>, written: Record<string, Written>, replaced: { file: string, route: string }[] }
interface Entry { id: string, file?: string }

const readJson = async <T>(file: string): Promise<T | undefined> => {
    // another app is writing it: it can be incomplete for a moment
    for (let i = 0; ; i++) {
        try { return JSON.parse(await readFile(file, 'utf8')) as T }
        catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT' || i === 3) return undefined
            await new Promise(r => setTimeout(r, 100))
        }
    }
}
const writeJson = async (file: string, data: unknown) => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify(data))
    await rename(`${file}.tmp`, file)
}
const inTime = <T>(work: Promise<T>): Promise<T | undefined> => {
    let timer: NodeJS.Timeout | undefined
    return Promise.race([work, new Promise<undefined>(r => { timer = setTimeout(() => r(undefined), PATIENCE) })]).finally(() => clearTimeout(timer))
}
/** `gone`: there is no such file, but its folder can be reached. undefined: cannot be found out */
const look = async (file: string) => {
    try { return await inTime(stat(file, { bigint: true })) }
    catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return undefined
        return await inTime(stat(path.dirname(file)).then(() => true, () => false)) ? 'gone' as const : undefined
    }
}

export class Incyclist {
    private records?: Records
    private queue: Promise<unknown> = Promise.resolve()

    /** `appData`: the folder that contains the folders of all apps. `quickFolder`: the quick previews, all files in it belong to this app */
    constructor(private appData: string, private recordsFile: string, private quickFolder: string, private studioVersion: string, private platform: string = process.platform, private log: (event: StudioEvent) => void = () => {}) {}
    /** videos that could not be deleted, reported only once */
    private stuck = new Set<string>()

    /** one after the other, they all change the records */
    private run<T>(fn: () => Promise<T>): Promise<T> {
        const res = this.queue.then(fn, fn)
        this.queue = res.catch(() => {})
        return res
    }

    private async load(): Promise<Records> {
        return this.records ??= { version: 1, routes: {}, written: {}, replaced: [], ...await readJson<Records>(this.recordsFile) }
    }
    private save = () => writeJson(this.recordsFile, this.records)

    /** With a backend of their own, developers have several. The one that was used last counts */
    private async find(): Promise<Installation | undefined> {
        const root = path.join(this.appData, 'Incyclist'), profiles = path.join(root, 'profiles')
        const dirs = [root, ...(await readdir(profiles).catch(() => [])).map(d => path.join(profiles, d))]
        const found = (await Promise.all(dirs.map(async dir => {
            const settings = await stat(path.join(dir, 'settings.json')).catch(() => undefined)
            if (!settings) return []
            const info = await readJson<AppInfo>(path.join(dir, 'video-studio', 'app.json')), started = Date.parse(info?.startedAt ?? '')
            return [{
                used: started || settings.mtimeMs, dir, app: info?.versions?.includes(VERSION) ? 'ready' as const : 'old' as const,
                networkPaths: !!info?.networkPaths, launch: info?.launch, routes: info?.routes ?? path.join(dir, 'routes', 'db.json')
            }]
        }))).flat()
        return found.sort((a, b) => b.used - a.used)[0]
    }

    /** undefined: the list cannot be read, nobody knows what is in use */
    private async entries(installation: Installation | undefined): Promise<Entry[] | undefined> {
        if (!installation) return []
        const list = await readJson<{ id?: unknown, videoUrl?: unknown }[]>(installation.routes)
        // somebody who has no routes yet
        if (!list) return await look(installation.routes) === 'gone' ? [] : undefined
        if (!Array.isArray(list)) return undefined
        return list.flatMap(e => typeof e?.id === 'string' ? [{ id: e.id, file: typeof e.videoUrl === 'string' ? videoFile(e.videoUrl, this.platform) : undefined }] : [])
    }

    /** Two paths can lead to the same file: drive letter and name in the network. In doubt it is the same */
    private async same(a: string, b: string) {
        const plain = (file: string) => this.platform === 'linux' ? path.normalize(file) : path.normalize(file).toLowerCase()
        if (plain(a) === plain(b)) return true
        if (path.basename(plain(a)) !== path.basename(plain(b))) return false
        const [x, y] = await Promise.all([look(a), look(b)])
        if (x === 'gone' || y === 'gone') return false
        return !x || !y || !x.ino || x.ino === y.ino && x.dev === y.dev
    }
    private async usedBy(entries: Entry[], file: string) {
        for (const e of entries) if (e.file && await this.same(e.file, file)) return e.id
        return undefined
    }

    /** What is known of these routes. Also reads the answers of Incyclist and deletes the videos that are not needed any more */
    state = (ids: string[]) => this.run(async (): Promise<IncyclistState> => {
        const records = await this.load(), before = JSON.stringify(records), installation = await this.find()
        await this.readReceipts(records)
        const entries = await this.entries(installation)
        if (entries) await this.cleanUp(records, entries)
        if (JSON.stringify(records) !== before) await this.save()
        const routes = await Promise.all(ids.map(async id => [id, await this.routeState(id, records, entries)] as const))
        return { app: installation?.app ?? 'missing', networkPaths: !!installation?.networkPaths, routes: Object.fromEntries(routes) }
    })

    private async routeState(id: string, { routes, written }: Records, entries: Entry[] | undefined): Promise<RouteState> {
        const { installed, request, failed } = routes[id] ?? {}, entry = entries?.find(e => e.id === id)
        const ours = installed && (!entries || entry?.file && await this.same(entry.file, installed.video))
        const used = ours ? installed.video : entry?.file, isQuick = (file?: string) => !!file && !path.relative(this.quickFolder, file).startsWith('..') && path.dirname(file) !== this.quickFolder
        const unused: RouteState['unused'] = [], all = Object.entries(written).filter(([, w]) => w.route === id && !w.quick), current = used && written[used]
        // only older ones: a newer one is waiting to be installed
        if (current && !current.quick && entries) for (const [file, w] of all) {
            if (file === used || w.changed >= current.changed || request?.video === file || await this.usedBy(entries, file)) continue
            const now = await look(file)
            if (now && now !== 'gone' && Number(now.size) === w.size) unused.push({ file, size: w.size })
        }
        return {
            ...ours ? { installed: { at: installed.at, video: installed.video, stamp: installed.stamp, quick: !!installed.quick } } : entry ? { installed: { video: entry.file, quick: isQuick(entry.file) } } : {},
            ...request ? { request: { at: request.at, video: request.video, stamp: request.stamp, quick: !!request.quick, waiting: request.waiting } } : {},
            ...failed ? { failed } : {}, unused
        }
    }

    private async readReceipts(records: Records) {
        for (const record of Object.values(records.routes)) {
            const { request } = record
            if (!request) continue
            const { requestId, dir, at, waiting: _, ...route } = request, file = path.join(dir, 'receipts', `${requestId}.json`)
            const waits = await stat(path.join(dir, 'requests', `${requestId}.json`)).then(() => true, () => false)
            const receipt = await readJson<Receipt>(file)
            if (receipt?.status === 'waiting') { request.waiting = receipt.reason; continue }
            // the answer is written before the request is deleted
            if (!receipt && waits) continue
            delete record.request
            if (!receipt) continue
            const about = { requestId, isQuickPreview: !!route.quick, wasUpdate: !!record.installed, waitSeconds: (Date.parse(receipt.updatedAt ?? '') - Date.parse(at)) / 1000 }
            this.log(receipt.status === 'done' ? { message: 'install confirmed', ...about } : { message: 'install failed', ...about, errorCode: receipt.reason ?? 'UNKNOWN' })
            if (receipt.status === 'done') {
                record.installed = { ...route, at: receipt.updatedAt ?? new Date().toISOString() }
                delete record.failed
                if (!route.quick) await this.removeQuick(route.id, at)
            }
            else record.failed = { reason: receipt.reason ?? 'UNKNOWN', quick: !!route.quick }
            await rm(file, { force: true }).catch(() => {})
        }
    }

    /** Incyclist has the full quality now. A preview that was made later stays */
    private async removeQuick(id: string, before: string) {
        const dir = quickDir(this.quickFolder, id), newest = await stat(dir).then(s => s.mtimeMs, () => undefined)
        if (newest !== undefined && newest < Date.parse(before)) await rm(dir, { recursive: true, force: true }).catch(err => console.warn('quick preview not deleted:', err.code))
    }

    /** In doubt a file stays: nobody can bring it back */
    private async cleanUp(records: Records, entries: Entry[]) {
        const { written, routes } = records
        const unchanged = async (file: string): Promise<boolean | undefined> => {
            const now = await look(file), then = written[file]
            return now === 'gone' ? false : now && Number(now.size) === then.size && Math.abs(Number(now.mtimeMs) - then.changed) < 2000
        }
        const remove = async (file: string) => {
            try { await rm(file); delete written[file]; this.log({ message: 'old video cleanup', cleanupResult: 'deleted' }); return true }
            // it is being played, or the drive cannot be reached: next time
            catch (err) {
                if (!this.stuck.has(file)) { this.stuck.add(file); this.log({ message: 'old video cleanup', cleanupResult: 'retry', errorCode: (err as NodeJS.ErrnoException).code }) }
                return false
            }
        }
        const left: Records['replaced'] = [], kept = (errorCode: string) => this.log({ message: 'old video cleanup', cleanupResult: 'kept', errorCode })
        for (const old of records.replaced) {
            const { file, route } = old, record = routes[route], entry = entries.find(e => e.id === route)
            // the user has deleted the route in Incyclist, or it was not written by this app
            if (!written[file] || !entry && !record?.request) continue
            const user = await this.usedBy(entries, file), current = record?.installed
            if (user && user !== route) { kept('USED_BY_OTHER'); continue }
            if (user || record?.request || !entry?.file || !current || !await this.same(entry.file, current.video)) { left.push(old); continue }
            if (await this.isNamed(current.xml, file)) { kept('NAMED_IN_ROUTE'); continue }
            const state = await unchanged(file)
            if (state === false) { delete written[file]; kept('CHANGED'); continue }
            if (!state || !await remove(file)) left.push(old)
        }
        records.replaced = left
        // quick previews: only the newest one, and the one that Incyclist uses
        const quick = Object.entries(written).filter(([, w]) => w.quick)
        for (const [file, w] of quick) {
            const state = await unchanged(file)
            // changed, or its folder is gone
            if (!state) { delete written[file]; continue }
            if (quick.some(([, o]) => o.route === w.route && o.changed > w.changed) && routes[w.route]?.request?.video !== file && !await this.usedBy(entries, file)) await remove(file)
        }
    }

    /** the XML file still belongs to this video */
    private async isNamed(xml: string, video: string) {
        const text = await inTime(readFile(xml, 'utf8')).catch(() => undefined)
        return !text || text.includes(`>${path.basename(video).replaceAll('&', '&amp;')}<`)
    }

    /** Who uses these videos in Incyclist. If that cannot be found out, a route that was given to Incyclist once counts as used */
    usage = (files: { id: string, file: string }[]) => this.run(async () => {
        const { routes, written } = await this.load(), entries = await this.entries(await this.find())
        return Promise.all(files.map(async ({ id, file }): Promise<VideoUse> => {
            if (routes[id]?.request && await this.same(routes[id].request.video, file)) return 'asked'
            const mine = written[file] ? 'this' : 'foreign'
            if (!entries) return routes[id]?.installed ? mine : 'none'
            const user = await this.usedBy(entries, file)
            return !user ? 'none' : user === id ? mine : 'other'
        }))
    })

    /** ids of the routes that Incyclist has */
    installed = (ids: string[]) => this.run(async () => {
        const { routes } = await this.load(), entries = await this.entries(await this.find())
        return ids.filter(id => entries ? entries.some(e => e.id === id) : routes[id]?.installed)
    })

    /** Asks Incyclist to take a route or its new version. It answers later, see `state` */
    install = (route: HandoverRoute) => this.run(() => this.request(route))
    private async request({ id, xml, video, stamp, quick }: HandoverRoute) {
        const records = await this.load(), installation = await this.find()
        if (installation?.app !== 'ready') throw new Error('Incyclist was not found')
        if (!path.isAbsolute(xml) || !/\.xml$/i.test(xml) || path.relative(path.dirname(xml), path.dirname(video))) throw new Error('The route and its video have to be in the same folder')
        const dir = path.join(installation.dir, 'video-studio'), requestId = randomUUID(), at = new Date().toISOString(), record = records.routes[id] ??= {}
        await this.withdrawOne(record)
        // noted first: an answer without a request would be lost
        record.request = { id, xml, video, stamp, ...quick ? { quick } : {}, requestId, dir, at }
        delete record.failed
        await this.save()
        await writeJson(path.join(dir, 'requests', `${requestId}.json`), { version: VERSION, requestId, createdAt: at, studioVersion: this.studioVersion, type: 'install', routeId: id, xml })
        this.log({ message: 'install requested', requestId, isQuickPreview: !!quick, wasUpdate: !!record.installed })
    }

    private async withdrawOne(record: RouteRecord) {
        const { request } = record
        if (!request) return undefined
        for (const folder of ['requests', 'receipts']) await rm(path.join(request.dir, folder, `${request.requestId}.json`), { force: true })
        delete record.request
        const { requestId: _, dir: __, at: ___, waiting: ____, ...route } = request
        return route
    }
    /** Incyclist must not read a route while its files are being written. Returns the requests that were open */
    withdraw = (ids: string[], quick: boolean) => this.run(async () => {
        const records = await this.load(), open: HandoverRoute[] = []
        // an answer that is there already counts
        await this.readReceipts(records)
        for (const id of ids) {
            const record = records.routes[id]
            if (!record?.request || !!record.request.quick !== quick) continue
            open.push((await this.withdrawOne(record))!)
        }
        await this.save()
        return open
    })

    /** `replaced`: older videos that can be deleted when Incyclist has the new one. `from`: it had another name until now */
    written = (route: HandoverRoute, replaced: string[] = [], from?: string) => this.run(async () => {
        const records = await this.load(), { size, mtimeMs } = await stat(route.video)
        if (from) delete records.written[from]
        records.written[route.video] = { route: route.id, size, changed: mtimeMs, ...route.quick ? { quick: true } : {} }
        // written once more
        records.replaced = [...records.replaced.filter(r => r.file !== route.video && !replaced.includes(r.file)), ...replaced.filter(file => file !== route.video).map(file => ({ file, route: route.id }))]
        await this.save()
    })

    /** the last quick preview of this route is in Incyclist, or on its way */
    usesQuick = (id: string) => this.run(async () => {
        const { routes, written } = await this.load()
        if (routes[id]?.request) return !!routes[id].request.quick
        const entry = (await this.entries(await this.find()))?.find(e => e.id === id)
        return !!entry?.file && !!written[entry.file]?.quick
    })

    /** Shows a route in Incyclist, or only starts it. Waits for its answer: during a ride nothing happens */
    open = async (id?: string): Promise<OpenReply> => {
        const installation = await this.find()
        if (!installation) return { launched: false }
        const dir = path.join(installation.dir, 'video-studio'), requestId = randomUUID(), request = path.join(dir, 'requests', `${requestId}.json`), receipt = path.join(dir, 'receipts', `${requestId}.json`)
        const asks = id !== undefined && installation.app === 'ready'
        if (asks) await writeJson(request, { version: VERSION, requestId, createdAt: new Date().toISOString(), studioVersion: this.studioVersion, type: 'open', routeId: id })
        const launched = await this.launch(installation.launch)
        for (const end = Date.now() + ANSWER_TIME; asks && Date.now() < end;) {
            const answer = await readJson<Receipt>(receipt)
            if (answer && answer.status !== 'waiting') {
                await rm(receipt, { force: true }).catch(() => {})
                return { launched, answered: true, ...answer.status === 'failed' ? { reason: answer.reason ?? 'UNKNOWN' } : {} }
            }
            await new Promise(r => setTimeout(r, 300))
        }
        return { launched }
    }

    /** a second start brings the running one to the front */
    private async launch(program: string | undefined): Promise<boolean> {
        if (this.platform === 'darwin') return new Promise(r => { execFile('/usr/bin/open', ['-b', 'com.incyclist.desktop'], err => r(!err)) })
        if (!program || !path.isAbsolute(program) || !await access(program).then(() => true, () => false)) return false
        // those of our own AppImage would confuse the other one
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(APPIMAGE|APPDIR|ARGV0|OWD|LD_LIBRARY_PATH|CHROME_DESKTOP|ELECTRON_.*|GSETTINGS_SCHEMA_DIR|NODE_OPTIONS)$/.test(name)))
        return new Promise(r => {
            const child = spawn(program, [], { detached: true, stdio: 'ignore', env })
            child.once('error', () => r(false))
            child.once('spawn', () => { child.unref(); r(true) })
        })
    }

    /** Where Incyclist keeps its videos: a good place for an export. Its settings also contain passwords: nothing else of them is used, or leaves this function */
    videoFolder = async (): Promise<string | undefined> => {
        const installation = await this.find()
        if (!installation) return undefined
        const chosen = (await readJson<{ videos?: { directory?: unknown } }>(path.join(installation.dir, 'settings.json')))?.videos?.directory
        for (const dir of [chosen, path.join(installation.dir, 'videos')]) if (typeof dir === 'string' && path.isAbsolute(dir) && await inTime(stat(dir).then(s => s.isDirectory(), () => false))) return dir
        return undefined
    }
}

