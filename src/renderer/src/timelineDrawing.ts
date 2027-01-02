// What the timeline shows: every row is drawn by a function of its own
import type { Issue } from '../../core/issues'
import type { Find } from '../../core/privacy'
import { gradientAt, type RideTrack } from '../../core/track'
import type { Candidate, Correction, Cut, Interval, TrackPoint } from '../../core/types'
import { COLORS as C, gradientColor } from './gradient'
import { t } from './i18n'
import { drawIcon } from './Icon'
import { sinceZero, timeZero } from './store'

export const RULER = 20, CANDIDATES = 22, CLIPS = 17, STOPS = 22
const GAP = 4
export const CLIP_Y = RULER + CANDIDATES + GAP, STOP_Y = CLIP_Y + CLIPS + GAP, TOP = STOP_Y + STOPS + GAP
export const ISSUE_R = 11
/** stops stay large enough to be clicked when zoomed out */
const CHIP = 18

/** a place that is blurred. `lane`, `half`: two at the same time share the height */
export interface FindBar extends Interval { id: string, find: Find, time: number, lane: number, half: boolean }
/** an info text, `a` and `w`: where it is drawn, `open`: it needs the user */
export interface TextBar { id: string, a: number, w: number, open: boolean }
/** of the part that is visible: km/h and metres */
export interface Limits { max: number, low: number, high: number }

/** where something is in the timeline */
export class Geometry {
    readonly speedH: number
    readonly eleY: number
    readonly eleH: number
    constructor(readonly view: Interval, readonly w: number, readonly h: number) {
        this.speedH = h < 200 ? 40 : 58
        this.eleY = TOP + this.speedH + 6
        this.eleH = h - this.eleY - 2
    }
    /** seconds */
    get length() { return this.view.t1 - this.view.t0 }
    x(time: number) { return (time - this.view.t0) / this.length * this.w }
    timeAt(px: number) { return this.view.t0 + px / this.w * this.length }
    chip(c: Cut) {
        const a = this.x(c.t0), b = this.x(c.t1), missing = Math.max(0, CHIP - (b - a)) / 2
        return { a: a - missing, b: b + missing }
    }
    /** wide enough to be seen and clicked */
    findBar(f: FindBar) {
        const a = this.x(f.t0), w = Math.max(4, this.x(f.t1) - a), h = f.half ? CLIPS / 2 - 0.5 : CLIPS
        return { a, w, y: CLIP_Y + (f.half ? f.lane * (h + 1) : 0), h }
    }
}

/** everything that is drawn */
export interface Scene {
    track?: RideTrack
    /** of the recording, before it was cleaned */
    points: TrackPoint[]
    /** the whole ride */
    range: Interval
    limits?: Limits
    time: number
    /** the open video */
    active?: Candidate
    /** all videos, or only the open one */
    videos: Candidate[]
    /** id of the one with a frame */
    marked?: string
    overview: boolean
    /** start of a video that has no end yet */
    started?: number
    texts: TextBar[]
    textId?: string
    /** recordings, or what is blurred */
    clips: (Interval & { name: string })[]
    references: number[]
    unsearched: Interval[]
    finds: FindBar[]
    /** otherwise the finds stay visible in the video */
    blur: boolean
    cuts: Cut[]
    selectedId?: string
    corrections: Correction[]
    selection?: Interval
    /** a new cut, from the first place to the mouse */
    newCut?: { from: number, to: number }
    /** `x`: where the mark is drawn */
    issues: { issue: Issue, x: number }[]
    issueId?: string
}

/** the shapes that are used in several rows */
class Painter extends Geometry {
    constructor(readonly g: CanvasRenderingContext2D, { view, w, h }: Geometry) { super(view, w, h) }

