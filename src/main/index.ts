import { createReadStream, existsSync } from 'node:fs'
import { readdir, readFile, stat, statfs, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, session, shell } from 'electron'
import icon from '../../build/icon.png?asset'
import linuxIcon from '../../build/icons/512x512.png?asset'
import { Addon, AddonError } from './addon'
import { Autosave, type Origin } from './autosave'
import { MAC_PRIVACY_SETTINGS } from '../core/ffmpegGuide'
import type { HeadTrack, PathPoint } from '../core/heads'
import type { HandoverRoute } from '../core/handover'
import { isEncoded } from '../core/job'
import type { MatchRequest } from '../core/match'
import type { FilePart } from '../core/privacy'
import type { EventFields, StudioEvent } from '../core/usage'
import { followBox, measureSearch, searchHeads, workerFile } from './faceSearch'
import { CancelledError, ffmpegPath, isFfmpegRunning, setFfmpegPath, stopFfmpeg } from './ffmpeg'
import { FfmpegSetup, programFolder, usualPlaces } from './ffmpegSetup'
import { exportCandidates, type ExportedRoute, type ExportJob, type ExportProgress } from './exporter'
import { Incyclist } from './incyclist'
import { registerAppImage } from './linuxEntry'
import { type MenuState, setMenu } from './menu'
import { createProxy, expandFolders, measureMotion, previewsEnded, readVideoInfo, removeOldPreviews, scanVideos } from './media'
import { detailPicture, previewPicture } from './picture'
import { exportQuick } from './quick'
import { readRouteFiles } from './routeFiles'
import { findRoads } from './roads'
import { terrainElevations } from './terrain'
import { Usage } from './usage'
import type { AddonReply, Choice, Question } from '../preload/api'

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }])

