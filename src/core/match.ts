import { LocalPlane } from './geo'
import type { Position, RoadChoice, RoadMatch } from './types'
import type { Road } from './roads'

/** a point of the ride, once per second */
export interface RidePoint { t: number, lat: number, lng: number }
export interface MatchRequest {
    /** without interruption, a gap of the GPS starts a new list */
    rides: RidePoint[][]
    /** the user knows the road at these times */
    choices: RoadChoice[]
}
export type MatchResult = Pick<RoadMatch, 'parts' | 'uncertain' | 'missing'> & {
    /** choices without a road, or with one that cannot be reached from the rest of the ride */
    lost: { id: string, reason: 'none' | 'separate' }[]
}

/** metres: distance between two places of the ride that are compared with the roads */
const STEP = 25
/** metres: a road that is further away is not a candidate, a road that was chosen by the user has to be close to the click */
export const REACH = 45
const CHOICE_REACH = 25
const MAX_CANDIDATES = 12
/** metres: expected distance to the road, and difference of the lengths of two steps */
const GPS_ERROR = 10, LENGTH_ERROR = 3
/** a second way is worth a question if it is not much less likely, and at least this far away (metres) */
const DOUBT = 6, OTHER_ROAD = 6
/** metres: shorter differences are only another way around a corner */
const MIN_OTHER = 60
/** metres: shorter ones are not useful */
const MIN_PART = 100
/** metres: going back and forth within this distance is an error of the GPS and not a turn */
const JITTER = 25

type XY = [x: number, y: number]
interface Edge { a: number, b: number, length: number, penalty: number }
interface Candidate { edge: number, u: number, off: number, cost: number }

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
const project = (p: XY, a: XY, b: XY) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
    const u = l2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0
    const at: XY = [a[0] + dx * u, a[1] + dy * u]
    return { u, at, off: distance(p, at) }
}

/** cells of a grid, to look only at what is close */
class Grid {
    private readonly cells = new Map<string, number[]>()
    constructor(private readonly size: number) {}
    add(n: number, a: XY, b: XY) { this.each(a, b, 0, key => { const c = this.cells.get(key); if (c) c.push(n); else this.cells.set(key, [n]) }) }
    near(a: XY, b: XY, margin: number) { const res = new Set<number>(); this.each(a, b, margin, key => this.cells.get(key)?.forEach(n => res.add(n))); return res }
    private each(a: XY, b: XY, margin: number, fn: (key: string) => void) {
        const cell = (v: number) => Math.floor(v / this.size)
        for (let i = cell(Math.min(a[0], b[0]) - margin); i <= cell(Math.max(a[0], b[0]) + margin); i++)
            for (let k = cell(Math.min(a[1], b[1]) - margin); k <= cell(Math.max(a[1], b[1]) + margin); k++) fn(`${i},${k}`)
    }
}

/** Roads that can be followed from one to the next */
class Network {
    readonly nodes: XY[] = []
    readonly edges: Edge[] = []
    private readonly links: { to: number, length: number }[][] = []
    private readonly grid = new Grid(50)

