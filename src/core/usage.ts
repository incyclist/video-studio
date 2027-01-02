// What the app reports about its use. No names, places or texts of the user are in it, not even in error messages.

export const PRODUCT_ID = 'video-studio'

/** Everything that an event can contain. A field that is not in `KINDS` is never sent */
export interface EventFields {
    version?: string
    platform?: string
    arch?: string
    osVersion?: string
    lang?: string
    feature?: string
    /** how something ended */
    outcome?: 'done' | 'cancelled' | 'failed'
    /** of the work, ms */
    duration?: number
    /** s */
    videoDuration?: number
    /** bytes */
    size?: number
    videos?: number
    encodedVideos?: number
    codec?: string
    videoWidth?: number
    videoHeight?: number
    fps?: number
    encoder?: string
    encoderChoice?: string
    mode?: string
    quality?: number
    bitrate?: number
    speed?: string
    isQuickPreview?: boolean
    hasCuts?: boolean
    hasTexts?: boolean
    hasBlur?: boolean
    hasRoads?: boolean
    hasProgram?: boolean
    /** the one that ended without being closed */
    previousSession?: string
    requestId?: string
    wasUpdate?: boolean
    waitSeconds?: number
    replaceChoice?: 'replace' | 'keep' | 'cancel'
    cleanupResult?: 'deleted' | 'retry' | 'kept'
    errorCode?: string
    /** where an error happened: name of a function or `ui` */
    origin?: string
    /** these two are cleaned, see `cleanText` */
    error?: string
    stack?: string
}
const KINDS: Record<keyof EventFields, 'word' | 'number' | 'boolean' | 'text' | 'stack'> = {
    version: 'word', platform: 'word', arch: 'word', osVersion: 'word', lang: 'word', feature: 'word', outcome: 'word', duration: 'number', videoDuration: 'number', size: 'number',
    videos: 'number', encodedVideos: 'number', codec: 'word', videoWidth: 'number', videoHeight: 'number', fps: 'number', encoder: 'word', encoderChoice: 'word', mode: 'word', quality: 'number', bitrate: 'number', speed: 'word',
    isQuickPreview: 'boolean', hasCuts: 'boolean', hasTexts: 'boolean', hasBlur: 'boolean', hasRoads: 'boolean', hasProgram: 'boolean',
    previousSession: 'word', requestId: 'word', wasUpdate: 'boolean', waitSeconds: 'number', replaceChoice: 'word', cleanupResult: 'word', errorCode: 'word', origin: 'word', error: 'text', stack: 'stack'
}

const MESSAGES = ['app start', 'app stop', 'app crashed', 'feature used', 'recordings added', 'export started', 'export finished', 'install requested', 'install confirmed', 'install failed', 'install not possible', 'export of installed route', 'old video cleanup', 'error'] as const
export interface StudioEvent extends EventFields { message: typeof MESSAGES[number] }

const FILE = String.raw`\.(?:mp4|mov|lrv|thm|avi|mkv|gpx|tcx|fit|xml|epm|ivsproj|json|jpe?g|png|webp|txt|tmp|onnx|exe|dll|node|zip|gz|7z|xz)\b`
/** Removes everything that can come from the user. In doubt too much is removed: names can contain nearly every character */
export const cleanText = (text: string): string => text
    // titles and paths are usually quoted, and can contain quotes themselves
    .replaceAll(/"[\s\S]*"|[“„«][\s\S]*[”“»]|(?<![\p{L}\d])'[\s\S]*'/gu, '<name>')
    .split(/\n| \/ /).map(line => line
        .replaceAll(/\b[a-z][a-z\d+.-]+:\/\/\S*/gi, '<url>')
        // file names can contain spaces: up to the last ending, or to the colon before the explanation
        .replace(new RegExp(String.raw`(?:(?<![\w.])[a-z]:[\\/]|\\\\|(?<![\w.<])~?/(?=\S)).*${FILE}`, 'i'), '<path>')
        .replaceAll(/(?:(?<![\w.])[a-z]:[\\/]|\\\\|(?<![\w.<])~?\/(?=\S))[^:]*/gi, '<path>')
        .replace(new RegExp(String.raw`[^:]*${FILE}`, 'gi'), ' <file>')
        .replaceAll(/-?\d+[.,]\d{3,}/g, '<number>').trim()
    ).filter(Boolean).join(' / ').slice(0, 300)

/** only the names of our functions and the places in our files */
const cleanStack = (stack: string): string => [...stack.matchAll(/^\s*at (?:(?:async )?([\w.$<>]+) \()?.*?([\w-]+\.(?:c|m)?js|[\w-]+\.tsx?):(\d+):(\d+)\)?$/gm)]
    .slice(0, 8).map(([, name, file, line, column]) => `${name ?? ''}@${file}:${line}:${column}`).join(' ')

/** What may leave the computer. The events come from several places, also from the user interface: nothing is taken over that is not known. undefined: not an event of this app */
export const cleanEvent = (event: StudioEvent): StudioEvent | undefined => {
    if (!MESSAGES.includes(event?.message)) return undefined
    const fields = Object.entries(KINDS).flatMap(([name, kind]): [string, unknown][] => {
        const value: unknown = event[name as keyof EventFields]
        if (kind === 'number') return typeof value === 'number' && Number.isFinite(value) ? [[name, Math.round(value * 10) / 10]] : []
        if (kind === 'boolean') return typeof value === 'boolean' ? [[name, value]] : []
        if (typeof value !== 'string' || !value) return []
        if (kind === 'word') return /^[\w.+ -]{1,60}$/.test(value) ? [[name, value]] : []
        return [[name, kind === 'text' ? cleanText(value) : cleanStack(value)]]
    })
    return { message: event.message, ...Object.fromEntries(fields) }
}

/** the fields of an error, from anything that was thrown */
export const errorFields = (err: unknown): EventFields => {
    const { message, stack, code } = (err ?? {}) as { message?: unknown, stack?: unknown, code?: unknown }
    return { error: typeof message === 'string' ? message : String(err), ...typeof stack === 'string' ? { stack } : {}, ...typeof code === 'string' ? { errorCode: code } : {} }
}

/** `available`: false if this app has nowhere to send to, then nothing is offered. `server`: another one than that of Incyclist */
export interface UsageState { available: boolean, enabled: boolean, noticed: boolean, server?: string }

export const DEFAULT_SERVER = 'https://analytics.incyclist.com'
/** Where the events are sent. Who names a server never gets another one: what cannot be used turns it off. Started from the source code nothing is sent by default */
export const logServer = (chosen: string | undefined, packaged: boolean): string | undefined => {
    if (chosen === undefined) return packaged ? DEFAULT_SERVER : undefined
    return /^https?:$/.test(URL.parse(chosen)?.protocol ?? '') ? chosen.replace(/\/+$/, '') : undefined
}
