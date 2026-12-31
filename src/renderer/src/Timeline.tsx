import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { rideTime, visibleParts } from '../../core/job'
import { missingParts, span } from '../../core/privacy'
import { textsOf } from '../../core/rights'
import type { Issue } from '../../core/issues'
import { gradientAt } from '../../core/track'
import type { Cut, Interval } from '../../core/types'
import { COLORS as C, gradientColor } from './gradient'
import { drawIcon, Icon } from './Icon'
import { clock, duration, km, num, t } from './i18n'
import {
    addCandidate, addCut, cancelCut, chooseCandidate, currentSample, cutHere, endGroup, findsOfVideo, fullRange, isFixed, matchTime, moveText, openCandidate, openText, seek, setEdge, setFindEdge, setStep, setView, showFind, showIssue, sinceZero, timeZero, toggleCut, updateCut, useStudio, viewRange
} from './store'
import { cutNote } from './MapView'
import { checkText, needsUser, TEXT_SECONDS } from '../../core/texts'
import { firstLine, useTexts } from './Texts'
import { openCandidateMenu, openCutMenu, openFindMenu, openMenu, openPlaceMenu, openRecordingMenu, openTextMenu } from './Menu'
import { issueMenu, issueText, stateText } from './Tasks'
import { usePlan } from './widgets'

const RULER = 20, CANDIDATES = 22, CLIPS = 17, STOPS = 22, GAP = 4
const CLIP_Y = RULER + CANDIDATES + GAP, STOP_Y = CLIP_Y + CLIPS + GAP, TOP = STOP_Y + STOPS + GAP
const ISSUE_R = 11
/** stops stay large enough to be clicked when zoomed out */
const CHIP = 18
const TEXT_W = 22
const EDGE = 5

type Drag = { kind: 'select', from: number } | { kind: 'edge', id: string, type: 'cut' | 'candidate' | 'find', edge: 't0' | 't1' } | { kind: 'text', id: string, offset: number } | { kind: 'pan', x: number, view: Interval }

