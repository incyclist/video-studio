/**
 * Finds the heads of people in single pictures and follows them through a recording.
 * A face model alone takes wheels, clouds and signs for faces, and loses real ones between two pictures. So a face only counts on
 * a person, and the head stays covered as long as that person can be followed.
 */

/** centre, size and score, in pixels of the picture that was searched */
export interface Box { x: number, y: number, w: number, h: number, score: number }

/** One head from appearing to disappearing. `path`: seconds in the file, centre as part of width and height, size as part of the height */
export interface HeadTrack { path: PathPoint[] }
export type PathPoint = [at: number, x: number, y: number, size: number]

/** pictures are searched with this height */
export const SEARCH_HEIGHT = 1080
/** the person model sees squares of this size, reduced to its own input */
export const TILE = 1080
/** pictures per second that are searched as long as nobody is in sight */
export const SEARCH_RATE = 10
/** and with somebody: where the camera turns, a head moves far between two pictures */
export const FOLLOW_RATE = 20

/** The time of the picture that a recording shows at `at`, not of the next one. `start`: nothing before it was read */
export const pictureTime = (at: number, fps: number, start: number) => Math.max(Math.ceil(start * fps - 0.002), Math.floor(at * fps + 0.002)) / fps

const FACE = 0.3, PERSON = 0.35, WEAK_PERSON = 0.15, SURE_FACE = 0.6

const overlap = (a: Box, b: Box) => {
    const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2), h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2)
    return w <= 0 || h <= 0 ? 0 : w * h / (a.w * a.h + b.w * b.h - w * h)
}

/** keeps the best one of boxes that show the same */
export const withoutDoubles = (boxes: Box[], limit = 0.45): Box[] => {
    const kept: Box[] = []
    for (const b of [...boxes].sort((a, b) => b.score - a.score)) if (kept.every(k => overlap(k, b) < limit)) kept.push(b)
    return kept
}

type Output = ArrayLike<number>

/** Output of YuNet for one size of its grid: `cls` and `obj` are the score, `box` is relative to the cell */
export const readFaces = (cls: Output, obj: Output, box: Output, columns: number, stride: number): Box[] => {
    const res: Box[] = []
    for (let i = 0; i < cls.length; i++) {
        const score = Math.sqrt(Math.max(0, cls[i]) * Math.max(0, obj[i]))
        if (score < FACE) continue
        res.push({ x: (i % columns + box[4 * i]) * stride, y: (Math.floor(i / columns) + box[4 * i + 1]) * stride, w: Math.exp(box[4 * i + 2]) * stride, h: Math.exp(box[4 * i + 3]) * stride, score })
    }
    return res
}

/** Output of YOLOX for a square with `size` pixels, only people. The result is in pixels of the picture, where the square begins at `left` and is `scale` times larger */
export const readPeople = (out: Output, size: number, left: number, scale: number): Box[] => {
    const res: Box[] = [], values = 85
    let at = 0
    for (const stride of [8, 16, 32]) {
        const n = size / stride
        for (let i = 0; i < n * n; i++, at += values) {
            const score = out[at + 4] * out[at + 5]
            if (score < WEAK_PERSON) continue
            res.push({ x: (i % n + out[at]) * stride * scale + left, y: (Math.floor(i / n) + out[at + 1]) * stride * scale, w: Math.exp(out[at + 2]) * stride * scale, h: Math.exp(out[at + 3]) * stride * scale, score })
        }
    }
    return res
}

/** Left edges of the squares that cover the width of the picture, with an overlap */
export const tilesOf = (width: number): number[] => {
    const n = width <= TILE ? 1 : Math.ceil((width - TILE) / (TILE * 0.5)) + 1
    return Array.from({ length: n }, (_, i) => n === 1 ? 0 : Math.round(i * (width - TILE) / (n - 1)))
}

/** the head is in the upper part of a person, and much smaller */
const isOn = (f: Box, p: Box) => Math.abs(f.x - p.x) < 0.65 * p.w && f.y > p.y - 0.65 * p.h && f.y < p.y - 0.1 * p.h && f.w < 0.45 * p.h

