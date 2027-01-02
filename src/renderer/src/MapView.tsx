import L from 'leaflet'
import { useEffect, useRef, useState } from 'react'
import { LocalPlane } from '../../core/geo'
import { intersect } from '../../core/intervals'
import { keptIntervals } from '../../core/suggest'
import { isRoad } from '../../core/roadMatch'
import { nearestTime, type RideTrack } from '../../core/track'
import type { Candidate, Cut, InfoText, Interval, ReferencePoint } from '../../core/types'
import { COLORS as C } from './gradient'
import { duration, t } from './i18n'
import { ICONS } from './Icon'
import { openCutMenu, openPlaceMenu, openTextMenu } from './Menu'
import { isEmpty } from '../../core/texts'
import { firstLine } from './Texts'
import { activeCandidate, addCorrection, currentSample, matchTime, openText, openTexts, seek, toggleCut, useStudio } from './store'

/** what a stop is, where it cannot be changed */
export const cutNote = (c: Cut) => {
    const length = duration(c.t1 - c.t0)
    if (c.source === 'manual') return `${t('Schnitt', 'Cut')} · ${length}. ${t('Ändern unter „Bearbeiten“.', 'Change it in “Edit”.')}`
    const stop = `${t('Stopp', 'Stop')} · ${length}`
    return c.enabled ? `${stop}. ${t('Wird im Video automatisch entfernt.', 'It is removed from the video automatically.')}` : stop
}

const line = (track: RideTrack, { t0, t1 }: Interval): L.LatLngTuple[] => {
    const res: L.LatLngTuple[] = []
    for (let i = Math.max(0, Math.floor(t0 - track.t0)); i <= Math.min(track.lat.length - 1, Math.ceil(t1 - track.t0)); i++) res.push([track.lat[i], track.lng[i]])
    return res
}

const cutMarker = (track: RideTrack, c: Cut, editing: boolean) => {
    const middle = (c.t0 + c.t1) / 2, s = currentSample(track, middle)!
    const action = c.enabled ? t('entfernt – Klick: behalten', 'removed – click: keep') : t('bleibt – Klick: entfernen', 'kept – click: remove')
    return L.circleMarker([s.lat, s.lng], { radius: editing ? 7 : 5, weight: 2, color: C.app, fillColor: c.enabled || !editing ? C.cut : C.position, fillOpacity: 1, bubblingMouseEvents: false })
        .bindTooltip(editing ? `${duration(c.t1 - c.t0)} · ${action}` : cutNote(c))
        .on('click', () => {
            // while a picture is being matched, a stop is a good place for it
            if (useStudio.getState().tool === 'match') matchTime(nearestTime(track, s.lat, s.lng, middle))
            else if (editing) toggleCut(c.id)
            else seek(middle, true)
        })
        .on('contextmenu', e => openCutMenu(e.originalEvent, c, nearestTime(track, e.latlng.lat, e.latlng.lng, middle)))
}
const referenceMarker = (track: RideTrack, r: ReferencePoint) => {
    const s = currentSample(track, r.t)!
    return L.marker([s.lat, s.lng], { interactive: false, icon: L.divIcon({ className: 'reference', html: `<svg viewBox="0 0 24 24"><path d="${ICONS['map-pin']}" /></svg>`, iconSize: [26, 26], iconAnchor: [13, 24] }) })
}
const textMarker = (track: RideTrack, x: InfoText, selected: boolean) => {
    const s = currentSample(track, x.t)!, title = firstLine(x.text)
    return L.marker([s.lat, s.lng], { title, icon: L.divIcon({ className: `text-mark ${selected ? 'selected' : ''}`, iconSize: [22, 18], html: '<svg viewBox="0 0 22 18"><path d="M5 5.5h12M5 9h12M5 12.5h8" /></svg>' }) })
        .on('click', () => openText(x.id)).on('contextmenu', e => openTextMenu(e.originalEvent, x.id, title))
}