    /** the visible part, with a margin in pixels. undefined: nothing of it is visible */
    private clip(i: Interval, margin: number) {
        const a = Math.max(-margin, this.x(i.t0)), b = Math.min(this.w + margin, this.x(i.t1))
        return b < 0 || a > this.w ? undefined : { a, w: b - a }
    }
    box(i: Interval, y: number, h: number, color: string) {
        const place = this.clip(i, 2)
        if (!place) return undefined
        this.g.fillStyle = color
        this.g.fillRect(place.a, y, Math.max(1, place.w), h)
        return place
    }
    bar(i: Interval, y: number, h: number, color: string) {
        const { g } = this, place = this.clip(i, 6)
        if (!place) return undefined
        g.beginPath(); g.roundRect(place.a, y, Math.max(1, place.w), h, 4)
        g.fillStyle = color; g.fill()
        this.outline(C.panel, 1)
        return place
    }
    hatch(i: Interval, y: number, h: number) {
        const { g } = this, place = this.clip(i, h)
        if (!place) return
        const { a, w } = place
        g.save(); g.beginPath(); g.rect(a, y, w, h); g.clip()
        g.globalAlpha = 0.22; g.fillStyle = C.cut; g.fillRect(a, y, w, h)
        g.globalAlpha = 0.6; g.strokeStyle = C.cut; g.lineWidth = 1.5; g.beginPath()
        for (let px = Math.floor((a - h) / 9) * 9; px < a + w; px += 9) { g.moveTo(px, y + h); g.lineTo(px + h, y) }
        g.stroke(); g.restore()
    }
    label(text: string, a: number, w: number, y: number, color = C.position) {
        if (w < 24) return
        const { g } = this
        g.save(); g.beginPath(); g.rect(a, y - 10, w - 4, 20); g.clip()
        g.fillStyle = color; g.fillText(text, Math.max(a, 0) + 8, y); g.restore()
    }
    /** of the current path */
    outline(color: string, width: number) { this.g.strokeStyle = color; this.g.lineWidth = width; this.g.stroke() }
    dashed(color: string, width: number, dash: number[], rect: [number, number, number, number]) {
        const { g } = this
        g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash); g.strokeRect(...rect); g.setLineDash([])
    }
    /** where it is drawn. undefined: nothing of it is visible */
    visible(i: Interval) { return this.clip(i, 2) }
}

const markedLast = <T>(list: T[], isMarked: (item: T) => boolean) => list.toSorted((a, b) => Number(isMarked(a)) - Number(isMarked(b)))

const drawMark = (g: CanvasRenderingContext2D, state: Issue['state'], x: number, y: number, selected: boolean) => {
    g.beginPath()
    if (state === 'open') { g.moveTo(x, y - ISSUE_R); g.lineTo(x + ISSUE_R, y); g.lineTo(x, y + ISSUE_R); g.lineTo(x - ISSUE_R, y); g.closePath() }
    else g.arc(x, y, ISSUE_R - 3, 0, 2 * Math.PI)
    g.fillStyle = { open: C.accent, solved: C.good, kept: C.panel }[state]; g.fill()
    const edge = state === 'kept' ? C.cut : C.app
    g.strokeStyle = selected ? C.focus : edge; g.lineWidth = selected ? 2 : 1.5; g.stroke()
    if (state === 'solved') { drawIcon(g, 'check', x, y, 13, C.app); return }
    if (state === 'kept') { g.fillStyle = C.cut; g.fillRect(x - 4, y - 1, 8, 2); return }
    g.save(); g.fillStyle = C.onAccent; g.font = '800 13px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('!', x, y + 1); g.restore()
}

/** the current position: a line with a handle */
export const drawPosition = (g: CanvasRenderingContext2D, x: number, height: number) => {
    g.fillStyle = C.app; g.fillRect(x - 2.25, 14, 4.5, height - 14)
    g.fillStyle = C.position
    g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 6, 0); g.lineTo(x + 6, 8); g.lineTo(x, 14); g.lineTo(x - 6, 8); g.fill()
    g.fillRect(x - 0.75, 8, 1.5, height - 8)
}

const drawRuler = (p: Painter) => {
    const { g, view } = p, step = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600].find(s => s / p.length * p.w > 70) ?? 7200, zero = timeZero()
    for (let s = Math.ceil((view.t0 - zero) / step) * step; zero + s <= view.t1; s += step) {
        const px = p.x(zero + s)
        g.fillStyle = C.line; g.fillRect(px, 4, 1, p.h)
        g.fillStyle = C.muted; g.fillText(sinceZero(zero + s), px + 4, RULER / 2)
    }
}