/** one of a group: a face next to somebody, with a size that fits. Alone it is often a wheel or a sign */
const isNear = (f: Box, p: Box) => Math.abs(f.x - p.x) < 1.2 * p.h && Math.abs(f.y - (p.y - 0.4 * p.h)) < 0.4 * p.h && f.h > 0.06 * p.h && f.h < 0.25 * p.h
/** the person that belongs to a face */
const personOf = (f: Box): Box => { const h = f.h * 8; return { x: f.x, y: f.y + 0.42 * h, w: 0.4 * h, h, score: f.score } }

/** Every face belongs to one person only: where people overlap, one of them would stay without a cover otherwise */
const ownFaces = (faces: Box[], people: Box[]): Map<Box, Box> => {
    const res = new Map<Box, Box>(), taken = new Set<Box>()
    const away = (f: Box, p: Box) => Math.hypot(f.x - p.x, f.y - (p.y - 0.42 * p.h)) / p.h - 0.2 * f.score
    const pairs = people.flatMap(person => faces.filter(f => isOn(f, person)).map(face => ({ person, face, away: away(face, person) }))).sort((a, b) => a.away - b.away)
    for (const { person, face } of pairs) if (!res.has(person) && !taken.has(face)) { res.set(person, face); taken.add(face) }
    return res
}

/** score of a person: usually, or at its best. Less is a sign or a hedge */
const LIKELY_PERSON = 0.4, CLEAR_PERSON = 0.6

/** The second look: a face stays one if it is enlarged, a sign, a lamp or a wheel does not. It is searched in these sizes (pixels), the score in the middle counts */
export const LOOK = 320, LOOK_SIZES = [32, 60, 110]
const LOOK_SCORE = 0.6
export const isFace = (scores: number[]) => [...scores].sort((a, b) => a - b)[scores.length >> 1] >= LOOK_SCORE

interface Seen { at: number, person: Box, face?: Box }
/** `sure`: the face has passed the second look */
interface Track { seen: Seen[], sure?: boolean }

const predict = (t: Track, at: number): Box => {
    const b = t.seen.at(-1)!, a = t.seen.at(-2)
    if (!a || b.at - a.at > 0.5) return b.person
    // not longer than the last known movement is worth
    const f = Math.min(at - b.at, 0.4) / (b.at - a.at), size = Math.min(1.6, Math.max(0.6, 1 + (b.person.h / a.person.h - 1) * f))
    return { ...b.person, x: b.person.x + (b.person.x - a.person.x) * f, y: b.person.y + (b.person.y - a.person.y) * f, w: b.person.w * size, h: b.person.h * size }
}

const isSomebody = ({ seen, sure }: Track) => {
    const people = seen.map(s => s.person.score).sort((a, b) => a - b)
    return !!sure && (people[people.length >> 1] >= LIKELY_PERSON || people.at(-1)! >= CLEAR_PERSON)
}

/** a person that has not been seen for this time (s) is a new one afterwards */
const LOST = 0.8
/** the cover stays for this time (s) before and after a person is seen */
const LINGER = 0.3

/** the head of somebody in one picture, in pixels. `seen`: with a face, not only where it has to be */
interface Head { at: number, head: PathPoint, person: Box, seen: boolean }
interface Piece { heads: Head[], known: boolean }

/** seconds without the person, and a head that moves that much (parts of its size) meanwhile, until it is somebody else */
const SAME_GAP = 0.8, SAME_PLACE = 1.2, SAME_FACE = 0.4
/** the part of the smaller box that lies within the other one */
const SAME_BOX = 0.7
const within = (a: Box, b: Box) => { const o = overlap(a, b), sum = a.w * a.h + b.w * b.h; return o * sum / (1 + o) / Math.min(a.w * a.h, b.w * b.h) }

/**
 * For somebody with a bike there are often two boxes, one with and one without it, and the face belongs to one or the other. So both are the same if they
 * usually lie on each other, with the head in the same place. Two faces in one picture are two people,
 * unless the same one was found twice. `a` begins earlier.
 */