    constructor(roads: { line: XY[], penalty: number }[]) {
        const places = new Grid(2), known = new Map<string, Edge>()
        const node = (p: XY) => {
            for (const n of places.near(p, p, 1)) if (distance(this.nodes[n], p) < 0.9) return n
            places.add(this.nodes.length, p, p)
            return this.nodes.push(p) - 1
        }
        for (const { line, penalty } of roads) {
            const ids = line.map(node)
            for (let i = 1; i < ids.length; i++) {
                const a = Math.min(ids[i - 1], ids[i]), b = Math.max(ids[i - 1], ids[i]), key = `${a}-${b}`, old = known.get(key)
                if (a !== b && (!old || old.penalty > penalty)) known.set(key, { a, b, length: 0, penalty })
            }
        }
        // the end of a road may lie on another one, between two of its points
        const nodeGrid = new Grid(50)
        this.nodes.forEach((p, n) => nodeGrid.add(n, p, p))
        for (const e of known.values()) {
            const a = this.nodes[e.a], b = this.nodes[e.b]
            const between = [...nodeGrid.near(a, b, 1)].filter(n => n !== e.a && n !== e.b).map(n => ({ n, ...project(this.nodes[n], a, b) })).filter(x => x.off < 0.8 && x.u > 0 && x.u < 1).sort((x, y) => x.u - y.u)
            const ids = [e.a, ...between.map(x => x.n), e.b]
            for (let i = 1; i < ids.length; i++) this.addEdge(ids[i - 1], ids[i], e.penalty)
        }
    }
    private addEdge(a: number, b: number, penalty: number) {
        const length = distance(this.nodes[a], this.nodes[b]), n = this.edges.push({ a, b, length, penalty }) - 1
        this.link(a, b, length)
        this.link(b, a, length)
        this.grid.add(n, this.nodes[a], this.nodes[b])
    }
    private link(from: number, to: number, length: number) {
        this.links[from] ??= []
        this.links[from].push({ to, length })
    }
    at({ edge, u }: Candidate): XY {
        const a = this.nodes[this.edges[edge].a], b = this.nodes[this.edges[edge].b]
        return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
    }
    candidates(p: XY, reach: number): Candidate[] {
        return [...this.grid.near(p, p, reach)].map(edge => {
            const e = this.edges[edge], { u, off } = project(p, this.nodes[e.a], this.nodes[e.b])
            return { edge, u, off, cost: (off / GPS_ERROR) ** 2 / 2 + e.penalty }
        }).filter(c => c.off < reach).sort((a, b) => a.cost - b.cost).slice(0, MAX_CANDIDATES)
    }
    /** shortest ways from a place to all nodes that are not further away than `max` */
    ways(from: Candidate, max: number) {
        const e = this.edges[from.edge], dist = new Map<number, number>(), previous = new Map<number, number>(), open = new Map<number, number>()
        const reach = (n: number, d: number, before?: number) => {
            if (d > max || d >= (dist.get(n) ?? Infinity)) return
            dist.set(n, d); open.set(n, d)
            if (before === undefined) previous.delete(n)
            else previous.set(n, before)
        }
        reach(e.a, from.u * e.length); reach(e.b, (1 - from.u) * e.length)
        while (open.size) {
            // there are only a few nodes within some 100 m
            let n = -1, d = Infinity
            for (const [k, v] of open) if (v < d) { n = k; d = v }
            open.delete(n)
            for (const l of this.links[n] ?? []) reach(l.to, d + l.length, n)
        }
        return { dist, previous }
    }
    /** metres from one place to the other, and the last node before it */
    way(from: Candidate, to: Candidate, ways: ReturnType<Network['ways']>) {
        const e = this.edges[to.edge]
        let best = from.edge === to.edge ? { length: Math.abs(from.u - to.u) * e.length, node: undefined as number | undefined } : { length: Infinity, node: undefined }
        for (const [node, rest] of [[e.a, to.u * e.length], [e.b, (1 - to.u) * e.length]]) {
            const length = (ways.dist.get(node) ?? Infinity) + rest
            if (length < best.length) best = { length, node }
        }
        return best
    }
}

interface Sample { t: number, p: XY, d: number, candidates: Candidate[] }
interface Vertex { p: XY, t?: number }
/** another way between the samples `from` and `to` */
interface OtherWay { from: number, to: number, at: number, candidate: Candidate, path: number[] }

/** the sequence of candidates that explains the ride best, and other ones that are almost as good */
const solve = (net: Network, samples: Sample[]) => {
    const n = samples.length, allowed = (i: number) => (samples[i].d - samples[i - 1].d) * 2 + 60
    const forward = samples.map(s => s.candidates.map(c => c.cost)), from: number[][] = [[]]
    const steps: number[][][] = [[]]
    for (let i = 1; i < n; i++) {
        const before = samples[i - 1], here = samples[i], ridden = here.d - before.d
        steps[i] = before.candidates.map(a => { const ways = net.ways(a, allowed(i)); return here.candidates.map(b => Math.abs(net.way(a, b, ways).length - ridden) / LENGTH_ERROR) })
        from[i] = here.candidates.map((c, b) => {
            let best = 0
            before.candidates.forEach((_, a) => { if (forward[i - 1][a] + steps[i][a][b] < forward[i - 1][best] + steps[i][best][b]) best = a })
            forward[i][b] = forward[i - 1][best] + steps[i][best][b] + c.cost
            return best
        })
        // not connected: the ride goes on somewhere else
        if (!forward[i].some(Number.isFinite)) return { end: i, path: undefined, others: [] }
    }
    const backward = samples.map(s => s.candidates.map(() => 0)), to: number[][] = []
    for (let i = n - 2; i >= 0; i--) {
        const next = samples[i + 1].candidates
        to[i] = samples[i].candidates.map((_, a) => {
            const costs = next.map((c, b) => steps[i + 1][a][b] + c.cost + backward[i + 1][b])
            backward[i][a] = Math.min(...costs)
            return costs.indexOf(backward[i][a])
        })
    }
    const total = (i: number, k: number) => forward[i][k] + backward[i][k]
    const through = (i: number, k: number) => {
        const path: number[] = []
        path[i] = k
        for (let j = i; j > 0; j--) path[j - 1] = from[j][path[j]]
        for (let j = i; j < n - 1; j++) path[j + 1] = to[j][path[j]]
        return path
    }
    const last = forward[n - 1], path = through(n - 1, last.indexOf(Math.min(...last))), least = Math.min(...last)

    const place = (i: number, k: number) => net.at(samples[i].candidates[k])
    /** another road, not only another place on the same one */
    const differs = (i: number, k: number) => {
        const p = place(i, k)
        for (let j = Math.max(1, i - 2); j <= Math.min(n - 1, i + 2); j++) if (project(p, place(j - 1, path[j - 1]), place(j, path[j])).off < OTHER_ROAD) return false
        return true
    }
    const others: OtherWay[] = [], done = new Uint8Array(n)
    const doubts = samples.flatMap((s, i) => s.candidates.map((_, k) => ({ i, k, more: total(i, k) - least }))).filter(x => x.more < DOUBT && differs(x.i, x.k)).sort((a, b) => a.more - b.more)
    for (const { i, k } of doubts) {
        if (done[i]) continue
        const other = through(i, k)
        let a = i, b = i
        while (a > 0 && other[a - 1] !== path[a - 1]) a--
        while (b < n - 1 && other[b + 1] !== path[b + 1]) b++
        done.fill(1, a, b + 1)
        others.push({ from: a, to: b, at: i, candidate: samples[i].candidates[k], path: other })
    }
    return { end: n, path, others }
}

