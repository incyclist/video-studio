import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { rideTime, visibleParts } from '../../core/job'
import { missingParts, span } from '../../core/privacy'
import { textsOf } from '../../core/rights'
import type { Issue } from '../../core/issues'
import { gradientAt } from '../../core/track'
import type { Candidate, Cut, Interval } from '../../core/types'
import { Icon } from './Icon'
import { clock, duration, km, num, t } from './i18n'
import {
    addCandidate, addCut, cancelCut, chooseCandidate, currentSample, cutHere, endGroup, findsOfVideo, fullRange, isFixed, matchTime, moveText, openCandidate, openText, seek, setEdge, setFindEdge, setStep, setView, showFind, showIssue, sinceZero, toggleCut, updateCut, useStudio, viewRange
} from './store'
import { cutNote } from './MapView'
import { checkText, needsUser, type PlacedText, TEXT_SECONDS } from '../../core/texts'
import { firstLine, useTexts } from './Texts'
import { openCandidateMenu, openCutMenu, openFindMenu, openMenu, openPlaceMenu, openRecordingMenu, openTextMenu } from './Menu'
import { issueMenu, issueText, stateText } from './Tasks'
import { CANDIDATES, CLIP_Y, CLIPS, drawTimeline, type FindBar, Geometry, ISSUE_R, type Limits, RULER, STOP_Y, STOPS, TOP } from './timelineDrawing'
import { usePlan } from './widgets'

const TEXT_W = 22
const EDGE = 5

type EdgeDrag = { kind: 'edge', id: string, type: 'cut' | 'candidate' | 'find', edge: 't0' | 't1' }
type Drag = { kind: 'select', from: number } | EdgeDrag | { kind: 'text', id: string, offset: number } | { kind: 'pan', x: number, view: Interval }

/** what is under the mouse. `chip`: the sign of a cut in its row, `edge`: it can be dragged there */
interface Target { id: string, type: 'cut' | 'candidate' | 'find', chip?: boolean, edge?: 't0' | 't1' }
interface Hover { x: number, t: number, issue?: Issue, cut?: Cut }

/** parts of the open video where nobody has looked for faces yet */
const useUnsearched = (active: Candidate | undefined, blurring: boolean) => {
    const { project, placements, track } = useStudio(), { privacy, markers, cuts, exportSettings: { fps } } = project
    return useMemo((): Interval[] => {
        if (!blurring || !active || !track) return []
        return missingParts(visibleParts(active, project, placements, track), privacy?.searched ?? []).flatMap(p => { const t0 = rideTime(placements, p.file, p.from); return t0 === undefined ? [] : [{ t0, t1: t0 + p.to - p.from }] })
    }, [blurring, active, cuts, markers, fps, privacy?.searched, placements, track])
}

const useFindBars = (active: Candidate | undefined, blurring: boolean) => {
    const { project, placements, track } = useStudio()
    return useMemo((): FindBar[] => {
        const ends = [-Infinity, -Infinity]
        const list = (blurring ? findsOfVideo() : []).map(f => { const [from, to] = span(f.find), t0 = f.time - f.at + from; return { find: f.find, time: f.time, id: f.find.id, t0, t1: t0 + to - from, lane: 0, half: false } }).sort((a, b) => a.t0 - b.t0)
        // two at the same time share the height
        for (const f of list) { f.lane = f.t0 >= ends[0] ? 0 : 1; ends[f.lane] = Math.max(ends[f.lane], f.t1); f.half = list.some(o => o !== f && o.t0 < f.t1 && o.t1 > f.t0) }
        return list
    }, [blurring, active, project, placements, track])
}

const useLimits = () => {
    const { track, view } = useStudio()
    return useMemo((): Limits | undefined => {
        if (!track) return undefined
        let max = 1, low = Infinity, high = -Infinity
        const first = Math.max(0, Math.floor(view.t0 - track.t0)), last = Math.min(track.dist.length - 1, Math.ceil(view.t1 - track.t0))
        for (let i = first; i <= last; i++) { max = Math.max(max, track.speed[i] * 3.6); low = Math.min(low, track.ele[i]); high = Math.max(high, track.ele[i]) }
        return { max: Math.min(100, Math.ceil(max / 10) * 10), low, high }
    }, [track, view])
}

/** Info texts at their place in the ride: in a removed part it is not where the text will appear */
const textBars = (active: Candidate, placed: PlacedText[], geometry: Geometry) => {
    const own = textsOf(active, useStudio.getState().project), w = Math.max(TEXT_W, geometry.x(geometry.view.t0 + TEXT_SECONDS) - 2), last = geometry.x(active.t1) - TEXT_W - 1
    return placed.map(({ id, text }) => ({ id, a: Math.min(geometry.x(own.find(i => i.id === id)?.t ?? active.t0) + 1, last), w, text, open: needsUser(checkText(placed, id)) }))
}