const drawVideos = (p: Painter, { videos, active, marked }: Scene) => {
    // the marked one last: on top of those that overlap
    for (const c of markedLast(videos, c => c.id === marked)) {
        const b = p.bar(c, RULER, CANDIDATES, C.video)
        if (!b) continue
        // the name of the open one is directly above
        if (!active) p.label(c.name, b.a, b.w, RULER + CANDIDATES / 2)
        for (const part of c.parts) p.box(part, RULER + CANDIDATES - 4, 3, C.position)
        if (c.id === marked) { p.g.beginPath(); p.g.roundRect(b.a + 1, RULER + 1, Math.max(1, b.w - 2), CANDIDATES - 2, 4); p.outline(C.focus, 2) }
    }
}

const drawTexts = (p: Painter, { texts, textId }: Scene) => {
    const { g } = p, y = RULER + 2, h = CANDIDATES - 4
    for (const i of markedLast(texts, i => i.id === textId)) {
        if (i.a + i.w < 0 || i.a > p.w) continue
        g.beginPath(); g.roundRect(i.a, y, i.w, h, 4); g.fillStyle = i.id === textId ? C.focus : C.position; g.fill()
        g.fillStyle = C.app
        for (const [n, w] of [[0, 12], [1, 12], [2, 8]]) g.fillRect(i.a + 5, y + 4 + n * 4, w, 2)
        if (!i.open) continue
        const cx = i.a + i.w, cy = RULER + 3
        g.beginPath(); g.moveTo(cx, cy - 6); g.lineTo(cx + 6, cy); g.lineTo(cx, cy + 6); g.lineTo(cx - 6, cy); g.closePath()
        g.fillStyle = C.accent; g.fill(); p.outline(C.app, 1.5)
    }
}

/** the video that has no end yet */
const drawStarted = (p: Painter, { started, active, time }: Scene) => {
    if (started === undefined || active) return
    const b = p.box({ t0: started, t1: Math.max(started, time) }, RULER, CANDIDATES, C.app)
    if (!b) return
    p.dashed(C.focus, 2, [5, 4], [b.a + 1, RULER + 1, Math.max(1, b.w - 2), CANDIDATES - 2])
    p.label(t('Neues Video', 'New video'), b.a, b.w, RULER + CANDIDATES / 2)
}

const drawUnsearched = (p: Painter, { unsearched }: Scene) => {
    const { g } = p
    for (const i of unsearched) {
        const b = p.visible(i)
        if (!b) continue
        p.hatch(i, CLIP_Y, CLIPS)
        p.dashed(C.cut, 1, [4, 3], [b.a + 0.5, CLIP_Y + 0.5, Math.max(1, b.w - 1), CLIPS - 1])
        const text = t('nicht durchsucht', 'not searched'), w = g.measureText(text).width + 12
        if (b.w > w + 20) { g.fillStyle = C.panel; g.fillRect(Math.max(b.a, 0) + 6, CLIP_Y + 1, w, CLIPS - 2); p.label(text, b.a + 4, b.w, CLIP_Y + CLIPS / 2, C.muted) }
    }
}

const drawFind = (p: Painter, f: FindBar, selected: boolean, blur: boolean) => {
    const { g } = p, inset = blur ? 0 : 0.5, { a, w, y, h } = p.findBar(f)
    if (a + w < 0 || a > p.w) return
    g.beginPath(); g.roundRect(a + inset, y + inset, w - 2 * inset, h - 2 * inset, 2)
    g.fillStyle = blur ? C.speed : C.panel; g.fill()
    if (!blur) p.outline(C.cut, 1)
    if (selected) p.outline(C.focus, 2)
    if (f.find.kind === 'manual' && w > 14 && !f.half) drawIcon(g, 'pencil', a + w / 2, y + h / 2, 11, blur ? C.app : C.text)
}
const drawFinds = (p: Painter, { finds, selectedId, blur }: Scene) => {
    for (const f of markedLast(finds, f => f.id === selectedId)) drawFind(p, f, f.id === selectedId, blur)
}

const drawClips = (p: Painter, { clips, references }: Scene) => {
    for (const c of clips) {
        const b = p.bar({ t0: c.t0, t1: c.t1 - p.length / p.w }, CLIP_Y, CLIPS, C.recording)
        if (b) p.label(c.name, b.a, b.w, CLIP_Y + CLIPS / 2)
    }
    for (const at of references) drawIcon(p.g, 'map-pin', p.x(at), CLIP_Y + CLIPS / 2 - 1, 18, C.position)
}

