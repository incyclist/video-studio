import { useEffect, useState } from 'react'
import { locate } from '../../core/job'
import { projectedSize, remainingSeconds } from '../../core/size'
import { isRoad } from '../../core/roadMatch'
import { type Join, newId, removedByCuts } from '../../core/suggest'
import type { Candidate, Correction, Cut, ElevationSource, Interval, RoutePart } from '../../core/types'
import { ExportSettingsForm } from './ExportSettings'
import { Foot, Head } from './Frame'
import { clock, duration, fileSize, km, num, roughly, t } from './i18n'
import { HandoverFoot, HandoverStatus, useExportedRoutes, useHandoverButton } from './Handover'
import { Icon, type IconName } from './Icon'
import {
    addCorrection, chainAll, countryAt, currentSample, edit, endGroup, exportStates, hasPrivacy, isFixed, loadFfmpeg, loadTerrain, markClimbHere, matchToRoad, notify, openCandidate, openFfmpegSetup, removeItem, removeRoadChoice, runExport, runQuick, seek, setEdge, setMarker, setStep, showOverview, showRange, sinceZero, splitCandidate, type Step,
    suggestNewCuts, toggleCut, updateCandidate, useStudio
} from './store'
import { RightsFields } from './Rights'
import { blurCount } from './privacyTexts'
import { PrivacyLine, PrivacyStep, usePrivacyOpen } from './Privacy'
import { TasksStep } from './Tasks'
import { TextsStep, useTexts } from './Texts'
import { Info, type Plan, Slider, TimeInput, usePlan, useThumbnail } from './widgets'

type Props = { candidate: Candidate, plan: Plan }
type OfCandidate = { candidate: Candidate }
const quoted = (name: string) => t(`„${name}“`, `“${name}”`)
const overlaps = (a: Interval, b: Interval) => a.t0 < b.t1 && a.t1 > b.t0

const RangeStep = ({ candidate: c, plan }: Props) => {
    const { time, track } = useStudio()
    const edge = (key: 't0' | 't1', label: string) => <div className="card">
        <strong>{label}</strong>
        <small>{t('Zeit in der Fahrt', 'Time in the ride')}</small>
        <div className="row"><TimeInput label={label} value={c[key]} onChange={v => { setEdge(c.id, key, v); seek(v, true) }} />
            {[-10, -1, 1, 10].map(d => <button key={d} onClick={() => { setEdge(c.id, key, c[key] + d, `edge-${key}`); seek(c[key] + d, true) }}>{d > 0 ? '+' : '−'}{Math.abs(d)} s</button>)}</div>
        <div className="row"><button onClick={() => setEdge(c.id, key, time)}>{t('Aktuelles Bild übernehmen', 'Use current picture')}</button>
            <button onClick={() => { seek(c[key], true); showRange({ t0: c[key], t1: c[key] }, 60) }}>{t('Zeigen', 'Show')}</button></div>
        <small>{clock(c[key])} · {km(currentSample(track, c[key])!.dist)}</small>
    </div>
    return <>
        <p className="muted">{t('Die Ränder lassen sich auch in der Zeitleiste ziehen (blauer Balken).', 'The edges can be dragged in the timeline as well (blue bar).')}</p>
        {edge('t0', t('Start', 'Start'))}
        {edge('t1', t('Ende', 'End'))}
        {!plan.kept.length && <Info kind="warn">{t('In diesem Bereich gibt es keine Aufnahme.', 'There is no recording in this range.')}</Info>}
        <button disabled={time < c.t0 + 10 || time > c.t1 - 10} onClick={() => splitCandidate(c.id)}>{t('Beim aktuellen Bild in zwei Videos teilen', 'Split into two videos at the current picture')}</button>
    </>
}

const MarkerSelect = ({ join: { key: id, automatic } }: { join: Join }) => {
    const { project: { markers } } = useStudio(), value = markers[id]
    let choice = 'auto'
    if (value !== undefined) choice = value ? 'yes' : 'no'
    return <label className="marker" title={t('Schreibt einen <cut> in die XML, damit Incyclist den Positionswechsel kennt', 'Writes a <cut> to the XML, so that Incyclist knows about the change of position')}>Cut-Marker<select value={choice} onChange={e => setMarker(id, e.target.value === 'auto' ? undefined : e.target.value === 'yes')}>
            <option value="auto">{automatic ? t('automatisch: ja', 'automatic: yes') : t('automatisch: nein', 'automatic: no')}</option><option value="yes">{t('ja', 'yes')}</option><option value="no">{t('nein', 'no')}</option></select></label>
}