/** the road between the candidates; every sample is one of the points */
const follow = (net: Network, samples: Sample[], path: number[]): Vertex[] => {
    const res: Vertex[] = []
    samples.forEach((s, i) => {
        const c = s.candidates[path[i]]
        if (i) {
            const before = samples[i - 1].candidates[path[i - 1]], ways = net.ways(before, (s.d - samples[i - 1].d) * 2 + 60), nodes: XY[] = []
            for (let node = net.way(before, c, ways).node; node !== undefined; node = ways.previous.get(node)) nodes.unshift(net.nodes[node])
            res.push(...nodes.map(p => ({ p })))
        }
        res.push({ p: net.at(c), t: s.t })
    })
    return res
}

const turnsBack = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < -0.9 * distance(a, b) * distance(b, c)

/** the vertex at which the ride is at the last place of `here` again, if that is soon */
const returnsTo = (line: Vertex[], from: number, here: XY): number | undefined => {
    let gone = 0, p = here
    for (let k = from; k < line.length && gone < 2 * JITTER; k++) {
        const hit = k > from && project(here, p, line[k].p)
        if (hit && hit.off < 0.5) return k
        gone += distance(p, line[k].p); p = line[k].p
    }
    return undefined
}

/** Removes short ways back: the samples do not lie exactly one behind the other. A real turn goes back further. */
const removeJitter = (line: Vertex[]): Vertex[] => {
    const res: Vertex[] = []
    let i = 0
    while (i < line.length) {
        const v = line[i], here = res.at(-1)
        if (here && distance(here.p, v.p) < 0.05) {
            here.t ??= v.t
            i++
            continue
        }
        const before = here && res.findLast(r => distance(r.p, here.p) >= 0.05)
        const again = before && turnsBack(before.p, here.p, v.p) ? returnsTo(line, i, here.p) : undefined
        if (again === undefined) {
            res.push({ ...v })
            i++
        }
        else i = again
    }
    return res
}

/** Collects the result while the rides are matched one after the other */
class Matcher {
    readonly res: MatchResult = { parts: [], uncertain: [], missing: 0, lost: [] }
    private readonly plane: LocalPlane
    private readonly net: Network

    constructor(start: RidePoint, private readonly choices: RoadChoice[], roads: Road[]) {
        this.plane = new LocalPlane(start.lat, start.lng)
        this.net = new Network(roads.map(r => ({ penalty: r.penalty, line: r.line.map(p => this.xy(...p)) })))
    }

    private xy(lat: number, lng: number): XY { return [this.plane.x(lng), this.plane.y(lat)] }
    private position(p: XY): Position { return [Number(this.plane.lat(p[1]).toFixed(7)), Number(this.plane.lng(p[0]).toFixed(7))] }

