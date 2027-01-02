import { iso1A2Code } from '@rapideditor/country-coder'
import { create } from 'zustand'
import { CODEC_NAMES, lacks } from '../../core/ffmpegGuide'
import { parseGpx } from '../../core/gpx'
import type { AddonProblem, AddonState } from '../../core/addon'
import { ANSWER_TIME, handoverProblem, type HandoverReason, type HandoverRoute, handoverStep, type IncyclistState, nextVideoName, type VideoUse } from '../../core/handover'
import { headAt, type HeadTrack, pictureTime } from '../../core/heads'
import { createExportJob, createQuickJob, exportedFiles, fileTime, isEncoded, locate, planCandidate, rideTime, visibleParts } from '../../core/job'
import { type Issue, listIssues, reopen, solve } from '../../core/issues'
import { type Preset, readPresets, sameSettings, STANDARD } from '../../core/presets'
import { estimateSize, neededSpace, sumSizes } from '../../core/size'
import { bestMoment, divide, type FilePart, type Find, FOLLOW_LIMIT, lengthOf, missingParts, type PrivacyState, privacyState, type Searched, shownIn, span, withBox, withCorrections, withEdge, withFinds } from '../../core/privacy'
import { type ExportState, exportState, inFolder, recordedVideo, videoKey } from '../../core/reuse'
import { hasRights, rightsKey, textsOf, thisYear } from '../../core/rights'
import { importedRecordings, projectOfRoute } from '../../core/routeImport'
import { chain, mergeCuts, newCandidate, newId, replaceSuggestions, suggestCandidates, suggestCuts } from '../../core/suggest'
import { aroundVideo, isRoad, planMatch, ridesIn, roadProblems, withMatch } from '../../core/roadMatch'
import { isEmpty } from '../../core/texts'
import { autoSync, isCertain, type Placement, placeRecordings, type SyncMethod, withReference } from '../../core/sync'
import { buildTrack, markClimb, type RideTrack, sampleTrack, type TerrainSample } from '../../core/track'
import { type Candidate, type Correction, type Cut, defaultProject, type ExportSettings, type InfoText, type Interval, type NewCorrection, type Project, readProject, type Recording, type Rights, type RoadChoice, type Solution, type TrackPoint, type Translations } from '../../core/types'
import { errorFields, type StudioEvent, type UsageState } from '../../core/usage'
import type { Backup, Origin } from '../../main/autosave'
import type { ExportedRoute, ExportItem, ExportJob, ExportProgress } from '../../main/exporter'
import type { FfmpegState } from '../../main/ffmpegSetup'
import { mediaUrl, type StudioApi } from '../../preload/api'
import { duration, fileSize, getLang, km, num, sizeRange, t } from './i18n'
import { blurs, keptText, privacyText } from './privacyTexts'

declare global { interface Window { studio: StudioApi } }

export type Tool = 'select' | 'move' | 'match'
export type Tab = 'files' | 'sync' | 'candidates'
/** what is done with the open candidate */
export type Step = 'range' | 'stops' | 'tasks' | 'track' | 'texts' | 'meta' | 'privacy' | 'test'

export interface MenuItem { label: string, hint?: string, disabled?: boolean, separate?: boolean, run: () => void }
export interface Message { id: string, text: string, good?: boolean, action?: { label: string, run: () => void } }

/** The search for faces while it runs. `ids`: the videos, `at`: seconds in the file that is searched, `waiting`: for the export */
export interface Search { ids: string[], part?: FilePart, at: number, total: number, missing: number, waiting: boolean, /** of what has been searched, ms and s */ spent: number, done: number }

/** The box that the user is drawing. `find`: a find gets another box, `at`: seconds in the file, `time`: of the ride, the rest like in a path */
export interface Box { find?: string, file: string, at: number, time: number, x: number, y: number, size: number }

interface State {
    project: Project
    file?: string
    /** as it is in the file */
    saved?: Project
    recordings: Recording[]
    points: TrackPoint[]
    rideName: string
    terrain?: TerrainSample[]
    /** playable file and progress of its creation, by path of the original */
    media: Record<string, { url?: string, file?: string, progress: number, error?: string }>
    track?: RideTrack
    placements: Placement[]
    /** `moved`: seconds by which the first recording was shifted by the last synchronisation */
    syncInfo?: { method: SyncMethod | 'reference', confidence: number, moved?: number }
    /** recordings whose motion is still unknown, although the synchronisation needs it */
    analysing: number
    time: number
    playing: boolean
    skipCuts: boolean
    selection?: Interval
    selectedId?: string
    /** entry of the task list */
    issueId?: string
    view: Interval
    tab: Tab
    step: Step
    /** the candidate that is being edited */
    activeId?: string
    /** the one that is marked in the overview */
    chosenId?: string
    /** those that have been open since the start of the app */
    opened: string[]
    tool: Tool
    speed: number
    busy?: string
    /** what is running can be stopped */
    cancel?: () => void
    messages: Message[]
    menu?: { x: number, y: number, title: string, items: MenuItem[] }
    /** ride time at which the user has started a new video that has no end yet */
    started?: number
    /** one end of a new cut: the user still has to choose the other one */
    cutEdge?: { edge: 't0' | 't1', time: number }
    /** the autosaved project, and earlier ones: offered as long as nothing is loaded */
    unfinished?: string
    backups: Backup[]
    /** `since`: start of the export, ms */
    exportProgress?: ExportProgress & { total: number, since: number }
    /** by id of the candidate */
    exported: Record<string, ExportedRoute & { blurs?: number }>
    /** quick previews since the last change */
    quick: Record<string, ExportedRoute>
    /** what Incyclist on this computer knows of the videos of this project, undefined: not known yet */
    incyclist?: IncyclistState
    /** Incyclist is missing or too old for a route: what goes on when the user has changed that */
    incyclistDialog?: { xml?: string, run: () => unknown }
    /** export settings of the user, for all projects */
    presets: Preset[]
    defaultPreset?: string
    /** the last copyright holder, for new projects */
    holder?: string
    /** wording of an earlier version, for the text about copyright and licence */
    licenceText?: Translations
    /** the info text whose card is open */
    textId?: string
    /** a new info text, as long as nothing has been written */
    draft?: { id: string, t: number }
    /** language of the field that was used last */
    textLang?: string
    undoStack: Project[]
    redoStack: Project[]
    /** undefined: not looked for yet */
    ffmpeg?: FfmpegState
    ffmpegDialog: boolean
    /** what finds faces, undefined: not known yet */
    addon?: AddonState
    addonDialog: boolean
    /** what is reported about the use of the app */
    usage?: UsageState
    usageDialog: boolean
    /** bytes, or the last step */
    addonLoad?: number | 'checking'
    addonProblem?: AddonProblem
    search?: Search
    /** the last search was interrupted by an error */
    searchFailed?: boolean
    /** could not be searched, also not with a second attempt */
    unreadable: FilePart[]
    box?: Box
    /** the box is being followed */
    following: boolean
    /** where the last box was lost, seconds in the file */
    lost?: { id: string, before?: number, after?: number }
}

const initial = (): State => ({
    project: defaultProject(), recordings: [], points: [], rideName: '', media: {}, placements: [], time: 0, playing: false, skipCuts: true,
    view: { t0: 0, t1: 1 }, tab: 'files', step: 'stops', activeId: undefined, chosenId: undefined, opened: [], cutEdge: undefined, textId: undefined, draft: undefined, textLang: undefined, holder: undefined, licenceText: undefined, tool: 'select', speed: 1, analysing: 0, messages: [], undoStack: [], redoStack: [], file: undefined, saved: undefined, terrain: undefined, track: undefined,
    syncInfo: undefined, selection: undefined, selectedId: undefined, busy: undefined, cancel: undefined, exportProgress: undefined, exported: {}, quick: {}, incyclist: undefined, incyclistDialog: undefined, issueId: undefined, presets: [], defaultPreset: undefined, menu: undefined, started: undefined, unfinished: undefined, backups: [], ffmpeg: undefined, ffmpegDialog: false,
    usage: undefined, usageDialog: false, addon: undefined, addonDialog: false, addonLoad: undefined, addonProblem: undefined, search: undefined, searchFailed: undefined, unreadable: [], box: undefined, following: false, lost: undefined
})

export const useStudio = create<State>(initial)
const { getState: get, setState: set } = useStudio

const cleanError = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
export const notify = (text: string, good = false, action?: Message['action']) => {
    const id = newId()
    set(s => ({ messages: [...s.messages.slice(-3), { id, text, good, action }] }))
    if (good) setTimeout(() => dismiss(id), action ? 10_000 : 5000)
}
export const dismiss = (id: string) => set(s => ({ messages: s.messages.filter(m => m.id !== id) }))

const guarded = async <T>(busy: string | undefined, fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy) set({ busy })
    try { return await fn() }
    catch (err) { reportError(err); notify(cleanError(err)); return undefined }
    finally { if (busy) set({ busy: undefined }) }
}

// ---- usage data -------------------------------------------------------------------------------------------

/** the notice is shown by itself until the user has seen it */
export const loadUsage = async () => { const usage = await window.studio.usage(); set({ usage, usageDialog: usage.available && !usage.noticed }) }
export const openUsageDialog = () => { if (get().usage) set({ usageDialog: true }) }
export const chooseUsage = async (enabled: boolean) => { set({ usageDialog: false }); set({ usage: await window.studio.chooseUsage(enabled) }) }
const logEvent = (event: StudioEvent) => { void window.studio.log(event).catch(() => {}) }
/** those of the main process are reported there */
const reportError = (err: unknown) => { const fields = errorFields(err); if (!fields.error?.startsWith('Error invoking remote method')) logEvent({ message: 'error', origin: 'ui', ...fields }) }
window.addEventListener('error', e => reportError(e.error ?? e.message))
window.addEventListener('unhandledrejection', e => reportError(e.reason))

// ---- ffmpeg, which the user has to get --------------------------------------------------------------------

/** the setup is opened by itself only once */
let ffmpegAsked = false
export const loadFfmpeg = async () => {
    if (!get().ffmpeg) {
        const ffmpeg = await window.studio.ffmpeg()
        // the setup may have been faster
        if (!get().ffmpeg) set({ ffmpeg })
    }
    return get().ffmpeg!
}
export const ffmpegMissing = (s: State) => !!s.ffmpeg && s.ffmpeg.state !== 'ok'
export const openFfmpegSetup = () => {
    ffmpegAsked = true
    // the dialog shows what has been found
    void loadFfmpeg().then(() => set({ ffmpegDialog: true }))
}
export const closeFfmpegSetup = () => set({ ffmpegDialog: false })
/** after a new choice or search: everything that was waiting starts now */
export const setFfmpeg = (ffmpeg: FfmpegState) => {
    set({ ffmpeg })
    if (ffmpeg.state === 'ok' && get().recordings.length) void prepareMedia()
}

// ---- derived data -------------------------------------------------------------------------------------------

const TRACK_KEYS = ['track', 'corrections'] as const

const refresh = (previous?: Project) => {
    const { project, points, terrain, recordings, track } = get()
    const trackChanged = !previous || TRACK_KEYS.some(k => previous[k] !== project[k])
    const build = () => points.length > 1 ? buildTrack(points, project.track, project.corrections, terrain) : undefined
    set({
        track: trackChanged ? build() : track,
        placements: placeRecordings(recordings, project.sync)
    })
}

/** a route without positions: its video and its track stay as they are, only what is written about it can be changed */
export const isFixed = (s: State) => !!s.project.imported?.program

/** Range that is worth looking at: the ride, or only the videos as long as there is no ride */
export const fullRange = (): Interval => {
    const { track, placements } = get()
    if (track) return { t0: track.t0, t1: track.t1 }
    if (placements.length) return { t0: placements[0].t0, t1: Math.max(...placements.map(p => p.t1)) }
    return { t0: 0, t1: 1 }
}

/** Where the clock starts: with the open candidate, otherwise with the ride */
export const timeZero = () => (get().tab === 'candidates' ? activeCandidate()?.t0 : undefined) ?? fullRange().t0
export const sinceZero = (time: number) => { const s = Math.round(time - timeZero()); return s < 0 ? `−${duration(-s)}` : duration(s) }

/** What the timeline shows: the whole ride, or only the open candidate. In the step where its edges are moved there is some space around it. */
export const viewRange = (): Interval => {
    const full = fullRange(), { tab, step } = get(), c = tab === 'candidates' ? activeCandidate() : undefined
    if (!c) return full
    const margin = step === 'range' ? Math.max(60, (c.t1 - c.t0) * 0.1) : 0
    return { t0: Math.max(full.t0, c.t0 - margin), t1: Math.min(full.t1, c.t1 + margin) }
}

// ---- changes of the project, with undo ----------------------------------------------------------------------

let lastGroup: string | undefined
let autosaveTimer: ReturnType<typeof setTimeout> | undefined
/** set as long as the autosave still contains another project, which is kept as backup then */
let autosaveOrigin: Origin | undefined = {}
/** changes that are made by themselves after loading: no reason to replace the unfinished project of the user */
let automatic = false

const writeAutosave = async () => {
    clearTimeout(autosaveTimer)
    autosaveTimer = undefined
    const origin = autosaveOrigin
    autosaveOrigin = undefined
    try { await window.studio.autosave(JSON.stringify(get().project), origin) }
    catch (err) { autosaveOrigin ??= origin; notify(`${t('Das Projekt konnte nicht gesichert werden', 'The project could not be autosaved')}: ${cleanError(err)}`) }
}

