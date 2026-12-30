import files from './addonFiles.json'

/** What finds faces: models and the program that runs them. It is not part of the app, only users who want it download it once. */
export interface AddonFile { size: number, sha256: string }

/** changes with the content of the files: finds of an earlier version stay, but can be searched again */
export const ADDON_VERSION = files.version
const FILES = files.files as Record<string, AddonFile>

export const addonFor = (platform: string, arch: string): (AddonFile & { name: string, url: string }) | undefined => {
    const key = `${platform}-${arch}`, file = FILES[key], name = `privacy-${ADDON_VERSION}-${key}.tgz`
    return file && { ...file, name, url: `https://github.com/incyclist/video-studio/releases/download/privacy-${ADDON_VERSION}/${name}` }
}

export type AddonProblem = 'offline' | 'server' | 'space' | 'damaged' | 'start'
export type AddonState =
    /** there is nothing for this computer */
    | { state: 'unavailable' }
    /** `size`: bytes to download */
    | { state: 'off', size: number }
    /** `rate`: seconds of computing for each second of a recording */
    | { state: 'on', version: string, rate: number }