/** The ride, what is filmed of it, and the videos. `scope`: the open video, `chosenId`: the one that is selected in the overview */
const videoLines = (track: RideTrack, { placements, project: { candidates, cuts } }: ReturnType<typeof useStudio.getState>, scope: Candidate | undefined, chosenId: string | undefined) => {
    const ride = { t0: track.t0, t1: track.t1 }, lines: [Interval, L.PolylineOptions][] = [[ride, { color: C.ride, weight: 2, opacity: 0.8 }]]
    for (const k of intersect(keptIntervals(ride, placements, []), scope ?? ride)) lines.push([k, { color: C.ride, weight: 4 }])
    for (const c of scope ? [scope] : candidates) {
        for (const k of keptIntervals(c, placements, scope ? cuts : [])) lines.push([k, { color: C.video, weight: c.id === chosenId ? 8 : 5 }])
    }
    return lines
}

/** what the mouse does on the map */
const mapHint = (tool: string, editing: boolean, step: string) => {
    if (tool !== 'select') return undefined
    if (!editing) return t('Klick: dorthin springen · Rechtsklick: Video starten oder beenden', 'Click: go there · Right-click: start or end a video')
    return step === 'track' || step === 'tasks' ? t('Klick: dorthin springen · Rechtsklick auf eine Straße: Strecke dort entlang führen', 'Click: go there · Right-click a road: route along it') : t('Klick: dorthin springen · Rechtsklick: Schnitt beginnen oder beenden', 'Click: go there · Right-click: start or end a cut')
}