/** `group`: consecutive changes with the same name (dragging, sliders) are undone in one step */
export const edit = (change: Partial<Project>, group?: string) => {
    const before = get().project
    const merged = group !== undefined && group === lastGroup
    lastGroup = group
    set(s => ({ project: { ...before, ...change }, undoStack: merged ? s.undoStack : [...s.undoStack.slice(-99), before], redoStack: [], exported: {}, quick: {} }))
    refresh(before)
    if (!automatic || !autosaveOrigin) saveSoon()
}
const saveSoon = () => {
    clearTimeout(autosaveTimer)
    autosaveTimer = setTimeout(() => void writeAutosave(), 1500)
}
export const endGroup = () => { lastGroup = undefined }

const step = (from: 'undoStack' | 'redoStack', to: 'undoStack' | 'redoStack') => {
    const { project } = get(), target = get()[from].at(-1)
    if (!target) return
    lastGroup = undefined
    // the list of files is not part of undo
    const next = {
        ...target, videoFiles: project.videoFiles, gpxFile: project.gpxFile, exports: project.exports, created: project.created,
        privacy: withCorrections(project.privacy, target.privacy)
    }
    set(s => ({ project: next, selectedId: undefined, exported: {}, quick: {}, [from]: s[from].slice(0, -1), [to]: [...s[to], project] }))
    refresh(project)
    saveSoon()
    if (!next.candidates.some(c => c.id === get().activeId)) set({ activeId: undefined, cutEdge: undefined })
    setView(get().view)
}
export const undo = () => step('undoStack', 'redoStack')
export const redo = () => step('redoStack', 'undoStack')

// ---- time and view ------------------------------------------------------------------------------------------

export const seek = (time: number, show = false) => {
    const limits = viewRange()
    time = Math.min(limits.t1, Math.max(limits.t0, time))
    const { view } = get()
    set({ time })
    if (show && (time < view.t0 || time > view.t1)) {
        const half = (view.t1 - view.t0) / 2
        setView({ t0: time - half, t1: time + half })
    }
}

export const setView = ({ t0, t1 }: Interval) => {
    const full = viewRange(), length = Math.min(full.t1 - full.t0, Math.max(10, t1 - t0))
    const start = Math.min(full.t1 - length, Math.max(full.t0, t0 + (t1 - t0 - length) / 2))
    set({ view: { t0: start, t1: start + length } })
}

// ---- files --------------------------------------------------------------------------------------------------

/** seconds that local time is ahead of UTC at that date */
const timeZone = (created: number) => -new Date(created * 1000).getTimezoneOffset() * 60

/** new files: the synchronisation has to run again as soon as everything is known */
let needsSync = false
/** the last result of the automatic matching: it contains a shift as well, which is not a decision of the user */
let automaticSync: Project['sync'] | undefined

const usesCameraGps = () => {
    const { recordings, track } = get()
    return recordings.some(r => r.gpsStart !== undefined && (!track || (r.gpsStart < track.t1 && r.gpsStart + r.duration > track.t0)))
}

/** changes with every project: what is still running for the previous one must not touch the new one */
let session = 0
let preparing: Promise<void> | undefined
/** Creates the preview videos and measures the motion, one after the other. Files that are added meanwhile are included. */
const prepareMedia = () => {
    if (preparing) return preparing
    const job = prepareAll().finally(() => { if (preparing === job) preparing = undefined })
    preparing = job
    return job
}
const addMotion = async (rec: Recording) => {
    const mine = session, motion = await window.studio.motion(rec.chapters.map(c => get().media[c.path]?.file ?? c.path)).catch(() => ({ source: 'image' as const, values: [] }))
    if (mine !== session) return
    set(s => ({ recordings: s.recordings.map(r => r.id === rec.id ? { ...r, motion } : r) }))
    refresh(get().project)
}
const prepareAll = async () => {
    const mine = session
    for (;;) {
        const available = (await loadFfmpeg()).state === 'ok'
        if (mine !== session) return
        const { recordings, media } = get()
        const isReady = (path: string) => media[path]?.progress === 1
        const withMotion = !usesCameraGps()
        set({ analysing: withMotion ? recordings.filter(r => !r.motion).length : 0 })
        if (!available) {
            // what can be played without it. `analysing` stays: the synchronisation is not complete yet
            recordings.flatMap(r => r.chapters).filter(c => !isReady(c.path)).forEach(c => void prepareChapter(c, false))
            break
        }
        const rec = recordings.find(r => r.chapters.some(c => !isReady(c.path)) || (withMotion && !r.motion))
        if (!rec) break

        const chapter = rec.chapters.find(c => !isReady(c.path))
        await (chapter ? prepareChapter(chapter, true) : addMotion(rec))
        if (mine !== session) return
    }
    firstRun()
}
const prepareChapter = async (c: Recording['chapters'][number], ffmpeg: boolean) => {
    const mine = session
    const update = (m: Partial<State['media'][string]>) => mine === session && set(s => ({ media: { ...s.media, [c.path]: { ...s.media[c.path], progress: 0, ...m } } }))
    if (c.lrv) { update({ file: c.lrv, url: mediaUrl(c.lrv), progress: 1 }); return }
    // H.264 can be played directly until the faster file is ready
    update({ url: c.codec === 'avc1' ? mediaUrl(c.path) : undefined })
    if (!ffmpeg) return
    try {
        const file = await window.studio.proxy(c.path, c.duration)
        update({ file, url: mediaUrl(file), progress: 1 })
    }
    catch (err) { update({ url: c.codec === 'avc1' ? mediaUrl(c.path) : undefined, error: cleanError(err), progress: 1 }) }
}

/** Synchronises after files were added, unless the user has done that already, and makes suggestions for a new project */
const firstRun = () => {
    automatic = true
    try { prepareProject() }
    finally { automatic = false }
}
const prepareProject = () => {
    const { project: { sync }, track, recordings, analysing } = get()
    if (!needsSync || !track || !recordings.length) return
    const untouched = sync === automaticSync || (!sync.references.length && !sync.nudge && !Object.values(sync.adjust).some(Boolean))
    if (untouched) synchronise()
    // nobody has compared the new files with the position chosen by the user
    else if (get().syncInfo?.method === 'gps') set({ syncInfo: undefined })
    // as long as the motion is being measured only the clock of the camera is known: try again afterwards
    if (analysing) return
    needsSync = false
    const { project, syncInfo } = get()
    if (project.candidates.length || (untouched && syncInfo?.method === 'none')) return
    suggestNewCuts()
    suggestNewCandidates()
    set({ undoStack: [] })
}

const loadVideos = async (files: string[]) => {
    const { recordings, errors } = await window.studio.scan(files)
    errors.forEach(e => notify(`${e.file.split(/[\\/]/).at(-1)}: ${e.message}`))
    set(s => ({
        recordings: recordings.map(r => ({ ...r, motion: r.motion ?? s.recordings.find(o => o.id === r.id && o.duration === r.duration)?.motion })),
        project: { ...s.project, videoFiles: recordings.flatMap(r => r.chapters.map(c => c.path)) }
    }))
    refresh(get().project)
    if (recordings.length) void loadFfmpeg().then(f => { if (f.state !== 'ok' && !ffmpegAsked) openFfmpegSetup() })
}

const loadGpx = async (file: string) => {
    const gpx = parseGpx(await window.studio.readText(file))
    set(s => ({ points: gpx.points, terrain: undefined, rideName: gpx.name ?? file.split(/[\\/]/).at(-1)!.replace(/\.(gpx|tcx)$/i, ''), project: { ...s.project, gpxFile: file } }))
    refresh()
}

const afterLoad = async (ready?: () => void) => {
    const withMotion = !usesCameraGps()
    set(s => ({ analysing: withMotion ? s.recordings.filter(r => !r.motion).length : 0 }))
    firstRun()
    set({ view: fullRange(), time: get().placements[0]?.t0 ?? fullRange().t0 })
    ready?.()
    await prepareMedia()
}

/** videos, a GPX or TCX file, or folders with them */
export const addFiles = async (paths: string[]) => {
    if (!paths.length) return
    const route = paths.find(p => /\.(xml|epm)$/i.test(p))
    // its result belongs to this project
    if (get().exportProgress && (route || get().project.imported)) { notify(t('Während des Exports kann kein anderes Projekt geöffnet werden.', 'Another project cannot be opened during the export.')); return }
    if (route) { await openRoute(route); return }
    if (get().project.imported) {
        notify(t('Dieses Projekt ist eine fertige Route. Für Aufnahmen bitte ein neues Projekt beginnen.', 'This project is a finished route. Please begin a new project for recordings.'), false, { label: t('Neues Projekt', 'New project'), run: newProject })
        return
    }
    const ok = await guarded(t('Dateien werden gelesen …', 'Reading files …'), async () => {
        const files = await window.studio.expand(paths)
        const tracks = files.filter(f => /\.(gpx|tcx)$/i.test(f)), videos = files.filter(f => /\.(mp4|mov)$/i.test(f))
        if (!files.length) throw new Error(t('Hier gibt es keine Aufnahmen (MP4, MOV) und keine GPX- oder TCX-Datei.', 'There are no recordings (MP4, MOV) and no GPX or TCX file here.'))
        if (tracks.length === 1) await loadGpx(tracks[0])
        else if (tracks.length) notify(t(`${tracks.length} Fahrten (GPX, TCX) gefunden: bitte die richtige einzeln auswählen.`, `${tracks.length} rides (GPX, TCX) found: please choose the right one.`))
        if (videos.length) await loadVideos([...get().project.videoFiles, ...videos])
        return true
    })
    if (!ok) return
    needsSync = true
    await afterLoad()
}

export const removeRecording = (id: string) => {
    set(s => {
        const recordings = s.recordings.filter(r => r.id !== id)
        return { recordings, project: { ...s.project, videoFiles: recordings.flatMap(r => r.chapters.map(c => c.path)), sync: { ...s.project.sync, references: s.project.sync.references.filter(r => r.recId !== id) } } }
    })
    refresh(get().project)
}

// ---- synchronisation ----------------------------------------------------------------------------------------

/** Changes the synchronisation: the picture in the player stays the same, and the stops belong to other pictures */
const setSync = (sync: Project['sync'], group?: string) => {
    const { recordings, placements, time, track, project } = get()
    const before = placements.find(p => time >= p.t0 && time < p.t1), first = placements[0]
    if (project.imported) {
        // a finished video: it stays the same, only its place in the ride changes
        const now = new Map(placeRecordings(recordings, sync).map(p => [p.rec.id, p.t0]))
        const shift = (x: number) => { const p = placements.findLast(p => x >= p.t0) ?? placements[0]; return x + now.get(p.rec.id)! - p.t0 }
        edit({
            sync, cuts: project.cuts.map(c => ({ ...c, t0: shift(c.t0), t1: shift(c.t1) })),
            candidates: project.candidates.map(c => ({ ...c, t0: shift(c.t0), t1: shift(c.t1), previewT: shift(c.previewT) }))
        }, group)
    }
    else {
        const stops = track && project.cuts.length ? suggestCuts(track, placeRecordings(recordings, sync), project.stops) : []
        edit({ sync, cuts: track ? mergeCuts(project.cuts, stops) : project.cuts }, group)
    }
    const after = get().placements
    const now = before && after.find(p => p.rec.id === before.rec.id)
    if (now) seek(now.t0 + time - before.t0, true)
    return first ? after.find(p => p.rec.id === first.rec.id)!.t0 - first.t0 : 0
}

export const synchronise = () => {
    const { recordings, track } = get()
    if (!track || !recordings.length) return
    if (get().project.imported) {
        const moved = setSync(defaultProject().sync)
        set({ syncInfo: { method: 'gps', confidence: 1, moved } })
        return
    }
    const { sync, method, confidence } = autoSync(recordings, track, timeZone)
    automaticSync = sync
    const moved = setSync(sync)
    set({ syncInfo: { method, confidence, moved } })
}

/** the picture that is visible now was taken at `rideTime` */
export const matchTime = (rideTime: number) => {
    const { placements, project, time } = get()
    const p = placements.find(p => time >= p.t0 && time < p.t1)
    if (!p) return
    setSync(withReference(project.sync, { recId: p.rec.id, at: time - p.t0, t: rideTime }))
    set({ tool: 'select', syncInfo: { method: 'reference', confidence: 1, moved: rideTime - time } })
    notify(t(`Referenzpunkt gesetzt: Aufnahme um ${num(Math.abs(rideTime - time), 1)} s verschoben.`, `Reference point set: recording shifted by ${num(Math.abs(rideTime - time), 1)} s.`), true)
}
export const removeReference = (recId: string) => {
    const { sync } = get().project
    setSync({ ...sync, references: sync.references.filter(r => r.recId !== recId) })
    set({ syncInfo: undefined })
}
export const shiftVideos = (seconds: number, recId?: string) => {
    const { sync } = get().project, round = (v: number) => Math.round(v * 10) / 10
    setSync(recId
        ? { ...sync, adjust: { ...sync.adjust, [recId]: round((sync.adjust[recId] ?? 0) + seconds) } }
        : { ...sync, nudge: round(sync.nudge + seconds) }, `shift-${recId ?? 'all'}`)
}

// ---- stops, candidates, corrections -------------------------------------------------------------------------

const byTime = (a: Interval, b: Interval) => a.t0 - b.t0
const countryAt = (time: number) => {
    const p = currentSample(get().track, time)
    return (p && iso1A2Code([p.lng, p.lat])) ?? ''
}
export { countryAt }

