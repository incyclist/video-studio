import { blurKey } from './privacy'
import type { Fps, Piece } from './route'
import type { ExportRecord, ExportSettings } from './types'

const fileName = (file: string) => file.split(/[\\/]/).at(-1)!

const pieceKey = (p: Piece): string => {
    const blurred = p.blurs ? `~${blurKey(p.blurs)}` : ''
    return `${fileName(p.path)}@${p.start.toFixed(2)}+${p.frames}${blurred}`
}

/** Everything that decides what a video file contains. Folders are left out: recordings can be moved. */
export const videoKey = (pieces: Piece[], fps: Fps, s: ExportSettings): string => [
    `${fps.num}/${fps.den}`, s.codec, s.height, s.mode === 'bitrate' ? `${s.bitrate}M` : `crf${s.crf}`, s.encoder, s.encoder === 'software' ? s.speed : '', s.cropTo16x9 ? '16:9' : '',
    // videos of older versions have one per second
    ...s.keyframes === 1 ? [] : [`key${s.keyframes}`],
    // less than a frame is not a change
    ...pieces.map(pieceKey)
].join(' ')

/** The pieces as they are in a video that was encoded: some can be shorter than planned, or missing */
export const encodedPieces = (pieces: Piece[], frames: number[]): Piece[] => {
    let lostMarker = false
    return pieces.flatMap((piece, i) => {
        const marker = piece.marker || lostMarker
        lostMarker = marker && !frames[i]
        return frames[i] ? [{ ...piece, frames: frames[i], marker }] : []
    })
}

/** new: never exported. changed: has to be encoded again. ready: only the files next to the video have to be written */
export type ExportState = 'new' | 'changed' | 'ready'
export const exportState = (record: ExportRecord | undefined, key: string, present: boolean): ExportState => {
    if (!record || !present) return 'new'
    return record.key === key ? 'ready' : 'changed'
}

export const inFolder = (dir: string, name: string) => `${dir}${dir.includes('\\') ? '\\' : '/'}${name}`
export const recordedVideo = (r: ExportRecord): string => r.video ?? inFolder(r.dir, `${r.base}.mp4`)