interface Curve { values: Float64Array, factor: number, min: number, max: number, top: number, height: number }
const heightIn = ({ min, max, top, height }: Curve, v: number) => top + height - 2 - (Math.min(max, Math.max(min, v)) - min) / (max - min) * (height - 6)
/** `start`: time of the first value, there is one for each second */
const drawCurve = (p: Painter, curve: Curve, start: number, color: string, width: number) => {
    const { values, factor } = curve, n = values.length
    p.g.beginPath()
    for (let px = 0; px <= p.w; px++) {
        const i = p.timeAt(px) - start, k = Math.floor(i)
        if (i < 0 || i > n - 1) continue
        p.g.lineTo(px, heightIn(curve, (values[k] + ((values[k + 1] ?? values[k]) - values[k]) * (i - k)) * factor))
    }
    p.outline(color, width)
}

/** the gradient as colours below the elevation */
const drawGradient = (p: Painter, track: RideTrack, profile: Curve) => {
    for (let px = 0; px <= p.w; px++) {
        const i = Math.round(p.timeAt(px) - track.t0)
        if (i < 0 || i >= track.dist.length) continue
        const top = heightIn(profile, track.ele[i])
        p.g.fillStyle = gradientColor(track.speed[i] < 0.3 ? 0 : gradientAt(track, track.dist[i], 40)); p.g.fillRect(px, top + 1, 1, p.eleY + p.eleH - top - 1)
    }
}

/** start and end of climbs that the user has marked */
const drawClimbs = (p: Painter, corrections: Correction[]) => {
    const { g, eleY } = p
    for (const c of corrections) {
        if (c.kind !== 'climb-start' && c.kind !== 'climb-end') continue
        const px = p.x(c.t), dir = c.kind === 'climb-start' ? 1 : -1
        g.fillStyle = C.position; g.fillRect(px - 0.5, eleY, 1, p.eleH)
        g.beginPath(); g.moveTo(px, eleY + 2); g.lineTo(px + 9 * dir, eleY + 7); g.lineTo(px, eleY + 12); g.fill()
    }
}

const drawRecorded = (p: Painter, { points, range }: Scene, profile: Curve) => {
    const { g, view } = p, every = Math.max(1, Math.floor(points.length * p.length / (range.t1 - range.t0) / p.w / 2))
    g.beginPath()
    points.forEach((point, i) => { if (i % every === 0 && point.ele !== undefined && point.t >= view.t0 && point.t <= view.t1) g.lineTo(p.x(point.t), heightIn(profile, point.ele)) })
    g.setLineDash([3, 3]); p.outline(C.muted, 1); g.setLineDash([])
}

const drawCharts = (p: Painter, scene: Scene) => {
    const { track, limits, overview, corrections } = scene
    if (!track || !limits) return
    const { max, low, high } = limits, pad = Math.max(5, (high - low) * 0.1)
    const profile: Curve = { values: track.ele, factor: 1, min: low - pad, max: high + pad, top: p.eleY, height: p.eleH }
    drawCurve(p, { values: track.speed, factor: 3.6, min: 0, max, top: TOP, height: p.speedH }, track.t0, C.speed, 1.5)
    p.g.fillStyle = C.line; p.g.fillRect(0, TOP + p.speedH + 2, p.w, 1)
    drawCurve(p, profile, track.t0, C.position, 1.75)
    drawGradient(p, track, profile)
    drawClimbs(p, corrections)
    if (!overview) drawRecorded(p, scene, profile)
    // the cleaned profile on top, with a dark edge: white alone cannot be seen on light grey and yellow
    drawCurve(p, profile, track.t0, C.app, 4.5)
    drawCurve(p, profile, track.t0, C.position, 1.75)
}