export const suggestNewCuts = () => {
    const { track, placements, project } = get()
    if (track) edit({ cuts: mergeCuts(project.cuts, suggestCuts(track, placements, project.stops)) })
}
/** one video per recording, or videos of about `seconds` */
export const suggestNewCandidates = (seconds?: number) => {
    const { track, placements, project, rideName } = get()
    if (!track) return
    const found = suggestCandidates(track, placements, project.cuts, rideName || t('Fahrt', 'Ride'), countryAt, seconds)
    if (!found.length) { notify(t('Es wurde kein zusammenhängendes gefilmtes Stück gefunden, das länger als 1 km ist.', 'No continuous filmed part that is longer than 1 km was found.')); return }
    edit({ candidates: found })
    set({ activeId: undefined })
}
/** asks first if work of the user would be lost */
export const suggestAgain = async (seconds?: number) => {
    const { candidates } = get().project, mine = candidates.filter(c => !c.suggested).length
    if (!mine || await window.studio.ask({
        warning: true, message: t(`Alle ${candidates.length} Videos ersetzen?`, `Replace all ${candidates.length} videos?`),
        detail: t(`${mine} davon hast du angelegt oder bearbeitet.`, `You have created or edited ${mine} of them.`), yes: t('Ersetzen', 'Replace'), no: t('Abbrechen', 'Cancel')
    })) suggestNewCandidates(seconds)
}

export const openCandidate = (id: string, step?: Step) => {
    const c = get().project.candidates.find(c => c.id === id)
    if (!c) return
    if (id !== get().activeId) { closeText(); cancelBox() }
    const { time, selection, opened, step: last } = get()
    set({
        activeId: id, chosenId: id, tab: 'candidates', selectedId: undefined, issueId: undefined, tool: 'select', playing: false, opened: [...opened.filter(o => o !== id), id],
        // what the user has marked in this video is still wanted
        selection: selection && selection.t0 >= c.t0 && selection.t1 <= c.t1 ? selection : undefined, cutEdge: undefined
    })
    if (time < c.t0 || time > c.t1) seek(c.t0)
    // start and end have just been chosen
    const first = isFixed(get()) ? 'texts' : 'stops'
    setStep(step ?? (opened.includes(id) ? last : first))
    setView(viewRange())
}
export const closeCandidate = () => { set({ activeId: undefined, selectedId: undefined, issueId: undefined, selection: undefined, cutEdge: undefined, playing: false }); closeText(); setView(fullRange()) }
/** the video that "Edit" means if none is open */
export const videoToEdit = (s: State) => {
    const { candidates } = s.project
    return [s.activeId, s.chosenId, s.opened.at(-1)].flatMap(id => candidates.filter(c => c.id === id))[0] ?? candidates[0]
}
export const editVideo = () => { const c = videoToEdit(get()); if (c) openCandidate(c.id) }
export const showOverview = () => { cancelBox(); closeCandidate(); openTab('candidates') }
/** in the overview: marks it and shows its start */
export const chooseCandidate = (id: string, time?: number) => {
    const c = get().project.candidates.find(c => c.id === id)
    if (!c) return
    set({ chosenId: id, playing: false })
    seek(time ?? c.t0, true)
}
export const setStep = (step: Step) => {
    const { view } = get(), c = activeCandidate(), all = !!c && view.t0 <= c.t0 && view.t1 >= c.t1
    if (step !== 'texts') closeText()
    if (step !== 'privacy') cancelBox()
    set({ step, playing: false, tool: 'select' })
    if (step === 'test') set({ skipCuts: true })
    setView(all ? viewRange() : view)
}
export const openTab = (tab: Tab) => {
    set({ tab, tool: 'select', playing: false })
    if (activeCandidate()) setView(viewRange())
}
/** with some space on both sides */
export const showRange = ({ t0, t1 }: Interval, margin = (t1 - t0) * 0.04) => setView({ t0: t0 - margin, t1: t1 + margin })

/** shortest video, seconds */
const TOO_SHORT = 10
/** The overview stays open: maybe the user wants to create more */
export const addCandidate = (range: Interval) => {
    const { project, rideName } = get()
    if (range.t1 - range.t0 < TOO_SHORT) { notify(t('Ein Video muss mindestens 10 Sekunden lang sein.', 'A video must be at least 10 seconds long.')); return }
    const { candidates, replaced } = replaceSuggestions(project.candidates, range), name = rideName || t('Fahrt', 'Ride')
    // a name that is free
    let number = project.candidates.length + 1
    while (project.candidates.some(c => c.name === `${name} ${number}`)) number++
    const c = newCandidate(range, `${name} ${number}`, countryAt(range.t0))
    edit({ candidates: [...candidates, c].sort(byTime) })
    set({ chosenId: c.id, started: undefined, selection: undefined })
    const instead = replaced.map(r => t(`„${r.name}“`, `“${r.name}”`)).join(', ')
    notify([t(`„${c.name}“ angelegt.`, `“${c.name}” created.`), ...replaced.length ? [replaced.length > 1 ? t(`Ersetzt die Vorschläge ${instead}.`, `Replaces the suggestions ${instead}.`) : t(`Ersetzt den Vorschlag ${instead}.`, `Replaces the suggestion ${instead}.`)] : []].join(' '), true,
        { label: t('Bearbeiten', 'Edit'), run: () => openCandidate(c.id) })
}
export const updateCandidate = (id: string, change: Partial<Candidate>, group?: string) =>
    edit({ candidates: get().project.candidates.map(c => c.id === id ? { ...c, suggested: undefined, ...change } : c) }, group)

/** Starts a new video, or moves the start of the open one */
export const startHere = (time = get().time) => {
    const c = activeCandidate()
    if (!c) { set({ started: time }); return }
    if (time > c.t1 - TOO_SHORT) { notify(t('Der Start muss mindestens 10 Sekunden vor dem Ende liegen.', 'The start must be at least 10 seconds before the end.')); return }
    setEdge(c.id, 't0', time)
    setView(viewRange())
}
/** Ends the video that was started, or moves the end of the open one */
export const endHere = (time = get().time) => {
    const c = activeCandidate(), { started } = get()
    if (c) {
        if (time < c.t0 + TOO_SHORT) { notify(t('Das Ende muss mindestens 10 Sekunden nach dem Start liegen.', 'The end must be at least 10 seconds after the start.')); return }
        setEdge(c.id, 't1', time)
        setView(viewRange())
        return
    }
    if (started === undefined) return
    if (time < started + TOO_SHORT) {
        notify(time < started ? t('Diese Stelle liegt vor dem Start. Bitte weiter hinten beenden.', 'This place is before the start. Please end it further on.') : t('Das Video wäre kürzer als 10 Sekunden. Bitte weiter hinten beenden.', 'The video would be shorter than 10 seconds. Please end it further on.'))
        return
    }
    addCandidate({ t0: started, t1: time })
}
/** moves the start or end, everything that depends on it stays inside */
export const setEdge = (id: string, edge: 't0' | 't1', time: number, group?: string) => {
    const c = get().project.candidates.find(c => c.id === id)
    if (!c) return
    const t0 = edge === 't0' ? Math.min(time, c.t1 - 10) : c.t0, t1 = edge === 't1' ? Math.max(time, c.t0 + 10) : c.t1
    updateCandidate(id, {
        t0, t1, previewT: Math.min(t1 - 1, Math.max(t0, c.previewT)),
        parts: c.parts.map(p => ({ ...p, t0: Math.max(t0, p.t0), t1: Math.min(t1, p.t1) })).filter(p => p.t1 - p.t0 > 1)
    }, group)
}
export const splitCandidate = (id: string) => {
    const { project, time } = get()
    const c = project.candidates.find(c => c.id === id)
    if (!c || time < c.t0 + 10 || time > c.t1 - 10) return
    const inside = (t0: number, t1: number) => c.parts.filter(p => p.t0 >= t0 && p.t1 <= t1)
    const second: Candidate = { ...c, suggested: undefined, id: newId(), name: `${c.name} b`, base: undefined, localized: undefined, t0: time, previewT: Math.max(c.previewT, time + 5), parts: inside(time, c.t1) }
    const first: Candidate = { ...c, suggested: undefined, t1: time, previewT: Math.min(c.previewT, time - 5), next: second.id, parts: inside(c.t0, time) }
    // both belong to the same owner
    const rights = project.infoTexts.filter(x => x.rights?.video === id && x.rights.start).map(x => ({ ...x, id: newId(), rights: { ...x.rights!, video: second.id } }))
    edit({ candidates: project.candidates.flatMap(x => x.id === id ? [first, second] : [x]), infoTexts: [...project.infoTexts, ...rights] })
}
export const chainAll = () => edit({ candidates: chain(get().project.candidates).map(c => ({ ...c, suggested: undefined })) })

export const addCut = ({ t0, t1 }: Interval) => {
    const cut: Cut = { id: newId(), t0, t1, source: 'manual', enabled: true }
    edit({ cuts: [...get().project.cuts, cut].sort(byTime) })
    set({ selection: undefined, cutEdge: undefined, selectedId: cut.id })
}
export const updateCut = (id: string, change: Partial<Cut>, group?: string) =>
    edit({ cuts: get().project.cuts.map(c => c.id === id ? { ...c, ...change, edited: c.edited || change.t0 !== undefined || change.t1 !== undefined } : c) }, group)
export const toggleCut = (id: string) => {
    const cut = get().project.cuts.find(c => c.id === id)
    if (cut) updateCut(id, { enabled: !cut.enabled })
    set({ selectedId: id })
}
/** Start or end of a new cut. Nothing is cut before the other one is known, their order does not matter. */
export const cutHere = (edge: 't0' | 't1', time = get().time) => {
    const { cutEdge } = get()
    if (!cutEdge || cutEdge.edge === edge) { set({ cutEdge: { edge, time }, selection: undefined, selectedId: undefined }); return }
    const range = { t0: Math.min(time, cutEdge.time), t1: Math.max(time, cutEdge.time) }
    if (range.t1 - range.t0 < 1) { notify(t('Der Schnitt wäre kürzer als 1 Sekunde.', 'The cut would be shorter than 1 second.')); return }
    addCut(range)
}
export const cancelCut = () => set({ cutEdge: undefined })
/** moves one edge of a cut, at least one second remains */
export const moveCut = (id: string, edge: 't0' | 't1', time: number) => {
    const cut = get().project.cuts.find(c => c.id === id)
    if (!cut) return
    updateCut(id, { [edge]: edge === 't0' ? Math.min(time, cut.t1 - 1) : Math.max(time, cut.t0 + 1) })
    set({ selectedId: id })
}
/** undefined: decided by the distance that is skipped */
export const setMarker = (key: string, marker: boolean | undefined) => {
    const { [key]: _, ...rest } = get().project.markers
    edit({ markers: marker === undefined ? rest : { ...rest, [key]: marker } })
}
export const removeItem = (id: string) => {
    const { cuts, candidates, corrections } = get().project
    if (cuts.some(c => c.id === id)) edit({ cuts: cuts.filter(c => c.id !== id) })
    else if (candidates.some(s => s.id === id)) edit({ candidates: candidates.filter(c => c.id !== id).map(c => c.next === id ? { ...c, next: undefined } : c) })
    else if (corrections.some(c => c.id === id)) edit({ corrections: corrections.filter(c => c.id !== id) })
    set(s => ({ selectedId: undefined, activeId: s.activeId === id ? undefined : s.activeId }))
}

// ---- info texts ---------------------------------------------------------------------------------------------

/** of the open video, as they are shown */
export const openTexts = (): InfoText[] => { const c = activeCandidate(); return c ? textsOf(c, get().project) : [] }
/** a text without content is not kept */
const closeText = () => {
    const { textId, project: { infoTexts } } = get()
    // the one that follows the copyright fields has none of its own
    if (infoTexts.some(x => x.id === textId && isEmpty(x.text) && !(x.rights && x.rights.edited === undefined))) edit({ infoTexts: infoTexts.filter(x => x.id !== textId) })
    set({ textId: undefined, draft: undefined, textLang: undefined })
}
export const openText = (id: string | undefined) => {
    if (id !== get().textId) closeText()
    if (get().step !== 'texts') setStep('texts')
    const text = openTexts().find(x => x.id === id)
    set({ textId: id, playing: false, selectedId: undefined, selection: undefined })
    if (text) seek(text.t, true)
}
export const inVideo = (time: number) => { const c = activeCandidate(); return !!c && time >= c.t0 && time <= c.t1 }
export const addTextHere = (time = get().time) => {
    if (!isEditing() || get().step === 'test') return
    if (!inVideo(time)) { notify(t('Diese Stelle gehört nicht zu diesem Video.', 'This place is not in this video.')); return }
    openText(undefined)
    const id = newId()
    set({ draft: { id, t: time }, textId: id })
    seek(time, true)
}
export const writeText = (id: string, lang: string, value: string) => {
    const { draft, project: { infoTexts, rights } } = get(), group = `text-${id}-${lang}`, shown = openTexts().find(x => x.id === id)
    // from now on the wording is that of the user
    if (shown) edit({ infoTexts: infoTexts.map(x => x.id === id ? { ...x, text: { ...shown.text, [lang]: value }, ...x.rights ? { rights: { ...x.rights, edited: x.rights.edited ?? rightsKey(rights) } } : {} } : x) }, group)
    else if (draft?.id === id && value) { edit({ infoTexts: [...infoTexts, { ...draft, text: { [lang]: value } }] }, group); set({ draft: undefined }) }
}
export const moveText = (id: string, time: number, group?: string) => {
    const { draft, project: { infoTexts } } = get(), c = activeCandidate()
    if (!c) return
    const t = Math.min(c.t1, Math.max(c.t0, time))
    if (draft?.id === id) set({ draft: { id, t } })
    else edit({ infoTexts: infoTexts.map(x => x.id === id ? { ...x, t, ...x.rights ? { rights: { ...x.rights, start: t === c.t0 || undefined } } : {} } : x) }, group)
    seek(t, true)
}
export const deleteText = (id: string) => {
    const before = get().project.infoTexts, text = before.find(x => x.id === id)
    set({ textId: undefined, draft: undefined })
    if (!text) return
    edit({ infoTexts: before.filter(x => x.id !== id) })
    notify(t('Infotext gelöscht.', 'Info text deleted.'), true, { label: t('Rückgängig', 'Undo'), run: () => { const { infoTexts } = get().project; if (!infoTexts.some(x => x.id === id)) edit({ infoTexts: [...infoTexts, text] }) } })
}
/** besides English. The language of the app is only the first suggestion */
export const textLanguages = () => get().project.textLanguages ?? [getLang()].filter(l => l !== 'en')
export const addLanguage = (lang: string) => { edit({ textLanguages: [...textLanguages(), lang] }); set({ textLang: lang }) }
export const removeLanguage = (lang: string) => edit({ textLanguages: textLanguages().filter(l => l !== lang) })