let window: BrowserWindow | undefined
let exporting: AbortController | undefined
let matching: AbortController | undefined
let searching: AbortController | undefined
let installing: AbortController | undefined
let following: AbortController | undefined
/** the user interface can only play files that have been opened by the user */
const playable = new Map<string, string>()
const allow = (file: string) => playable.set(file, file)
const userFile = (...parts: string[]) => path.join(app.getPath('userData'), ...parts)
const quickFolder = () => userFile('quick')
let handover: Incyclist | undefined
const incyclist = () => (handover ??= new Incyclist(app.getPath('appData'), userFile('incyclist.json'), quickFolder(), app.getVersion(), process.platform, e => usage?.log(e)))
/** undefined: not started yet, or another one is running already */
let usage: Usage | undefined
let autosaved: Autosave | undefined
let setup: FfmpegSetup | undefined
/** ffmpeg is not part of the app. During development there is one for the tests. */
const ffmpegSetup = () => (setup ??= new FfmpegSetup(app.getPath('userData'), setFfmpegPath,
    [...usualPlaces(), ...app.isPackaged ? [] : [path.join(app.getAppPath(), 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')]], process.env.FFMPEG_PATH))
let faceAddon: Addon | undefined
/** Runs the models. It is part of the installers, during development `node scripts/runtime.mjs` creates it. Tests have their own */
const runtimeFolder = process.env.PRIVACY_ADDON ?? (app.isPackaged ? path.join(process.resourcesPath, 'runtime') : path.join(app.getAppPath(), 'dist', 'runtime', `${process.platform}-${process.arch}`))
/** the models that find faces, only downloaded if the user wants them */
const addon = () => (faceAddon ??= new Addon(app.getPath('userData'), folder => measureSearch(folder, runtimeFolder, workerFile()), (url, signal) => net.fetch(url, { signal }), () => existsSync(path.join(runtimeFolder, 'package.json')), process.env.PRIVACY_ADDON))
/** the user interface may ask for a video before ffmpeg has been found */
const withFfmpeg = <A extends unknown[], R>(fn: (...args: A) => R) => async (...args: A) => { await ffmpegSetup().state(); return fn(...args) }
const autosave = () => (autosaved ??= new Autosave(userFile()))

const serveMedia = async (request: Request): Promise<Response> => {
    // the path comes from this list, not from the address
    const file = playable.get(decodeURIComponent(new URL(request.url).pathname.slice(1)))
    if (!file) return new Response('forbidden', { status: 403 })
    const { size } = await stat(file)
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
    const start = range ? Number(range[1]) : 0
    const end = Math.min(size - 1, range?.[2] ? Number(range[2]) : size - 1)
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    const stream = createReadStream(file, { start, end })
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: range ? 206 : 200,
        headers: {
            'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1),
            ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {})
        }
    })
}

const choose = async (options: Electron.OpenDialogOptions) => {
    const res = await dialog.showOpenDialog(window!, options)
    return res.canceled ? [] : res.filePaths
}

const VIDEO_FILTER = { name: 'Video', extensions: ['mp4', 'mov', 'MP4', 'MOV'] }
const PROJECT_FILTER = { name: 'Incyclist Video Studio', extensions: ['ivsproj'] }

const thumbnail = async (file: string, time: number, blurs?: HeadTrack[]) => jpeg(await previewPicture(file, time, undefined, blurs))

const jpeg = (data: Buffer) => `data:image/jpeg;base64,${data.toString('base64')}`

const installAddon = async (): Promise<AddonReply> => {
    installing?.abort()
    const mine = installing = new AbortController()
    let sent = 0
    try {
        return { addon: await addon().install(bytes => { if (Date.now() - sent > 100) { sent = Date.now(); window?.webContents.send('addon-progress', bytes) } }, mine.signal) }
    }
    catch (err) {
        if (err instanceof CancelledError) return {}
        if (err instanceof AddonError) { console.warn(err.message, err.cause ?? ''); return { problem: err.problem } }
        throw err
    }
    finally { if (installing === mine) installing = undefined }
}

const searchFaces = async (part: FilePart) => {
    searching?.abort()
    const mine = searching = new AbortController()
    try { return await searchHeads(part, { ffmpeg: ffmpegPath(), addon: addon().folder, runtime: runtimeFolder, worker: workerFile(), signal: mine.signal, onProgress: at => window?.webContents.send('search-progress', at) }) }
    catch (err) {
        if (err instanceof CancelledError) return undefined
        throw err
    }
    finally { if (searching === mine) searching = undefined }
}

const follow = async (task: FilePart & { box: PathPoint }) => {
    following?.abort()
    const mine = following = new AbortController()
    try { return await followBox(task, { ffmpeg: ffmpegPath(), worker: workerFile(), signal: mine.signal }) }
    catch (err) {
        if (err instanceof CancelledError) return undefined
        throw err
    }
    finally { if (following === mine) following = undefined }
}

/** numbers only, no names */
const exportFields = ({ items, settings: s, quick }: ExportJob): EventFields => {
    const encoded = items.filter(isEncoded), frames = (i: ExportJob['items'][number]) => i.pieces.reduce((sum, p) => sum + p.frames, 0) * i.fps.den / i.fps.num
    return {
        videos: items.length, encodedVideos: encoded.length, videoDuration: encoded.reduce((sum, i) => sum + frames(i), 0), isQuickPreview: !!quick, codec: s.codec, videoHeight: s.height, fps: s.fps,
        encoderChoice: s.encoder, mode: s.mode, ...s.mode === 'quality' ? { quality: s.crf } : { bitrate: s.bitrate }, speed: s.speed,
        hasCuts: items.some(i => i.pieces.length > 1), hasTexts: items.some(i => i.texts.length), hasBlur: items.some(i => i.pieces.some(p => p.blurs?.length)), hasRoads: items.some(i => i.roads), hasProgram: items.some(i => i.program)
    }
}

const startExport = async (job: ExportJob) => {
    if (exporting) throw new Error('An export is already running')
    exporting = new AbortController()
    const progress = (p: ExportProgress) => window?.webContents.send('export-progress', p), quick = !!job.quick
    const started = Date.now(), about = exportFields(job)
    let encoder: string | undefined, size = 0
    const finished = (fields: EventFields) => usage?.log({ message: 'export finished', ...about, encoder, size, duration: Date.now() - started, ...fields })
    // Incyclist must not read files that are only half new. Afterwards it is asked again
    let open: HandoverRoute[] = []
    const route = async (r: ExportedRoute) => {
        if (isEncoded(job.items.find(i => i.id === r.id)!)) size += r.size
        const { id, xml, video, stamp } = r, item = job.items.find(i => i.id === id)!, made = { id, xml, video, stamp, quick }
        // the export is good, whatever goes wrong here
        try {
            if (isEncoded(item) || item.reuse && path.relative(item.reuse.video, video)) await incyclist().written(made, item.replaces, item.reuse?.move ? item.reuse.video : undefined)
            if (!r.missing && (job.handover?.includes(id) || open.some(o => o.id === id) || quick && await incyclist().usesQuick(id))) await incyclist().install(made)
            open = open.filter(o => o.id !== id)
        }
        catch (err) { console.warn('not given to Incyclist:', err); usage?.error(err, 'handover') }
        window?.webContents.send('exported', r)
    }
    try {
        open = await incyclist().withdraw(job.items.map(i => i.id), quick)
        usage?.log({ message: 'export started', ...about })
        const onEncoder = (name: string) => { encoder = name }
        const done = await (quick ? exportQuick(job, quickFolder(), progress, exporting.signal, route, onEncoder) : exportCandidates(job, progress, exporting.signal, route, onEncoder))
        finished({ outcome: 'done' })
        return done
    }
    catch (err) {
        if (err instanceof CancelledError) { finished({ outcome: 'cancelled' }); return undefined }
        // the error itself is reported by `watched`
        finished({ outcome: 'failed' })
        throw err
    }
    finally {
        // these routes are as they were
        for (const o of open) await incyclist().install(o).catch(err => console.warn('not given to Incyclist:', err))
        exporting = undefined
        window?.setProgressBar(-1)
    }
}

const handlers: Record<string, (...args: any[]) => unknown> = {
    chooseVideos: () => choose({ properties: ['openFile', 'multiSelections'], filters: [VIDEO_FILTER] }),
    chooseRouteVideo: async () => (await choose({ properties: ['openFile'], filters: [{ name: 'Video', extensions: [...VIDEO_FILTER.extensions, 'avi', 'AVI'] }] }))[0],
    chooseVideoFolder: () => choose({ properties: ['openDirectory'] }),
    chooseImage: async () => (await choose({ properties: ['openFile'], filters: [{ name: 'JPG, PNG, WebP', extensions: ['jpg', 'jpeg', 'png', 'webp', 'JPG', 'JPEG', 'PNG', 'WEBP'] }] }))[0],
    expand: (paths: string[]) => expandFolders(paths),
    chooseGpx: async () => (await choose({ properties: ['openFile'], filters: [{ name: 'GPX, TCX', extensions: ['gpx', 'tcx', 'GPX', 'TCX'] }] }))[0],
    chooseFolder: async (dir?: string) => (await choose({ properties: ['openDirectory', 'createDirectory'], defaultPath: dir ?? await incyclist().videoFolder() }))[0],
    scan: async (files: string[]) => {
        const res = await scanVideos(files)
        for (const c of res.recordings.flatMap(r => r.chapters)) { allow(c.path); if (c.lrv) allow(c.lrv) }
        const first = res.recordings[0]?.chapters[0]
        if (first) usage?.log({ message: 'recordings added', videos: res.recordings.length, videoDuration: res.recordings.reduce((sum, r) => sum + r.duration, 0), codec: first.codec, videoWidth: first.width, videoHeight: first.height, fps: first.fps })
        for (const e of res.errors) usage?.error(e, 'scan')
        return res
    },
    readText: (file: string) => {
        if (!/\.(gpx|tcx)$/i.test(file)) throw new Error('Not a GPX or TCX file')
        return readFile(file, 'utf8')
    },
    setMenu: (state: MenuState) => setMenu(state, action => window?.webContents.send('menu', action)),
    ffmpeg: (again?: boolean) => ffmpegSetup().state(again),
    chooseFfmpeg: async (installed?: boolean) => {
        const [file] = await choose(installed
            ? { properties: ['openFile'], defaultPath: programFolder(), filters: process.platform === 'win32' ? [{ name: 'ffmpeg.exe', extensions: ['exe'] }] : [] }
            : { properties: ['openFile'], defaultPath: app.getPath('downloads') })
        return file ? ffmpegSetup().select(file) : undefined
    },
    selectFfmpeg: (file: string) => ffmpegSetup().select(file),
    proxy: withFfmpeg(async (file: string, duration: number) => {
        const proxy = await createProxy(file, duration, userFile('proxies'), p => window?.webContents.send('proxy-progress', file, p))
        allow(proxy)
        return proxy
    }),
    motion: withFfmpeg((files: string[]) => measureMotion(files)),
    thumbnail: withFfmpeg(thumbnail),
    addon: () => addon().state(),
    installAddon,
    cancelAddon: () => installing?.abort(),
    /** of the text field that has the focus */
    undoText: () => window?.webContents.undo(),
    redoText: () => window?.webContents.redo(),
    removeAddon: () => addon().remove(),
    setSearchRate: (rate: number) => addon().setRate(rate),
    searchFaces: withFfmpeg(searchFaces),
    stopSearch: () => searching?.abort(),
    follow: withFfmpeg(follow),
    cancelFollow: () => following?.abort(),
    detail: withFfmpeg(async (file: string, place: PathPoint) => jpeg(await detailPicture(file, place))),
    terrain: (points: { t: number, lat: number, lng: number }[]) => terrainElevations(points, userFile('terrain')),
    roads: (request: MatchRequest) => { matching?.abort(); matching = new AbortController(); return findRoads(request, userFile('roads'), matching.signal) },
    cancelRoads: () => matching?.abort(),
    saveProject: async (json: string, file?: string) => {
        const target = file ?? (await dialog.showSaveDialog(window!, { filters: [PROJECT_FILTER], defaultPath: 'ride.ivsproj' })).filePath
        if (!target) return undefined
        await writeFile(target, json)
        return target
    },
    openRoute: async (file?: string) => {
        file ??= (await choose({ properties: ['openFile'], filters: [{ name: 'XML, EPM', extensions: ['xml', 'epm', 'XML', 'EPM'] }] }))[0]
        return file && readRouteFiles(file)
    },
    openProject: async () => {
        const [file] = await choose({ properties: ['openFile'], filters: [PROJECT_FILTER] })
        return file ? { file, json: await readFile(file, 'utf8') } : undefined
    },
    autosave: (json: string, origin?: Origin) => autosave().save(json, origin),
    loadAutosave: () => autosave().load(),
    listBackups: () => autosave().list(),
    loadBackup: (name: string) => autosave().loadBackup(name),
    savePresets: (json: string) => writeFile(userFile('presets.json'), json),
    loadPresets: () => readFile(userFile('presets.json'), 'utf8').catch(() => undefined),
    freeSpace: async (dir: string) => { const { bavail, bsize } = await statfs(dir); return bavail * bsize },
    fileSize: (file: string) => stat(file).then(s => s.size, () => undefined),
    videoLength: (file: string) => readVideoInfo(file).then(i => i.video?.duration, () => undefined),
    choose: async (q: Choice) => (await dialog.showMessageBox(window!, { type: q.warning ? 'warning' : 'question', message: q.message, detail: q.detail, buttons: q.buttons, defaultId: q.preferred, cancelId: q.buttons.length - 1 })).response,
    ask: async (q: Question) => (await dialog.showMessageBox(window!, { type: q.warning ? 'warning' : 'question', message: q.message, detail: q.detail, buttons: [q.yes, q.no], defaultId: q.warning ? 1 : 0, cancelId: 1 })).response === 0,
    export: withFfmpeg(startExport),
    cancelExport: () => exporting?.abort(),
    reveal: (file: string) => shell.showItemInFolder(file),
    incyclist: (ids: string[]) => incyclist().state(ids),
    inIncyclist: (ids: string[]) => incyclist().installed(ids),
    videoUsage: (files: { id: string, file: string }[]) => incyclist().usage(files),
    filesIn: (dir: string) => readdir(dir).catch(() => []),
    install: (routes: HandoverRoute[]) => Promise.all(routes.map(r => incyclist().install(r))).then(() => {}),
    usage: () => usage!.state(),
    chooseUsage: (enabled: boolean) => usage!.choose(enabled),
    log: (event: StudioEvent) => usage?.log(event)
}

/** What the user starts. Their result is nothing if they have cancelled it */
const FEATURES = new Set(['motion', 'terrain', 'roads', 'searchFaces', 'follow', 'installAddon', 'removeAddon', 'selectFfmpeg', 'chooseFfmpeg', 'saveProject', 'openProject', 'openRoute', 'loadBackup'])
const watched = (name: string, fn: (...args: any[]) => unknown) => async (...args: unknown[]) => {
    const started = Date.now(), used = (outcome: EventFields['outcome']) => { if (FEATURES.has(name)) usage?.log({ message: 'feature used', feature: name, outcome, duration: Date.now() - started }) }
    try {
        const res = await fn(...args)
        const { addon, problem } = name === 'installAddon' ? res as AddonReply : {}
        if (problem) usage?.log({ message: 'error', origin: name, errorCode: problem })
        const cancelled = res === undefined || name === 'installAddon' && !addon
        if (problem) used('failed')
        else used(cancelled ? 'cancelled' : 'done')
        return res
    }
    catch (err) { used('failed'); usage?.error(err, name); throw err }
}

/** before the window opens, because the desktop then looks for the icon. The app works without it, for example in a read-only home folder */
const registerOnLinux = async () => {
    const appImage = process.env.APPIMAGE
    if (process.platform !== 'linux' || !app.isPackaged || !appImage) return
    try { await registerAppImage(appImage, await readFile(linuxIcon), process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')) }
    catch (err) { console.warn('app entry not written:', err) }
}

const createWindow = async () => {
    window = new BrowserWindow({
        width: 1500, height: 950, minWidth: 1100, minHeight: 700, backgroundColor: '#121417', title: 'Incyclist Video Studio', icon,
        webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true }
    })
    window.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://') || url === MAC_PRIVACY_SETTINGS) void shell.openExternal(url)
        return { action: 'deny' }
    })
    window.webContents.on('will-navigate', e => e.preventDefault())
    window.on('close', e => {
        if (!exporting) return
        const german = app.getLocale().startsWith('de')
        const answer = dialog.showMessageBoxSync(window!, {
            type: 'question', cancelId: 1, defaultId: 1, message: german ? 'Der Export läuft noch. Trotzdem beenden?' : 'The export is still running. Quit anyway?',
            buttons: german ? ['Beenden', 'Weiter exportieren'] : ['Quit', 'Keep exporting']
        })
        if (answer === 0) exporting.abort()
        else e.preventDefault()
    })
    window.on('closed', () => { window = undefined })
    // Windows shuts down: nothing else is called then, and it is not a crash
    window.on('session-end', () => usage?.stop())

    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
    else await window.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
}

// Two of them would overwrite each other's notes about unfinished projects and installed routes
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
})

