import type { AddonProblem, AddonState } from '../core/addon'
import type { Followed } from '../core/follow'
import type { HandoverRoute, IncyclistState, OpenReply, VideoUse } from '../core/handover'
import type { HeadTrack, PathPoint } from '../core/heads'
import type { MatchRequest, MatchResult } from '../core/match'
import type { FilePart } from '../core/privacy'
import type { TerrainSample } from '../core/track'
import type { MotionSignal, Recording } from '../core/types'
import type { StudioEvent, UsageState } from '../core/usage'
import type { Backup, Origin } from '../main/autosave'
import type { MenuAction, MenuState } from '../main/menu'
import type { FfmpegState } from '../main/ffmpegSetup'
import type { RouteFiles } from '../main/routeFiles'
import type { ExportedRoute, ExportJob, ExportProgress } from '../main/exporter'

export interface ScanReply { recordings: Recording[], errors: { file: string, message: string }[] }

export interface Question { message: string, detail?: string, yes: string, no: string, warning?: boolean }

/** The last button cancels. `preferred`: index of the button for the enter key */
export interface Choice { message: string, detail?: string, buttons: string[], preferred: number, warning?: boolean }

/** Nothing: cancelled */
export interface AddonReply { addon?: AddonState, problem?: AddonProblem }

/** Functions of the main process that the user interface can call */
export interface StudioApi {
    /** `process.platform` and `process.arch` */
    system: { platform: string, arch: string }
    chooseVideos(): Promise<string[]>
    /** also those that Incyclist cannot play */
    chooseRouteVideo(): Promise<string | undefined>
    chooseVideoFolder(): Promise<string[]>
    chooseImage(): Promise<string | undefined>
    /** replaces folders by the videos, GPX and TCX files in them */
    expand(paths: string[]): Promise<string[]>
    chooseGpx(): Promise<string | undefined>
    /** opens in `dir`, by default where Incyclist keeps its videos */
    chooseFolder(dir?: string): Promise<string | undefined>
    pathOf(file: File): string
    scan(files: string[]): Promise<ScanReply>
    readText(file: string): Promise<string>
    setMenu(state: MenuState): Promise<void>
    /** returns a function that stops listening */
    onMenu(fn: (action: MenuAction) => void): () => void
    /** `again`: look for it once more, e.g. after the user has installed it */
    ffmpeg(again?: boolean): Promise<FfmpegState>
    /** the program or the downloaded archive, `installed`: a program that is on this computer already. undefined: cancelled */
    chooseFfmpeg(installed?: boolean): Promise<FfmpegState | undefined>
    /** the same for a file that was dropped */
    selectFfmpeg(file: string): Promise<FfmpegState>
    /** returns the file that the editor plays */
    proxy(file: string, duration: number): Promise<string>
    motion(files: string[]): Promise<MotionSignal>
    /** of a video or an image file */
    thumbnail(file: string, time: number, blurs?: HeadTrack[]): Promise<string>
    /** what finds faces */
    addon(): Promise<AddonState>
    installAddon(): Promise<AddonReply>
    cancelAddon(): Promise<void>
    removeAddon(): Promise<AddonState>
    /** seconds of computing for each second of a recording, as measured by a search */
    setSearchRate(rate: number): Promise<void>
    /** undefined: stopped */
    searchFaces(part: FilePart): Promise<HeadTrack[] | undefined>
    stopSearch(): Promise<void>
    /** follows what is in the box in both directions, not beyond the part. undefined: cancelled */
    follow(task: FilePart & { box: PathPoint }): Promise<Followed | undefined>
    cancelFollow(): Promise<void>
    /** a small picture of one place, without blur */
    detail(file: string, place: PathPoint): Promise<string>
    terrain(points: { t: number, lat: number, lng: number }[]): Promise<TerrainSample[]>
    /** compares the ride with the roads of the map. undefined: cancelled */
    roads(request: MatchRequest): Promise<MatchResult | undefined>
    cancelRoads(): Promise<void>
    /** returns the path, or undefined if the user cancelled */
    saveProject(json: string, file?: string): Promise<string | undefined>
    openProject(): Promise<{ file: string, json: string } | undefined>
    /** the XML file of a video route, by default the user chooses it. undefined: cancelled */
    openRoute(file?: string): Promise<RouteFiles | undefined>
    /** `origin`: another project than the one that was autosaved last */
    autosave(json: string, origin?: Origin): Promise<void>
    loadAutosave(): Promise<string | undefined>
    /** unfinished projects that were replaced, newest first */
    listBackups(): Promise<Backup[]>
    loadBackup(name: string): Promise<string | undefined>
    /** export presets of the user, for all projects */
    savePresets(json: string): Promise<void>
    loadPresets(): Promise<string | undefined>
    /** bytes */
    freeSpace(dir: string): Promise<number>
    /** bytes, undefined: there is no such file */
    fileSize(file: string): Promise<number | undefined>
    /** seconds, undefined: it cannot be read */
    videoLength(file: string): Promise<number | undefined>
    ask(question: Question): Promise<boolean>
    /** returns the index of the button */
    choose(question: Choice): Promise<number>
    /** undefined: cancelled */
    export(job: ExportJob): Promise<ExportedRoute[] | undefined>
    cancelExport(): Promise<void>
    reveal(file: string): Promise<void>
    /** what Incyclist on this computer knows of these routes */
    incyclist(ids: string[]): Promise<IncyclistState>
    /** those of them that are in Incyclist */
    inIncyclist(ids: string[]): Promise<string[]>
    videoUsage(files: { id: string, file: string }[]): Promise<VideoUse[]>
    /** names, empty if the folder cannot be read */
    filesIn(dir: string): Promise<string[]>
    /** asks Incyclist to take these routes from where they are. It answers later, see `incyclist` */
    install(routes: HandoverRoute[]): Promise<void>
    /** starts it or brings it to the front, and shows this route */
    openIncyclist(id?: string): Promise<OpenReply>
    usage(): Promise<UsageState>
    /** the user has seen what is sent */
    chooseUsage(enabled: boolean): Promise<UsageState>
    /** only sent if the user has not turned it off, and never with names, places or texts */
    log(event: StudioEvent): Promise<void>
    onProxyProgress(fn: (file: string, progress: number) => void): () => void
    /** bytes */
    onAddonProgress(fn: (bytes: number) => void): () => void
    /** seconds in the file */
    onSearchProgress(fn: (at: number) => void): () => void
    onExportProgress(fn: (p: ExportProgress) => void): () => void
    /** one route of the running export is complete */
    onExported(fn: (r: ExportedRoute) => void): () => void
}

export const mediaUrl = (file: string) => `media://file/${encodeURIComponent(file)}`