// ---- copyright and licence ----------------------------------------------------------------------------------

export const setRights = (change: Partial<Rights>, group?: string) => edit({ rights: { ...get().project.rights, ...change } }, group)
/** new projects begin with the same one */
export const keepHolder = () => {
    const { project: { rights }, presets, defaultPreset, holder } = get(), now = rights?.holder?.trim() || undefined
    if (now === holder) return
    set({ holder: now })
    storePresets(presets, defaultPreset)
}
const isAbout = (id: string) => (x: InfoText) => x.rights?.video === id
/** there is something to show, and the open video does not show it yet */
export const canAddRightsText = (s: State) => !!s.activeId && (hasRights(s.project.rights) || !!s.licenceText) && !s.project.infoTexts.some(isAbout(s.activeId))
/** at the beginning of all videos, because they have the same owner */
export const addRightsText = () => {
    const { project: { candidates, infoTexts, rights }, licenceText, activeId } = get(), own = hasRights(rights) ? undefined : licenceText
    const added = candidates.filter(c => !infoTexts.some(isAbout(c.id))).map((c): InfoText => ({ id: newId(), t: c.t0, text: own ?? {}, rights: { video: c.id, start: true, ...own ? { edited: rightsKey(rights) } : {} } }))
    edit({ infoTexts: [...infoTexts, ...added] })
    openText(added.find(x => isAbout(activeId!)(x))?.id)
    if (added.length > 1) notify(t(`Am Anfang aller ${added.length} Videos eingefügt.`, `Added at the beginning of all ${added.length} videos.`), true)
}
/** gives up the wording of the user */
export const followRights = (id: string) => edit({ infoTexts: get().project.infoTexts.map(x => x.id === id ? { ...x, text: {}, rights: { video: x.rights!.video, start: x.rights!.start } } : x) })

/** from the list of videos */
export const deleteCandidate = (id: string) => {
    const before = get().project.candidates, c = before.find(c => c.id === id)
    if (!c) return
    removeItem(id)
    const after = get().project.candidates
    notify(t(`„${c.name}“ gelöscht.`, `“${c.name}” deleted.`), true, {
        label: t('Rückgängig', 'Undo'),
        run: () => {
            const { candidates } = get().project
            // the links to it as well, if nothing else has changed
            if (!candidates.some(o => o.id === id)) edit({ candidates: candidates === after ? before : [...candidates, c].sort(byTime) })
        }
    })
}
/** cutting is only possible in the open video */
export const explainCutting = () => notify(t('Schneiden geht unter „Bearbeiten“, im geöffneten Video.', 'You can cut in “Edit”, in the open video.'), true, videoToEdit(get()) && { label: t('Bearbeiten', 'Edit'), run: editVideo })

/** by a key: easily pressed by accident */
export const deleteSelected = () => {
    const { textId, step } = get()
    if (isEditing() && step === 'texts' && textId) { deleteText(textId); return }
    const find = isEditing() && step === 'privacy' ? selectedFind() : undefined
    if (find) { deleteFind(find.id); return }
    const { selectedId, project } = get(), cut = project.cuts.find(c => c.id === selectedId)
    if (!cut || !isEditing()) return
    removeItem(cut.id)
    notify(t(`${cut.source === 'stop' ? 'Stopp' : 'Schnitt'} gelöscht, das Stück bleibt im Video.`, `${cut.source === 'stop' ? 'Stop' : 'Cut'} deleted, this part stays in the video.`), true, {
        label: t('Rückgängig', 'Undo'),
        run: () => { const { cuts } = get().project; if (!cuts.some(c => c.id === cut.id)) edit({ cuts: [...cuts, cut].sort(byTime) }) }
    })
}

export const addCorrection = (...list: NewCorrection[]) =>
    edit({ corrections: [...get().project.corrections, ...list.map(c => ({ ...c, id: newId() }) as Correction)] })

/** the climb that is visible in the video starts/ends at the current picture */
export const markClimbHere = (edge: 'start' | 'end') => {
    const { track, time, project: { corrections } } = get()
    if (!track) return
    const mark = markClimb(track, corrections, time, edge)
    if (!mark || !('from' in mark)) { notify(t('Im Höhenprofil ist hier im Umkreis von 300 m kein passender Knick zu finden.', 'There is no matching bend in the elevation profile within 300 m.')); return }
    const at = (time: number) => sampleTrack(track, time).dist
    // a second mark for the same climb replaces the first
    const others = corrections.filter(c => c.kind !== mark.kind || Math.abs(at(c.t) - at(time)) > 300)
    edit({ corrections: [...others, { ...mark, id: newId() }] })
    const moved = at(mark.t) - at(mark.from)
    notify(t(`Höhenprofil um ${num(Math.abs(moved))} m nach ${moved > 0 ? 'hinten' : 'vorn'} verschoben.`, `Elevation profile moved ${moved > 0 ? 'forwards' : 'backwards'} by ${num(Math.abs(moved))} m.`), true)
}

// ---- roads --------------------------------------------------------------------------------------------------

const roadError = (err: unknown) => {
    const text = cleanError(err)
    if (text.includes('ROADS_OFFLINE')) return t('Straßen konnten nicht geladen werden. Bitte Internetverbindung prüfen und noch einmal versuchen.', 'Roads could not be loaded. Please check the internet connection and try again.')
    return text.includes('ROADS_UNAVAILABLE') ? t('OpenStreetMap antwortet gerade nicht. Bitte in ein paar Minuten noch einmal versuchen.', 'OpenStreetMap is not responding. Please try again in a few minutes.') : text
}

/** Moves the ride onto the roads. `change`: another choice of the user, and the project afterwards. Returns false if nothing was changed. */
const matchRange = async (range: Interval, change: { add?: RoadChoice, remove?: string, project?: () => Partial<Project> } = {}) => {
    const { project, points, terrain, busy } = get()
    if (busy || points.length < 2) return false
    const plan = planMatch(project.corrections, range), { add } = change
    // a second click close to the first one replaces it
    plan.choices = [...plan.choices.filter(c => c.id !== change.remove && (!add || Math.abs(c.t - add.t) > 10)), ...add ? [add] : []]
    set({ busy: t('Straßen werden geladen …', 'Loading roads …'), cancel: () => void window.studio.cancelRoads(), playing: false })
    try {
        const base = buildTrack(points, project.track, plan.before, terrain)
        const result = await window.studio.roads({ rides: ridesIn(base, plan), choices: plan.choices })
        // cancelled, or another project meanwhile
        if (!result || get().project !== project) return false
        const lost = add && result.lost.find(l => l.id === add.id)
        if (lost) {
            notify(lost.reason === 'none' ? t('Hier ist keine Straße. Bitte direkt auf die Straße klicken.', 'There is no road here. Please click directly on the road.')
                : t('Diese Straße ist nicht mit der Strecke verbunden.', 'This road is not connected to the track.'))
            return false
        }
        if (!result.parts.length) { notify(t('Keine passende Straße gefunden. Die GPS-Linie bleibt.', 'No matching road found. The GPS line is kept.')); return false }
        edit({ ...change.project?.(), corrections: withMatch(plan, newId(), result) })
        return true
    }
    catch (err) { notify(roadError(err)); return false }
    finally { set({ busy: undefined, cancel: undefined }) }
}

/** the open video, or the selected range */
export const matchToRoad = async () => {
    const { selection } = get(), c = activeCandidate()
    if (!c || !await matchRange(selection ?? aroundVideo(c))) return
    const { project } = get(), missing = project.corrections.filter(isRoad).filter(r => r.t0 < c.t1 && r.t1 > c.t0).reduce((sum, r) => sum + r.missing, 0)
    const open = listIssues(roadProblems(project.corrections, [c]), project, c).filter(i => i.kind === 'road' && i.state === 'open'), n = open.length
    const toCheck = n === 1 ? t('1 Stelle bitte prüfen.', 'Please check 1 place.') : t(`${n} Stellen bitte prüfen.`, `Please check ${n} places.`)
    notify([
        t('An Straße angepasst.', 'Matched to road.'),
        n ? toCheck : '',
        missing >= 50 ? t(`${km(missing)} ohne Straße auf der Karte: GPS bleibt.`, `${km(missing)} without a road on the map: GPS is kept.`) : ''
    ].filter(Boolean).join(' '), true, n ? { label: t('Ansehen', 'Show'), run: () => showIssue(open[0]) } : undefined)
}
/** the user has clicked on the road that was ridden */
export const routeAlong = (place: { t: number, lat: number, lng: number }) => {
    const c = activeCandidate()
    return c && matchRange(aroundVideo(c), { add: { ...place, id: newId() } })
}
export const removeRoadChoice = (id: string, project?: () => Partial<Project>) => {
    const match = get().project.corrections.filter(isRoad).find(c => c.choices.some(x => x.id === id))
    return match && matchRange(match, { remove: id, project })
}
const chooseOther = (issue: Issue) => {
    const id = newId(), before = issue.state === 'open' ? issue.decision : undefined, { road } = issue
    // a decision that was made before does not count any more
    const project = () => {
        const { decisions } = issue.state === 'open' ? get().project : reopen(get().project, issue)
        return { decisions: [...decisions.filter(d => d !== before), { id: newId(), kind: issue.kind, value: issue.value, t0: issue.t0, t1: issue.t1, solutions: ['other' as const], created: [id] }] }
    }
    return road && matchRange(issue, { add: { ...road, id }, project })
}

/** without solution: the recommended one of each */
export const solveIssues = (issues: Issue[], solution?: Solution) => solution === 'other' ? void chooseOther(issues[0]) :
    edit(issues.reduce((changes, i) => ({ ...changes, ...solve(changes, i, solution ?? i.recommended) }), get().project))
export const reopenIssue = (issue: Issue) => {
    const choice = get().project.corrections.filter(isRoad).flatMap(c => c.choices).find(c => issue.decision?.created.includes(c.id))
    if (choice) void removeRoadChoice(choice.id, () => ({ decisions: get().project.decisions.filter(d => d.id !== issue.decision!.id) }))
    else edit(reopen(get().project, issue))
}
export const showIssue = (issue: Issue, zoom = true) => {
    set({ issueId: issue.id, selectedId: undefined, selection: undefined, playing: false })
    if (get().step !== 'tasks') setStep('tasks')
    if (zoom) showRange(issue, 40)
    seek((issue.t0 + issue.t1) / 2, true)
}

export const loadTerrain = async () => {
    const { track } = get()
    if (!track) return false
    const terrain = await guarded(t('Geländehöhen werden geladen …', 'Loading terrain elevations …'), () => {
        const points: { t: number, lat: number, lng: number }[] = []
        let last = -Infinity
        for (let i = 0; i < track.dist.length; i++) {
            if (track.dist[i] - last < 10) continue
            last = track.dist[i]
            points.push({ t: track.t0 + i, lat: track.lat[i], lng: track.lng[i] })
        }
        return window.studio.terrain(points)
    })
    if (!terrain) return false
    set({ terrain })
    return true
}

// ---- export presets -----------------------------------------------------------------------------------------

const storePresets = (presets: Preset[], defaultPreset: string | undefined) => {
    set({ presets, defaultPreset })
    void guarded(undefined, () => window.studio.savePresets(JSON.stringify({ presets, defaultId: defaultPreset, holder: get().holder, ...get().licenceText ? { licence: { text: get().licenceText } } : {} }, null, 2)))
}
export const loadPresets = async () => {
    const { presets, defaultId, holder, licenceText } = readPresets(await window.studio.loadPresets())
    const settings = presets.find(p => p.id === defaultId)?.settings
    set(s => ({
        presets, defaultPreset: settings && defaultId, holder, licenceText,
        // only a project that has not been touched yet
        project: !s.project.videoFiles.length && !s.project.gpxFile && sameSettings(s.project.exportSettings, STANDARD) ? { ...s.project, exportSettings: settings ?? s.project.exportSettings, ...holder ? { rights: { holder } } : {} } : s.project
    }))
}
/** the same name replaces the preset */
export const savePreset = (name: string, settings: ExportSettings) => {
    const { presets, defaultPreset } = get(), old = presets.find(p => p.name === name)
    storePresets(old ? presets.map(p => p === old ? { ...p, settings } : p) : [...presets, { id: newId(), name, settings }], defaultPreset)
}
export const deletePreset = (id: string) => { const { presets, defaultPreset } = get(); storePresets(presets.filter(p => p.id !== id), defaultPreset === id ? undefined : defaultPreset) }
export const setDefaultPreset = (id: string | undefined) => storePresets(get().presets, id)

