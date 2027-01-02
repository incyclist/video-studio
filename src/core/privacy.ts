import { type Followed, pathOf } from './follow'
import { clipTrack, headAt, type HeadTrack, type PathPoint } from './heads'
import type { Piece } from './route'
import type { Privacy } from './types'

/** Something that is made unrecognizable. All times are seconds in the file, so they stay valid with another reference point. */
export interface Find extends HeadTrack {
    id: string
    file: string
    /** `manual`: set by the user, maybe not a face at all */
    kind: 'face' | 'manual'
    /** deleted by the user: it is neither blurred nor shown, and only kept so that a new search does not bring it back */
    off?: boolean
    /** the user has changed the beginning, the end or the box */
    changed?: boolean
    /** where the user has set the box */
    points?: number[]
    /** beginning and end as set by the user */
    from?: number
    to?: number
}

/** A part of a file, seconds */
export interface FilePart { file: string, from: number, to: number }
/** `model`: version of the add-on */
export interface Searched extends FilePart { model: string }

/** a search never replaces it */
const isCorrected = (f: Find) => !!f.off || !!f.changed || f.kind === 'manual'

export const span = ({ path }: HeadTrack) => [path[0][0], path.at(-1)![0]] as const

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
    const meets = (f: Find, end: 0 | 1) => !f.changed && f.kind === 'face' && Math.abs(span(f)[end] - edge) < 0.01
    const res = finds.filter(f => !meets(f, 1) && !meets(f, 0)), first = finds.filter(f => meets(f, 1)), second = finds.filter(f => meets(f, 0) && !meets(f, 1))
    for (const a of first) {
        const [, x, y, size] = a.path.at(-1)!, i = second.findIndex(b => a.file === b.file && Math.hypot(b.path[0][1] - x, b.path[0][2] - y) < Math.max(size, b.path[0][3]))
        const [b] = i < 0 ? [] : second.splice(i, 1)
        res.push(b ? { ...a, off: a.off || b.off, path: [...a.path, ...b.path.slice(1)] } : a)
    }
    return [...res, ...second]
}

/** for how long (s) both show the same place, `inside`: all of `a` lies within `b` */
const common = (a: Find, b: Find) => {
    const from = Math.max(span(a)[0], span(b)[0]), to = Math.min(span(a)[1], span(b)[1]), n = 20
    if (a.file !== b.file || to <= from) return { seconds: 0, inside: false }
    let same = 0, inside = from === span(a)[0] && to === span(a)[1]
    for (let i = 0; i <= n; i++) {
        const at = i === n ? to : from + (to - from) * i / n, p = headAt(a, at)!, q = headAt(b, at)!, distance = Math.hypot((p.x - q.x) * 16 / 9, p.y - q.y)
        if (distance < 0.6 * Math.max(p.size, q.size)) same++
        if (distance + p.size / 2 > 0.65 * q.size) inside = false
    }
    return { seconds: (to - from) * same / (n + 1), inside }
}
const lengthOfFind = (f: Find) => span(f)[1] - span(f)[0]
/** what the user has decided about this place is still valid */
const isKnown = (found: Find, f: Find) => {
    const { seconds, inside } = common(found, f)
    if (f.kind === 'manual' && !f.off) return inside
    return seconds > 0 && seconds >= (f.off ? lengthOfFind(found) : Math.min(lengthOfFind(found), lengthOfFind(f))) / 2
}

const byFile = (a: Searched, b: Searched) => {
    if (a.file === b.file) return a.from - b.from
    return a.file < b.file ? -1 : 1
}