const isSame = ({ heads: a }: Piece, { heads: b }: Piece) => {
    const close = (p: PathPoint, q: PathPoint, limit = SAME_PLACE) => Math.hypot(p[1] - q[1], p[2] - q[2]) < limit * Math.max(p[3], q[3])
    const end = a.at(-1)!, next = b[0]
    if (next.at > end.at) return next.at - end.at < SAME_GAP && close(end.head, next.head) && Math.abs(Math.log(end.person.h / next.person.h)) < 0.8
    const here = new Map(a.map(h => [h.at, h])), both = b.flatMap(h => { const o = here.get(h.at); return o ? [[h, o]] : [] })
    if (both.some(([p, q]) => p.seen && q.seen && !close(p.head, q.head, SAME_FACE))) return false
    const path = a.map(h => h.head), during = b.filter(h => h.at <= end.at), near = during.filter(h => { const o = headAt({ path }, h.at)!; return close(h.head, [h.at, o.x, o.y, o.size]) })
    return 2 * near.length >= during.length && 2 * both.filter(([p, q]) => within(p.person, q.person) > SAME_BOX).length >= both.length
}

/** Follows the people of a recording. Pictures have to come in the order of time. */
export class HeadFinder {
    private active: Track[] = []
    private readonly done: Track[] = []

    constructor(private readonly width: number, private readonly height = SEARCH_HEIGHT) { }

    /** somebody is being followed, or was seen a moment ago */
    get busy() { return this.active.length > 0 }

    /** Squares in which a search for people is worth its time: those with a face, or with somebody who is being followed */
    tiles(at: number, faces: Box[]): number[] {
        const all = tilesOf(this.width), wanted = new Set<number>()
        const near = (x: number) => all.reduce((best, left) => Math.abs(left + TILE / 2 - x) < Math.abs(best + TILE / 2 - x) ? left : best, all[0])
        for (const f of faces) wanted.add(near(f.x))
        for (const t of this.active) wanted.add(near(Math.min(this.width, Math.max(0, predict(t, at).x))))
        return [...wanted]
    }

    /** The result needs the second look: `confirm` has to be called for those that are faces */
    add(at: number, faces: Box[], people: Box[]): { face: Box, confirm(): void }[] {
        const free = withoutDoubles(people).filter(p => p.score >= PERSON || faces.some(f => f.score >= SURE_FACE && isOn(f, p)) || this.active.some(t => overlap(predict(t, at), p) > 0.3))
        const owned = ownFaces(faces, free), known = new Set(owned.values())
        // where people hide each other, there are more faces than people
        for (const f of faces) if (f.score >= SURE_FACE && !known.has(f) && people.some(p => p.score >= PERSON && isNear(f, p))) {
            const person = personOf(f)
            owned.set(person, f)
            free.push(person)
        }
        const pairs = this.active.flatMap(track => {
            const p = predict(track, at)
            return free.map(person => ({ track, person, distance: Math.hypot(person.x - p.x, person.y - p.y) / Math.max(p.h, person.h) + Math.abs(Math.log(person.h / p.h)) * 0.5 }))
        }).filter(p => p.distance < 0.7).sort((a, b) => a.distance - b.distance)
        const taken = new Set<Track | Box>()
        for (const { track, person } of pairs) {
            if (taken.has(track) || taken.has(person)) continue
            taken.add(track).add(person)
            track.seen.push({ at, person, face: owned.get(person) })
        }
        for (const person of free) if (!taken.has(person) && person.score >= WEAK_PERSON) this.active.push({ seen: [{ at, person, face: owned.get(person) }] })
        const lost = (t: Track) => at - t.seen.at(-1)!.at > LOST
        this.done.push(...this.active.filter(lost))
        this.active = this.active.filter(t => !lost(t))
        return this.active.flatMap(t => { const { at: last, face } = t.seen.at(-1)!; return face && last === at && !t.sure ? [{ face, confirm: () => { t.sure = true } }] : [] })
    }

    /** `from`, `to`: what was searched, seconds in the file */
    finish(from: number, to: number): HeadTrack[] {
        this.done.push(...this.active)
        this.active = []
        return this.join(this.done.splice(0).map(t => ({ heads: this.headsOf(t), known: isSomebody(t) }))).map(path => this.cover(path, from, to))
    }