// ---- project files ------------------------------------------------------------------------------------------

/** Everything that belongs to the previous project is gone, except for the presets of the user */
const startProject = async (project: Project, origin: Origin | undefined, file?: string) => {
    if (autosaveTimer) await writeAutosave()
    session++
    preparing = undefined
    lastGroup = undefined
    needsSync = false
    autosaveOrigin = origin
    stopSearch()
    cancelBox()
    const { busy, presets, defaultPreset, holder, licenceText, ffmpeg, ffmpegDialog, addon, addonDialog, addonLoad, addonProblem, usage, usageDialog } = get()
    set({ ...initial(), project, file, busy, presets, defaultPreset, holder, licenceText, ffmpeg, ffmpegDialog, addon, addonDialog, addonLoad, addonProblem, usage, usageDialog })
}
/** for the start screen */
export const loadUnfinished = async () => {
    const [unfinished, backups] = await Promise.all([window.studio.loadAutosave(), window.studio.listBackups()])
    set({ unfinished, backups })
}
export const newProject = async () => {
    const { presets, defaultPreset, holder } = get(), exportSettings = presets.find(p => p.id === defaultPreset)?.settings ?? STANDARD
    await startProject({ ...defaultProject(), exportSettings, ...holder ? { rights: { holder } } : {} }, {})
    await loadUnfinished()
}

const loadProject = async (json: string, origin: Origin | undefined, file?: string) => {
    let lost = 0
    const project = readProject(json, n => { lost = n })
    if (!project) throw new Error(t('Keine gültige Projektdatei', 'Not a valid project file'))
    await startProject(project, origin, file)
    if (lost) notify(lost === 1 ? t('1 Eintrag der Projektdatei ist beschädigt und wurde weggelassen.', '1 entry of the project file is damaged and was left out.')
        : t(`${lost} Einträge der Projektdatei sind beschädigt und wurden weggelassen.`, `${lost} entries of the project file are damaged and were left out.`))
    if (project.imported) { await loadImported(); return }
    needsSync = !project.candidates.length
    if (project.gpxFile) await loadGpx(project.gpxFile)
    if (project.track.eleSource !== 'recorded' && get().track && await loadTerrain()) refresh()
    if (project.videoFiles.length) await loadVideos(project.videoFiles)
}
/** the points are in the project, only the video is read */
const loadImported = async () => {
    const { imported, videoFiles, sync, track } = get().project
    const { recordings: [file], errors } = await window.studio.scan(videoFiles.slice(0, 1))
    if (!file) notify(`${imported!.name}: ${errors[0]?.message ?? t('nicht gefunden', 'not found')}`)
    set({
        points: imported!.points, rideName: get().project.candidates[0]?.name ?? imported!.name, recordings: file ? importedRecordings(imported!, file) : [],
        syncInfo: sync.references.length || sync.nudge ? undefined : { method: 'gps', confidence: 1 }
    })
    refresh()
    if (track.eleSource !== 'recorded' && await loadTerrain()) refresh()
}
/** a video route of Incyclist, as a new project */
export const openRoute = async (file?: string) => {
    if (await guarded(t('Route wird gelesen …', 'Reading the route …'), async () => {
        const files = await window.studio.openRoute(file)
        if (!files) return
        let { video } = files
        if (!video) {
            if (!await window.studio.ask({
                message: t('Das Video der Route wurde nicht gefunden.', 'The video of the route was not found.'), detail: files.route.video, yes: t('Video wählen …', 'Choose the video …'), no: t('Abbrechen', 'Cancel')
            })) return
            video = await window.studio.chooseRouteVideo()
            if (!video) return
        }
        // everything else can be done without it
        if (/\.avi$/i.test(video) && (await loadFfmpeg()).state !== 'ok') {
            openFfmpegSetup()
            throw new Error(t('Für AVI-Videos wird ffmpeg gebraucht. Bitte danach die Route noch einmal öffnen.', 'AVI videos need ffmpeg. Please open the route again afterwards.'))
        }
        const { recordings: [rec], errors } = await window.studio.scan([video])
        if (!rec) throw new Error(`${video.split(/[\\/]/).at(-1)}: ${errors[0]?.message}`)
        const { presets, defaultPreset } = get(), exportSettings = presets.find(p => p.id === defaultPreset)?.settings ?? STANDARD
        const { project } = projectOfRoute({ ...defaultProject(), exportSettings }, files, rec, (await window.studio.fileSize(video))!, getLang())
        await startProject(project, {})
        await loadImported()
        const [c] = project.candidates
        if (!c.country) set({ project: { ...project, candidates: [{ ...c, country: countryAt(c.t0) }] } })
        return true
    })) {
        await afterLoad(() => openCandidate(get().project.candidates[0].id))
        saveSoon()
    }
}
export const openProject = async () => {
    const res = await guarded(undefined, () => window.studio.openProject())
    if (res && await guarded(t('Projekt wird geladen …', 'Loading project …'), async () => { await loadProject(res.json, { file: res.json }, res.file); return true })) { await afterLoad(); set({ saved: get().project }) }
}
/** the autosaved project, or an earlier one */
export const restoreUnfinished = async (backup?: string) => {
    if (await guarded(t('Projekt wird geladen …', 'Loading project …'), async () => {
        const json = backup ? await window.studio.loadBackup(backup) : get().unfinished
        if (!json) throw new Error(t('Dieses Projekt kann nicht mehr gelesen werden.', 'This project cannot be read any more.'))
        await loadProject(json, backup ? { backup } : undefined)
        return true
    })) await afterLoad()
}
export const saveProject = () => guarded(undefined, async () => {
    const { project } = get(), file = await window.studio.saveProject(JSON.stringify(project, null, 2), get().file)
    if (file) set({ file, saved: project })
})

const sameFile = (a: string, b: string) => {
    const plain = (f: string) => window.studio.system.platform === 'linux' ? f : f.replaceAll('\\', '/').toLowerCase()
    return plain(a) === plain(b)
}
const secondsOf = (item: ExportItem) => item.pieces.reduce((s, p) => s + p.frames, 0) * item.fps.den / item.fps.num

/** the videos to encode that are in the folder already */
const findVideos = async (job: ExportJob) => (await Promise.all(job.items.filter(isEncoded).map(async item => {
    const name = item.videoName ?? `${item.base}.mp4`, file = inFolder(item.dir ?? job.dir, name), size = await window.studio.fileSize(file)
    if (size === undefined) return []
    const record = get().project.exports?.[item.id], wanted = secondsOf(item), length = await window.studio.videoLength(file)
    return [{
        id: item.id, name, file, wanted, length, fits: length !== undefined && Math.abs(length - wanted) < 1,
        recording: !!job.recordings?.some(r => sameFile(r, file)),
        // an earlier export of this project: only the user knows of the others
        own: !!record && !record.video && !record.imported && record.size === size && sameFile(recordedVideo(record), file)
    }]
}))).flat()
type FoundVideo = Awaited<ReturnType<typeof findVideos>>[number]

/** about the videos of this export, undefined: the user does not use it */
const privacyLine = (items: ExportItem[]) => {
    const s = get()
    return hasPrivacy(s) ? privacyText(items.map(i => privacyOf(s.project.candidates.find(c => c.id === i.id)!)), s.search && searchPosition(s.search)) : undefined
}

const aboutLength = ({ length, wanted, fits }: FoundVideo) => {
    if (length === undefined) return t('Das Video konnte nicht gelesen werden.', 'The video could not be read.')
    return fits ? t(`Die Länge passt (${duration(length)}). Ob die Schnitte gleich sind, lässt sich nicht prüfen.`, `The length fits (${duration(length)}). Whether it has the same cuts cannot be checked.`)
        : t(`Es ist ${duration(length)} lang, die Route ${duration(wanted)}: Bild und Strecke passen nicht zusammen.`, `It is ${duration(length)} long, the route ${duration(wanted)}: picture and route will not match.`)
}
const aboutFound = (found: FoundVideo[], several: boolean) => found.map(f => [
    ...several ? [`${f.name}:`] : [], aboutLength(f),
    ...f.recording ? [t('Es ist eine deiner Aufnahmen und wird nicht überschrieben. Für ein neues Video bitte einen anderen Ordner wählen.', 'It is one of your recordings and will not be overwritten. For a new video please choose another folder.')] : []
].join(' '))

const countVideos = (n: number) => n === 1 ? t('1 Video', '1 video') : t(`${n} Videos`, `${n} videos`)
const cancelText = () => t('Abbrechen', 'Cancel')
const noSpace = () => t('Der Platz auf dem Laufwerk reicht vielleicht nicht.', 'There may not be enough space on the drive.')
const working = () => t('Du kannst währenddessen weiterarbeiten, andere Programme haben Vorrang.', 'You can go on working meanwhile, other programs have priority.')

/** bytes of the videos that are encoded, and of everything that is needed meanwhile */
const spaceFor = (job: ExportJob) => {
    const chapters = get().recordings.flatMap(r => r.chapters)
    const sizes = job.items.filter(isEncoded).map(item => {
        const source = chapters.find(c => c.path === item.pieces[0].path)!
        return estimateSize(job.settings, { width: source.width, height: source.height, fps: item.fps.num / item.fps.den, seconds: secondsOf(item) })
    })
    return { sizes, needed: neededSpace(sizes) + job.items.reduce((s, i) => s + (i.reuse && !i.reuse.move ? i.reuse.size : 0), 0) }
}

/** names of files of somebody else that the export writes over */
const replacedFiles = async (job: ExportJob, found: FoundVideo[]) => {
    const filesOf = (dir: string | undefined, base: string) => exportedFiles(base, !get().project.imported?.program).map(name => ({ name, file: inFolder(dir ?? job.dir, name) }))
    // an update replaces its own files
    const own = job.items.flatMap(i => {
        if (i.reuse?.move) return filesOf(i.dir, i.reuse.base)
        return i.replaces || i.videoName ? filesOf(i.dir, i.base) : []
    })
    const known = [...own, ...found].map(f => f.file), others = job.items.flatMap(i => filesOf(i.dir, i.base)).filter(f => !known.some(k => sameFile(k, f.file)))
    return (await Promise.all(others.map(async f => await window.studio.fileSize(f.file) === undefined ? '' : f.name))).filter(Boolean)
}

/** what the questions before an export are about. `n`: videos to encode, `short`: there may not be enough space, `effort`: lines about time and space */
interface ExportFacts { job: ExportJob, n: number, short: boolean, replaced: string[], effort: string[] }

const effortOf = (job: ExportJob, { sizes, needed }: ReturnType<typeof spaceFor>, free: number | undefined) => {
    const encoded = job.items.filter(isEncoded), ready = job.items.length - encoded.length, line = privacyLine(encoded)
    const readyText = ready === 1 ? t('1 weiteres Video ist schon fertig, es wird nicht neu berechnet', '1 more video is ready, it is not encoded again') : t(`${ready} weitere Videos sind schon fertig, sie werden nicht neu berechnet`, `${ready} more videos are ready, they are not encoded again`)
    return [
        `${countVideos(encoded.length)}, ${t('zusammen', 'total')} ${duration(encoded.reduce((s, item) => s + secondsOf(item), 0))}`,
        `${t('Geschätzte Größe', 'Estimated size')}: ${sizeRange(sumSizes(sizes))}`,
        ...ready ? [readyText] : [],
        `${t('Während des Exports nötig', 'Needed during the export')}: ${t('bis zu', 'up to')} ${fileSize(needed)}`,
        ...free === undefined ? [] : [`${t('Frei', 'Free')}: ${fileSize(free)}`],
        `${t('Ordner', 'Folder')}: ${job.dir}`,
        ...line ? [line] : []
    ]
}
const overwritten = ({ replaced }: ExportFacts) => replaced.length ? ['', `${t('Diese Dateien werden ersetzt', 'These files are replaced')}: ${replaced.join(', ')}`] : []
const withVideo = (job: ExportJob, video: (item: ExportItem) => ExportItem['video']) => ({ ...job, items: job.items.map(i => isEncoded(i) ? { ...i, video: video(i) } : i) })

