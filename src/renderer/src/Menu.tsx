import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import type { Join } from '../../core/suggest'
import { type Find, span } from '../../core/privacy'
import { rideTime } from '../../core/job'
import type { Candidate, Cut } from '../../core/types'
import { duration, t } from './i18n'
import {
    activeCandidate, addCandidate, addTextHere, blurHere, cancelCut, cutHere, deleteCandidate, deleteText, endHere, hasPrivacy, inVideo, isEditing, isFixed, type MenuItem, moveCut, moveText, openCandidate, openText, removeItem, routeAlong, seek, setEdge, setFindEdge, setMarker, showRange, sinceZero, splitCandidate, startHere, toggleCut, deleteFind, useStudio
} from './store'

type Place = { clientX: number, clientY: number }

/** seconds: an edge of a cut that is not further away can be moved to a place */
const NEAR = 30

const nameOf = (cut: Cut) => cut.source === 'stop' ? t('Stopp', 'Stop') : t('Schnitt', 'Cut')
const first = (items: MenuItem[]) => items.map((item, i) => i ? item : { ...item, separate: true })
const splitItem = (c: Candidate, time: number): MenuItem => ({ label: t('Hier teilen', 'Split here'), disabled: time < c.t0 + 10 || time > c.t1 - 10, run: () => { seek(time); splitCandidate(c.id) } })

/** a new cut, or a longer one: only in the open video */
const cutItems = (time: number): MenuItem[] => {
    const { cutEdge, selectedId, project: { cuts } } = useStudio.getState(), c = activeCandidate()!
    const begin = { label: t('Schnitt hier beginnen', 'Start cut here'), run: () => cutHere('t0', time) }, end = { label: t('Schnitt hier beenden', 'End cut here'), run: () => cutHere('t1', time) }
    if (cutEdge) {
        const hint = duration(Math.abs(time - cutEdge.time))
        return [...cutEdge.edge === 't0' ? [{ ...end, hint }, begin] : [{ ...begin, hint }, end], { label: t('Neuen Schnitt abbrechen', 'Cancel the new cut'), hint: 'Esc', run: cancelCut }]
    }
    const away = (x: Cut) => Math.max(x.t0 - time, time - x.t1), inside = cuts.filter(x => x.t0 < c.t1 && x.t1 > c.t0 && away(x) > 0)
    const near = inside.find(x => x.id === selectedId) ?? inside.filter(x => away(x) <= NEAR).sort((a, b) => away(a) - away(b))[0]
    if (!near) return [begin, end]
    const name = `${nameOf(near)} ${sinceZero(near.t0)}`
    return [begin, end, time < near.t0
        ? { label: t(`Beginn von ${name} hierher`, `Move start of ${name} here`), run: () => moveCut(near.id, 't0', time) }
        : { label: t(`Ende von ${name} hierher`, `Move end of ${name} here`), run: () => moveCut(near.id, 't1', time) }]
}

/** the line lies on the wrong road: the user shows the right one. `at`: the position that was clicked on the map */
const roadItems = (time: number, at?: { lat: number, lng: number }): MenuItem[] => at && ['track', 'tasks'].includes(useStudio.getState().step) && inVideo(time)
    ? [{ label: t('Strecke über diese Straße führen', 'Route along this road'), run: () => void routeAlong({ t: Math.round(time), lat: at.lat, lng: at.lng }) }] : []