    addRide(ride: RidePoint[]) {
        const wanted = this.choices.filter(c => ride.length && c.t >= ride[0].t && c.t <= ride.at(-1)!.t)
        let samples: Sample[] = [], d = 0, last = -Infinity, previous: XY | undefined
        for (const [i, r] of ride.entries()) {
            const p = this.xy(r.lat, r.lng)
            if (previous) d += distance(previous, p)
            previous = p
            const choice = wanted.find(c => Math.round(c.t - r.t) === 0)
            if (!choice && i < ride.length - 1 && d - last < STEP) continue
            last = d
            const candidates = this.candidates(p, choice)
            if (!candidates.length) continue
            if (samples.length && d - samples.at(-1)!.d > 6 * STEP) { this.finish(samples); samples = [] }
            samples.push({ t: r.t, p, d, candidates })
        }
        this.finish(samples)
    }

    private candidates(p: XY, choice: RoadChoice | undefined): Candidate[] {
        if (!choice) return this.net.candidates(p, REACH)
        const res = this.net.candidates(this.xy(choice.lat, choice.lng), CHOICE_REACH).slice(0, 1)
        if (!res.length) this.res.lost.push({ id: choice.id, reason: 'none' })
        return res
    }

    /** finds the roads of these samples, in several parts if they are not connected */
    private finish(samples: Sample[]) {
        while (samples.length > 1) {
            const { end, path, others } = solve(this.net, samples)
            if (path) {
                this.addPart(samples, path, others)
                return
            }
            this.finish(samples.splice(0, end))
        }
    }

    private addPart(samples: Sample[], path: number[], others: OtherWay[]) {
        const line = removeJitter(follow(this.net, samples, path)), at: [number, number][] = []
        let length = 0
        for (const [i, v] of line.entries()) {
            if (i) length += distance(line[i - 1].p, v.p)
            if (v.t !== undefined) at.push([v.t, Math.round(length * 100) / 100])
        }
        if (length < MIN_PART) return
        this.res.parts.push({ line: line.map(v => this.position(v.p)), at })
        for (const o of others) this.addOther(samples, path, o)
    }

    /** asks for the other way, if it is one that somebody could have ridden */
    private addOther(samples: Sample[], path: number[], o: OtherWay) {
        const from = Math.max(0, o.from - 1), to = Math.min(samples.length, o.to + 2), t0 = samples[from].t, t1 = samples[to - 1].t
        if (this.choices.some(c => c.t >= t0 && c.t <= t1)) return
        const { net } = this, place = net.at(o.candidate), part = samples.slice(from, to), other = removeJitter(follow(net, part, o.path.slice(from, to))).map(v => v.p)
        const here = follow(net, part, path.slice(from, to)).map(v => v.p), away = (p: XY) => Math.min(...here.slice(1).map((q, i) => project(p, here[i], q).off))
        const apart = other.slice(1).reduce((sum, p, i) => sum + (away([(p[0] + other[i][0]) / 2, (p[1] + other[i][1]) / 2]) > OTHER_ROAD ? distance(p, other[i]) : 0), 0)
        // into a side road and back again is not a way that somebody rides
        if (apart < MIN_OTHER || away(place) < OTHER_ROAD || other.some((p, i) => i > 1 && turnsBack(other[i - 2], other[i - 1], p))) return
        this.res.uncertain.push({ t0, t1, t: samples[o.at].t, other: this.position(place), away: Math.round(away(place)), line: other.map(p => this.position(p)) })
    }

    /** metres of the ride that are not on a road */
    missing(rides: RidePoint[][]): number {
        const onRoad = (t: number) => this.res.parts.some(({ at }) => t > at[0][0] && t <= at.at(-1)![0])
        const lengths = rides.flatMap(ride => ride.slice(1).map((r, i) => onRoad(r.t) ? 0 : distance(this.xy(ride[i].lat, ride[i].lng), this.xy(r.lat, r.lng))))
        return Math.round(lengths.reduce((sum, l) => sum + l, 0))
    }
}

/** Finds the roads that have been ridden */
export const matchRoads = ({ rides, choices }: MatchRequest, roads: Road[]): MatchResult => {
    const start = rides.find(r => r.length)?.[0]
    if (!start) return { parts: [], uncertain: [], missing: 0, lost: [] }
    const matcher = new Matcher(start, choices, roads), { res } = matcher
    for (const ride of rides) matcher.addRide(ride)
    res.parts.sort((a, b) => a.at[0][0] - b.at[0][0])
    res.uncertain.sort((a, b) => a.t0 - b.t0)
    const isOnRoad = (c: RoadChoice) => res.parts.some(p => p.at.some(([t]) => Math.round(t - c.t) === 0))
    for (const c of choices) if (!res.lost.some(l => l.id === c.id) && !isOnRoad(c)) res.lost.push({ id: c.id, reason: 'separate' })
    res.missing = matcher.missing(rides)
    return res
}