/** The result of a search replaces what was found in this part before, but not what the user has corrected */
export const withFinds = (privacy: Privacy, part: Searched, found: Find[]): Privacy => {
    const rest = privacy.searched.flatMap(s => s.file !== part.file || s.to <= part.from || s.from >= part.to ? [s]
        : [{ ...s, to: part.from }, { ...s, from: part.to }].filter(s => s.to - s.from > 0))
    // neighbours that were searched in the same way become one
    const searched: Searched[] = []
    for (const s of [...rest, part].sort(byFile)) {
        const last = searched.at(-1)
        if (last?.file === s.file && last.model === s.model && s.from - last.to <= NEGLIGIBLE) searched[searched.length - 1] = { ...last, to: Math.max(last.to, s.to) }
        else searched.push(s)
    }
    const kept = privacy.finds.flatMap(f => {
        if (f.file !== part.file || span(f)[0] >= part.to || span(f)[1] <= part.from || isCorrected(f)) return [f]
        // what sticks out was found in another part
        const [before] = clipTrack(f, -Infinity, part.from), [after] = clipTrack(f, part.to, Infinity)
        return [...before ? [{ ...f, ...before }] : [], ...after ? [{ ...f, ...after, id: before ? `${f.id}-` : f.id }] : []]
    })
    const corrected = kept.filter(isCorrected)
    found = found.filter(n => !corrected.some(f => isKnown(n, f)))
    const other = kept.filter(f => f.file !== part.file), same = [...kept.filter(f => f.file === part.file), ...found]
    return { ...privacy, searched, finds: [...other, ...joined(joined(same, part.from), part.to)].sort((a, b) => span(a)[0] - span(b)[0]) }
}

export const findsIn = (finds: Find[], parts: FilePart[]) => finds.filter(f => parts.some(p => p.file === f.file && span(f)[0] < p.to && span(f)[1] > p.from))

/** what the user has not deleted */
export const shownIn = (privacy: Privacy | undefined, parts: FilePart[]) => findsIn(privacy?.finds ?? [], parts).filter(f => !f.off)

/** What has to be blurred in this part. Undefined: nothing, the video is exported as always */
export const blursIn = (privacy: Privacy | undefined, part: FilePart): HeadTrack[] | undefined => {
    const list = privacy?.blur ? shownIn(privacy, [part]).map(({ path }) => ({ path })) : []
    return list.length ? list : undefined
}

/** changes if other places are blurred */
export const blurKey = (blurs: HeadTrack[]): string => {
    let hash = 0x811c9dc5
    for (const c of JSON.stringify(blurs.map(b => b.path))) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193) >>> 0
    return hash.toString(36)
}

/** `searched`: at least a part of it */
export interface PrivacyState { blur: boolean, found: number, blurred: number, missing: number, total: number, searched: boolean }

/** What can be said about these parts. `missing`, `total`: seconds */
export const privacyState = (privacy: Privacy | undefined, parts: FilePart[]): PrivacyState => {
    const finds = shownIn(privacy, parts), total = lengthOf(missingParts(parts, [])), missing = lengthOf(missingParts(parts, privacy?.searched ?? []))
    return { blur: !!privacy?.blur, found: finds.length, blurred: privacy?.blur ? finds.length : 0, missing, total, searched: missing < total - NEGLIGIBLE }
}

/** heads in this moment of a file */
export const headsAt = (blurs: HeadTrack[], at: number) => blurs.flatMap(b => headAt(b, at) ?? [])

// ---- corrections by the user --------------------------------------------------------------------------------

/** up to this time (s) in both directions a box is followed at once */
export const FOLLOW_LIMIT = 10