/** For a place of the ride. `current`: it is the picture that is visible already */
const placeItems = (time: number, current: boolean, at?: { lat: number, lng: number }, spot?: { x: number, y: number }): MenuItem[] => {
    const { tab, started, step } = useStudio.getState(), c = activeCandidate()
    const show = current ? [] : [{ label: t('Bild an dieser Stelle zeigen', 'Show the picture of this place'), run: () => seek(time, true) }]
    if (tab !== 'candidates') return show
    if (!c) return [
        { label: started === undefined ? t('Video hier starten', 'Start video here') : t('Neu beginnen', 'Start again'), run: () => startHere(time) },
        { label: t('Video hier beenden', 'End video here'), disabled: started === undefined, hint: started === undefined ? t('zuerst starten', 'start it first') : undefined, run: () => endHere(time) },
        ...first(show)
    ]
    if (step === 'test') return []
    const edges = step === 'range' ? [
        { label: t('Start des Videos hierher', 'Move start of the video here'), run: () => startHere(time) },
        { label: t('Ende des Videos hierher', 'Move end of the video here'), run: () => endHere(time) },
        splitItem(c, time)
    ] : []
    const text = { label: t('Infotext hier einfügen …', 'Add info text here …'), disabled: !inVideo(time), run: () => addTextHere(time) }
    if (isFixed(useStudio.getState())) return [text, ...first(show)]
    const road = roadItems(time, at)
    const blur = spot && hasPrivacy(useStudio.getState()) ? [{ label: t('Hier unkenntlich machen', 'Blur here'), run: () => blurHere(spot) }] : []
    if (step === 'privacy') return [...blur, ...first(cutItems(time)), ...first(show)]
    return [...road, ...road.length ? first(cutItems(time)) : cutItems(time), ...first([text]), ...first(blur), ...first(edges), ...first(show)]
}

const open = (e: Place, title: string, items: MenuItem[]) => {
    // a click in these modes means something else
    if (useStudio.getState().tool !== 'select' || !items.length) return
    useStudio.setState({ menu: { x: e.clientX, y: e.clientY, title, items }, playing: false })
}
export const openMenu = open
/** `spot`: the place in the picture that was clicked */
export const openPlaceMenu = (e: Place, time: number, current = false, at?: { lat: number, lng: number }, spot?: { x: number, y: number }) => open(e, sinceZero(time), placeItems(time, current, at, spot))

/** something that is blurred, `time`: the place that was clicked */
export const openFindMenu = (e: Place, find: Find, time: number) => {
    const { placements } = useStudio.getState(), [begin, end] = span(find).map(at => sinceZero(rideTime(placements, find.file, at) ?? 0))
    useStudio.setState({ selectedId: find.id })
    open(e, `${t('Stelle', 'Blur')} · ${begin} – ${end}`, [
        { label: t('Beginnt hier', 'Starts here'), run: () => setFindEdge(find.id, 'from', time) },
        { label: t('Endet hier', 'Ends here'), run: () => setFindEdge(find.id, 'to', time) },
        { label: t('Löschen', 'Delete'), separate: true, run: () => deleteFind(find.id) }
    ])
}

/** an info text of the open video */
export const openTextMenu = (e: Place, id: string, title: string) => open(e, title, [
    { label: t('Bearbeiten', 'Edit'), run: () => openText(id) },
    { label: t('Zum aktuellen Bild verschieben', 'Move to the current picture'), disabled: !inVideo(useStudio.getState().time), run: () => moveText(id, useStudio.getState().time) },
    { label: t('Löschen', 'Delete'), separate: true, run: () => deleteText(id) }
])

/** a video in the overview, `time`: the place that was clicked */
export const openCandidateMenu = (e: Place, c: Candidate, time: number) => {
    useStudio.setState({ chosenId: c.id })
    open(e, `${c.name} · ${sinceZero(time)}`, [
        { label: t('Bearbeiten', 'Edit'), run: () => openCandidate(c.id) },
        { label: t('Start hierher', 'Move start here'), run: () => setEdge(c.id, 't0', time) },
        { label: t('Ende hierher', 'Move end here'), run: () => setEdge(c.id, 't1', time) },
        splitItem(c, time),
        { label: t('Löschen', 'Delete'), separate: true, run: () => deleteCandidate(c.id) }
    ])
}