const drawMark = (g: CanvasRenderingContext2D, state: Issue['state'], x: number, y: number, selected: boolean) => {
    g.beginPath()
    if (state === 'open') { g.moveTo(x, y - ISSUE_R); g.lineTo(x + ISSUE_R, y); g.lineTo(x, y + ISSUE_R); g.lineTo(x - ISSUE_R, y); g.closePath() }
    else g.arc(x, y, ISSUE_R - 3, 0, 2 * Math.PI)
    g.fillStyle = { open: C.accent, solved: C.good, kept: C.panel }[state]; g.fill()
    g.strokeStyle = selected ? C.focus : state === 'kept' ? C.cut : C.app; g.lineWidth = selected ? 2 : 1.5; g.stroke()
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

export const Timeline = () => {
    const state = useStudio(), fixed = useStudio(isFixed)
    const { track, points, placements, project, time, view, selection, selectedId, tool, tab, step: editing, activeId, chosenId, issueId, started, cutEdge, textId } = state
    const active = tab === 'candidates' ? project.candidates.find(c => c.id === activeId) : undefined
    const overview = tab === 'candidates' && !active
    // an open candidate is all there is
    const shown = <T extends Interval>(list: T[]) => active ? list.filter(i => i.t0 < active.t1 && i.t1 > active.t0) : list
    const cuts = shown(project.cuts)
    const plan = usePlan(active), issues = plan?.issues ?? [], { placed } = useTexts(active, plan)
    /** in this tab the row of the recordings shows what is blurred */
    const blurring = !!active && editing === 'privacy', { privacy, markers, exportSettings: { fps } } = project
    const unsearched = useMemo(() => {
        if (!blurring || !track) return []
        return missingParts(visibleParts(active, project, placements, track), privacy?.searched ?? []).flatMap(p => { const t0 = rideTime(placements, p.file, p.from); return t0 === undefined ? [] : [{ t0, t1: t0 + p.to - p.from }] })
    }, [blurring, active, project.cuts, markers, fps, privacy?.searched, placements, track])
    const finds = useMemo(() => {
        const ends = [-Infinity, -Infinity]
        const list = (blurring ? findsOfVideo() : []).map(f => { const [from, to] = span(f.find), t0 = f.time - f.at + from; return { ...f, id: f.find.id, t0, t1: t0 + to - from, lane: 0, half: false } }).sort((a, b) => a.t0 - b.t0)
        // two at the same time share the height
        for (const f of list) { f.lane = f.t0 >= ends[0] ? 0 : 1; ends[f.lane] = Math.max(ends[f.lane], f.t1); f.half = list.some(o => o !== f && o.t0 < f.t1 && o.t1 > f.t0) }
        return list
    }, [blurring, active, project, placements, track])
    const canvas = useRef<HTMLCanvasElement>(null)
    const drag = useRef<Drag>(undefined)
    const downX = useRef(0)
    const [size, setSize] = useState({ w: 800, h: 220 })
    const [hover, setHover] = useState<{ x: number, t: number, issue?: Issue, cut?: Cut }>()

    const x = (time: number) => (time - view.t0) / (view.t1 - view.t0) * size.w
    const timeAt = (px: number) => view.t0 + px / size.w * (view.t1 - view.t0)
    const chip = (c: Cut) => {
        const a = x(c.t0), b = x(c.t1), missing = Math.max(0, CHIP - (b - a)) / 2
        return { a: a - missing, b: b + missing }
    }
    /** at the place in the ride: in a removed part it is not where the text will appear */
    const own = active ? textsOf(active, project) : []
    const texts = active ? placed.map(p => {
        const id = p.id, from = Math.min(x(own.find(i => i.id === id)?.t ?? active.t0) + 1, x(active.t1) - TEXT_W - 1)
        return { id, a: from, w: Math.max(TEXT_W, x(view.t0 + TEXT_SECONDS) - 2), text: p.text, open: needsUser(checkText(placed, p.id)) }
    }) : []
    /** wide enough to be seen and clicked */
    const findBar = (f: typeof finds[number]) => { const a = x(f.t0), w = Math.max(4, x(f.t1) - a), h = f.half ? CLIPS / 2 - 0.5 : CLIPS; return { a, w, y: CLIP_Y + (f.half ? f.lane * (h + 1) : 0), h } }
    const textAt = (px: number, py: number) => tool === 'match' || py < RULER || py >= RULER + CANDIDATES ? undefined : texts.findLast(i => px >= i.a && px <= i.a + i.w)
    /** next to a stop, not on it: both must stay visible and clickable */
    const issueX = (i: Issue) => {
        const middle = x((i.t0 + i.t1) / 2)
        const px = cuts.map(chip).sort((a, b) => a.a - b.a).reduce((px, c) => px > c.a - ISSUE_R && px < c.b + ISSUE_R ? c.b + ISSUE_R + 1 : px, middle)
        // the stop may fill the view
        return middle >= 0 && middle <= size.w ? Math.min(px, size.w - ISSUE_R) : px
    }
    const speedY = TOP, speedH = size.h < 200 ? 40 : 58, eleY = speedY + speedH + 6, eleH = size.h - eleY - 2
    const limits = useMemo(() => {
        if (!track) return undefined
        let max = 1, low = Infinity, high = -Infinity
        const first = Math.max(0, Math.floor(view.t0 - track.t0)), last = Math.min(track.dist.length - 1, Math.ceil(view.t1 - track.t0))
        for (let i = first; i <= last; i++) { max = Math.max(max, track.speed[i] * 3.6); low = Math.min(low, track.ele[i]); high = Math.max(high, track.ele[i]) }
        return { max: Math.min(100, Math.ceil(max / 10) * 10), low, high }
    }, [track, view])

    useEffect(() => {
        const observer = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
        observer.observe(canvas.current!.parentElement!)
        return () => observer.disconnect()
    }, [])

    useEffect(() => {
        const el = canvas.current!
        // React registers wheel listeners as passive, preventDefault needs a real one
        const wheel = (e: WheelEvent) => {
            e.preventDefault()
            const { view } = useStudio.getState(), length = view.t1 - view.t0
            if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                const d = (e.deltaX || e.deltaY) / el.clientWidth * length
                setView({ t0: view.t0 + d, t1: view.t1 + d })
                return
            }
            const f = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004), at = view.t0 + e.offsetX / el.clientWidth * length
            setView({ t0: at - (at - view.t0) * f, t1: at + (view.t1 - at) * f })
        }
        el.addEventListener('wheel', wheel, { passive: false })
        return () => el.removeEventListener('wheel', wheel)
    }, [])

    useEffect(() => {
        const el = canvas.current!, dpr = window.devicePixelRatio || 1
        el.width = size.w * dpr; el.height = size.h * dpr
        const g = el.getContext('2d')!
        g.scale(dpr, dpr)
        g.clearRect(0, 0, size.w, size.h)
        g.font = '12px system-ui, sans-serif'
        g.textBaseline = 'middle'
        const range = fullRange()
        if (range.t1 - range.t0 <= 1) return

        const box = (i: Interval, y: number, h: number, color: string) => {
            const a = Math.max(-2, x(i.t0)), b = Math.min(size.w + 2, x(i.t1))
            if (b < 0 || a > size.w) return undefined
            g.fillStyle = color
            g.fillRect(a, y, Math.max(1, b - a), h)
            return { a, w: b - a }
        }
        const bar = (i: Interval, y: number, h: number, color: string) => {
            const a = Math.max(-6, x(i.t0)), b = Math.min(size.w + 6, x(i.t1))
            if (b < 0 || a > size.w) return undefined
            g.beginPath(); g.roundRect(a, y, Math.max(1, b - a), h, 4)
            g.fillStyle = color; g.fill()
            g.strokeStyle = C.panel; g.lineWidth = 1; g.stroke()
            return { a, w: b - a }
        }
        const hatch = (i: Interval, y: number, h: number) => {
            const a = Math.max(-h, x(i.t0)), b = Math.min(size.w + h, x(i.t1))
            if (b < 0 || a > size.w) return
            g.save(); g.beginPath(); g.rect(a, y, b - a, h); g.clip()
            g.globalAlpha = 0.22; g.fillStyle = C.cut; g.fillRect(a, y, b - a, h)
            g.globalAlpha = 0.6; g.strokeStyle = C.cut; g.lineWidth = 1.5; g.beginPath()
            for (let px = Math.floor((a - h) / 9) * 9; px < b; px += 9) { g.moveTo(px, y + h); g.lineTo(px + h, y) }
            g.stroke(); g.restore()
        }
        const label = (text: string, a: number, w: number, y: number, color = C.position) => {
            if (w < 24) return
            g.save(); g.beginPath(); g.rect(a, y - 10, w - 4, 20); g.clip()
            g.fillStyle = color; g.fillText(text, Math.max(a, 0) + 8, y); g.restore()
        }

        // ruler
        const step = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600].find(s => s / (view.t1 - view.t0) * size.w > 70) ?? 7200
        const zero = timeZero()
        for (let s = Math.ceil((view.t0 - zero) / step) * step; zero + s <= view.t1; s += step) {
            const px = x(zero + s)
            g.fillStyle = C.line; g.fillRect(px, 4, 1, size.h)
            g.fillStyle = C.muted; g.fillText(sinceZero(zero + s), px + 4, RULER / 2)
        }
        // the marked one last: on top of those that overlap
        const marked = active?.id ?? (overview ? chosenId : undefined)
        for (const c of active ? [active] : [...project.candidates].sort((a, b) => Number(a.id === marked) - Number(b.id === marked))) {
            const b = bar(c, RULER, CANDIDATES, C.video)
            if (!b) continue
            // the name of the open one is directly above
            if (!active) label(c.name, b.a, b.w, RULER + CANDIDATES / 2)
            for (const p of c.parts) box(p, RULER + CANDIDATES - 4, 3, C.position)
            if (c.id === marked) { g.beginPath(); g.roundRect(b.a + 1, RULER + 1, Math.max(1, b.w - 2), CANDIDATES - 2, 4); g.strokeStyle = C.focus; g.lineWidth = 2; g.stroke() }
        }
        for (const i of [...texts].sort((a, b) => Number(a.id === textId) - Number(b.id === textId))) {
            if (i.a + i.w < 0 || i.a > size.w) continue
            const y = RULER + 2, h = CANDIDATES - 4
            g.beginPath(); g.roundRect(i.a, y, i.w, h, 4); g.fillStyle = i.id === textId ? C.focus : C.position; g.fill()
            g.fillStyle = C.app
            for (const [n, w] of [[0, 12], [1, 12], [2, 8]]) g.fillRect(i.a + 5, y + 4 + n * 4, w, 2)
            if (!i.open) continue
            const cx = i.a + i.w, cy = RULER + 3
            g.beginPath(); g.moveTo(cx, cy - 6); g.lineTo(cx + 6, cy); g.lineTo(cx, cy + 6); g.lineTo(cx - 6, cy); g.closePath()
            g.fillStyle = C.accent; g.fill(); g.strokeStyle = C.app; g.lineWidth = 1.5; g.stroke()
        }
        if (started !== undefined && !active) {
            // the video that has no end yet
            const b = box({ t0: started, t1: Math.max(started, time) }, RULER, CANDIDATES, C.app)
            if (b) {
                g.strokeStyle = C.focus; g.lineWidth = 2; g.setLineDash([5, 4]); g.strokeRect(b.a + 1, RULER + 1, Math.max(1, b.w - 2), CANDIDATES - 2); g.setLineDash([])
                label(t('Neues Video', 'New video'), b.a, b.w, RULER + CANDIDATES / 2)
            }
        }
        for (const i of unsearched) {
            const a = Math.max(-2, x(i.t0)), b = Math.min(size.w + 2, x(i.t1))
            if (b < 0 || a > size.w) continue
            hatch(i, CLIP_Y, CLIPS)
            g.strokeStyle = C.cut; g.lineWidth = 1; g.setLineDash([4, 3]); g.strokeRect(a + 0.5, CLIP_Y + 0.5, Math.max(1, b - a - 1), CLIPS - 1); g.setLineDash([])
            const text = t('nicht durchsucht', 'not searched'), w = g.measureText(text).width + 12
            if (b - a > w + 20) { g.fillStyle = C.panel; g.fillRect(Math.max(a, 0) + 6, CLIP_Y + 1, w, CLIPS - 2); label(text, a + 4, b - a, CLIP_Y + CLIPS / 2, C.muted) }
        }
        for (const f of [...finds].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId))) {
            const { a, w, y, h } = findBar(f), blurred = !f.find.off && privacy!.blur
            if (a + w < 0 || a > size.w) continue
            g.beginPath(); g.roundRect(a + (blurred ? 0 : 0.5), y + (blurred ? 0 : 0.5), w - (blurred ? 0 : 1), h - (blurred ? 0 : 1), 2)
            g.fillStyle = blurred ? C.speed : C.panel; g.fill()
            if (!blurred) { g.strokeStyle = C.cut; g.lineWidth = 1; g.stroke() }
            if (f.id === selectedId) { g.strokeStyle = C.focus; g.lineWidth = 2; g.stroke() }
            if (f.find.kind === 'manual' && w > 14 && !f.half) drawIcon(g, 'pencil', a + w / 2, y + h / 2, 11, blurred ? C.app : C.text)
        }
        if (!blurring) placements.forEach((p, i) => {
            if (!shown([p]).length) return
            const b = bar({ t0: p.t0, t1: p.t1 - (view.t1 - view.t0) / size.w }, CLIP_Y, CLIPS, C.recording)
            if (b) label(`#${i + 1} ${p.rec.name}`, b.a, b.w, CLIP_Y + CLIPS / 2)
        })
        if (!blurring) for (const r of project.sync.references) if (shown([{ t0: r.t, t1: r.t }]).length) drawIcon(g, 'map-pin', x(r.t), CLIP_Y + CLIPS / 2 - 1, 18, C.position)

        if (track && limits) {
            const chart = (values: Float64Array, factor: number, min: number, max: number, top: number, height: number, color: string, width: number) => {
                const y = (v: number) => top + height - 2 - (Math.min(max, Math.max(min, v)) - min) / (max - min) * (height - 6)
                g.beginPath()
                const n = track.dist.length
                for (let px = 0; px <= size.w; px++) {
                    const i = timeAt(px) - track.t0, k = Math.floor(i)
                    if (i < 0 || i > n - 1) continue
                    g.lineTo(px, y((values[k] + ((values[k + 1] ?? values[k]) - values[k]) * (i - k)) * factor))
                }
                g.strokeStyle = color; g.lineWidth = width; g.stroke()
                return y
            }
            const { max, low, high } = limits, pad = Math.max(5, (high - low) * 0.1)
            chart(track.speed, 3.6, 0, max, speedY, speedH, C.speed, 1.5)
            g.fillStyle = C.line; g.fillRect(0, speedY + speedH + 2, size.w, 1)
            const y = chart(track.ele, 1, low - pad, high + pad, eleY, eleH, C.position, 1.75)
            for (let px = 0; px <= size.w; px++) {
                const i = Math.round(timeAt(px) - track.t0)
                if (i < 0 || i >= track.dist.length) continue
                const top = y(track.ele[i])
                g.fillStyle = gradientColor(track.speed[i] < 0.3 ? 0 : gradientAt(track, track.dist[i], 40)); g.fillRect(px, top + 1, 1, eleY + eleH - top - 1)
            }
            for (const c of project.corrections) {
                if (c.kind !== 'climb-start' && c.kind !== 'climb-end') continue
                const px = x(c.t), dir = c.kind === 'climb-start' ? 1 : -1
                g.fillStyle = C.position; g.fillRect(px - 0.5, eleY, 1, eleH)
                g.beginPath(); g.moveTo(px, eleY + 2); g.lineTo(px + 9 * dir, eleY + 7); g.lineTo(px, eleY + 12); g.fill()
            }
            if (!overview) {
            g.beginPath()
            const every = Math.max(1, Math.floor(points.length * (view.t1 - view.t0) / (range.t1 - range.t0) / size.w / 2))
            points.forEach((p, i) => { if (i % every === 0 && p.ele !== undefined && p.t >= view.t0 && p.t <= view.t1) g.lineTo(x(p.t), y(p.ele)) })
            g.strokeStyle = C.muted; g.lineWidth = 1; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([])
            }
            // the cleaned profile on top, with a dark edge: white alone cannot be seen on light grey and yellow
            chart(track.ele, 1, low - pad, high + pad, eleY, eleH, C.app, 4.5)
            chart(track.ele, 1, low - pad, high + pad, eleY, eleH, C.position, 1.75)
        }
        for (const c of cuts) {
            if (active && c.enabled) hatch(c, TOP, size.h - TOP)
            const { a, b } = chip(c)
            if (b < 0 || a > size.w) continue
            g.beginPath(); g.roundRect(a + 1, STOP_Y + 1, b - a - 2, STOPS - 2, 4)
            if (!active) {
                // nothing to decide here, it only helps to find start and end
                g.strokeStyle = C.recording; g.lineWidth = 1; g.stroke()
                drawIcon(g, c.source === 'manual' ? 'scissors' : 'pause', (a + b) / 2, STOP_Y + STOPS / 2, 12, C.muted)
                continue
            }
            if (c.enabled) { g.fillStyle = C.cut; g.fill() }
            else { g.fillStyle = C.panel; g.fill(); g.strokeStyle = C.cut; g.lineWidth = 1.5; g.stroke() }
            if (c.id === selectedId) { g.strokeStyle = C.focus; g.lineWidth = 2; g.stroke() }
            drawIcon(g, c.enabled ? 'scissors' : 'pause', (a + b) / 2, STOP_Y + STOPS / 2, 13, c.enabled ? C.app : C.text)
        }
        if (active) {
            g.globalAlpha = 0.6
            box({ t0: view.t0 - 1, t1: active.t0 }, CLIP_Y, size.h - CLIP_Y, C.app); box({ t0: active.t1, t1: view.t1 + 1 }, CLIP_Y, size.h - CLIP_Y, C.app)
            g.globalAlpha = 1
        }
        if (cutEdge && active) {
            const other = hover?.t ?? time, i = { t0: Math.min(cutEdge.time, other), t1: Math.max(cutEdge.time, other) }
            g.globalAlpha = 0.5; hatch(i, TOP, size.h - TOP); g.globalAlpha = 1
            const b = box(i, STOP_Y, STOPS, C.panel)
            if (b) {
                g.strokeStyle = C.focus; g.lineWidth = 2; g.setLineDash([4, 3]); g.strokeRect(b.a + 1, STOP_Y + 1, Math.max(1, b.w - 2), STOPS - 2); g.setLineDash([])
                if (b.w > 90) label(t('Neuer Schnitt', 'New cut'), b.a, b.w, STOP_Y + STOPS / 2)
            }
            g.fillStyle = C.focus; g.fillRect(x(cutEdge.time) - 1, STOP_Y, 2, size.h - STOP_Y)
        }
        if (selection) {
            g.globalAlpha = 0.15; box(selection, RULER, size.h - RULER, C.focus); g.globalAlpha = 1
            g.fillStyle = C.focus
            for (const edge of [selection.t0, selection.t1]) g.fillRect(x(edge) - 1, RULER, 2, size.h - RULER)
        }
        drawPosition(g, x(time), size.h)
        // the selected one last: on top
        for (const i of [...issues].sort((a, b) => Number(a.id === issueId) - Number(b.id === issueId))) {
            const px = issueX(i), py = STOP_Y + STOPS / 2, color = { open: C.accent, solved: C.good, kept: C.cut }[i.state], a = x(i.t0), w = Math.max(3, x(i.t1) - a)
            // not over the slope colours
            if (i.id === issueId) { g.globalAlpha = 0.12; box(i, TOP, eleY - TOP, color); g.globalAlpha = 1 }
            if (i.state === 'open' || i.id === issueId) { g.strokeStyle = color; g.lineWidth = 1; g.setLineDash([4, 3]); g.strokeRect(a, TOP + 0.5, w, size.h - TOP - 1); g.setLineDash([]) }
            if (px < -ISSUE_R || px > size.w + ISSUE_R) continue
            drawMark(g, i.state, px, py, i.id === issueId)
        }
    }, [track, points, placements, project, time, view, selection, selectedId, size, limits, active, plan, issueId, started, overview, chosenId, cutEdge, cutEdge && hover?.t, placed, textId, finds, unsearched, blurring])

    const edgeOf = (px: number, i: Interval) => Math.abs(px - x(i.t0)) <= EDGE ? 't0' as const : Math.abs(px - x(i.t1)) <= EDGE ? 't1' as const : undefined
    const hit = (px: number, py: number): { id: string, type: 'cut' | 'candidate' | 'find', chip?: boolean, edge?: 't0' | 't1' } | undefined => {
        if (tool === 'match') return undefined
        if (py >= RULER && py < RULER + CANDIDATES) {
            if (active) return editing === 'range' && edgeOf(px, active) ? { id: active.id, type: 'candidate', edge: edgeOf(px, active) } : undefined
            if (!overview) return undefined
            const list = [...project.candidates].sort((a, b) => Number(b.id === chosenId) - Number(a.id === chosenId))
            const c = list.find(c => edgeOf(px, c)) ?? list.find(c => px > x(c.t0) && px < x(c.t1))
            return c && { id: c.id, type: 'candidate', edge: edgeOf(px, c) }
        }
        if (blurring && py >= CLIP_Y && py < CLIP_Y + CLIPS) {
            const selected = finds.find(f => f.id === selectedId), edge = selected && edgeOf(px, selected)
            if (selected && edge) return { id: selected.id, type: 'find', edge }
            const f = finds.findLast(f => { const { a, w, y, h } = findBar(f); return px >= a - 2 && px <= a + w + 2 && py >= y && py <= y + h })
            return f && { id: f.id, type: 'find' }
        }
        if (py >= STOP_Y && py < STOP_Y + STOPS) {
            // zoomed out on a long ride they overlap: the closest one is meant
            const distance = (c: Cut) => Math.abs(px - (chip(c).a + chip(c).b) / 2)
            const c = cuts.filter(c => px >= chip(c).a && px <= chip(c).b).sort((a, b) => distance(a) - distance(b))[0]
            return c && { id: c.id, type: 'cut', chip: true, edge: active && x(c.t1) - x(c.t0) > 4 * EDGE ? edgeOf(px, c) : undefined }
        }
        const c = active && py >= TOP ? cuts.find(c => c.id === selectedId && edgeOf(px, c)) : undefined
        return c && { id: c.id, type: 'cut', edge: edgeOf(px, c) }
    }

    const issueAt = (px: number, py: number) => {
        if (tool === 'match' || py < STOP_Y || py >= TOP) return undefined
        const distance = (i: Issue) => Math.abs(px - issueX(i))
        return issues.filter(i => distance(i) <= ISSUE_R).sort((a, b) => distance(a) - distance(b))[0]
    }

    const position = (e: MouseEvent) => {
        const r = canvas.current!.getBoundingClientRect()
        return { px: e.clientX - r.left, py: e.clientY - r.top }
    }
    const down = (e: PointerEvent) => {
        // the right button (macOS: ctrl) opens a menu
        if (e.button === 2 || (e.button === 0 && e.ctrlKey)) return
        const { px, py } = position(e), target = hit(px, py), text = textAt(px, py)
        canvas.current!.setPointerCapture(e.pointerId)
        downX.current = px
        if (e.button === 1 || e.altKey) drag.current = { kind: 'pan', x: px, view }
        else if (target?.edge) drag.current = { kind: 'edge', id: target.id, type: target.type, edge: target.edge }
        else if (text) drag.current = { kind: 'text', id: text.id, offset: px - text.a }
        else drag.current = { kind: 'select', from: timeAt(px) }
        useStudio.setState({ selectedId: active && (target?.type === 'cut' || target?.type === 'find') ? target.id : undefined, playing: false })
    }
    const move = (e: PointerEvent) => {
        const { px, py } = position(e), at = timeAt(px), d = drag.current
        const issue = issueAt(px, py)
        const over = active || d ? undefined : hit(px, py)
        setHover({ x: px, t: at, issue, cut: over?.type === 'cut' ? cuts.find(c => c.id === over.id) : undefined })
        if (!d) { const target = issue ?? hit(px, py) ?? textAt(px, py); canvas.current!.style.cursor = tool === 'match' ? 'crosshair' : target && 'edge' in target && target.edge ? 'ew-resize' : target ? 'pointer' : 'default'; return }
        if (d.kind === 'pan') {
            const shift = (d.x - px) / size.w * (d.view.t1 - d.view.t0)
            setView({ t0: d.view.t0 + shift, t1: d.view.t1 + shift })
        }
        else if (d.kind === 'edge') {
            if (Math.abs(px - downX.current) <= 2) return
            const group = `edge-${d.id}-${d.edge}`
            if (d.type === 'candidate') { setEdge(d.id, d.edge, at, group); seek(at); return }
            if (d.type === 'find') { setFindEdge(d.id, d.edge === 't0' ? 'from' : 'to', at, group); seek(at); return }
            const item = project.cuts.find(i => i.id === d.id)
            if (!item) return
            const value = d.edge === 't0' ? Math.min(at, item.t1 - 1) : Math.max(at, item.t0 + 1)
            updateCut(d.id, { [d.edge]: value }, group)
            seek(value)
        }
        else if (d.kind === 'text') { if (Math.abs(px - downX.current) > 2) moveText(d.id, timeAt(px - d.offset), `move-${d.id}`) }
        // a range is for a new video, or for the open one
        else if (tab === 'candidates' && !fixed && Math.abs(px - downX.current) > 4) useStudio.setState({ cutEdge: undefined, selection: { t0: Math.min(d.from, at), t1: Math.max(d.from, at) } })
    }
    const up = (e: PointerEvent) => {
        const { px, py } = position(e), d = drag.current
        drag.current = undefined
        endGroup()
        if (d?.kind === 'edge' && d.type === 'candidate') setView(viewRange())
        if (!d || d.kind === 'pan' || Math.abs(px - downX.current) > (d.kind === 'select' ? 4 : 2)) return
        if (d.kind === 'text') { openText(d.id); return }
        if (tool === 'match') { matchTime(timeAt(px)); return }
        const target = hit(px, py), issue = issueAt(px, py)
        if (issue) { showIssue(issue, false); return }
        if (target?.chip && active) { toggleCut(target.id); return }
        const find = target?.type === 'find' && !target.edge ? finds.find(f => f.id === target.id) : undefined
        if (find) { showFind(find.id, find.time); return }
        // it only marks the video: maybe the user just wants to go to that place
        if (target?.type === 'candidate' && !active) { useStudio.setState({ selection: undefined }); chooseCandidate(target.id, timeAt(px)); return }
        seek(timeAt(px)); useStudio.setState({ selection: undefined })
    }

    const contextMenu = (e: MouseEvent) => {
        e.preventDefault()
        if (tool !== 'select') return
        const { px, py } = position(e), issue = issueAt(px, py), target = hit(px, py)
        if (issue) { showIssue(issue, false); openMenu(e, issueText(issue), issueMenu(issue)); return }
        const cut = target?.type === 'cut' ? cuts.find(c => c.id === target.id) : undefined
        if (cut) { openCutMenu(e, cut, timeAt(px), plan?.joins.find(j => j.key === cut.id)); return }
        const find = target?.type === 'find' ? finds.find(f => f.id === target.id) : undefined
        if (find) { openFindMenu(e, find.find, timeAt(px)); return }
        const text = textAt(px, py)
        if (text) { openTextMenu(e, text.id, firstLine(text.text)); return }
        if (!track) return
        const video = !active && target?.type === 'candidate' ? project.candidates.find(c => c.id === target.id) : undefined
        if (video) { openCandidateMenu(e, video, timeAt(px)); return }
        const filmed = !active && py >= CLIP_Y && py < CLIP_Y + CLIPS ? placements.find(p => timeAt(px) >= p.t0 && timeAt(px) < p.t1) : undefined
        if (filmed) openRecordingMenu(e, { t0: Math.max(filmed.t0, track.t0), t1: Math.min(filmed.t1, track.t1) }, timeAt(px))
        else openPlaceMenu(e, timeAt(px))
    }
    const open = (e: MouseEvent) => {
        const { px, py } = position(e), target = hit(px, py)
        if (target?.type === 'candidate') openCandidate(target.id)
    }

    const h = hover && currentSample(track, hover.t)
    const sel = selection && track && { a: currentSample(track, selection.t0)!, b: currentSample(track, selection.t1)! }

    return <section className="timeline">
        <div className="bar">
            {cutEdge && active
                ? <>
                    <strong>{cutEdge.edge === 't0' ? t('Neuer Schnitt ab', 'New cut from') : t('Neuer Schnitt bis', 'New cut to')} {sinceZero(cutEdge.time)}</strong>
                    <small>{cutEdge.edge === 't0' ? t('Jetzt das Ende wählen.', 'Now choose its end.') : t('Jetzt den Anfang wählen.', 'Now choose its start.')}</small>
                    <button className="right" onClick={() => cutHere(cutEdge.edge === 't0' ? 't1' : 't0')}>{cutEdge.edge === 't0' ? t('Beim aktuellen Bild beenden', 'End at the current picture') : t('Beim aktuellen Bild beginnen', 'Start at the current picture')}</button>
                    <button onClick={cancelCut}>{t('Abbrechen', 'Cancel')}</button>
                </>
                : selection
                ? <>
                    <strong>{duration(selection.t1 - selection.t0)}{sel && ` · ${km(sel.b.dist - sel.a.dist)}`}</strong>
                    {active && <button onClick={() => addCut(selection)}>{t('Herausschneiden', 'Cut out')} <kbd>X</kbd></button>}
                    {overview && <button className="primary" onClick={() => addCandidate(selection)}>{t('Als neues Video', 'As new video')} <kbd>S</kbd></button>}
                    {active && <button onClick={() => setStep('track')}>{t('Höhe/Geschwindigkeit korrigieren', 'Correct elevation/speed')}</button>}
                    <button className="right" onClick={() => setView(selection)}>{t('Auswahl zeigen', 'Show selection')}</button>
                </>
                : <>
                    <h2>{active ? active.name : t('Ganze Fahrt', 'Whole ride')}</h2>
                    <button className="right" onClick={() => setView(viewRange())}><Icon name="maximize" />{active ? t('Ganzes Video zeigen', 'Show whole video') : t('Alles zeigen', 'Show all')}</button>
                </>}
        </div>
        <div className="tracks" data-hint={!track ? t('Hier erscheinen Geschwindigkeit und Höhenprofil', 'Speed and elevation will appear here')
            : tool === 'match' ? t('Die Stelle anklicken, an der das Bild aufgenommen wurde', 'Click the place where the picture was taken')
                : fixed ? t('Klick: dorthin springen · Rechtsklick: Infotext einfügen · Mausrad: Zoom', 'Click: go there · Right-click: add an info text · Wheel: zoom')
                : `${overview ? t('Rechtsklick: Video starten oder beenden · Ränder ziehen: Start und Ende ändern', 'Right-click: start or end a video · Drag the edges: change start and end')
                    : active && editing === 'texts' ? t('Marke ziehen: Text verschieben · Rechtsklick: Infotext einfügen, Schnitt beginnen', 'Drag a mark: move the text · Right-click: add an info text, start a cut')
                    : blurring ? t('Klick auf einen Balken: Stelle zeigen · Rechtsklick: Beginn und Ende ändern · Mausrad: Zoom', 'Click a bar: show the place · Right-click: change start and end · Wheel: zoom')
                    : active ? `${issues.length ? t('Rechtsklick auf eine Marke: Lösung wählen', 'Right-click a mark: choose a solution') : t('Rechtsklick: Schnitt beginnen oder beenden', 'Right-click: start or end a cut')} · ${t('Klick auf die Schere: Stopp entfernen oder behalten', 'Click the scissors: remove or keep a stop')}` : t('Klick: dorthin springen', 'Click: go there')}${tab === 'candidates' ? t(' · Ziehen: Bereich wählen', ' · Drag: select a range') : ''}${t(' · Mausrad: Zoom · Umschalt+Mausrad: verschieben', ' · Wheel: zoom · Shift+wheel: move')}`}>
        <div className="names">
            <span style={{ top: RULER, height: CANDIDATES }}>{active ? t('Video, Texte', 'Video, texts') : t('Videos', 'Videos')}</span>
            <span style={{ top: CLIP_Y, height: CLIPS }}>{blurring ? t('Unkenntlich', 'Blurred') : t('Aufnahmen', 'Recordings')}</span>
            <span style={{ top: STOP_Y, height: STOPS }}>{fixed ? '' : active ? t('Schnitte, Aufg.', 'Cuts, tasks') : t('Stopps', 'Stops')}</span>
            {limits && <>
                <span style={{ top: speedY }}>{t('Tempo', 'Speed')}<br />0–{num(limits.max)} km/h</span>
                <span style={{ top: eleY }}>{t('Höhe', 'Elevation')}<br />{num(limits.low)}–{num(limits.high)} m</span>
            </>}
        </div>
        <div className="canvas">
            <canvas ref={canvas} style={{ width: size.w, height: size.h }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setHover(undefined)} onContextMenu={contextMenu} onDoubleClick={open} />
            {hover?.issue && <span className="tip" style={{ left: Math.max(0, Math.min(size.w - 380, hover.x + 12)) }}>{issueText(hover.issue)} · {stateText(hover.issue)}</span>}
            {hover?.cut && <span className="tip" style={{ left: Math.max(0, Math.min(size.w - 380, hover.x + 12)) }}>{cutNote(hover.cut)}</span>}
            {hover && !hover.issue && !hover.cut && h && <span className="tip" style={{ left: Math.min(size.w - 280, hover.x + 12) }}>{clock(hover.t)} · {km(h.dist)} · {num(h.speed * 3.6)} km/h · {num(h.ele)} m · {num(gradientAt(track!, h.dist), 1)} %</span>}
        </div>
        </div>
    </section>
}