const StopsStep = ({ candidate: c, plan }: Props) => {
    const { track, placements, project, selectedId } = useStudio(), { cuts, stops } = project
    const [video, setVideo] = useState(''), [state, setState] = useState('')
    const [from, setFrom] = useState<number>(), [to, setTo] = useState<number>(), [min, setMin] = useState(0)
    const set = (change: Partial<typeof stops>) => edit({ stops: { ...stops, ...change } }, 'stops')
    const videoOf = (i: Interval) => placements.findIndex(p => overlaps(i, p))
    const shown = cuts.filter(cut => overlaps(cut, c) && (!video || placements[videoOf(cut)]?.rec.id === video) && (!state || cut.enabled === (state === 'cut'))
        && cut.t1 >= (from ?? -Infinity) && cut.t0 <= (to ?? Infinity) && cut.t1 - cut.t0 >= min).sort((a, b) => Number(b.source === 'manual') - Number(a.source === 'manual') || a.t0 - b.t0)
    const off = plan.joins.filter(j => j.kind === 'off')
    const removed = removedByCuts(c, placements, cuts), others = project.candidates.filter(o => o.id !== c.id)
    const own = cuts.filter(cut => cut.source === 'manual' && removedByCuts(c, placements, [cut]).count).length, stopped = removed.count - own
    const more = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
    const show = (i: Interval, id?: string) => { useStudio.setState({ selectedId: id, playing: false }); seek(i.t0 - 2); showRange(i, 60) }
    const many = (enabled: boolean) => edit({ cuts: cuts.map(x => shown.includes(x) ? { ...x, enabled } : x) })
    const row = (cut: Cut) => {
        const join = plan.joins.find(j => j.key === cut.id), n = videoOf(cut), also = others.filter(o => overlaps(cut, o)).map(o => quoted(o.name)).join(', ')
        return <div className={`item stop ${cut.id === selectedId ? 'selected' : ''}`} key={cut.id}>
            <button className={`toggle ${cut.enabled ? 'on' : ''}`} aria-pressed={cut.enabled} onClick={() => toggleCut(cut.id)}>{cut.enabled ? <><Icon name="scissors" />{t('entfernt', 'removed')}</> : t('bleibt', 'kept')}</button>
            <button className="link" onClick={() => show(cut, cut.id)}>{cut.source === 'stop' ? t('Stopp', 'Stop') : t('Schnitt', 'Cut')} {km(currentSample(track, cut.t0)!.dist)}<small>{n >= 0 && `#${n + 1} · `}{sinceZero(cut.t0)} · {t('Dauer', 'length')} {duration(cut.t1 - cut.t0)}{also && ` · ${t('gilt auch in', 'also applies in')} ${also}`}</small></button>
            {cut.source === 'manual' && <button className="close" title={t('Löschen', 'Delete')} onClick={() => removeItem(cut.id)}><Icon name="x" /></button>}
            {cut.id === selectedId && join && <MarkerSelect join={join} />}
        </div>
    }
    return <>
        <h2>{removed.count ? `${t('Schon entfernt', 'Already removed')}: ${more(stopped, t('Stopp', 'stop'), t('Stopps', 'stops'))}, ${more(own, t('eigener Schnitt', 'cut of your own'), t('eigene Schnitte', 'cuts of your own'))}` : t('Nichts entfernt.', 'Nothing removed.')}</h2>
        <p className="muted">{removed.count > 0 && `${t('Zusammen', 'In total')} ${duration(removed.seconds)}. `}{t('Stopps findet Video Studio von selbst, hier musst du nur etwas tun, wenn etwas nicht passt.', 'Video Studio finds stops by itself. You only need to do something here if one is wrong.')}</p>
        <details open={!!video || !!state || from !== undefined || to !== undefined || min > 0}><summary>{t('Filter', 'Filter')} ({shown.length}/{cuts.filter(cut => overlaps(cut, c)).length})</summary>
            <label className="field">{t('Aufnahme', 'Recording')}<select value={video} onChange={e => setVideo(e.target.value)}><option value="">{t('Alle', 'All')}</option>{placements.map((p, i) => overlaps(p, c) && <option key={p.rec.id} value={p.rec.id}>#{i + 1} {p.rec.name}</option>)}</select></label>
            <div className="field">{t('Zeit', 'Time')}<span className="row"><TimeInput zero={c.t0} label={t('von', 'from')} value={from ?? c.t0} onChange={setFrom} />–<TimeInput zero={c.t0} label={t('bis', 'to')} value={to ?? c.t1} onChange={setTo} /></span></div>
            <label className="field">{t('Mindestdauer', 'Min. length')}<span className="row"><input type="number" min={0} value={min} aria-label={t('Mindestdauer', 'Min. length')} onChange={e => setMin(Number(e.target.value))} /> s</span></label>
            <label className="field">{t('Zustand', 'State')}<select value={state} onChange={e => setState(e.target.value)}><option value="">{t('Alle', 'All')}</option><option value="cut">{t('entfernt', 'removed')}</option><option value="keep">{t('bleibt', 'kept')}</option></select></label>
            <button onClick={() => { setVideo(''); setState(''); setFrom(undefined); setTo(undefined); setMin(0) }}>{t('Filter zurücksetzen', 'Reset filter')}</button>
        </details>
        <div className="list">{shown.map(row)}</div>
        {shown.length > 1 && <div className="row gap"><button onClick={() => many(true)}>{t('Alle gezeigten entfernen', 'Remove all shown')}</button><button onClick={() => many(false)}>{t('Alle behalten', 'Keep all')}</button></div>}
        {!shown.length && <p className="muted">{t('Keine Stopps.', 'No stops.')}</p>}
        {off.length > 0 && <><h3>{t('Kamera war aus', 'Camera was off')}</h3>
            {off.map(j => <div className="item stop" key={j.key}><button className="link" onClick={() => show(j)}>{t('Sprung um', 'Jump of')} {num(j.distance)} m<small>{sinceZero(j.t0)} · {t('Pause', 'break')} {duration(j.t1 - j.t0)}</small></button><MarkerSelect join={j} /></div>)}</>}
        <h3 className="with-icon"><Icon name="scissors" />{t('Etwas herausschneiden', 'Cut something out')}</h3>
        <p className="muted">{t('Rechtsklick auf die erste Stelle: „Schnitt hier beginnen“, dann auf die zweite: „Schnitt hier beenden“. Oder in der Zeitleiste einen Bereich aufziehen.', 'Right-click the first place: “Start cut here”, then the second: “End cut here”. Or drag a range in the timeline.')}</p>
        <details><summary>{t('Stopps neu suchen', 'Search stops again')}</summary>
            <Slider label={t('Stillstand unter', 'Standing below')} value={stops.stopSpeed} min={1} max={8} step={0.5} unit="km/h" onChange={stopSpeed => set({ stopSpeed, slowSpeed: Math.max(stops.slowSpeed, stopSpeed) })} />
            <Slider label={t('Schnitt erweitern bis', 'Extend the cut up to')} value={stops.slowSpeed} min={3} max={20} step={0.5} unit="km/h" onChange={slowSpeed => set({ slowSpeed: Math.max(slowSpeed, stops.stopSpeed) })} />
            <Slider label={t('Mindestdauer', 'Minimum duration')} value={stops.minDuration} min={1} max={30} unit="s" onChange={minDuration => set({ minDuration })} />
            <button onClick={suggestNewCuts}>{t('Suchen (deine Änderungen bleiben)', 'Search (keeps your changes)')}</button>
        </details>
    </>
}

const TrackStep = ({ candidate: c }: OfCandidate) => {
    const { track, project, tool, terrain, selection } = useStudio()
    const [max, setMax] = useState(10), [delta, setDelta] = useState(5)
    const { stats } = track!, s = project.track
    const set = (change: Partial<typeof s>, group?: string) => edit({ track: { ...s, ...change } }, group)
    const source = async (eleSource: ElevationSource) => {
        if (eleSource !== 'recorded' && !terrain && !await loadTerrain()) return
        set({ eleSource })
    }
    const names: Record<Correction['kind'], string> = {
        road: t('An Straße angepasst', 'Matched to road'), gps: t('GPS behalten', 'Keep GPS'),
        move: t('Position verschoben', 'Position moved'), straight: t('GPS begradigt', 'GPS straightened'), 'speed-linear': t('Geschwindigkeit ausgeglichen', 'Speed evened out'),
        'climb-start': t('Steigung beginnt', 'Climb starts'), 'climb-end': t('Steigung endet', 'Climb ends'),
        'ele-linear': t('Steigung konstant', 'Constant gradient'), 'ele-shift': t('Höhe geändert', 'Elevation changed'), 'ele-smooth': t('Profil geglättet', 'Profile smoothed'), 'ele-limit': t('Steigung begrenzt', 'Gradient limited')
    }
    const time = (x: Correction) => 't' in x ? x.t : x.t0
    const corrections = project.corrections.filter(x => time(x) >= c.t0 - 60 && time(x) <= c.t1 + 60)
    const tool_ = (label: string, hint: string, apply: (r: Interval) => void) => <button disabled={!selection} title={hint} onClick={() => apply(selection!)}>{label}</button>
    const hasRoad = !!selection && corrections.some(x => isRoad(x) && x.parts.some(p => p.at[0][0] < selection.t1 && p.at.at(-1)![0] > selection.t0))
    return <>
        <h3>{t('Strecke auf die Straße legen', 'Put the track on the road')}</h3>
        <p className="muted">{t('Verschiebt die GPS-Punkte auf die gefahrene Straße. Das Abspieltempo bleibt gleich. Lädt Straßen von OpenStreetMap (Internet nötig).', 'Moves the GPS points onto the road that was ridden. The playback speed stays the same. Loads roads from OpenStreetMap (needs internet).')}</p>
        <button onClick={() => void matchToRoad()}>{selection ? t('Bereich an Straße anpassen', 'Match range to road') : t('Ganzes Video an Straße anpassen', 'Match whole video to road')}</button>

        <h3>{t('Steigung an das Bild anpassen', 'Match a climb with the picture')}</h3>
        <p className="muted">{t('Im Video zum Anfang oder Ende einer Steigung gehen und markieren. Das Profil wird so verschoben, dass die Steigung genau zwischen den Punkten liegt.', 'Go to the start or end of a climb in the video and mark it. The profile is moved so that the climb lies exactly between the points.')}</p>
        <div className="row wrap"><button onClick={() => markClimbHere('start')}>◢ {t('Steigung beginnt hier', 'Climb starts here')}</button><button onClick={() => markClimbHere('end')}>{t('Steigung endet hier', 'Climb ends here')} ◣</button></div>

        <h3>{t('Bereich korrigieren', 'Correct a range')}</h3>
        {selection ? <p>{duration(selection.t1 - selection.t0)} · {km(currentSample(track, selection.t1)!.dist - currentSample(track, selection.t0)!.dist)}</p> : <Info>{t('Bereich in der Zeitleiste aufziehen (oder I / O drücken).', 'Drag a range in the timeline (or press I / O).')}</Info>}
        <div className="tools">
            <small>{t('Geschwindigkeit', 'Speed')}</small>
            {tool_(t('Ausgleichen', 'Even out'), t('Verschiebt die Punkte entlang der Strecke, bis sich die Geschwindigkeit gleichmäßig ändert', 'Moves the points along the road until the speed changes evenly'), r => addCorrection({ kind: 'speed-linear', ...r }))}
            <small>{t('Höhenprofil', 'Elevation profile')}</small>
            {tool_(t('Glätten', 'Smooth'), t('Mehrmals anwenden für mehr Wirkung', 'Apply several times for more effect'), r => addCorrection({ kind: 'ele-smooth', ...r, length: 200 }))}
            {tool_(t('Konstante Steigung', 'Constant gradient'), t('z.B. für Tunnel und Brücken', 'e.g. for tunnels and bridges'), r => addCorrection({ kind: 'ele-linear', ...r }))}
            <span className="row">{tool_(t('Steigung begrenzen auf', 'Limit gradient to'), t('Entfernt Spitzen, Start- und Endhöhe bleiben', 'Removes spikes, keeps the height at start and end'), r => addCorrection({ kind: 'ele-limit', ...r, max }))}<input type="number" min={0} max={40} value={max} aria-label="%" onChange={e => setMax(Number(e.target.value))} /> %</span>
            <span className="row">{tool_(t('Mitte anheben um', 'Raise the middle by'), t('Negativ: absenken', 'Negative: lower'), r => addCorrection({ kind: 'ele-shift', ...r, delta }))}<input type="number" value={delta} aria-label={t('Meter', 'metres')} onChange={e => setDelta(Number(e.target.value))} /> m</span>
            <small>{t('Position', 'Position')}</small>
            {tool_(t('GPS begradigen', 'Straighten GPS'), t('Ersetzt die Positionen durch eine gerade Linie', 'Replaces the positions by a straight line'), r => addCorrection({ kind: 'straight', ...r }))}
            <button disabled={!hasRoad} title={t('Nimmt hier wieder die GPS-Linie statt der Straße', 'Uses the GPS line here again instead of the road')} onClick={() => addCorrection({ kind: 'gps', ...selection! })}>{t('GPS behalten', 'Keep GPS')}</button>
            <button className={tool === 'move' ? 'active' : ''} onClick={() => useStudio.setState({ tool: tool === 'move' ? 'select' : 'move', playing: false })}>{t('Punkt auf der Karte verschieben', 'Move a point on the map')}</button>
        </div>
        {corrections.length > 0 && <><h3>{t('Korrekturen', 'Corrections')} ({corrections.length})</h3>
            {corrections.map(x => <div className="item" key={x.id}><button className="link" onClick={() => { seek(time(x)); showRange('t' in x ? { t0: x.t, t1: x.t } : x, 60) }}>{names[x.kind]}<small>{sinceZero(isRoad(x) ? Math.max(c.t0, x.t0) : time(x))}{isRoad(x) && x.missing >= 50 && ` · ${km(x.missing)} GPS`}{x.kind === 'ele-shift' && ` · ${num(x.delta)} m`}{x.kind === 'ele-limit' && ` · ${num(x.max)} %`}</small></button><button className="close" title={t('Entfernen', 'Remove')} onClick={() => removeItem(x.id)}><Icon name="x" /></button></div>)}
            {corrections.filter(isRoad).flatMap(x => x.choices).filter(x => x.t >= c.t0 && x.t <= c.t1).map(x => <div className="item" key={x.id}><button className="link" onClick={() => { seek(x.t); showRange({ t0: x.t, t1: x.t }, 60) }}>{t('Andere Straße gewählt', 'Other road chosen')}<small>{sinceZero(x.t)}</small></button><button className="close" title={t('Entfernen', 'Remove')} onClick={() => void removeRoadChoice(x.id)}><Icon name="x" /></button></div>)}</>}

        <details><summary>{t('Glättung der ganzen Fahrt', 'Smoothing of the whole ride')}</summary>
            <table><thead><tr><th /><th>{t('Aufzeichnung', 'Recording')}</th><th>{t('Bereinigt', 'Cleaned')}</th></tr></thead><tbody>
                <tr><td>{t('Distanz', 'Distance')}</td><td>{km(stats.rawDistance)}</td><td>{km(stats.distance)}</td></tr>
                <tr><td>{t('Anstieg', 'Ascent')}</td><td>{num(stats.rawAscent)} m</td><td>{num(stats.ascent)} m</td></tr>
                <tr><td>{t('GPS-Ausreißer', 'GPS outliers')}</td><td>{stats.outliers}</td><td>0</td></tr>
            </tbody></table>
            <Slider label={t('GPS-Glättung', 'GPS smoothing')} value={s.gpsNoise} min={1} max={15} unit="m" onChange={gpsNoise => set({ gpsNoise }, 'gps')} />
            <Slider label={t('Höhen-Glättung', 'Elevation smoothing')} value={s.eleSmoothing} min={20} max={400} step={10} unit="m" onChange={eleSmoothing => set({ eleSmoothing }, 'ele')} />
            {([['recorded', t('Höhe aus der Aufzeichnung', 'Elevation of the recording')], ['combined', t('Aufzeichnung + Geländemodell', 'Recording + terrain model')], ['terrain', t('Nur Geländemodell', 'Terrain model only')]] as const).map(([id, label]) =>
                <label key={id} className="radio"><input type="radio" name="ele" disabled={id === 'combined' && !stats.hasElevation} checked={s.eleSource === id} onChange={() => source(id)} />{label}</label>)}
            <p className="muted">{t('Für das Geländemodell werden Höhenkacheln der Umgebung aus dem Internet geladen (AWS Terrain Tiles).', 'The terrain model loads elevation tiles of the area from the internet (AWS Terrain Tiles).')}</p>
        </details>
    </>
}

/** the next video is not in this project, only its id is known */
const outsideName = (c: Candidate) => c.nextOutside === c.id ? t('diese Route noch einmal', 'this route again') : t('wie in der ursprünglichen Route', 'as in the original route')

const MetaStep = ({ candidate: c }: OfCandidate) => {
    const { project: { candidates }, time, placements, selection } = useStudio()
    const privacy = useStudio(hasPrivacy), fixed = useStudio(isFixed), { picture, lost } = useThumbnail(c), update = (change: Partial<Candidate>, group?: string) => updateCandidate(c.id, change, group && `${group}-${c.id}`)
    const inside = time >= c.t0 && time <= c.t1 && !!locate(placements, time)
    const detected = countryAt(c.t0), language = [...new Set([c.localized?.title?.lang, c.localized?.description?.lang].filter(Boolean))].join(', ')
    const part = (id: string, change: Partial<RoutePart>, group?: string) => update({ parts: c.parts.map(p => p.id === id ? { ...p, ...change } : p) }, group)
    const chooseNext = (value: string) => {
        if (value === c.nextOutside) update({ next: undefined })
        else update(value ? { next: value } : { next: undefined, nextOutside: undefined })
    }
    const image = async () => {
        if ((await loadFfmpeg()).state !== 'ok') { openFfmpegSetup(); return }
        const file = await window.studio.chooseImage()
        if (!file) return
        try { await window.studio.thumbnail(file, 0); update({ previewImage: file }) }
        catch { notify(t('Dieses Bild kann nicht gelesen werden (möglich sind JPG, PNG und WebP). Es bleibt beim bisherigen Vorschaubild.', 'This picture can’t be read (JPG, PNG and WebP are possible). The previous preview image is still used.')) }
    }
    return <>
        <label className="field">{t('Titel', 'Title')}<input value={c.name} onChange={e => update({ name: e.target.value }, 'name')} onBlur={endGroup} /></label>
        {(c.localized?.title || c.localized?.description) && <p className="muted">{t(`Hier änderst du nur die Sprache „${language}“. Die anderen Sprachen der Route bleiben, wie sie sind.`, `Here you only change the language “${language}”. The other languages of the route stay as they are.`)}</p>}
        <label className="field">{t('Land', 'Country')}<span className="row"><input className="country" value={c.country} maxLength={2} placeholder="DE" onChange={e => update({ country: e.target.value.toUpperCase() }, 'country')} onBlur={endGroup} />
            {detected && c.country === detected ? <small>{t('automatisch erkannt', 'detected automatically')}</small> : detected && <button onClick={() => update({ country: detected })}>{t('Erkannt', 'Detected')}: {detected}</button>}</span></label>
        <label className="field column">{t('Beschreibung', 'Description')}<textarea rows={2} value={c.description} onChange={e => update({ description: e.target.value }, 'description')} onBlur={endGroup} /></label>
        <label className="field">Next-Video<select value={c.next ?? c.nextOutside ?? ''} onChange={e => chooseNext(e.target.value)}><option value="">{t('– keins –', '– none –')}</option>{c.nextOutside && <option value={c.nextOutside}>{outsideName(c)}</option>}{candidates.filter(o => o.id !== c.id).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        {candidates.length > 1 && <button title={t('Nach jedem Video folgt das nächste der Fahrt', 'Every video is followed by the next one of the ride')} onClick={chainAll}>{t('Alle Videos verketten', 'Chain all videos')}</button>}

        <h3>{t('Vorschaubild', 'Preview image')} (384×216)</h3>
        {picture ? <img className="preview" src={picture} alt={t('Vorschaubild', 'Preview image')} /> : <div className="noimage">{t('Kein Vorschaubild', 'No preview image')}</div>}
        {lost && <Info kind="warn">{t('Das gewählte Bild wurde nicht gefunden oder kann nicht gelesen werden.', 'The chosen picture was not found or can’t be read.')}</Info>}
        {privacy && <p className="muted">{t('Importierte Bilder werden nicht unkenntlich gemacht.', 'Imported images are not blurred.')}</p>}
        <div className="row wrap gap"><button disabled={!inside} onClick={() => update({ previewT: time, previewImage: undefined })}>{t('Aktuelles Bild', 'Current picture')}</button><button onClick={image}>{t('Bild importieren …', 'Import image …')}</button>
            {c.previewImage ? <button onClick={() => update({ previewImage: undefined })}>{t('Wieder aus dem Film', 'From the film again')}</button> : <button onClick={() => seek(c.previewT, true)}>{t('Im Film zeigen', 'Show in film')}</button>}</div>

        <RightsFields candidate={c} />

        {!fixed && <><h3>{t('Segmente (optional)', 'Segments (optional)')}</h3>
        <p className="muted">{t('Teile der Strecke, die man in Incyclist einzeln auswählen kann, z.B. ein Anstieg.', 'Parts of the route that can be selected in Incyclist, e.g. a climb.')}</p>
        {c.parts.map(p => <div className="card" key={p.id}><input value={p.name} aria-label={t('Name', 'Name')} onChange={e => part(p.id, { name: e.target.value }, 'part')} onBlur={endGroup} /><button className="close" title={t('Entfernen', 'Remove')} onClick={() => update({ parts: c.parts.filter(o => o.id !== p.id) })}><Icon name="x" /></button>
            <div className="row"><TimeInput zero={c.t0} label={t('Start', 'Start')} value={p.t0} onChange={v => part(p.id, { t0: Math.max(c.t0, Math.min(v, p.t1 - 5)) })} />–<TimeInput zero={c.t0} label={t('Ende', 'End')} value={p.t1} onChange={v => part(p.id, { t1: Math.min(c.t1, Math.max(v, p.t0 + 5)) })} /><button onClick={() => { showRange(p); seek(p.t0) }}>{t('Zeigen', 'Show')}</button></div></div>)}
        <button disabled={!selection} title={t('Bereich in der Zeitleiste aufziehen', 'Drag a range in the timeline')} onClick={() => { update({ parts: [...c.parts, { id: newId(), name: `${t('Segment', 'Segment')} ${c.parts.length + 1}`, t0: Math.max(c.t0, selection!.t0), t1: Math.min(c.t1, selection!.t1) }].filter(p => p.t1 > p.t0) }); useStudio.setState({ selection: undefined }) }}>{selection ? t('Auswahl als Segment', 'Selection as segment') : t('Segment: zuerst Bereich in der Zeitleiste aufziehen', 'Segment: drag a range in the timeline first')}</button></>}
    </>
}

/** what is left to do for each video; looks for the files again when the user comes back to the app */
const useExportStates = () => {
    const { project, placements, track } = useStudio(), [states, setStates] = useState<Awaited<ReturnType<typeof exportStates>>>({})
    useEffect(() => {
        let active = true
        const look = () => void exportStates().then(s => { if (active) setStates(s) })
        const timer = setTimeout(look, 200)
        window.addEventListener('focus', look)
        return () => { active = false; clearTimeout(timer); window.removeEventListener('focus', look) }
    }, [project, placements, track])
    return states
}

const Exporting = ({ progress: p }: { progress: NonNullable<ReturnType<typeof useStudio.getState>['exportProgress']> }) => {
    const left = remainingSeconds((Date.now() - p.since) / 1000, p.overall), size = projectedSize(p.bytes, p.overall)
    return <div className="exporting"><progress value={p.overall} />
        <div className="row"><small>{t('Video', 'Video')} {p.item + 1}/{p.total} · {p.step === 'video' ? `${num(p.progress * 100)} %` : t('wird fertiggestellt', 'finishing')}{left !== undefined && ` · ${t('noch', 'still')} ${roughly(left)}`}{size !== undefined && ` · ${t('insgesamt etwa', 'about')} ${fileSize(size)}${t('', ' in total')}`}</small>
            <button className="right" onClick={() => window.studio.cancelExport()}>{t('Abbrechen', 'Cancel')}</button></div></div>
}

/** why videos are encoded again, or not */
const exportNote = (states: (string | undefined)[], single: boolean, privacy: boolean) => {
    const ready = states.filter(s => s === 'ready').length
    if (!single) return ready > 0 && t(`${ready} von ${states.length} Videos ${ready === 1 ? 'ist' : 'sind'} schon fertig und ${ready === 1 ? 'wird' : 'werden'} nicht neu berechnet.`, `${ready} of ${states.length} videos ${ready === 1 ? 'is' : 'are'} ready and not encoded again.`)
    if (states[0] !== 'changed') return undefined
    return privacy ? t('Start, Ende, Schnitte, unkenntliche Stellen oder Format sind anders als beim letzten Export: Das Video wird neu berechnet.', 'Start, end, cuts, blurs or format are not the same as in the last export: the video is encoded again.')
        : t('Start, Ende, Schnitte oder Format sind anders als beim letzten Export: Das Video wird neu berechnet.', 'Start, end, cuts or format are not the same as in the last export: the video is encoded again.')
}

/** `only`: one candidate, otherwise all */
export const ExportButton = ({ only }: { only?: string }) => {
    const { project: { candidates, imported, exports }, exportProgress: p } = useStudio(), n = candidates.length, states = useExportStates(), exportedFiles = useExportedRoutes(), privacy = useStudio(hasPrivacy)
    if (p) return <Exporting progress={p} />
    const all = candidates.filter(c => !only || c.id === only).map(c => states[c.id]), ready = all.filter(s => s === 'ready').length
    if (ready && imported?.foreign && all.length === 1 && exports?.[candidates[0].id]?.imported) return <>
        <button className="primary" onClick={() => runExport(only, true)}><Icon name="save" />{t('Als Incyclist-Route speichern', 'Save as Incyclist route')}</button>
        <p className="muted foot-note">{t('Die neuen Dateien kommen neben das Video. Das Video und die ursprüngliche Route bleiben unverändert.', 'The new files are written next to the video. The video and the original route stay as they are.')} <button className="link inline" onClick={() => runExport(only)}>{t('In anderen Ordner …', 'To another folder …')}</button></p>
    </>
    const routes = candidates.filter(c => !only || c.id === only).flatMap(c => exportedFiles[c.id] ?? [])
    if (ready && ready === all.length) return <HandoverFoot routes={routes} only={only} />
    const note = exportNote(all, !!only || all.length === 1, privacy)
    return <><button className="primary" onClick={() => runExport(only)}><Icon name="upload" />{only ? t('Dieses Video exportieren …', 'Export this video …') : t(`${n} Videos exportieren …`, `Export ${n} videos …`)}</button>{note && <p className="muted foot-note">{note}</p>}</>
}

/** the videos that have been exported, just now or before */
export const ExportResult = ({ only }: { only?: string }) => {
    const { exportProgress, exported, incyclist, project: { candidates } } = useStudio(), routes = useExportedRoutes(), states = useExportStates(), missing = Object.values(exported).some(e => e.missing && (!only || e.id === only))
    const cards = candidates.filter(c => !only || c.id === only).flatMap(c => exported[c.id] || routes[c.id] && states[c.id] !== undefined && states[c.id] !== 'new' ? [{ c, made: exported[c.id], route: routes[c.id] }] : [])
    if (exportProgress || !cards.length) return null
    return <>{missing
        ? <Info>{t('XML, GPX und Vorschaubild sind geschrieben. Das Video fehlt noch: Importiere den Ordner erst danach in Incyclist.', 'XML, GPX and preview image are written. The video is still missing: import the folder in Incyclist only after that.')}</Info>
        : incyclist?.app === 'missing' && cards.some(c => c.made) && <Info kind="good">{t('Fertig! In Incyclist den Ordner importieren.', 'Done! Import the folder in Incyclist.')}</Info>}
        {cards.map(({ c, made, route }) => <div className="card" key={c.id}><strong>{c.name}</strong>
            {made && <small>{km(made.distance)} · {num(made.ascent)} {t('hm', 'm up')} · {duration(made.duration)}</small>}
            {route && !made?.missing && <small className="path">{t('Ordner', 'Folder')}: {route.dir} · {fileSize(route.size)}</small>}
            {made?.blurs !== undefined && <small>{made.blurs ? blurCount(made.blurs) : t('Gesichter nicht unkenntlich', 'Faces not blurred')}</small>}
            {made?.missing && <small>{t('Es fehlt', 'Missing')}: {made.base}.mp4</small>}
            {route && !made?.missing && <HandoverStatus route={route} changed={states[c.id] === 'changed'} />}
            <button onClick={() => window.studio.reveal(made?.xml ?? route!.xml)}>{t('Im Ordner zeigen', 'Show in folder')}</button></div>)}</>
}

const QuickButton = ({ only }: { only?: string }) => useStudio(s => s.exportProgress) ? null :
    <button className="quick" title={t('Klein (480p) und schnell berechnet, um das Ergebnis vor dem Export in Incyclist anzusehen', 'Small (480p) and created fast, to see the result in Incyclist before the export')} onClick={() => runQuick(only)}><Icon name="play" />{only ? t('Schnellvorschau', 'Quick preview') : t('Schnellvorschau aller Videos', 'Quick preview of all videos')}</button>

const QuickResult = ({ only }: { only?: string }) => {
    const { exportProgress, quick, project: { candidates }, incyclist } = useStudio(), done = Object.values(quick).filter(e => !only || e.id === only)
    const all = done.length === (only ? 1 : candidates.length), next = useHandoverButton(all ? done : [], only, true), button = next === 'done' ? undefined : next
    if (exportProgress || !done.length) return null
    return <><Info kind="good">{incyclist?.app === 'missing' ? t('Schnellvorschau fertig: Importiere sie in Incyclist. Die nächste ersetzt sie.', 'Quick preview ready: import it in Incyclist. The next one replaces it.') : t('Schnellvorschau fertig: So siehst du die Route vor dem langen Export in Incyclist. Die nächste ersetzt sie.', 'Quick preview ready: see the route in Incyclist before the long export. The next one replaces it.')}</Info>
        {done.map(e => <div className="card" key={e.xml}><strong>{e.title}</strong><small>480p · {duration(e.duration)} · {fileSize(e.size)}</small>
            <HandoverStatus route={e} quick />
            {done.length === 1 && button && <button onClick={button.run}><Icon name={button.icon} />{button.text}</button>}
            <button onClick={() => window.studio.reveal(e.xml)}>{t('Im Ordner zeigen', 'Show in folder')}</button></div>)}
        {done.length > 1 && button && <button onClick={button.run}><Icon name={button.icon} />{button.text}</button>}</>
}

/** another video that is not finished */
const OpenTasks = ({ candidate: c }: { candidate: Candidate }) => {
    const open = usePlan(c)?.open.length
    return open ? <Info kind="warn">{t('Offene Aufgaben', 'Open tasks')}: <button className="link inline" onClick={() => openCandidate(c.id, 'tasks')}>{quoted(c.name)}</button> ({open})</Info> : null
}

const TestStep = ({ candidate: c, plan }: Props) => {
    const { playing, speed, project: { candidates } } = useStudio()
    const { route, open } = plan, texts = useTexts(c, plan).open.length, several = candidates.length > 1
    const [all, setAll] = useState(false), only = all && several ? undefined : c.id
    const play = () => {
        if (!playing) seek(c.t0)
        useStudio.setState({ playing: !playing })
    }
    return <>
        <p className="muted">{t('So läuft das fertige Video in Incyclist: links das Bild, darunter Profil, Steigung und Geschwindigkeit. Ein Klick in das Profil springt dorthin.', 'This is how the finished video runs in Incyclist: the picture on the left, below it profile, gradient and speed. Click the profile to go there.')}</p>
        <div className="row"><button disabled={!route} onClick={play}>{playing ? t('Anhalten', 'Stop') : t('Von Anfang an abspielen', 'Play from the start')}</button>
            {[1, 2, 4, 8].map(v => <button key={v} className={speed === v ? 'active' : ''} onClick={() => useStudio.setState({ speed: v })}>{v}×</button>)}</div>
        {route ? <table className="gap"><tbody>
            <tr><th scope="row">{t('Distanz', 'Distance')}</th><td>{km(route.distance)}</td></tr><tr><th scope="row">{t('Dauer', 'Duration')}</th><td>{duration(route.duration)}</td></tr><tr><th scope="row">{t('Anstieg', 'Ascent')}</th><td>{num(route.ascent)} m</td></tr>
            <tr><th scope="row">Cut-Marker</th><td>{route.points.filter(p => p.cut).length}</td></tr><tr><th scope="row">Next-Video</th><td>{candidates.find(o => o.id === c.next)?.name ?? (c.nextOutside ? outsideName(c) : '–')}</td></tr>
        </tbody></table> : <Info kind="warn">{t('In diesem Bereich wurde zu wenig gefilmt.', 'Not enough was filmed in this range.')}</Info>}
        {open.length > 0 && <Info kind="warn">{open.length} {open.length === 1 ? t('Aufgabe ist noch offen', 'task is still open') : t('Aufgaben sind noch offen', 'tasks are still open')} <button className="link inline" onClick={() => setStep('tasks')}>{t('ansehen', 'show')}</button></Info>}
        {texts > 0 && <Info kind="warn">{texts} {texts === 1 ? t('Infotext braucht noch etwas', 'info text still needs something') : t('Infotexte brauchen noch etwas', 'info texts still need something')} <button className="link inline" onClick={() => setStep('texts')}>{t('ansehen', 'show')}</button></Info>}
        <h2>Export</h2>
        <ExportSettingsForm seconds={route?.duration} />
        {several && <div className="choice"><button className={only ? 'active' : ''} onClick={() => setAll(false)}>{t('Dieses Video', 'This video')}</button><button className={only ? '' : 'active'} onClick={() => setAll(true)}>{t(`Alle ${candidates.length} Videos`, `All ${candidates.length} videos`)}</button></div>}
        {!only && candidates.filter(o => o.id !== c.id).map(o => <OpenTasks key={o.id} candidate={o} />)}
        {(route || !only) && <><PrivacyLine only={only} /><ExportResult only={only} /><QuickResult only={only} /><Foot><ExportButton only={only} /><QuickButton only={only} /></Foot></>}
    </>
}

const STEPS: Record<Step, (p: Props) => React.ReactNode> = { range: RangeStep, stops: StopsStep, tasks: TasksStep, track: TrackStep, texts: TextsStep, meta: MetaStep, privacy: PrivacyStep, test: TestStep }

export const CandidateEditor = ({ candidate }: { candidate: Candidate }) => {
    const { step } = useStudio(), fixed = useStudio(isFixed), plan = usePlan(candidate), texts = useTexts(candidate, plan).open.length
    const privacy = useStudio(hasPrivacy), faces = usePrivacyOpen(candidate)
    if (!plan) return null
    const all: [Step, string, IconName][] = [
        ['range', t('Start/Ende', 'Start/end'), 'log-in'], ['stops', t('Schnitte', 'Cuts'), 'scissors'], ['tasks', t('Aufgaben', 'Tasks'), 'list-checks'],
        ['track', t('Strecke', 'Track'), 'mountain'], ['texts', t('Texte', 'Texts'), 'message-square-text'], ['meta', t('Angaben', 'Details'), 'text-cursor-input'],
        ...privacy ? [['privacy', t('Privatsphäre', 'Privacy'), 'eye-off'] as [Step, string, IconName]] : [], ['test', 'Export', 'upload']
    ], steps = fixed ? all.filter(([id]) => ['texts', 'meta', 'test'].includes(id)) : all
    const index = steps.findIndex(([id]) => id === step), following = steps[index + 1], Content = STEPS[step]
    let layout = privacy ? 'two-rows' : ''
    if (fixed) layout = 'fixed'
    return <>
        <Head>
            <div className="row head">{!fixed && <button className="ghost" onClick={showOverview}><Icon name="chevron-left" />{t('Alle Videos', 'All videos')}</button>}<h2 title={candidate.name}>{candidate.name}</h2></div>
            <div className={`steps-nav ${layout}`} role="tablist">{steps.map(([id, label, icon]) => <button key={id} role="tab" aria-selected={id === step} className={id === step ? 'active' : ''} onClick={() => setStep(id)}><Icon name={icon} />{label}
                {id === 'tasks' && plan.issues.length > 0 && <b className={`count ${plan.open.length ? '' : 'done'}`}>{plan.open.length || <Icon name="check" size={10} />}</b>}
                {id === 'texts' && texts > 0 && <b className="count">{texts}</b>}
                {id === 'privacy' && faces.mark && <b className="count">!</b>}</button>)}</div>
        </Head>
        <Content key={step} candidate={candidate} plan={plan} />
        {following && <Foot><button className={step === 'tasks' && plan.open.length || step === 'privacy' && faces.missing ? '' : 'primary'} onClick={() => setStep(following[0])}>{t('Weiter', 'Next')}: {following[1]} →</button></Foot>}
    </>
}