/** Incyclist still plays the videos that are there. They are never written over, the question is only what happens to them afterwards */
const askAboutPlayed = async ({ job, n, short, effort }: ExportFacts, played: string[], foreign: boolean): Promise<ExportJob | undefined> => {
    const replace = t('Ersetzen', 'Replace'), both = t('Beide behalten', 'Keep both'), first = job.items.find(i => i.id === played[0])!.videoName!
    const question = n === 1 ? t('Das Video ersetzen, das Incyclist benutzt?', 'Replace the video that Incyclist uses?') : t('Die Videos ersetzen, die Incyclist benutzt?', 'Replace the videos that Incyclist uses?')
    const old = foreign ? t('Das alte bleibt im Ordner.', 'The old one stays in the folder.') : t('Danach wird das alte gelöscht.', 'Then the old one is deleted.')
    const renamed = t(`Das neue Video heißt „${first}“. Incyclist bleibt beim alten, bis du „In Incyclist aktualisieren“ klickst.`, `The new video becomes “${first}”. Incyclist stays with the old one until you click “Update in Incyclist”.`)
    const answer = await window.studio.choose({
        warning: short, preferred: short ? 2 : 0, buttons: [replace, both, cancelText()], message: short ? noSpace() : question,
        detail: [
            ...played.length === n ? [] : [t(`Betrifft ${played.length} von ${n} Videos.`, `Applies to ${played.length} of ${n} videos.`), ''],
            `${replace}: ${t('Wenn das neue Video fertig ist, wechselt Incyclist dorthin.', 'When the new video is finished, Incyclist changes to it.')} ${old}`,
            `${both}: ${renamed}`,
            '', ...effort, working()
        ].join('\n')
    })
    const choices = ['replace', 'keep', 'cancel'] as const
    logEvent({ message: 'export of installed route', replaceChoice: choices[answer] ?? 'cancel', videos: played.length })
    if (answer === 0) return { ...job, handover: played }
    return answer === 1 ? { ...job, items: job.items.map(i => played.includes(i.id) ? { ...i, replaces: undefined } : i) } : undefined
}

const askToStart = async (facts: ExportFacts): Promise<ExportJob | undefined> => {
    const { job, n, short, effort } = facts, previews = hasPrivacy(get()) && job.items.some(i => i.preview.blurs)
    const question = n === 1 ? t('1 Video exportieren?', 'Export 1 video?') : t(`${n} Videos exportieren?`, `Export ${n} videos?`)
    const without = [t('„Nur XML und GPX“ lässt das Video weg, zum Beispiel um es später zu erstellen.', '“Only XML and GPX” leaves out the video, for example to create it later.'), ...previews ? [t('Das Vorschaubild ist unkenntlich gemacht.', 'The preview image is blurred.')] : []]
    const answer = await window.studio.choose({
        warning: short, preferred: short ? 2 : 0, message: short ? noSpace() : question, detail: [...effort, ...overwritten(facts), '', working(), without.join(' ')].join('\n'),
        buttons: [short ? t('Trotzdem exportieren', 'Export anyway') : t('Export starten', 'Start the export'), t('Nur XML und GPX', 'Only XML and GPX'), cancelText()]
    })
    if (answer === 0) return job
    return answer === 1 ? withVideo(job, () => 'none') : undefined
}

const keepText = (n: number, rest: number) => {
    if (n === 1) return t('Video behalten', 'Keep the video')
    return rest ? t('Behalten, übrige berechnen', 'Keep them, create the others') : t('Videos behalten', 'Keep the videos')
}

/** some of the videos are in the folder already */
const askAboutFound = async (facts: ExportFacts, found: FoundVideo[]): Promise<ExportJob | undefined> => {
    const { job, n, short, effort } = facts, one = n === 1, rest = n - found.length, replaceable = !found.some(f => f.recording), own = found.every(f => f.own)
    const keep = keepText(n, rest), again = one ? t('Neu berechnen', 'Create it again') : t('Alle neu berechnen', 'Create all again'), cancel = cancelText()
    const preferred = () => {
        if (short && (rest || own)) return cancel
        if (replaceable && own) return again
        return found.every(f => f.fits) ? keep : cancel
    }
    const buttons = [keep, ...replaceable ? [again] : [], cancel]
    const answer = buttons[await window.studio.choose({
        warning: true, buttons, preferred: buttons.indexOf(preferred()),
        message: one ? t(`„${found[0].name}“ ist schon im Ordner.`, `“${found[0].name}” is already in the folder.`)
            : t(`${found.length} von ${n} Videos sind schon im Ordner.`, `${found.length} of ${n} videos are already in the folder.`),
        detail: [
            ...aboutFound(found, !one), '',
            `${keep}: ${t('Das vorhandene Video bleibt unverändert, nur XML, GPX und Vorschaubild werden geschrieben.', 'the existing video stays as it is, only XML, GPX and preview image are written.')}`,
            ...hasPrivacy(get()) && !own ? [keptText()] : [],
            ...replaceable ? [`${again}: ${t('Das vorhandene Video wird überschrieben.', 'the existing video is overwritten.')}`] : [], ...overwritten(facts),
            ...replaceable || rest ? ['', ...short ? [noSpace()] : [], ...effort, working()] : []
        ].join('\n')
    })]
    const isFound = (i: ExportItem) => found.some(f => f.id === i.id)
    if (answer === keep) return withVideo(job, i => isFound(i) ? 'keep' : undefined)
    return answer === again ? withVideo(job, i => isFound(i) ? 'replace' : undefined) : undefined
}

/** no video has to be encoded: asks only if something is wrong */
const askWithoutVideo = async (replaced: string[], needed: number, free: number | undefined) => {
    if (free !== undefined && free < needed && !await window.studio.ask({ warning: true, message: noSpace(), detail: `${t('Nötig', 'Needed')}: ${fileSize(needed)}\n${t('Frei', 'Free')}: ${fileSize(free)}`, yes: t('Trotzdem exportieren', 'Export anyway'), no: cancelText() })) return false
    return !replaced.length || await window.studio.ask({ warning: true, message: t('Vorhandene Dateien überschreiben?', 'Overwrite existing files?'), detail: replaced.join('\n'), yes: t('Überschreiben', 'Overwrite'), no: cancelText() })
}

/**
 * Shows what is going to happen, before the computer is busy for a long time or files are replaced. The user can also leave out the video,
 * or keep the one that is in the folder. Returns the job as the user wants it, undefined: cancelled
 */
const confirmExport = async (job: ExportJob, found: FoundVideo[], { played, foreign }: { played: string[], foreign: boolean }, free: number | undefined): Promise<ExportJob | undefined> => {
    const n = job.items.filter(isEncoded).length, space = spaceFor(job), replaced = await replacedFiles(job, found)
    if (!n) return await askWithoutVideo(replaced, space.needed, free) ? job : undefined
    const facts: ExportFacts = { job, n, short: free !== undefined && free < space.needed, replaced, effort: effortOf(job, space, free) }
    if (played.length) return askAboutPlayed(facts, played, foreign)
    return found.length ? askAboutFound(facts, found) : askToStart(facts)
}

/** new: never exported. changed: has to be encoded again. ready: the description can be saved without encoding */
export const exportStates = async (): Promise<Record<string, ExportState>> => {
    const { project, placements, track } = get()
    if (!track) return {}
    return Object.fromEntries(await Promise.all(project.candidates.map(async c => {
        const record = project.exports?.[c.id]
        if (!record) return [c.id, 'new']
        const { pieces, fps } = planCandidate(c, project, placements, track)
        return [c.id, exportState(record, videoKey(pieces, fps, project.exportSettings), await window.studio.fileSize(recordedVideo(record)) === record.size)]
    })))
}

/** while an export is running */
let remember: ((route: ExportedRoute) => void) | undefined

const checkCountry = (project: Project, only?: string) => {
    const wrong = project.candidates.find(c => (only ? c.id === only : c.enabled) && !/^([A-Z]{2})?$/.test(c.country))
    if (wrong) throw new Error(`"${wrong.name}": ${t('Das Land muss aus zwei Buchstaben bestehen, z.B. DE', 'The country must have two letters, e.g. DE')}`)
}

const startProgress = (total: number) => {
    set({ exportProgress: { item: 0, step: 'video', progress: 0, overall: 0, bytes: 0, total, since: Date.now() }, playing: false })
    // it goes on afterwards
    if (get().search) void window.studio.stopSearch()
}

/** the folders are compared as they are written: the same folder with another path is asked about like any other one */
const isIn = (dir: string, file: string) => sameFile(inFolder(dir, file.split(/[\\/]/).at(-1)!).replaceAll(/[\\/]+/g, '/'), file.replaceAll(/[\\/]+/g, '/'))

/** A video that Incyclist plays is never written over: the new one gets another name. `foreign`: ids of the videos that stay, as this app has not written them */
const nameVideos = async (job: ExportJob): Promise<{ job: ExportJob, played: string[], foreign: boolean }> => {
    const used = new Map<ExportItem, { file: string, use: VideoUse }[]>(), inUse = (i: ExportItem) => used.get(i)?.some(u => u.use === 'this' || u.use === 'foreign')
    for (const item of job.items.filter(i => !i.reuse?.move)) {
        const dir = item.dir ?? job.dir, record = get().project.exports?.[item.id], last = record && recordedVideo(record)
        const files = [...new Set([inFolder(dir, `${item.base}.mp4`), ...last && isIn(dir, last) ? [last] : []])]
        const uses = await window.studio.videoUsage(files.map(file => ({ id: item.id, file })))
        used.set(item, files.map((file, i) => ({ file, use: uses[i] })).filter(u => u.use !== 'none'))
    }
    // Incyclist was asked to take the last one and did not answer yet: it gets the new one instead, without a question
    const played = job.items.filter(i => isEncoded(i) && inUse(i) && !used.get(i)!.some(u => u.use === 'asked')).map(i => i.id)
    const items = await Promise.all(job.items.map(async item => {
        const uses = used.get(item)
        // never two questions: if there is one about Incyclist, nothing else is written over either
        if (!uses || !uses.length && !(played.length && isEncoded(item))) return item
        const names = [...await window.studio.filesIn(item.dir ?? job.dir), ...uses.map(u => u.file.split(/[\\/]/).at(-1)!)], replaces = uses.filter(u => u.use !== 'other').map(u => u.file)
        return { ...item, videoName: nextVideoName(item.base, names), ...isEncoded(item) && replaces.length ? { replaces } : {} }
    }))
    return { job: { ...job, items }, played, foreign: job.items.some(i => played.includes(i.id) && used.get(i)!.some(u => u.use === 'foreign')) }
}

/** A small version to watch in Incyclist before the long export. It asks nothing and does not count as an export */
export const runQuick = (only?: string) => guarded(undefined, async () => {
    const { project, placements, track } = get()
    if (!track) return
    if ((await loadFfmpeg()).state !== 'ok') { openFfmpegSetup(); return }
    checkCountry(project, only)
    const job = createQuickJob(project, placements, track, only)
    startProgress(job.items.length)
    // changed meanwhile: it does not show the videos as they are now
    remember = route => { if (get().project === project) set(s => ({ quick: { ...s.quick, [route.id]: route } })) }
    try {
        const done = await window.studio.export(job)
        done?.forEach(remember)
        await loadIncyclist()
        if (done?.length) notify(done.length === 1 ? t('Schnellvorschau fertig.', 'Quick preview ready.') : t(`${done.length} Schnellvorschauen fertig.`, `${done.length} quick previews ready.`), true, { label: t('Im Ordner zeigen', 'Show in folder'), run: () => window.studio.reveal(done[0].xml) })
    }
    finally { remember = undefined; set({ exportProgress: undefined }) }
})

/** Saving an imported route writes over the files next to its video. Returns false if the user does not want that */
const mayReplaceOriginal = async (foreign: ExportItem[]) => {
    const theirs = (await Promise.all(foreign.flatMap(i => exportedFiles(i.base, !i.program).filter(f => !f.endsWith('.mp4')).map(async name => await window.studio.fileSize(inFolder(i.dir!, name)) === undefined ? [] : [name])))).flat()
    return !theirs.length || await window.studio.ask({
        warning: true, message: t('Die Dateien der ursprünglichen Route ersetzen?', 'Replace the files of the original route?'),
        detail: [...theirs, '', t('Das Video bleibt unverändert. Mit „In anderen Ordner …“ bleibt die ursprüngliche Route erhalten.', 'The video stays as it is. With “To another folder …” the original route is kept.')].join('\n'),
        yes: t('Ersetzen', 'Replace'), no: t('Abbrechen', 'Cancel')
    })
}

/** notes every route as soon as it is finished */
const rememberRoutes = (job: ExportJob, found: FoundVideo[], candidates: Candidate[]) => {
    const visible = hasPrivacy(get()), blurred = Object.fromEntries(job.items.map(i => [i.id, privacyOf(candidates.find(c => c.id === i.id)!).blurred]))
    return (route: ExportedRoute) => {
        const { id, video, dir, base, key, frames, size, missing, stamp } = route, item = job.items.find(i => i.id === id), kept = item?.video === 'keep', record = { dir, base, key: key!, frames, size, stamp }
        // a video that does not fit is not taken for the video of this route
        const known = !missing && (!kept || found.some(f => f.id === id && f.fits))
        // the path protects a kept video: it is not renamed together with the route
        const ours = !kept && !item?.reuse?.keep && recordedVideo(record) === video, exports = known ? { [id]: ours ? record : { ...record, video } } : {}
        set(s => ({ exported: { ...s.exported, [id]: { ...route, blurs: visible && !missing && !kept ? blurred[id] : undefined } }, project: { ...s.project, exports: { ...s.project.exports, ...exports }, created: { ...s.project.created, [id]: s.project.created?.[id] ?? thisYear() } } }))
        saveSoon()
    }
}

const reportNetworkPath = (incyclist: IncyclistState | undefined, done: ExportedRoute[]) => {
    if (incyclist?.app === 'ready' && done.some(r => handoverProblem(r.xml, r.video, incyclist.networkPaths, window.studio.system.platform) === 'NETWORK_PATH')) logEvent({ message: 'install not possible', errorCode: 'NETWORK_PATH', isQuickPreview: false })
}