/** The box of the user leads along `followed`. In an existing find it is one more fixed point: the way to the next ones changes smoothly. */
export const withBox = (find: Find, box: PathPoint, followed: Pick<Followed, 'before' | 'after'>, limits: { from: number, to: number }): Find => {
    const [at] = box, fresh = pathOf(box, followed, limits), points = find.points ?? []
    if (!find.path.length) return { ...find, path: fresh, points: [at] }
    const old = find.path, begin = old[0][0], end = old.at(-1)![0], isHere = (p: number) => Math.abs(p - at) < 0.002
    // what was found has no fixed points, but its beginning and end are known
    const known = [...points, ...find.kind === 'face' ? [begin, end] : []].filter(p => !isHere(p))
    const left = known.filter(p => p < at).sort((a, b) => b - a)[0], right = known.filter(p => p > at).sort((a, b) => a - b)[0]
    const held = (path: PathPoint[], t: number): PathPoint => {
        const h = headAt({ path }, Math.min(path.at(-1)![0], Math.max(path[0][0], t)))!
        return [t, h.x, h.y, h.size]
    }
    const reach = [followed.before.at(-1)?.[0] ?? at, followed.after.at(-1)?.[0] ?? at]
    const mixed = (t: number, fixed: number): PathPoint => {
        const before = held(old, t), edge = Math.min(reach[1], Math.max(reach[0], t)), f = (t - fixed) / (at - fixed)
        // where the box was lost, the distance to the old way stays
        const a = held(fresh, edge), b = held(old, edge)
        return before.map((v, i) => i ? Number((v + (a[i] - b[i]) * f).toFixed(4)) : v) as PathPoint
    }
    const times = [...new Set([...old, ...fresh].map(p => p[0]))].filter(t => !isHere(t)).sort((a, b) => a - b)
    const path = [
        ...left === undefined ? fresh.filter(p => p[0] < at && !isHere(p[0])) : [...old.filter(p => p[0] <= left), ...times.filter(t => t > left && t < at).map(t => mixed(t, left))],
        ...fresh.filter(p => isHere(p[0])),
        ...right === undefined ? fresh.filter(p => p[0] > at && !isHere(p[0])) : [...times.filter(t => t > at && t < right).map(t => mixed(t, right)), ...old.filter(p => p[0] >= right)]
    ]
    return { ...find, path, points: [...points.filter(p => !isHere(p)), at].sort((a, b) => a - b), changed: true, off: undefined }
}

/** the same box at another time */
const boxAt = ([, x, y, size]: PathPoint, at: number): PathPoint => [at, x, y, size]
const startingAt = (find: Find, at: number): PathPoint[] => at < span(find)[0] ? [boxAt(find.path[0], at), ...find.path] : clipTrack(find, at, Infinity)[0].path
const endingAt = (find: Find, at: number): PathPoint[] => at > span(find)[1] ? [...find.path, boxAt(find.path.at(-1)!, at)] : clipTrack(find, -Infinity, at)[0].path

/** shortest find (s): about one picture */
const SHORTEST = 0.03
/** Another beginning or end. Where the way is not known, the blur stays in its place. */
export const withEdge = (find: Find, edge: 'from' | 'to', at: number): Find => {
    const [begin, end] = span(find)
    at = Number((edge === 'from' ? Math.min(at, end - SHORTEST) : Math.max(at, begin + SHORTEST)).toFixed(3))
    const next = edge === 'from' ? startingAt(find, at) : endingAt(find, at)
    return { ...find, path: next, [edge]: at, changed: true, points: find.points?.filter(p => p >= next[0][0] && p <= next.at(-1)![0]) }
}

/** the picture in which it is largest, `parts`: that are in the video */
export const bestMoment = (find: Find, parts: FilePart[]): number => {
    const own = parts.filter(p => p.file === find.file), [begin, end] = span(find)
    const inside = find.path.filter(([at, x, y]) => x > 0 && x < 1 && y > 0 && y < 1 && own.some(p => at >= p.from && at <= p.to))
    if (inside.length) return inside.reduce((a, b) => b[3] > a[3] ? b : a, inside[0])[0]
    const part = own.find(p => p.to > begin && p.from < end)
    return part ? (Math.max(part.from, begin) + Math.min(part.to, end)) / 2 : begin
}

/** For undo and redo. A search takes long: what was found is never undone, only what the user has changed. */
export const withCorrections = (now: Privacy | undefined, target: Privacy | undefined): Privacy | undefined => {
    if (!now) return target
    const wanted = new Map(target?.finds.map(f => [f.id, f])), known = new Set(now.finds.map(f => f.id))
    const finds = [
        ...now.finds.flatMap(f => {
            const other = wanted.get(f.id)
            if (f.kind === 'manual') return other ? [other] : []
            if (!other) return [f]
            return [f.changed || other.changed ? other : { ...f, off: other.off }]
        }),
        ...(target?.finds ?? []).filter(f => f.kind === 'manual' && !known.has(f.id))
    ].sort((a, b) => span(a)[0] - span(b)[0])
    if (!target && !finds.length && !now.searched.length && !now.unfinished) return undefined
    return { ...now, finds, blur: target?.blur ?? now.blur }
}