const useSize = (canvas: RefObject<HTMLCanvasElement | null>) => {
    const [size, setSize] = useState({ w: 800, h: 220 })
    useEffect(() => {
        const observer = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
        observer.observe(canvas.current!.parentElement!)
        return () => observer.disconnect()
    }, [])
    return size
}

const useWheel = (canvas: RefObject<HTMLCanvasElement | null>) => useEffect(() => {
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

/** above the timeline: what can be done with a new cut or a range */
const Bar = ({ active, overview }: { active?: Candidate, overview: boolean }) => {
    const { cutEdge, selection, track } = useStudio()
    if (cutEdge && active) {
        const first = cutEdge.edge === 't0'
        return <div className="bar">
            <strong>{first ? t('Neuer Schnitt ab', 'New cut from') : t('Neuer Schnitt bis', 'New cut to')} {sinceZero(cutEdge.time)}</strong>
            <small>{first ? t('Jetzt das Ende wählen.', 'Now choose its end.') : t('Jetzt den Anfang wählen.', 'Now choose its start.')}</small>
            <button className="right" onClick={() => cutHere(first ? 't1' : 't0')}>{first ? t('Beim aktuellen Bild beenden', 'End at the current picture') : t('Beim aktuellen Bild beginnen', 'Start at the current picture')}</button>
            <button onClick={cancelCut}>{t('Abbrechen', 'Cancel')}</button>
        </div>
    }
    if (selection) return <div className="bar">
        <strong>{duration(selection.t1 - selection.t0)}{track && ` · ${km(currentSample(track, selection.t1)!.dist - currentSample(track, selection.t0)!.dist)}`}</strong>
        {active && <button onClick={() => addCut(selection)}>{t('Herausschneiden', 'Cut out')} <kbd>X</kbd></button>}
        {overview && <button className="primary" onClick={() => addCandidate(selection)}>{t('Als neues Video', 'As new video')} <kbd>S</kbd></button>}
        {active && <button onClick={() => setStep('track')}>{t('Höhe/Geschwindigkeit korrigieren', 'Correct elevation/speed')}</button>}
        <button className="right" onClick={() => setView(selection)}>{t('Auswahl zeigen', 'Show selection')}</button>
    </div>
    return <div className="bar">
        <h2>{active ? active.name : t('Ganze Fahrt', 'Whole ride')}</h2>
        <button className="right" onClick={() => setView(viewRange())}><Icon name="maximize" />{active ? t('Ganzes Video zeigen', 'Show whole video') : t('Alles zeigen', 'Show all')}</button>
    </div>
}

/** what a click means. `open`: a video is open, `tasks`: there are marks for its tasks */
const clickHint = (open: boolean, tasks: boolean) => {
    const { tab, step } = useStudio.getState()
    if (!open) return tab === 'candidates' ? t('Rechtsklick: Video starten oder beenden · Ränder ziehen: Start und Ende ändern', 'Right-click: start or end a video · Drag the edges: change start and end') : t('Klick: dorthin springen', 'Click: go there')
    if (step === 'texts') return t('Marke ziehen: Text verschieben · Rechtsklick: Infotext einfügen, Schnitt beginnen', 'Drag a mark: move the text · Right-click: add an info text, start a cut')
    if (step === 'privacy') return t('Klick auf einen Balken: Stelle zeigen · Rechtsklick: Beginn und Ende ändern · Mausrad: Zoom', 'Click a bar: show the place · Right-click: change start and end · Wheel: zoom')
    const right = tasks ? t('Rechtsklick auf eine Marke: Lösung wählen', 'Right-click a mark: choose a solution') : t('Rechtsklick: Schnitt beginnen oder beenden', 'Right-click: start or end a cut')
    return `${right} · ${t('Klick auf die Schere: Stopp entfernen oder behalten', 'Click the scissors: remove or keep a stop')}`
}
const hintText = (open: boolean, tasks: boolean) => {
    const state = useStudio.getState(), { track, tool, tab } = state
    if (!track) return t('Hier erscheinen Geschwindigkeit und Höhenprofil', 'Speed and elevation will appear here')
    if (tool === 'match') return t('Die Stelle anklicken, an der das Bild aufgenommen wurde', 'Click the place where the picture was taken')
    if (isFixed(state)) return t('Klick: dorthin springen · Rechtsklick: Infotext einfügen · Mausrad: Zoom', 'Click: go there · Right-click: add an info text · Wheel: zoom')
    return `${clickHint(open, tasks)}${tab === 'candidates' ? t(' · Ziehen: Bereich wählen', ' · Drag: select a range') : ''}${t(' · Mausrad: Zoom · Umschalt+Mausrad: verschieben', ' · Wheel: zoom · Shift+wheel: move')}`
}

/** names of the rows */
const Names = ({ open, blurring, limits, eleY }: { open: boolean, blurring: boolean, limits?: Limits, eleY: number }) => {
    const fixed = useStudio(isFixed), cuts = open ? t('Schnitte, Aufg.', 'Cuts, tasks') : t('Stopps', 'Stops')
    return <div className="names">
        <span style={{ top: RULER, height: CANDIDATES }}>{open ? t('Video, Texte', 'Video, texts') : t('Videos', 'Videos')}</span>
        <span style={{ top: CLIP_Y, height: CLIPS }}>{blurring ? t('Unkenntlich', 'Blurred') : t('Aufnahmen', 'Recordings')}</span>
        <span style={{ top: STOP_Y, height: STOPS }}>{fixed ? '' : cuts}</span>
        {limits && <>
            <span style={{ top: TOP }}>{t('Tempo', 'Speed')}<br />0–{num(limits.max)} km/h</span>
            <span style={{ top: eleY }}>{t('Höhe', 'Elevation')}<br />{num(limits.low)}–{num(limits.high)} m</span>
        </>}
    </div>
}

/** about what is under the mouse */
const Tip = ({ hover: { x, t: time, issue, cut }, width }: { hover: Hover, width: number }) => {
    const track = useStudio(s => s.track), here = currentSample(track, time), left = Math.max(0, Math.min(width - 380, x + 12))
    if (issue || cut) return <>
        {issue && <span className="tip" style={{ left }}>{issueText(issue)} · {stateText(issue)}</span>}
        {cut && <span className="tip" style={{ left }}>{cutNote(cut)}</span>}
    </>
    return track && here ? <span className="tip" style={{ left: Math.min(width - 280, x + 12) }}>{clock(time)} · {km(here.dist)} · {num(here.speed * 3.6)} km/h · {num(here.ele)} m · {num(gradientAt(track, here.dist), 1)} %</span> : null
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
    const blurring = !!active && editing === 'privacy', unsearched = useUnsearched(active, blurring), finds = useFindBars(active, blurring), limits = useLimits()
    const canvas = useRef<HTMLCanvasElement>(null)
    const drag = useRef<Drag>(undefined)
    const downX = useRef(0)
    const size = useSize(canvas)
    const [hover, setHover] = useState<Hover>()
    useWheel(canvas)

    const geometry = new Geometry(view, size.w, size.h), timeAt = (px: number) => geometry.timeAt(px)
    const texts = active ? textBars(active, placed, geometry) : []
    const textAt = (px: number, py: number) => tool === 'match' || py < RULER || py >= RULER + CANDIDATES ? undefined : texts.findLast(i => px >= i.a && px <= i.a + i.w)
    /** next to a stop, not on it: both must stay visible and clickable */
    const issueX = (i: Issue) => {
        const middle = geometry.x((i.t0 + i.t1) / 2)
        const px = cuts.map(c => geometry.chip(c)).sort((a, b) => a.a - b.a).reduce((px, c) => px > c.a - ISSUE_R && px < c.b + ISSUE_R ? c.b + ISSUE_R + 1 : px, middle)
        // the stop may fill the view
        return middle >= 0 && middle <= size.w ? Math.min(px, size.w - ISSUE_R) : px
    }

    useEffect(() => {
        const clips = blurring ? [] : shown(placements.map((p, i) => ({ t0: p.t0, t1: p.t1, name: `#${i + 1} ${p.rec.name}` })))
        const references = blurring ? [] : shown(project.sync.references.map(r => ({ t0: r.t, t1: r.t }))).map(r => r.t0)
        drawTimeline(canvas.current!, geometry, {
            track, points, range: fullRange(), limits, time, active, videos: active ? [active] : project.candidates, marked: active?.id ?? (overview ? chosenId : undefined), overview, started, texts, textId,
            clips, references, unsearched, finds, blur: !!project.privacy?.blur, cuts, selectedId, corrections: project.corrections, selection,
            newCut: cutEdge && active && { from: cutEdge.time, to: hover?.t ?? time }, issues: issues.map(issue => ({ issue, x: issueX(issue) })), issueId
        })
    }, [track, points, placements, project, time, view, selection, selectedId, size, limits, active, plan, issueId, started, overview, chosenId, cutEdge, cutEdge && hover?.t, placed, textId, finds, unsearched, blurring])

    const edgeOf = (px: number, i: Interval) => {
        if (Math.abs(px - geometry.x(i.t0)) <= EDGE) return 't0' as const
        return Math.abs(px - geometry.x(i.t1)) <= EDGE ? 't1' as const : undefined
    }
    const videoAt = (px: number): Target | undefined => {
        if (active) {
            const edge = editing === 'range' ? edgeOf(px, active) : undefined
            return edge && { id: active.id, type: 'candidate', edge }
        }
        if (!overview) return undefined
        const list = project.candidates.toSorted((a, b) => Number(b.id === chosenId) - Number(a.id === chosenId))
        const c = list.find(c => edgeOf(px, c)) ?? list.find(c => px > geometry.x(c.t0) && px < geometry.x(c.t1))
        return c && { id: c.id, type: 'candidate', edge: edgeOf(px, c) }
    }
    const findAt = (px: number, py: number): Target | undefined => {
        const selected = finds.find(f => f.id === selectedId), edge = selected && edgeOf(px, selected)
        if (selected && edge) return { id: selected.id, type: 'find', edge }
        const f = finds.findLast(f => { const { a, w, y, h } = geometry.findBar(f); return px >= a - 2 && px <= a + w + 2 && py >= y && py <= y + h })
        return f && { id: f.id, type: 'find' }
    }
    const cutAt = (px: number): Target | undefined => {
        // zoomed out on a long ride they overlap: the closest one is meant
        const near = cuts.map(cut => ({ cut, chip: geometry.chip(cut) })).filter(({ chip }) => px >= chip.a && px <= chip.b).map(({ cut, chip }) => ({ cut, distance: Math.abs(px - (chip.a + chip.b) / 2) }))
        const c = near.toSorted((a, b) => a.distance - b.distance)[0]?.cut
        return c && { id: c.id, type: 'cut', chip: true, edge: active && geometry.x(c.t1) - geometry.x(c.t0) > 4 * EDGE ? edgeOf(px, c) : undefined }
    }
    const hit = (px: number, py: number): Target | undefined => {
        if (tool === 'match') return undefined
        if (py >= RULER && py < RULER + CANDIDATES) return videoAt(px)
        if (blurring && py >= CLIP_Y && py < CLIP_Y + CLIPS) return findAt(px, py)
        if (py >= STOP_Y && py < STOP_Y + STOPS) return cutAt(px)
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
    const cursorAt = (px: number, py: number) => {
        if (tool === 'match') return 'crosshair'
        const target = issueAt(px, py) ? undefined : hit(px, py)
        if (target?.edge) return 'ew-resize'
        return target || issueAt(px, py) || textAt(px, py) ? 'pointer' : 'default'
    }
    const dragEdge = (d: EdgeDrag, at: number) => {
        const group = `edge-${d.id}-${d.edge}`
        if (d.type === 'candidate') { setEdge(d.id, d.edge, at, group); seek(at); return }
        if (d.type === 'find') { setFindEdge(d.id, d.edge === 't0' ? 'from' : 'to', at, group); seek(at); return }
        const item = project.cuts.find(i => i.id === d.id)
        if (!item) return
        const value = d.edge === 't0' ? Math.min(at, item.t1 - 1) : Math.max(at, item.t0 + 1)
        updateCut(d.id, { [d.edge]: value }, group)
        seek(value)
    }
    const dragTo = (d: Drag, px: number) => {
        const at = timeAt(px), moved = Math.abs(px - downX.current)
        if (d.kind === 'pan') {
            const shift = (d.x - px) / size.w * (d.view.t1 - d.view.t0)
            setView({ t0: d.view.t0 + shift, t1: d.view.t1 + shift })
        }
        else if (d.kind === 'select') {
            // a range is for a new video, or for the open one
            if (tab === 'candidates' && !fixed && moved > 4) useStudio.setState({ cutEdge: undefined, selection: { t0: Math.min(d.from, at), t1: Math.max(d.from, at) } })
        }
        else if (moved <= 2) return
        else if (d.kind === 'edge') dragEdge(d, at)
        else moveText(d.id, timeAt(px - d.offset), `move-${d.id}`)
    }
    const move = (e: PointerEvent) => {
        const { px, py } = position(e), d = drag.current
        const over = active || d ? undefined : hit(px, py)
        setHover({ x: px, t: timeAt(px), issue: issueAt(px, py), cut: over?.type === 'cut' ? cuts.find(c => c.id === over.id) : undefined })
        if (d) dragTo(d, px)
        else canvas.current!.style.cursor = cursorAt(px, py)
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

    return <section className="timeline">
        <Bar active={active} overview={overview} />
        <div className="tracks" data-hint={hintText(!!active, issues.length > 0)}>
            <Names open={!!active} blurring={blurring} limits={limits} eleY={geometry.eleY} />
            <div className="canvas">
                <canvas ref={canvas} style={{ width: size.w, height: size.h }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setHover(undefined)} onContextMenu={contextMenu} onDoubleClick={open} />
                {hover && <Tip hover={hover} width={size.w} />}
            </div>
        </div>
    </section>
}