export const MapView = () => {
    const { track, points, placements, project, time, tool, tab, activeId, chosenId, selection, started, step, textId, issueId } = useStudio()
    const box = useRef<HTMLDivElement>(null)
    const map = useRef<L.Map>(undefined)
    const layers = useRef<L.LayerGroup>(undefined)
    const marker = useRef<L.Marker>(undefined)
    const fitted = useRef<unknown>(undefined)
    const [radius, setRadius] = useState(10)
    const [showRaw, setShowRaw] = useState(true)
    const editing = tab === 'candidates' && !!activeCandidate(), overview = tab === 'candidates' && !editing
    // an uncertain place that is selected in the list of tasks
    const otherRoad = editing && step === 'tasks' ? project.corrections.filter(isRoad).flatMap(c => c.uncertain).find(u => `road-${Math.round(u.t0)}` === issueId)?.line : undefined
    const radiusRef = useRef(radius)
    radiusRef.current = radius

    useEffect(() => {
        const m = L.map(box.current!, { preferCanvas: true, zoomControl: true }).setView([50, 9], 5)
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>' }).addTo(m)
        m.attributionControl.setPrefix(false)
        layers.current = L.layerGroup().addTo(m)
        marker.current = L.marker([0, 0], { icon: L.divIcon({ className: 'bike', iconSize: [18, 18] }), zIndexOffset: 1000 })
        marker.current.on('dragend', () => {
            const { track, time } = useStudio.getState()
            const from = currentSample(track, time)
            if (!from) return
            const to = marker.current!.getLatLng(), plane = new LocalPlane(from.lat, from.lng)
            addCorrection({ kind: 'move', t: time, radius: radiusRef.current, east: plane.x(to.lng), north: plane.y(to.lat) })
        })
        m.on('click', e => {
            const { track, tool, time } = useStudio.getState()
            if (!track) return
            const target = nearestTime(track, e.latlng.lat, e.latlng.lng, time)
            if (tool === 'match') matchTime(target)
            else seek(target, true)
        })
        m.on('contextmenu', e => {
            const { track, time } = useStudio.getState()
            if (track) openPlaceMenu(e.originalEvent, nearestTime(track, e.latlng.lat, e.latlng.lng, time), false, e.latlng)
        })
        const observer = new ResizeObserver(() => m.invalidateSize())
        observer.observe(box.current!)
        map.current = m
        return () => { observer.disconnect(); m.remove() }
    }, [])

    useEffect(() => {
        const group = layers.current!
        group.clearLayers()
        if (!track) return
        const add = (range: Interval, style: L.PolylineOptions) => L.polyline(line(track, range), { interactive: false, ...style }).addTo(group)
        const open = tab === 'candidates' ? activeId : undefined, scope = open ? project.candidates.find(c => c.id === open) : undefined
        const visible = (i: Interval) => !scope || (i.t0 < scope.t1 && i.t1 > scope.t0)
        for (const [range, style] of videoLines(track, useStudio.getState(), scope, overview ? chosenId : undefined)) add(range, style)
        // on top of the tracks: it shows where they differ
        if (showRaw && !overview && !otherRoad) L.polyline(points.filter(p => visible({ t0: p.t, t1: p.t })).map(p => [p.lat, p.lng] as L.LatLngTuple), { color: C.app, weight: 2.5, dashArray: '3 4', interactive: false }).addTo(group)
        if (otherRoad) L.polyline(otherRoad, { color: C.focus, weight: 5, dashArray: '6 7', interactive: false }).addTo(group)
        if (selection) add(selection, { color: C.focus, weight: 7, opacity: 0.8 })
        for (const c of project.cuts.filter(visible)) cutMarker(track, c, editing).addTo(group)
        for (const r of project.sync.references.filter(r => visible({ t0: r.t, t1: r.t }))) referenceMarker(track, r).addTo(group)
        const texts = scope && step === 'texts' ? openTexts().filter(x => visible({ t0: x.t, t1: x.t }) && !isEmpty(x.text)) : []
        for (const x of texts) textMarker(track, x, x.id === textId).addTo(group)
    }, [track, points, placements, project.infoTexts, project.rights, step, textId, project.candidates, project.cuts, project.sync.references, selection, showRaw, tab, activeId, chosenId, otherRoad])

    // both roads have to be visible
    useEffect(() => { if (otherRoad) map.current!.fitBounds(L.latLngBounds(otherRoad), { padding: [60, 60], maxZoom: 18, animate: false }) }, [otherRoad])

    // the video that has no end yet, up to the current picture
    const running = started !== undefined && tab === 'candidates' && !activeId && time > started ? Math.floor(time) : undefined
    useEffect(() => {
        if (!track || running === undefined) return
        const dashed = L.polyline(line(track, { t0: started!, t1: running }), { color: C.video, weight: 6, dashArray: '4 9', interactive: false }).addTo(map.current!)
        return () => { dashed.remove() }
    }, [track, started, running])

    useEffect(() => {
        if (!track || fitted.current === points) return
        fitted.current = points
        map.current!.fitBounds(L.latLngBounds(line(track, { t0: track.t0, t1: track.t1 })), { padding: [20, 20] })
    }, [track, points])

    // the open candidate fills the map, and afterwards the whole ride again
    useEffect(() => {
        if (!track || fitted.current !== points) return
        const c = tab === 'candidates' ? project.candidates.find(c => c.id === activeId) : undefined
        map.current!.fitBounds(L.latLngBounds(line(track, c ?? { t0: track.t0, t1: track.t1 })), { padding: [20, 20], animate: false })
    }, [tab === 'candidates' && activeId])

    useEffect(() => {
        const s = currentSample(track, time), m = marker.current!
        if (!s) { m.remove(); return }
        m.setLatLng([s.lat, s.lng]).addTo(map.current!)
        if (!map.current!.getBounds().contains([s.lat, s.lng])) map.current!.panTo([s.lat, s.lng], { animate: false })
    }, [track, time])

    useEffect(() => {
        const m = marker.current!
        if (!track) return
        if (tool === 'move') m.dragging?.enable()
        else m.dragging?.disable()
        m.getElement()?.classList.toggle('movable', tool === 'move')
    }, [tool, track, time])

    return <section className="map">
        <div ref={box} className={`leaflet ${tool}`} data-hint={mapHint(tool, editing, step)} />
        {track && !overview && <div className="map-tools">
            <label><input type="checkbox" checked={showRaw} onChange={e => setShowRaw(e.target.checked)} />{t('GPS-Rohdaten', 'Raw GPS data')}</label>
            {tool === 'move' && <label>{t('Wirkung', 'Range')} ±{radius} s<input type="range" min={3} max={60} value={radius} onChange={e => setRadius(Number(e.target.value))} /></label>}
        </div>}
        {tool !== 'select' && <p className="hint">
            {tool === 'move' ? t('Blauen Punkt an die richtige Stelle ziehen', 'Drag the blue dot to the right place') : t('Wo wurde dieses Bild aufgenommen? Hier oder in der Geschwindigkeitskurve anklicken', 'Where was this picture taken? Click here or in the speed curve')}
            <button onClick={() => useStudio.setState({ tool: 'select' })}>{tool === 'move' ? t('Fertig', 'Done') : t('Abbrechen', 'Cancel')}</button>
        </p>}
    </section>
}