/** in the open video a cut can be changed */
const drawOwnCut = (p: Painter, c: Cut, middle: number, selected: boolean) => {
    p.g.fillStyle = c.enabled ? C.cut : C.panel; p.g.fill()
    if (!c.enabled) p.outline(C.cut, 1.5)
    if (selected) p.outline(C.focus, 2)
    drawIcon(p.g, c.enabled ? 'scissors' : 'pause', middle, STOP_Y + STOPS / 2, 13, c.enabled ? C.app : C.text)
}
const drawCuts = (p: Painter, { cuts, active, selectedId }: Scene) => {
    for (const c of cuts) {
        if (active && c.enabled) p.hatch(c, TOP, p.h - TOP)
        const { a, b } = p.chip(c), middle = (a + b) / 2
        if (b < 0 || a > p.w) continue
        p.g.beginPath(); p.g.roundRect(a + 1, STOP_Y + 1, b - a - 2, STOPS - 2, 4)
        if (active) drawOwnCut(p, c, middle, c.id === selectedId)
        else {
            // nothing to decide here, it only helps to find start and end
            p.outline(C.recording, 1)
            drawIcon(p.g, c.source === 'manual' ? 'scissors' : 'pause', middle, STOP_Y + STOPS / 2, 12, C.muted)
        }
    }
}

/** everything outside of the open video */
const drawOutside = (p: Painter, { active }: Scene) => {
    if (!active) return
    p.g.globalAlpha = 0.6
    p.box({ t0: p.view.t0 - 1, t1: active.t0 }, CLIP_Y, p.h - CLIP_Y, C.app); p.box({ t0: active.t1, t1: p.view.t1 + 1 }, CLIP_Y, p.h - CLIP_Y, C.app)
    p.g.globalAlpha = 1
}

const drawNewCut = (p: Painter, { newCut }: Scene) => {
    if (!newCut) return
    const { g } = p, { from, to } = newCut, i = { t0: Math.min(from, to), t1: Math.max(from, to) }
    g.globalAlpha = 0.5; p.hatch(i, TOP, p.h - TOP); g.globalAlpha = 1
    const b = p.box(i, STOP_Y, STOPS, C.panel)
    if (b) {
        p.dashed(C.focus, 2, [4, 3], [b.a + 1, STOP_Y + 1, Math.max(1, b.w - 2), STOPS - 2])
        if (b.w > 90) p.label(t('Neuer Schnitt', 'New cut'), b.a, b.w, STOP_Y + STOPS / 2)
    }
    g.fillStyle = C.focus; g.fillRect(p.x(from) - 1, STOP_Y, 2, p.h - STOP_Y)
}

const drawSelection = (p: Painter, { selection }: Scene) => {
    if (!selection) return
    const { g } = p
    g.globalAlpha = 0.15; p.box(selection, RULER, p.h - RULER, C.focus); g.globalAlpha = 1
    g.fillStyle = C.focus
    for (const edge of [selection.t0, selection.t1]) g.fillRect(p.x(edge) - 1, RULER, 2, p.h - RULER)
}

const drawIssues = (p: Painter, { issues, issueId }: Scene) => {
    const { g } = p
    // the selected one last: on top
    for (const { issue: i, x } of markedLast(issues, i => i.issue.id === issueId)) {
        const selected = i.id === issueId, color = { open: C.accent, solved: C.good, kept: C.cut }[i.state], a = p.x(i.t0), w = Math.max(3, p.x(i.t1) - a)
        // not over the slope colours
        if (selected) { g.globalAlpha = 0.12; p.box(i, TOP, p.eleY - TOP, color); g.globalAlpha = 1 }
        if (i.state === 'open' || selected) p.dashed(color, 1, [4, 3], [a, TOP + 0.5, w, p.h - TOP - 1])
        if (x >= -ISSUE_R && x <= p.w + ISSUE_R) drawMark(g, i.state, x, STOP_Y + STOPS / 2, selected)
    }
}

/** in this order: what comes later lies on top */
const LAYERS = [drawRuler, drawVideos, drawTexts, drawStarted, drawUnsearched, drawFinds, drawClips, drawCharts, drawCuts, drawOutside, drawNewCut, drawSelection]

export const drawTimeline = (canvas: HTMLCanvasElement, geometry: Geometry, scene: Scene) => {
    const g = canvas.getContext('2d')!, { w, h } = geometry, dpr = window.devicePixelRatio || 1
    canvas.width = w * dpr; canvas.height = h * dpr
    g.scale(dpr, dpr)
    g.clearRect(0, 0, w, h)
    g.font = '12px system-ui, sans-serif'
    g.textBaseline = 'middle'
    if (scene.range.t1 - scene.range.t0 <= 1) return
    const painter = new Painter(g, geometry)
    for (const draw of LAYERS) draw(painter, scene)
    drawPosition(g, geometry.x(scene.time), h)
    drawIssues(painter, scene)
}