const start = async () => {
    if (!app.hasSingleInstanceLock()) return
    usage = new Usage({
        folder: app.getPath('userData'), packaged: app.isPackaged, server: app.commandLine.hasSwitch('log-server') ? app.commandLine.getSwitchValue('log-server') : undefined,
        fields: { version: app.getVersion(), platform: process.platform, arch: process.arch, osVersion: process.getSystemVersion(), lang: app.getLocale() }, post: (url, init) => net.fetch(url, init)
    })
    usage.start()
    nativeTheme.themeSource = 'dark'
    app.setAboutPanelOptions({ applicationName: 'Incyclist Video Studio', applicationVersion: app.getVersion(), website: 'https://incyclist.com', iconPath: icon })
    protocol.handle('media', req => serveMedia(req).catch(() => new Response('not found', { status: 404 })))
    // the servers of OpenStreetMap want to know which application is asking
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://tile.openstreetmap.org/*', 'https://vector.openstreetmap.org/*'] }, (details, done) =>
        done({ requestHeaders: { ...details.requestHeaders, 'User-Agent': `IncyclistVideoStudio/${app.getVersion()}` } }))
    for (const [name, fn] of Object.entries(handlers)) {
        const run = watched(name, fn)
        ipcMain.handle(name, (_, ...args) => run(...args))
    }
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) void createWindow() })
    await registerOnLinux()
    void removeOldPreviews(userFile('proxies'))
    await createWindow()
}
app.on('ready', () => void start())
// Electron still shows them as before
process.on('uncaughtExceptionMonitor', err => usage?.error(err, 'main'))
process.on('unhandledRejection', err => { console.error('unhandled rejection:', err); usage?.error(err, 'main') })
app.on('render-process-gone', (_, __, { reason }) => { if (reason !== 'clean-exit') usage?.error({ message: 'process gone', code: reason }, 'ui') })
app.on('child-process-gone', (_, { type, reason }) => { if (reason !== 'clean-exit') usage?.error({ message: 'process gone', code: reason }, type) })
app.on('window-all-closed', () => app.quit())
const quitAfterPreviews = async () => {
    await previewsEnded()
    // not within the event: Electron ignores it as long as it is still quitting
    setImmediate(() => app.quit())
}
app.on('will-quit', e => {
    if (!isFfmpegRunning()) { usage?.stop(); return }
    e.preventDefault()
    stopFfmpeg()
    void quitAfterPreviews()
})