    /** Close to the camera the box of a person jumps, and the rest looks like somebody else: pieces that show the same head become one */
    private join(pieces: Piece[]): PathPoint[][] {
        const all = [...pieces].sort((a, b) => a.heads[0].at - b.heads[0].at)
        for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length;) {
            const a = all[i], b = all[k]
            if (!isSame(a, b)) { k++; continue }
            const heads = new Map(a.heads.map(h => [h.at, h]))
            for (const h of b.heads) if (h.seen || !heads.has(h.at)) heads.set(h.at, h)
            all[i] = { heads: [...heads.values()].sort((a, b) => a.at - b.at), known: a.known || b.known }
            all.splice(k, 1)
            // it has changed: others can belong to it as well now
            k = i + 1
        }
        return all.filter(p => p.known).map(p => p.heads.map(h => h.head))
    }

    private headsOf({ seen }: Track): Head[] {
        const heads = (place: (s: Seen) => PathPoint) => seen.map(s => ({ at: s.at, head: place(s), person: s.person, seen: !!s.face }))
        const middle = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1], hits = seen.filter(s => s.face)
        if (!hits.length) return heads(({ at, person: p }) => [at, p.x, p.y - 0.4 * p.h, 0.25 * p.h])
        // where the head of this person is, in parts of the height of the person
        const dx = middle(hits.map(s => (s.face!.x - s.person.x) / s.person.h)), dy = middle(hits.map(s => (s.face!.y - (s.person.y - s.person.h / 2)) / s.person.h))
        const size = Math.min(0.3, Math.max(0.12, middle(hits.map(s => Math.max(s.face!.w * 1.25, s.face!.h) / s.person.h))))
        return heads(({ at, person: p, face: f }) => {
            const usual = { x: p.x + dx * p.h, y: p.y - p.h / 2 + dy * p.h, d: size * p.h }
            // helmet and hair belong to it
            return f ? [at, f.x, f.y - 0.08 * f.h, Math.max(f.w * 1.25, f.h) * 1.5] : [at, usual.x, usual.y, usual.d * 1.6]
        })
    }

    private cover(seen: PathPoint[], from: number, to: number): HeadTrack {
        const path = [...seen]
        const beyond = (a: typeof path[0], b: typeof path[0], at: number): typeof path[0] => {
            const f = b[0] === a[0] ? 0 : (at - b[0]) / (b[0] - a[0])
            return [at, b[1] + (b[1] - a[1]) * f, b[2] + (b[2] - a[2]) * f, b[3] * 1.15]
        }
        const start = Math.max(from, path[0][0] - LINGER), end = Math.min(to, path.at(-1)![0] + LINGER)
        const first = path[0], last = path.at(-1)!
        if (start < first[0]) path.unshift(beyond(path[1] ?? first, first, start))
        if (end > last[0]) path.push(beyond(path.at(-2) ?? last, last, end))
        const r = (v: number, digits = 4) => Number(v.toFixed(digits))
        return { path: path.map(([at, x, y, d]) => [r(at, 3), r(x / this.width), r(y / this.height), r(d / this.height)]) }
    }
}

/** the head at this time, undefined: it is not there */
export const headAt = ({ path }: HeadTrack, at: number): { x: number, y: number, size: number } | undefined => {
    if (at < path[0][0] || at > path.at(-1)![0]) return undefined
    let lo = 0, hi = path.length - 1
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (path[mid][0] <= at) lo = mid; else hi = mid }
    const a = path[lo], b = path[hi], f = b[0] === a[0] ? 0 : (at - a[0]) / (b[0] - a[0]), mix = (i: 1 | 2 | 3) => a[i] + (b[i] - a[i]) * f
    return { x: mix(1), y: mix(2), size: mix(3) }
}

/** the part of it between two times, with a point at each edge */
export const clipTrack = ({ path: p }: HeadTrack, from: number, to: number): HeadTrack[] => {
    const inside = p.filter(([at]) => at >= from && at <= to), before = p.findLast(([at]) => at < from), after = p.find(([at]) => at > to)
    if (!inside.length && !(before && after)) return []
    const at = (a: typeof p[0], b: typeof p[0], t: number): typeof p[0] => {
        const f = (t - a[0]) / (b[0] - a[0]), mix = (i: 1 | 2 | 3) => Number((a[i] + (b[i] - a[i]) * f).toFixed(4))
        return [Number(t.toFixed(3)), mix(1), mix(2), mix(3)]
    }
    const res = [...before ? [at(before, inside[0] ?? after!, from)] : [], ...inside, ...after ? [at(inside.at(-1) ?? before!, after, to)] : []]
    return res.length > 1 ? [{ path: res }] : []
}
