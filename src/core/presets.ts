import type { ExportSettings, Translations } from './types'

export interface Preset { id: string, name: string, settings: ExportSettings }

export const STANDARD: ExportSettings = { codec: 'h264', height: 1080, fps: 0, mode: 'quality', crf: 22, bitrate: 12, keyframes: 1, speed: 'medium', encoder: 'software', cropTo16x9: true }

/** the names are translated in the user interface */
export const BUILT_IN = {
    standard: STANDARD,
    small: { ...STANDARD, height: 720, crf: 26 },
    high: { ...STANDARD, crf: 18, speed: 'slow' },
    uhd: { ...STANDARD, height: 2160 },
    fast: { ...STANDARD, encoder: 'hardware' },
    h265: { ...STANDARD, codec: 'h265', crf: 25 },
    av1: { ...STANDARD, codec: 'av1', crf: 50, keyframes: 5.4 }
} satisfies Record<string, ExportSettings>

/** The quick preview is only for watching once: small and as fast as possible. Frame rate and format of the picture are those of the project. Not a preset */
export const quickSettings = ({ fps, cropTo16x9 }: ExportSettings): ExportSettings => ({ ...STANDARD, height: 480, crf: 26, speed: 'ultrafast', encoder: 'hardware', fps, cropTo16x9 })

export const HEIGHTS = [0, 720, 1080, 1440, 2160] as const
export const KEYFRAMES = [1, 2, 5.4, 10] as const
export const FRAME_RATES = [0, 24, 25, 30, 50, 60] as const
/** `same`: about as good as CRF 22 of H.264, `step`: what changes the quality as much as one step there */
const CRF = { h264: { range: [14, 34], same: 22, step: 1 }, h265: { range: [14, 34], same: 25, step: 1 }, av1: { range: [18, 63], same: 30, step: 1.5 } } as const
export const crfRange = (codec: ExportSettings['codec']) => CRF[codec].range
/** the CRF of H.264 that is about as good */
export const crfAsH264 = ({ codec, crf }: Pick<ExportSettings, 'codec' | 'crf'>) => CRF.h264.same + (crf - CRF[codec].same) / CRF[codec].step
/** the standard settings of a codec */
const standardOf = (codec: ExportSettings['codec']): ExportSettings => codec === 'h264' ? STANDARD : BUILT_IN[codec]
/** Another codec: H.264 and H.265 with the same quality. AV1 is for small files and has its own standard */
export const changeCodec = (s: Pick<ExportSettings, 'codec' | 'crf'>, codec: ExportSettings['codec']) => {
    if (s.codec !== codec && (s.codec === 'av1' || codec === 'av1')) {
        const { crf, keyframes } = standardOf(codec)
        return { codec, crf, keyframes }
    }
    const { range: [min, max], same, step } = CRF[codec]
    return { codec, crf: Math.min(max, Math.max(min, Math.round(same + (crfAsH264(s) - CRF.h264.same) * step))) }
}
export const BITRATE_RANGE = [1, 200] as const

/** up to version 0.2 preview builds */
const OLD_QUALITY: Record<string, number> = { small: 26, normal: 22, high: 18 }

/** Settings from a file: everything that is missing or wrong gets the standard value */
export const readSettings = (raw: any): ExportSettings => {
    const one = <T>(values: readonly T[], value: unknown, fallback: T) => values.includes(value as T) ? value as T : fallback
    const between = ([min, max]: readonly [number, number], value: unknown, fallback: number) => typeof value === 'number' && value >= min && value <= max ? value : fallback
    const codec = one(['h264', 'h265', 'av1'] as const, raw?.codec, STANDARD.codec)
    return {
        codec, height: one(HEIGHTS, raw?.height, STANDARD.height), fps: one(FRAME_RATES, raw?.fps, STANDARD.fps),
        mode: one(['quality', 'bitrate'], raw?.mode, STANDARD.mode), crf: between(crfRange(codec), raw?.crf, OLD_QUALITY[raw?.quality] ?? standardOf(codec).crf), bitrate: between(BITRATE_RANGE, raw?.bitrate, STANDARD.bitrate), keyframes: one(KEYFRAMES, raw?.keyframes, STANDARD.keyframes),
        speed: one(['fast', 'medium', 'slow'], raw?.speed, STANDARD.speed), encoder: one(['software', 'hardware'], raw?.encoder, STANDARD.encoder), cropTo16x9: raw?.cropTo16x9 !== false
    }
}

/** settings without effect do not count */
export const sameSettings = (a: ExportSettings, b: ExportSettings) => {
    const key = (s: ExportSettings) => JSON.stringify([s.codec, s.height, s.fps, s.mode, s.mode === 'quality' ? s.crf : s.bitrate, s.keyframes, s.encoder, s.encoder === 'software' && s.speed, s.cropTo16x9])
    return key(a) === key(b)
}

/** what the user wants to have in all projects */
export interface PresetFile { presets: Preset[], defaultId?: string, /** copyright holder */ holder?: string, /** text about the licence, written with version 0.4 or older */ licenceText?: Translations }

export const readPresets = (json: string | undefined): PresetFile => {
    try {
        const raw = JSON.parse(json ?? '{}')
        const presets = (Array.isArray(raw.presets) ? raw.presets : []).filter((p: any) => p?.id && p?.name).map((p: any): Preset => ({ id: String(p.id), name: String(p.name), settings: readSettings(p.settings) }))
        const text = Object.fromEntries(Object.entries(raw.licence?.text ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
        return { presets, defaultId: typeof raw.defaultId === 'string' ? raw.defaultId : undefined, ...typeof raw.holder === 'string' && raw.holder ? { holder: raw.holder } : {}, ...Object.values(text).some(v => v.trim()) ? { licenceText: text } : {} }
    }
    catch { return { presets: [] } }
}
