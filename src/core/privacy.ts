import { clipTrack, headAt, type HeadTrack } from './heads'
import type { Piece } from './route'
import type { Privacy } from './types'

/** Something that is made unrecognizable. All times are seconds in the file, so they stay valid with another reference point. */
export interface Find extends HeadTrack {
    id: string
    file: string
    kind: 'face'
    /** the user wants to see it: it is not blurred */
    off?: boolean
}

/** A part of a file, seconds */
export interface FilePart { file: string, from: number, to: number }
/** `model`: version of the add-on */
export interface Searched extends FilePart { model: string }

const span = ({ path }: HeadTrack) => [path[0][0], path.at(-1)![0]] as const

/** Parts of the files that are in a video */
export const partsOf = (pieces: Piece[], fps: number): FilePart[] => pieces.map(p => ({ file: p.path, from: p.start, to: p.start + p.frames / fps }))

/** less than this (s) is a rounding error and not worth a search */
const NEGLIGIBLE = 0.1

/** What has not been searched yet, in the same order. Parts of several videos can overlap. */
export const missingParts = (wanted: FilePart[], searched: FilePart[]): FilePart[] => {
    const res: FilePart[] = []
    for (const w of wanted) {
        let from = w.from
        for (const s of [...searched, ...res].filter(s => s.file === w.file && s.to > w.from && s.from < w.to).sort((a, b) => a.from - b.from)) {
            if (s.from - from > NEGLIGIBLE) res.push({ file: w.file, from, to: s.from })
            from = Math.max(from, s.to)
        }
        if (w.to - from > NEGLIGIBLE) res.push({ file: w.file, from, to: w.to })
    }
    return res
}

export const lengthOf = (parts: FilePart[]) => parts.reduce((s, p) => s + p.to - p.from, 0)

/** a search is divided, so that little is lost if the app ends */
const PART = 120
export const divide = (parts: FilePart[]): FilePart[] => parts.flatMap(p => {
    const n = Math.max(1, Math.round((p.to - p.from) / PART)), step = (p.to - p.from) / n
    return Array.from({ length: n }, (_, i) => ({ file: p.file, from: p.from + i * step, to: i === n - 1 ? p.to : p.from + (i + 1) * step }))
})

/** somebody who is found in two parts that meet is one find */
const joined = (finds: Find[], edge: number): Find[] => {
    const meets = (f: Find, end: 0 | 1) => Math.abs(span(f)[end] - edge) < 0.01
    const res = finds.filter(f => !meets(f, 1) && !meets(f, 0)), first = finds.filter(f => meets(f, 1)), second = finds.filter(f => meets(f, 0) && !meets(f, 1))
    for (const a of first) {
        const [, x, y, size] = a.path.at(-1)!, i = second.findIndex(b => a.file === b.file && Math.hypot(b.path[0][1] - x, b.path[0][2] - y) < Math.max(size, b.path[0][3]))
        const [b] = i < 0 ? [] : second.splice(i, 1)
        res.push(b ? { ...a, path: [...a.path, ...b.path.slice(1)] } : a)
    }
    return [...res, ...second]
}

/** The result of a search replaces what was found in this part before */
export const withFinds = (privacy: Privacy, part: Searched, found: Find[]): Privacy => {
    const rest = privacy.searched.flatMap(s => s.file !== part.file || s.to <= part.from || s.from >= part.to ? [s]
        : [{ ...s, to: part.from }, { ...s, from: part.to }].filter(s => s.to - s.from > 0))
    // neighbours that were searched in the same way become one
    const searched: Searched[] = []
    for (const s of [...rest, part].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.from - b.from)) {
        const last = searched.at(-1)
        if (last && last.file === s.file && last.model === s.model && s.from - last.to <= NEGLIGIBLE) searched[searched.length - 1] = { ...last, to: Math.max(last.to, s.to) }
        else searched.push(s)
    }
    const kept = privacy.finds.flatMap(f => {
        if (f.file !== part.file || span(f)[0] >= part.to || span(f)[1] <= part.from) return [f]
        // what sticks out was found in another part
        const [before] = clipTrack(f, -Infinity, part.from), [after] = clipTrack(f, part.to, Infinity)
        return [...before ? [{ ...f, ...before }] : [], ...after ? [{ ...f, ...after, id: before ? `${f.id}-` : f.id }] : []]
    })
    const other = kept.filter(f => f.file !== part.file), same = [...kept.filter(f => f.file === part.file), ...found]
    return { ...privacy, searched, finds: [...other, ...joined(joined(same, part.from), part.to)].sort((a, b) => span(a)[0] - span(b)[0]) }
}

export const findsIn = (finds: Find[], parts: FilePart[]) => finds.filter(f => parts.some(p => p.file === f.file && span(f)[0] < p.to && span(f)[1] > p.from))

/** What has to be blurred in this part. Undefined: nothing, the video is exported as always */
export const blursIn = (privacy: Privacy | undefined, part: FilePart): HeadTrack[] | undefined => {
    const list = privacy?.blur ? findsIn(privacy.finds, [part]).filter(f => !f.off).map(({ path }) => ({ path })) : []
    return list.length ? list : undefined
}

/** changes if other places are blurred */
export const blurKey = (blurs: HeadTrack[]): string => {
    let hash = 0x811c9dc5
    for (const c of JSON.stringify(blurs.map(b => b.path))) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0
    return hash.toString(36)
}

export interface PrivacyState { blur: boolean, found: number, blurred: number, missing: number, total: number, searched: boolean }

/** What can be said about these parts. `missing`, `total`: seconds */
export const privacyState = (privacy: Privacy | undefined, parts: FilePart[]): PrivacyState => {
    const finds = findsIn(privacy?.finds ?? [], parts), total = lengthOf(missingParts(parts, [])), missing = lengthOf(missingParts(parts, privacy?.searched ?? []))
    return { blur: !!privacy?.blur, found: finds.length, blurred: privacy?.blur ? finds.filter(f => !f.off).length : 0, missing, total, searched: missing < total - NEGLIGIBLE }
}

/** heads in this moment of a file */
export const headsAt = (blurs: HeadTrack[], at: number) => blurs.flatMap(b => headAt(b, at) ?? [])