/** `encoded`: how many videos were created */
const doneText = (done: ExportedRoute[], encoded: number, save: boolean) => {
    if (save) return t('Route aktualisiert, das Video ist unverändert.', 'Route updated, the video is the same.')
    if (done.some(r => r.missing)) return t('XML, GPX und Vorschaubild geschrieben. Das Video fehlt noch.', 'XML, GPX and preview image written. The video is still missing.')
    if (!encoded) return t('XML, GPX und Vorschaubild geschrieben, das Video ist unverändert.', 'XML, GPX and preview image written, the video is the same.')
    return done.length === 1 ? t('1 Video exportiert.', '1 video exported.') : t(`${done.length} Videos exportiert.`, `${done.length} videos exported.`)
}

/** All candidates, or only one. `save`: only the description has changed, the files stay where they are */
export const runExport = (only?: string, save = false) => guarded(undefined, async () => {
    const { project, placements, track } = get()
    if (!track) return
    const ffmpeg = await loadFfmpeg()
    if (ffmpeg.state !== 'ok') { openFfmpegSetup(); return }
    checkCountry(project, only)
    const states = await exportStates(), ready = Object.keys(states).filter(id => states[id] === 'ready')
    // the files can have disappeared a moment ago
    save &&= project.candidates.every(c => only && c.id !== only || ready.includes(c.id))
    const before = only ? project.exports?.[only] : Object.values(project.exports ?? {}).at(-1)
    const dir = save ? undefined : await window.studio.chooseFolder(before?.dir)
    if (!dir && !save) return
    const inIncyclist = await window.studio.inIncyclist(project.candidates.map(c => c.id))
    const { job: plan, ...use } = await nameVideos(createExportJob(project, placements, track, dir, only, ready, inIncyclist))
    const foreign = save ? plan.items.filter(i => project.exports![i.id].imported) : []
    if (!await mayReplaceOriginal(foreign)) return
    // the question above has named the files
    const found = await findVideos(plan), job = foreign.length ? plan : await confirmExport(plan, found, use, dir && await window.studio.freeSpace(dir).catch(() => undefined) || undefined)
    if (!job) return
    if (job.items.some(isEncoded) && lacks(ffmpeg, project.exportSettings.codec)) {
        const codec = CODEC_NAMES[project.exportSettings.codec]
        throw new Error(t(`Dieses ffmpeg kann kein ${codec} schreiben. Bitte H.264 in den Exporteinstellungen wählen.`, `This ffmpeg cannot write ${codec}. Please choose H.264 in the export settings.`))
    }
    startProgress(job.items.length)
    // at once for every video: the finished ones are not encoded again after the others were cancelled
    remember = rememberRoutes(job, found, project.candidates)
    try {
        const done = await window.studio.export(job)
        // the message about a route can arrive after this answer
        done?.forEach(remember)
        const incyclist = await loadIncyclist()
        reportNetworkPath(incyclist, done ?? [])
        if (done?.length) notify(doneText(done, job.items.filter(isEncoded).length, save), true, { label: t('Im Ordner zeigen', 'Show in folder'), run: () => window.studio.reveal(done[0].xml) })
    }
    finally { remember = undefined; set({ exportProgress: undefined }) }
})

// ---- Incyclist on the same computer ----------------------------------------------------------------------------

const candidateName = (id: string) => get().project.candidates.find(c => c.id === id)?.name ?? ''
export const loadIncyclist = async (): Promise<IncyclistState | undefined> => {
    const before = get().incyclist?.routes ?? {}
    try {
        const incyclist = await window.studio.incyclist(get().project.candidates.map(c => c.id))
        set({ incyclist })
        for (const [id, { request, failed }] of Object.entries(incyclist.routes)) {
            const was = before[id]?.request
            if (was && !request && !failed && incyclist.routes[id].installed?.video === was.video && candidateName(id)) notify(t(`„${candidateName(id)}“ ist jetzt in Incyclist.`, `“${candidateName(id)}” is in Incyclist now.`), true)
        }
        return incyclist
    }
    // everything else works without it
    catch (err) { console.warn(cleanError(err)); return undefined }
}

/** The answers come some seconds after a request, or much later. What the user does in Incyclist is seen when they come back */
const watchIncyclist = () => {
    let count = 0
    const look = async () => {
        const state = await loadIncyclist(), { incyclistDialog } = get()
        if (!incyclistDialog || state?.app !== 'ready') return
        set({ incyclistDialog: undefined })
        void incyclistDialog.run()
    }
    const focus = () => void look()
    const timer = setInterval(() => {
        const open = Object.values(get().incyclist?.routes ?? {}).flatMap(r => r.request ? [Date.now() - Date.parse(r.request.at)] : [])
        if (open.length && (Math.min(...open) < ANSWER_TIME + 2000 || ++count % 5 === 0)) void loadIncyclist()
    }, 1000)
    window.addEventListener('focus', focus)
    void loadIncyclist()
    return () => { clearInterval(timer); window.removeEventListener('focus', focus) }
}

export interface ReadyRoute extends HandoverRoute { /** the files say the same as the project */ current: boolean, dir: string, size: number }
/** the exported routes, as Incyclist would get them */
export const exportedRoutes = (): Record<string, ReadyRoute> => {
    const { project, placements, track } = get()
    if (!track) return {}
    return Object.fromEntries(project.candidates.flatMap(c => {
        const record = project.exports?.[c.id]
        if (!record) return []
        try {
            const { stamp } = createExportJob(project, placements, track, record.dir, c.id).items[0]
            return [[c.id, { id: c.id, xml: inFolder(record.dir, `${record.base}.xml`), video: recordedVideo(record), stamp, current: !!stamp && record.stamp === stamp, dir: record.dir, size: record.size }]]
        }
        // nothing was filmed in this part any more
        catch { return [] }
    }))
}

/** Gives the exported routes to Incyclist, or their quick previews. They stay where they are. What has changed since the export is written first */
export const installRoutes = (only?: string, quick = false): Promise<void> => guarded(undefined, async () => {
    const ids = only ? [only] : get().project.candidates.filter(c => c.enabled).map(c => c.id), xml = quick ? get().quick[ids[0]]?.xml : exportedRoutes()[ids[0]]?.xml
    const state = await loadIncyclist()
    if (state && state.app !== 'ready') logEvent({ message: 'install not possible', errorCode: state.app === 'old' ? 'TOO_OLD' : 'NOT_INSTALLED', isQuickPreview: quick })
    if (state?.app !== 'ready') { set({ incyclistDialog: { xml, run: () => installRoutes(only, quick) } }); return }
    if (!quick && ids.some(id => !exportedRoutes()[id]?.current)) {
        await runExport(only, true)
        // cancelled, or it has failed: there is a message already
        if (ids.some(id => !exportedRoutes()[id]?.current)) return
    }
    const routes = quick ? ids.flatMap((id): HandoverRoute[] => { const q = get().quick[id]; return q ? [{ id, xml: q.xml, video: q.video, stamp: q.stamp, quick }] : [] }) : ids.map(id => exportedRoutes()[id])
    // what Incyclist has already, or has just been asked for while the files were written
    const now = (quick ? state : await loadIncyclist()) ?? state
    const wanted = routes.filter(r => !['done', 'answer'].includes(handoverStep(now.routes[r.id], r.stamp, r.video, quick)))
    await window.studio.install(wanted.map(({ id, xml, video, stamp }) => ({ id, xml, video, stamp, quick })))
    await loadIncyclist()
}) as Promise<void>

export const closeIncyclistDialog = () => set({ incyclistDialog: undefined })

export const reasonText = (reason: HandoverReason): string => ({
    FOLDER_NOT_REACHABLE: t('Incyclist konnte die Route nicht öffnen. Der Ordner ist nicht erreichbar.', 'Incyclist could not open the route. The folder cannot be reached.'),
    NO_PERMISSION: t('Incyclist darf den Ordner nicht lesen.', 'Incyclist is not allowed to read the folder.'),
    VIDEO_NOT_FOUND: t('Incyclist hat das Video nicht gefunden.', 'Incyclist did not find the video.'),
    INVALID_ROUTE: t('Incyclist konnte die Route nicht lesen.', 'Incyclist could not read the route.'),
    NOT_LOCAL: t('Incyclist kann Routen nur aus einem Ordner übernehmen.', 'Incyclist can only take routes from a folder.'),
    NOT_SAVED: t('Incyclist konnte die Route nicht speichern. Ist das Laufwerk voll?', 'Incyclist could not save the route. Is the drive full?'),
    RIDE: t('In Incyclist läuft gerade eine Fahrt. Bitte nach der Fahrt noch einmal versuchen.', 'A ride is going on in Incyclist. Please try again after the ride.'),
    UNSUPPORTED_VERSION: t('Incyclist braucht zuerst ein Update.', 'Incyclist needs an update first.'),
    UNKNOWN: t('Incyclist konnte die Route nicht übernehmen.', 'Incyclist could not take the route.')
})[reason] ?? reason

export const listenToMain = () => {
    const offs = [
        window.studio.onProxyProgress((file, progress) => set(s => s.media[file] ? { media: { ...s.media, [file]: { ...s.media[file], progress } } } : {})),
        window.studio.onExportProgress(p => set(s => s.exportProgress ? { exportProgress: { ...s.exportProgress, ...p } } : {})),
        window.studio.onExported(route => remember?.(route)),
        window.studio.onAddonProgress(bytes => { const { addon, addonLoad } = get(); if (addonLoad !== undefined) set({ addonLoad: addon?.state === 'off' && bytes >= addon.size ? 'checking' : bytes }) }),
        window.studio.onSearchProgress(at => set(s => s.search?.part ? { search: { ...s.search, at } } : {})),
        watchIncyclist()
    ]
    return () => offs.forEach(off => off())
}

// ---- privacy ------------------------------------------------------------------------------------------------

export const loadAddon = async () => { const addon = await window.studio.addon(); set({ addon }) }
export const openAddonDialog = () => { if (get().addon) set({ addonDialog: true, addonProblem: undefined }) }
export const closeAddonDialog = () => set({ addonDialog: false, addonProblem: undefined })
/** Its files are loaded, checked and used. The user can close the dialog meanwhile. */
export const installAddon = async () => {
    set({ addonLoad: 0, addonProblem: undefined })
    try {
        const { addon, problem } = await window.studio.installAddon(), waiting = get().addonDialog
        set({ addonLoad: undefined })
        // the reason is in the dialog
        if (problem) { set({ addonProblem: problem, addonDialog: true }); return }
        if (!addon) return
        set({ addon, addonDialog: false })
        if (waiting && isEditing()) setStep('privacy')
        else notify(t('Bereit. Unter „Bearbeiten“ gibt es jetzt den Reiter „Privatsphäre“.', 'Ready. “Edit” now has the tab “Privacy”.'), true)
    }
    catch (err) { set({ addonLoad: undefined }); notify(cleanError(err)) }
}
export const cancelAddon = () => { void window.studio.cancelAddon(); set({ addonDialog: false }) }

const blursOf = ({ privacy }: Project) => privacy?.blur ? privacy.finds.filter(f => !f.off).length : 0
/** The tab is there if the user wants it. A project that blurs something never does it without showing it. */
export const hasPrivacy = (s: State) => !isFixed(s) && (s.addon?.state === 'on' || blursOf(s.project) > 0 || (s.step === 'privacy' && !!s.project.privacy?.finds.some(f => !f.off)))

export const removeAddon = async () => {
    const n = blursOf(get().project)
    if (n && !await window.studio.ask({
        message: n === 1 ? t('In diesem Projekt bleibt 1 Stelle unkenntlich.', '1 blur stays in this project.') : t(`In diesem Projekt bleiben ${n} Stellen unkenntlich.`, `${n} blurs stay in this project.`),
        detail: t('Der Reiter „Privatsphäre“ bleibt darum hier sichtbar. Dort kannst du das Unkenntlichmachen ausschalten.', 'That is why the tab “Privacy” stays visible here. You can switch the blur off there.'), yes: t('Deaktivieren', 'Turn off'), no: t('Abbrechen', 'Cancel')
    })) return
    stopSearch()
    await guarded(undefined, async () => {
        const addon = await window.studio.removeAddon()
        set({ addon, addonDialog: false })
        if (get().step === 'privacy' && !hasPrivacy(get())) setStep('meta')
        notify(t('Deaktiviert. Gefundene Stellen bleiben in den Projekten gespeichert.', 'Turned off. The blurs stay saved in the projects.'), true)
    })
}

const partsOfVideos = (ids: string[]) => {
    const { project, placements, track } = get()
    return track ? project.candidates.filter(c => ids.includes(c.id)).flatMap(c => visibleParts(c, project, placements, track)) : []
}
export const privacyOf = (c: Candidate): PrivacyState => privacyState(get().project.privacy, partsOfVideos([c.id]))
/** seconds that have been searched, of all */
export const searchPosition = ({ part, at, total, missing }: Search) => ({ done: Math.max(0, total - missing + (part ? Math.max(0, at - part.from) : 0)), total })

/** switch of the whole project */
export const setBlur = (blur: boolean) => { const { privacy } = get().project; if (privacy) edit({ privacy: { ...privacy, blur } }) }
const setPrivacy = (change: (p: NonNullable<Project['privacy']>) => NonNullable<Project['privacy']>) => {
    // not part of undo
    set(s => ({ project: { ...s.project, privacy: change(s.project.privacy ?? { blur: true, finds: [], searched: [] }) } }))
    saveSoon()
}

