import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { StudioApi } from './api'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
const listen = (channel: string) => (fn: (...args: any[]) => void) => {
    const handler = (_: unknown, ...args: unknown[]) => fn(...args)
    ipcRenderer.on(channel, handler)
    return () => { ipcRenderer.off(channel, handler) }
}

const api = {
    ...Object.fromEntries(['chooseVideos', 'chooseRouteVideo', 'chooseVideoFolder', 'chooseImage', 'expand', 'chooseGpx', 'chooseFolder', 'scan', 'readText', 'setMenu', 'ffmpeg', 'chooseFfmpeg', 'selectFfmpeg', 'proxy', 'motion', 'thumbnail', 'addon', 'installAddon', 'cancelAddon', 'removeAddon', 'undoText', 'redoText', 'setSearchRate', 'searchFaces', 'stopSearch', 'follow', 'cancelFollow', 'detail', 'terrain', 'roads', 'cancelRoads', 'saveProject',
        'openProject', 'openRoute', 'autosave', 'loadAutosave', 'listBackups', 'loadBackup', 'freeSpace', 'fileSize', 'videoLength', 'ask', 'choose', 'savePresets', 'loadPresets', 'export', 'cancelExport', 'reveal', 'incyclist', 'inIncyclist', 'videoUsage', 'filesIn', 'install', 'usage', 'chooseUsage', 'log'].map(name => [name, call(name)])),
    system: { platform: process.platform, arch: process.arch },
    pathOf: (file: File) => webUtils.getPathForFile(file),
    onMenu: listen('menu'),
    onProxyProgress: listen('proxy-progress'),
    onAddonProgress: listen('addon-progress'),
    onSearchProgress: listen('search-progress'),
    onExportProgress: listen('export-progress'),
    onExported: listen('exported')
} as unknown as StudioApi

contextBridge.exposeInMainWorld('studio', api)