/** in the overview */
export const openRecordingMenu = (e: Place, range: { t0: number, t1: number }, time: number) =>
    open(e, sinceZero(time), [...placeItems(time, false), ...useStudio.getState().tab === 'candidates' ? [{ label: t('Video aus dieser Aufnahme', 'Video of this recording'), run: () => addCandidate(range) }] : []])

/** a cut that helps to find start and end of a video */
const edgeItems = (cut: Cut): MenuItem[] => {
    const { started } = useStudio.getState(), stop = cut.source === 'stop', idle = started === undefined
    return [
        { label: stop ? t('Video hinter diesem Stopp starten', 'Start video after this stop') : t('Video hinter diesem Schnitt starten', 'Start video after this cut'), run: () => { seek(cut.t1, true); startHere(cut.t1) } },
        { label: stop ? t('Video vor diesem Stopp beenden', 'End video before this stop') : t('Video vor diesem Schnitt beenden', 'End video before this cut'), disabled: idle, hint: idle ? t('zuerst starten', 'start it first') : undefined, run: () => { seek(cut.t0, true); endHere(cut.t0) } }
    ]
}

/** In the open video a cut can be changed. Everywhere else it only helps to find start and end of a video. */
export const openCutMenu = (e: Place, cut: Cut, time: number, join?: Join) => {
    if (useStudio.getState().tool !== 'select') return
    const title = `${nameOf(cut)} · ${duration(cut.t1 - cut.t0)}`, show = { label: t('Bild zeigen', 'Show the picture'), run: () => { seek(cut.t0 - 2); showRange(cut, 60) } }
    if (!isEditing()) {
        open(e, title, [...useStudio.getState().tab === 'candidates' ? edgeItems(cut) : [], show])
        return
    }
    if (useStudio.getState().step === 'test') return
    useStudio.setState({ selectedId: cut.id })
    open(e, title, [
        { label: t('Beginn hierher', 'Move start here'), run: () => moveCut(cut.id, 't0', time) },
        { label: t('Ende hierher', 'Move end here'), run: () => moveCut(cut.id, 't1', time) },
        { label: cut.enabled ? t('Behalten', 'Keep') : t('Entfernen', 'Remove'), separate: true, run: () => toggleCut(cut.id) },
        ...join ? [join.marker ? { label: t('Ohne Cut-Marker', 'Without cut marker'), run: () => setMarker(cut.id, false) } : { label: t('Mit Cut-Marker', 'With cut marker'), run: () => setMarker(cut.id, true) }] : [],
        show,
        ...cut.source === 'manual' ? [{ label: t('Schnitt löschen', 'Delete the cut'), run: () => removeItem(cut.id) }] : []
    ])
}

export const ContextMenu = ({ x, y, title, items }: { x: number, y: number, title: ReactNode, items: MenuItem[] }) => {
    const box = useRef<HTMLDivElement>(null)
    const close = () => useStudio.setState({ menu: undefined })
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null
        box.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
        const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) close() }
        window.addEventListener('pointerdown', outside, true)
        window.addEventListener('wheel', outside, true)
        return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('wheel', outside, true); before?.focus() }
    }, [])
    const key = (e: KeyboardEvent) => {
        // space and the arrow keys would control the player
        e.stopPropagation()
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (e.key === 'Escape') close()
        if (!step) return
        e.preventDefault()
        const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')]
        all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus()
    }
    // towards the middle of the window: there is always enough space
    const vertical = y > window.innerHeight / 2 ? { bottom: window.innerHeight - y } : { top: y }
    return <div className="menu" role="menu" tabIndex={-1} ref={box} style={{ left: Math.min(x, window.innerWidth - 290), ...vertical }} onKeyDown={key}>
        <strong>{title}</strong>
        {items.map(i => <button key={i.label} role="menuitem" className={i.separate ? 'separate' : ''} disabled={i.disabled} onClick={() => { close(); i.run() }}>{i.label}{i.hint && <small>{i.hint}</small>}</button>)}
    </div>
}
