// What the user has to download to get ffmpeg. The names on these pages change: keep all of them here.
import type { FfmpegState } from '../main/ffmpegSetup'
import type { ExportSettings } from './types'

export interface FfmpegProvider {
    /** who offers it */
    site: string
    url: string
    /** what to click on the page */
    file: string
    /** where to find it there, German and English */
    where: [string, string]
    /** the list is long: the name can be copied */
    copy?: boolean
}

const riedl = (build: string): FfmpegProvider => ({
    site: 'Martin Riedl', url: 'https://ffmpeg.martin-riedl.de/', file: 'FFmpeg (ZIP)',
    where: [`Dort unter „Download Release Build“ bei „${build}“ anklicken:`, `There, under “Download Release Build”, at “${build}” click:`]
})

const PROVIDERS = {
    windows: {
        site: 'gyan.dev', url: 'https://www.gyan.dev/ffmpeg/builds/', file: 'ffmpeg-release-essentials.zip',
        where: ['Dort unter „release builds“ diese Datei anklicken:', 'There, under “release builds”, click this file:']
    },
    macArm: riedl('macOS (Apple Silicon/arm64)'),
    macIntel: riedl('macOS (Intel/amd64)'),
    linux: {
        site: 'BtbN (GitHub)', url: 'https://github.com/BtbN/FFmpeg-Builds/releases', file: 'ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz', copy: true,
        where: ['Dort in der Liste „Assets“ diese Datei anklicken:', 'There, in the list “Assets”, click this file:']
    }
} satisfies Record<string, FfmpegProvider>

export const providerFor = ({ platform, arch }: { platform: string, arch: string }): FfmpegProvider => {
    if (platform === 'win32') return PROVIDERS.windows
    if (platform === 'darwin') return arch === 'arm64' ? PROVIDERS.macArm : PROVIDERS.macIntel
    return PROVIDERS.linux
}

/** "Privacy & Security" of macOS, where a blocked program can be allowed */
export const MAC_PRIVACY_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Security'

export type FfmpegProblem = 'wrong' | 'blocked' | 'too-old' | 'encoder'

/** why a chosen file cannot be used */
export const problemOf = (state: Exclude<FfmpegState['state'], 'ok' | 'missing'>): FfmpegProblem => {
    if (state === 'blocked' || state === 'too-old') return state
    return state === 'no-encoder' ? 'encoder' : 'wrong'
}

/** H.264 is always there */
export const lacks = (ffmpeg: FfmpegState | undefined, codec: ExportSettings['codec']) => ffmpeg?.state === 'ok' && codec !== 'h264' && !ffmpeg[codec]
export const CODEC_NAMES = { h264: 'H.264', h265: 'H.265', av1: 'AV1' }