/** changes with every search: what is still running for an earlier one is ignored */
let searchRun = 0
/** parts with an error, also in earlier searches: everything else is searched before they are tried again */
let failed: FilePart[] = []
export const stopSearch = () => {
    if (!get().search) return
    searchRun++
    set({ search: undefined })
    void window.studio.stopSearch()
}
/** the export has priority. Also ends if the search is stopped meanwhile */
const exportEnded = (current: () => boolean) => new Promise<undefined>(resolve => {
    const off = useStudio.subscribe(s => {
        if (s.exportProgress && current()) return
        off()
        resolve(undefined)
    })
})
/** undefined: it had to wait for an export or was interrupted by one, or has failed */
const searchPart = async (part: FilePart, waiting: boolean, current: () => boolean) => {
    if (waiting) return exportEnded(current)
    try { return await window.studio.searchFaces(part) }
    catch (err) {
        if (!current()) return undefined
        console.warn('search failed', err)
        failed = [...failed, part]
        set(s => ({ unreadable: [...s.unreadable, part] }))
        return undefined
    }
}
/** false: an error, which has nothing to do with the recording. The same would happen with every other part, so the search ends */
const saveFinds = (part: Searched, heads: HeadTrack[]) => {
    try { setPrivacy(p => withFinds(p, part, heads.map(h => ({ ...h, id: newId(), file: part.file, kind: 'face' as const })))) }
    catch (err) {
        console.error('finds not saved', err)
        searchRun++
        set({ search: undefined, searchFailed: true })
        notify(`${t('Das Ergebnis der Suche konnte nicht gespeichert werden', 'The result of the search could not be saved')}: ${cleanError(err)}`)
        return false
    }
    failed = missingParts(failed, [part])
    return true
}
const showSearchResult = (ids: string[]) => notify(searchResult(ids), true, { label: t('Ansehen', 'Show'), run: () => openCandidate(ids.find(id => get().project.candidates.some(c => c.id === id)) ?? '', 'privacy') })
const searchResult = (ids: string[]) => {
    const { found, blurred, blur } = privacyState(get().project.privacy, partsOfVideos(ids))
    if (!found) return t('Suche fertig: keine Gesichter gefunden. Bitte sieh das Video vor dem Teilen trotzdem einmal an.', 'Search finished: no faces found. Please still watch the video once before you share it.')
    return blur ? `${t('Suche fertig', 'Search finished')}: ${blurs(blurred)}.` : t(`${found} Stellen gefunden, sie bleiben sichtbar.`, `${found} places found, they stay visible.`)
}

/** version of the add-on that searches. undefined: something is missing, the dialog about it is open then */
const searchModel = async () => {
    const { addon } = get()
    if (addon?.state !== 'on') { openAddonDialog(); return undefined }
    if ((await loadFfmpeg()).state !== 'ok') { openFfmpegSetup(); return undefined }
    return addon.version
}

/** parts that had an error come last */
const nextPart = (parts: FilePart[]): FilePart | undefined => {
    const untried = missingParts(parts, failed)
    return divide(untried.length ? untried : parts)[0]
}
/** `spent`: ms for `done` seconds of recordings, `before`: something had been searched earlier */
const finishSearch = async (ids: string[], spent: number, done: number, before: boolean) => {
    const { unreadable, project: { privacy } } = get()
    set({ search: undefined })
    setPrivacy(p => ({ ...p, unfinished: undefined }))
    // a short one says little about the speed
    if (done > 60) { await window.studio.setSearchRate(spent / 1000 / done); await loadAddon() }
    if (unreadable.length && !privacy?.searched.length && !before) return
    showSearchResult(ids)
}

/** `again`: also what has been searched already. What was found before stays until its part has been searched again. */
export const startSearch = async (ids: string[], again = false) => {
    if (get().search) return
    const model = await searchModel()
    if (model === undefined) return
    const run = ++searchRun, current = () => run === searchRun, started = get().project.privacy?.searched ?? []
    let fresh: FilePart[] = [], spent = 0, done = 0
    if (!again) setPrivacy(p => ({ ...p, unfinished: true }))
    set({ searchFailed: undefined, unreadable: [] })
    /** the user can change the videos meanwhile */
    const rest = () => { const wanted = partsOfVideos(ids); return { wanted, parts: missingParts(wanted, [...again ? fresh : get().project.privacy?.searched ?? [], ...get().unreadable]) } }
    for (;;) {
        const { wanted, parts } = rest(), part = nextPart(parts), waiting = !!get().exportProgress
        if (!part) break
        set({ search: { ids, part: waiting ? undefined : part, at: part.from, total: lengthOf(missingParts(wanted, [])), missing: lengthOf(parts), waiting, spent, done } })
        const since = Date.now(), heads = await searchPart(part, waiting, current)
        if (!current()) return
        if (!heads) continue
        if (!saveFinds({ ...part, model }, heads)) return
        fresh = [...fresh, part]
        spent += Date.now() - since
        done += part.to - part.from
    }
    await finishSearch(ids, spent, done, started.length > 0)
}

// ---- single places that are blurred, corrected by the user ---------------------------------------------------

const changeFinds = (change: (finds: Find[]) => Find[], group?: string, blur?: boolean) => {
    const privacy = get().project.privacy ?? { blur: true, finds: [], searched: [] }
    edit({ privacy: { ...privacy, blur: blur ?? privacy.blur, finds: change(privacy.finds).sort((a, b) => span(a)[0] - span(b)[0]) } }, group)
}
export const selectedFind = () => { const { selectedId, project } = get(); return project.privacy?.finds.find(f => f.id === selectedId) }

/** what is found or set in the open video, in the order of the video. `at`, `time`: the picture that shows it best, in the file and in the ride */
export const findsOfVideo = () => {
    const { project, placements } = get(), c = activeCandidate()
    if (!c || !project.privacy) return []
    const parts = partsOfVideos([c.id])
    return shownIn(project.privacy, parts).flatMap(find => { const at = bestMoment(find, parts), time = rideTime(placements, find.file, at); return time === undefined ? [] : [{ find, at, time }] }).sort((a, b) => a.time - b.time)
}
export const showFind = (id: string, time: number) => { set({ selectedId: id, selection: undefined, playing: false }); seek(time, true) }
export const nextFind = (direction: 1 | -1) => {
    const { time } = get(), list = findsOfVideo(), next = direction > 0 ? list.find(f => f.time > time + 0.02) : list.findLast(f => f.time < time - 0.02)
    if (next) showFind(next.find.id, next.time)
}
/** What was found is remembered, so that it stays away after the next search */
export const deleteFind = (id: string) => {
    const find = get().project.privacy?.finds.find(f => f.id === id)
    if (!find) return
    changeFinds(finds => find.kind === 'face' ? finds.map(f => f.id === id ? { ...f, off: true } : f) : finds.filter(f => f.id !== id))
    set({ selectedId: undefined })
    notify(t('Stelle gelöscht.', 'Blur deleted.'), true, { label: t('Rückgängig', 'Undo'), run: () => { if (!get().project.privacy?.finds.some(f => f.id === id && !f.off)) changeFinds(finds => [...finds.filter(f => f.id !== id), find]) } })
}
const fpsOf = (file: string) => get().recordings.flatMap(r => r.chapters).find(c => c.path === file)?.fps ?? 30
/** the picture of this time is the first or the last one that is blurred */
export const setFindEdge = (id: string, edge: 'from' | 'to', time = get().time, group?: string) => {
    const find = get().project.privacy?.finds.find(f => f.id === id), at = find && fileTime(get().placements, find.file, time)
    if (!find || at === undefined) return
    const picture = pictureTime(at, fpsOf(find.file), 0)
    // a little more than the picture: the times are rounded
    const t = edge === 'from' ? picture - 0.002 : picture + 0.002
    changeFinds(finds => finds.map(f => f.id === id ? withEdge(f, edge, t) : f), group)
    set(s => ({ selectedId: id, lost: s.lost?.id === id ? undefined : s.lost }))
}

/** changes with every box: what is still running for an earlier one is ignored */
let boxRun = 0
export const cancelBox = () => {
    if (get().following) { boxRun++; void window.studio.cancelFollow() }
    if (get().box) set({ box: undefined, following: false })
}
export const moveBox = (change: Partial<Pick<Box, 'x' | 'y' | 'size'>>) => set(s => s.box && !s.following ? { box: { ...s.box, ...change } } : {})
/** size of a new box, as part of the height */
const NEW_BOX = 0.12
/** Begins a new box in the current picture, or another one for the selected find if it is here. `spot`: as part of width and height */
export const blurHere = (spot?: { x: number, y: number }) => {
    const c = activeCandidate(), { placements, time, step } = get()
    if (!c || !isEditing() || !hasPrivacy(get()) || step === 'test' || get().following) return
    const place = locate(placements, time)
    if (!place) { notify(t('Hier gibt es kein Bild.', 'There is no picture here.')); return }
    const file = place.chapter.path, at = pictureTime(place.time, place.chapter.fps, 0)
    if (!partsOfVideos([c.id]).some(p => p.file === file && at >= p.from - 0.05 && at <= p.to)) { notify(t('Dieses Bild kommt im Video nicht vor.', 'This picture is not in the video.')); return }
    const selected = selectedFind(), [begin, end] = selected ? span(selected) : [0, 0]
    // the place where it was lost, or a wrong one
    const known = selected?.file === file && at > begin - 0.5 && at < end + 0.5 ? headAt(selected, Math.min(end, Math.max(begin, at))) : undefined
    const same = known && (!spot || Math.hypot((spot.x - known.x) * 16 / 9, spot.y - known.y) < 1.5 * known.size)
    setStep('privacy')
    set({ box: { find: same ? selected!.id : undefined, file, at, time, x: 0.5, y: 0.5, size: NEW_BOX, ...same ? known : {}, ...spot }, selectedId: same ? selected!.id : undefined, playing: false })
}
/** the box of a find is changed in the current picture */
export const editFind = (id: string) => { set({ selectedId: id }); blurHere() }

/** The box is right: it is followed in both directions */
export const followBox = async () => {
    const { box, following } = get(), c = activeCandidate()
    if (!box || following || !c) return
    if ((await loadFfmpeg()).state !== 'ok') { openFfmpegSetup(); return }
    const { file, at, x, y, size } = box, run = ++boxRun, mine = session
    const part = partsOfVideos([c.id]).find(p => p.file === file && at >= p.from - 0.05 && at <= p.to) ?? { from: at, to: at }
    const before = get().project.privacy?.finds.find(f => f.id === box.find), points = (before?.points ?? []).filter(p => Math.abs(p - at) > 0.002)
    const limits = {
        from: Math.min(at, Math.max(part.from, at - FOLLOW_LIMIT, before?.from ?? 0, ...points.filter(p => p < at))),
        to: Math.max(at, Math.min(part.to, at + FOLLOW_LIMIT, before?.to ?? Infinity, ...points.filter(p => p > at)))
    }
    set({ following: true })
    try {
        const followed = await window.studio.follow({ file, ...limits, box: [at, x, y, size] })
        if (run !== boxRun || mine !== session || !followed) return
        applyBox(box, followed, limits)
        const { lostBefore, lostAfter } = followed
        set({ lost: lostBefore || lostAfter ? { id: get().selectedId!, before: lostBefore ? followed.before.at(-1)?.[0] ?? at : undefined, after: lostAfter ? followed.after.at(-1)?.[0] ?? at : undefined } : undefined })
    }
    catch (err) { if (run === boxRun) { set({ following: false }); notify(cleanError(err)) } }
}
/** Not followed any further. A new blur stays in its picture. */
export const cancelFollow = () => {
    const { box, following } = get()
    if (!box || !following) return
    boxRun++
    void window.studio.cancelFollow()
    set({ following: false })
    if (box.find) return
    // only this picture
    applyBox(box, { before: [], after: [] }, { from: box.at - 0.01, to: box.at + 1 / fpsOf(box.file) - 0.01 })
    notify(t('Nicht verfolgt: Die Stelle ist nur in diesem einen Bild unkenntlich.', 'Not followed: only this one picture is blurred.'), true)
}
const applyBox = (box: Box, followed: Parameters<typeof withBox>[2], limits: Parameters<typeof withBox>[3]) => {
    const { privacy } = get().project, off = privacy && !privacy.blur
    const old = privacy?.finds.find(f => f.id === box.find), find = withBox(old ?? { id: newId(), file: box.file, kind: 'manual', path: [] }, [box.at, box.x, box.y, box.size], followed, limits)
    changeFinds(finds => [...finds.filter(f => f.id !== find.id), find], undefined, true)
    set({ box: undefined, following: false, selectedId: find.id, lost: undefined })
    if (off) notify(t('Unkenntlich machen ist jetzt an, für alle Stellen.', 'Blur is on now, for all places.'), true, { label: t('Rückgängig', 'Undo'), run: () => setBlur(false) })
}

export const currentSample = (track: RideTrack | undefined, time: number) => track ? sampleTrack(track, time) : undefined

/** the reference point can be skipped */
export const useCertainMatch = () => useStudio(s => isCertain(s.syncInfo, s.placements, s.track))

/** a video is open: only then there is more to change than start and end of the videos */
export const isEditing = () => get().tab === 'candidates' && !!activeCandidate()

export const activeCandidate = () => {
    const { project, activeId } = get()
    return project.candidates.find(c => c.id === activeId)
}
