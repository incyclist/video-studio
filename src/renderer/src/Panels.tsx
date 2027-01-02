import { useEffect, useRef } from 'react'
import { locate } from '../../core/job'
import { GOOD_MATCH, outsideRide } from '../../core/sync'
import { textsOf } from '../../core/rights'
import { removedByCuts } from '../../core/suggest'
import { isEmpty } from '../../core/texts'
import type { Candidate } from '../../core/types'
import { CandidateEditor } from './CandidateEditor'
import { chooseGpx, chooseVideoFolder, chooseVideos, Foot } from './Frame'
import { clock, duration, km, num, t } from './i18n'
import { Icon } from './Icon'
import { openMenu } from './Menu'
import {
    chooseCandidate, currentSample, deleteCandidate, editVideo, ffmpegMissing, fullRange, openCandidate, openFfmpegSetup, openTab, removeRecording, removeReference, seek, shiftVideos, showOverview, showRange, suggestAgain, synchronise, useCertainMatch, useStudio
} from './store'
import { Info, usePlan, useThumbnail } from './widgets'

const sum = (list: number[]) => list.reduce((s, v) => s + v, 0)

const FfmpegNotice = ({ text }: { text: string }) => <Info kind="warn">{text} <button onClick={openFfmpegSetup}>{t('Einrichten', 'Set up')}</button></Info>

/** an existing route: there is nothing to add */
const ImportedPanel = () => {
    const { recordings, media, track, project: { imported, videoFiles } } = useStudio(), noFfmpeg = useStudio(ffmpegMissing)
    const c = recordings[0]?.chapters[0], progress = media[videoFiles[0]]?.progress ?? 0, cuts = imported!.chunks.length - 1
    return <>
        {noFfmpeg && <FfmpegNotice text={t('ffmpeg fehlt noch. Vorschau und Export warten darauf.', 'ffmpeg is still missing. Preview and export are waiting for it.')} />}
        <h2>{imported!.foreign ? t('EPM-Route', 'EPM route') : t('Incyclist-Route', 'Incyclist route')}</h2>
        <div className="card"><strong>{imported!.name}</strong>
            {track && <small>{km(sum(imported!.chunks.map(c => currentSample(track, c.t0 + c.duration)!.dist - currentSample(track, c.t0)!.dist)))} · {duration(sum(imported!.chunks.map(c => c.duration)))}{cuts > 0 && ` · ${cuts} ${cuts === 1 ? t('Schnitt', 'cut') : t('Schnitte', 'cuts')}`}</small>}
            {c && <small>{c.width}×{c.height} · {num(c.fps)} fps</small>}
            {c && progress < 1 && !noFfmpeg && <progress value={progress} title={t('Vorschau wird erstellt', 'Creating the preview')} />}</div>
        {!c && <Info kind="warn">{t('Das Video wurde nicht gefunden.', 'The video was not found.')}</Info>}
        {/\.avi$/i.test(videoFiles[0] ?? '') && <p className="muted">{t('Incyclist braucht das Video als MP4: Es wird beim Export umgewandelt, das Original bleibt unverändert.', 'Incyclist needs the video as MP4: it is converted by the export, the original stays as it is.')}</p>}
        {imported!.program ? <p className="muted">{t('Diese Route hat keine Positionen, deshalb gibt es keine Karte und keine Schnitte. Entfernung, Tempo und Höhe werden unverändert übernommen. Ändern kannst du Texte, Angaben, Vorschaubild und Exporteinstellungen.', 'This route has no positions, so there is no map and there are no cuts. Distance, speed and elevation are taken over unchanged. You can change texts, details, preview image and export settings.')}</p>
            : <p className="muted">{t('Texte, Angaben, Vorschaubild und Höhenprofil kannst du ändern, ohne dass das Video neu berechnet wird. Neue Schnitte, ein anderer Start oder ein anderes Ende brauchen einen neuen Export.', 'You can change texts, details, preview image and elevation profile without encoding the video again. New cuts, another start or another end need a new export.')}</p>}
        {c && <Foot><button className="primary" onClick={editVideo}>{t('Weiter: Bearbeiten', 'Next: edit')} →</button></Foot>}
    </>
}

export const FilesPanel = () => {
    const { recordings, media, track, rideName, analysing } = useStudio(), certain = useCertainMatch(), noFfmpeg = useStudio(ffmpegMissing)
    const ready = track && recordings.length > 0, imported = useStudio(s => s.project.imported)
    if (imported) return <ImportedPanel />
    return <>
        {noFfmpeg && <FfmpegNotice text={t('ffmpeg fehlt noch. Vorschau, automatischer Abgleich und Export warten darauf.', 'ffmpeg is still missing. Preview, automatic matching and export are waiting for it.')} />}
        <h2>{t('GPS-Aufzeichnung', 'GPS recording')}</h2>
        {track
            ? <div className="card"><strong>{rideName}</strong><small>{t('Ganze Aufzeichnung', 'Whole recording')}: {km(track.stats.distance)} · {clock(track.t0)} – {clock(track.t1)}</small></div>
            : <p className="muted">{t('Die aufgezeichnete Fahrt, als GPX oder TCX, z. B. aus Garmin Connect exportiert.', 'The recorded ride, exported as GPX or TCX, e.g. from Garmin Connect.')}</p>}
        <button className={track ? '' : 'primary'} onClick={chooseGpx}>{track ? t('Andere GPX/TCX-Datei …', 'Other GPX/TCX file …') : t('GPX/TCX-Datei wählen …', 'Choose GPX/TCX file …')}</button>

        <h2>{t('Aufnahmen', 'Recordings')}</h2>
        {recordings.map((r, i) => {
            const progress = sum(r.chapters.map(c => media[c.path]?.progress ?? 0)) / r.chapters.length
            const c = r.chapters[0]
            return <div className="card" key={r.id}>
                <strong>#{i + 1} {r.name}</strong><button className="close" title={t('Entfernen', 'Remove')} onClick={() => removeRecording(r.id)}><Icon name="x" /></button>
                <small>{duration(r.duration)} · {c.width}×{c.height} · {num(c.fps)} fps{r.chapters.length > 1 && ` · ${r.chapters.length} ${t('Dateien', 'files')}`}</small>
                <small>{r.gpsStart !== undefined ? t('GPS der Kamera gefunden', 'Camera GPS found') : t('ohne GPS', 'no GPS')}{r.motion?.source === 'accelerometer' && ` · ${t('Bewegungssensor', 'motion sensor')}`}{c.lrv && ' · LRV'}</small>
                {progress < 1 && !noFfmpeg && <progress value={progress} title={t('Vorschau wird erstellt', 'Creating the preview')} />}
            </div>
        })}
        {!recordings.length && <p className="muted">{t('Am einfachsten den Ordner der Kamera wählen (z.B. DCIM/100GOPRO). Geteilte Aufnahmen (GH01…, GH02…) werden zusammengesetzt, LRV-Dateien als schnelle Vorschau benutzt.', 'The easiest way is to choose the folder of the camera (e.g. DCIM/100GOPRO). Split recordings (GH01…, GH02…) are joined, LRV files are used as fast preview.')}</p>}
        <div className="row wrap">
            <button className={track && !recordings.length ? 'primary' : ''} onClick={chooseVideoFolder}>{t('Ordner wählen …', 'Choose folder …')}</button>
            <button onClick={chooseVideos}>{t('Einzelne Dateien …', 'Single files …')}</button>
        </div>
        {!ready && <p className="muted gap">{t('Dateien und Ordner können auch in das Fenster gezogen werden.', 'You can also drop files and folders onto the window.')}</p>}
        {ready && certain && <Info kind="good"><strong>{t('Über das GPS der Kamera abgeglichen', 'Matched by the camera GPS')}</strong><br />{t('Ein Referenzpunkt ist nicht nötig.', 'No reference point is needed.')}</Info>}
        {ready && <Foot>{certain
            ? <button className="primary" onClick={() => showOverview()}>{t('Weiter: Videos festlegen', 'Next: choose videos')} →</button>
            : <button className="primary" onClick={() => openTab('sync')}>{t('Weiter: Referenzpunkt', 'Next: reference point')} →</button>}</Foot>}
        {analysing > 0 && !noFfmpeg && <p className="muted gap">{t('Die Vorschau wird im Hintergrund erstellt, du kannst schon weitermachen.', 'The preview is created in the background, you can go on already.')}</p>}
    </>
}

/** how the recordings have been matched, or what that is waiting for */
const SyncState = () => {
    const { recordings, project: { imported }, syncInfo, media, analysing } = useStudio(), noFfmpeg = useStudio(ffmpegMissing)
    if (analysing > 0 && noFfmpeg) return <FfmpegNotice text={t('Der automatische Abgleich über die Bewegung im Bild wartet auf ffmpeg.', 'Automatic matching by the motion in the picture is waiting for ffmpeg.')} />
    if (analysing > 0) {
        const chapters = recordings.flatMap(r => r.chapters)
        const progress = (sum(chapters.map(c => media[c.path]?.progress ?? 0)) + recordings.filter(r => r.motion).length) / (chapters.length + recordings.length)
        return <Info>{t('Automatischer Abgleich: Die Bewegung in den Aufnahmen wird noch gemessen. Das Ergebnis kommt von selbst.', 'Automatic matching: the motion in the recordings is still being measured. The result will appear by itself.')}<progress value={progress} /></Info>
    }
    if (!syncInfo || imported && syncInfo.method === 'gps') return null
    const moved = Math.abs(syncInfo.moved ?? 0), good = syncInfo.confidence >= GOOD_MATCH
    return <Info kind={good ? 'good' : 'warn'}><strong>{{
        reference: t('Referenzpunkt gesetzt', 'Reference point set'),
        gps: t('Automatisch über das GPS der Kamera abgeglichen', 'Matched automatically by the GPS of the camera'),
        motion: t('Automatisch über Stopps und Bewegung abgeglichen', 'Matched automatically by stops and motion'),
        clock: t('Nur nach der Uhr der Kamera abgeglichen', 'Matched by the camera clock only'),
        none: t('Automatisch war keine Zuordnung möglich', 'Could not be matched automatically')
    }[syncInfo.method]}</strong><br />{moved < 0.05 ? t('Die Lage hat sich dabei nicht geändert.', 'This did not change the position.') : t(`Aufnahmen um ${num(moved, 1)} s verschoben.`, `Recordings shifted by ${num(moved, 1)} s.`)} {!good && t('Bitte einen Referenzpunkt setzen.', 'Please set a reference point.')}</Info>
}

const matchText = (imported: boolean, references: number) => {
    if (imported) return t('Zurück zur ursprünglichen Lage', 'Back to the original position')
    return references ? t('Referenzpunkte verwerfen, automatisch abgleichen', 'Discard reference points, match automatically') : t('Automatisch abgleichen', 'Match automatically')
}

export const SyncPanel = () => {
    const { recordings, project: { sync, cuts, imported }, track, time, tool, placements, analysing } = useStudio()
    if (!track || !recordings.length) return <Info>{t('Zuerst Fahrt und Aufnahmen einlesen.', 'Load the ride and the recordings first.')}</Info>
    const outside = outsideRide(placements, track)
    const here = locate(placements, time), matching = tool === 'match'
    const stops = cuts.filter(c => c.source === 'stop' && locate(placements, (c.t0 + c.t1) / 2)).slice(0, 8)
    return <>
        <h2>{t('Welches Bild gehört zu welcher Stelle?', 'Which picture belongs to which place?')}</h2>
        <SyncState />
        {outside.length > 0 && <Info kind="warn">{t('Liegt außerhalb der GPS-Aufzeichnung', 'Is outside of the GPS recording')}: {outside.map(p => p.rec.name).join(', ')}</Info>}

        {imported && <p className="muted">{t('Das Video einer fertigen Route passt normalerweise schon. Ist das Bild zu früh oder zu spät, kannst du es hier verschieben, ohne es neu zu berechnen.', 'The video of a finished route usually fits already. If the picture is too early or too late, you can shift it here without encoding it again.')}</p>}
        {!imported && <><h3>{t('Stimmt es? Hier muss das Rad im Bild stehen:', 'Is it right? The bike must be standing in the picture here:')}</h3>
        {stops.length
            ? <div className="row wrap">{stops.map((c, i) => <button key={c.id} onClick={() => { seek((c.t0 + c.t1) / 2, true); showRange(c, 60) }}><Icon name="play" />{t('Stopp', 'Stop')} {i + 1}</button>)}</div>
            : <p className="muted">{t('Im gefilmten Teil gibt es keinen Stopp.', 'There is no stop in the filmed part.')}</p>}</>}

        <h3>{t('Referenzpunkt setzen', 'Set a reference point')}</h3>
        <ol className="steps">
            <li className={matching ? 'done' : ''}>{t('In der Aufnahme zu einer Stelle gehen, die du genau wiedererkennst: Kreuzung, Brücke, Anhalten oder Losfahren.', 'Go to a place in the recording that you recognise exactly: a junction, a bridge, stopping or starting.')}</li>
            <li className={matching ? 'done' : ''}><button className={matching ? 'active' : ''} disabled={!here} onClick={() => useStudio.setState({ tool: matching ? 'select' : 'match', playing: false })}>{matching ? t('Abbrechen', 'Cancel') : t('Dieses Bild zuordnen', 'Match this picture')}</button>
                {!here && <small>{t('Hier gibt es keine Aufnahme.', 'There is no recording here.')}</small>}</li>
            <li className={matching ? 'current' : ''}>{t('Die gleiche Stelle auf der Karte anklicken, oder unten in der Geschwindigkeitskurve (z.B. wo sie auf 0 fällt).', 'Click the same place on the map, or in the speed curve below (e.g. where it drops to 0).')}</li>
        </ol>
        {sync.references.map(ref => {
            const p = placements.find(p => p.rec.id === ref.recId)
            return p && <div className="item" key={ref.recId}><Icon name="map-pin" /><button className="link" onClick={() => seek(p.t0 + ref.at, true)}>{p.rec.name}<small>{t('Aufnahme', 'Recording')} {duration(ref.at)} = {clock(ref.t)} · {km(currentSample(track, ref.t)!.dist)}</small></button>
                <button className="close" title={t('Entfernen', 'Remove')} onClick={() => removeReference(ref.recId)}><Icon name="x" /></button></div>
        })}
        <p className="muted">{t('Ein Punkt genügt für alle Aufnahmen. Passt danach eine einzelne nicht, dort einen weiteren setzen.', 'One point is enough for all recordings. If a single one does not fit afterwards, set another one there.')}</p>

        <details><summary>{t('Fein verschieben', 'Fine adjustment')}</summary>
            <small>{t('Alle Aufnahmen (Sekunden)', 'All recordings (seconds)')}</small>
            <div className="row">{[-10, -1, -0.1, 0.1, 1, 10].map(d => <button key={d} onClick={() => shiftVideos(d)}>{d > 0 ? '+' : '−'}{num(Math.abs(d), Math.abs(d) < 1 ? 1 : 0)}</button>)}</div>
            {placements.length > 1 && placements.map(({ rec, t0 }) => <div key={rec.id}><small>{rec.name} · {clock(t0)}</small>
                <div className="row">{[-1, -0.1, 0.1, 1].map(d => <button key={d} onClick={() => shiftVideos(d, rec.id)}>{d > 0 ? '+' : '−'}{num(Math.abs(d), Math.abs(d) < 1 ? 1 : 0)}</button>)}<button onClick={() => seek(t0, true)}>{t('Zum Anfang', 'Go to start')}</button></div></div>)}
        </details>
        <button disabled={analysing > 0} onClick={synchronise}>{matchText(!!imported, sync.references.length)}</button>
        <Foot><button className="primary" onClick={() => showOverview()}>{t('Weiter: Videos festlegen', 'Next: choose videos')} →</button></Foot>
    </>
}

const HALF_HOUR = 1800

/** the last line of a card: exported, or what is in the video */
const CandidateState = ({ candidate: c }: { candidate: Candidate }) => {
    const { exported, placements, project } = useStudio(), made = exported[c.id]
    if (made) return <small>{made.missing ? t('Video fehlt noch', 'Video still missing') : <b className="ok"><Icon name="check" size={12} /> {t('exportiert', 'exported')}</b>}</small>
    const removed = removedByCuts(c, placements, project.cuts).count, cuts = removed === 1 ? t('Schnitt', 'cut') : t('Schnitte', 'cuts'), texts = textsOf(c, project).filter(x => x.t >= c.t0 && x.t <= c.t1 && !isEmpty(x.text)).length
    return <small>{removed ? `${removed} ${cuts}` : t('ohne Schnitt', 'no cuts')}{texts > 0 && ` · ${texts} ${texts === 1 ? t('Infotext', 'info text') : t('Infotexte', 'info texts')}`}</small>
}

const CandidateCard = ({ candidate: c }: { candidate: Candidate }) => {
    const { chosenId, track } = useStudio(), chosen = c.id === chosenId, start = fullRange().t0
    const plan = usePlan(c), { picture, lost } = useThumbnail(c), card = useRef<HTMLDivElement>(null)
    useEffect(() => { if (chosen) card.current!.scrollIntoView({ block: 'nearest' }) }, [chosen])
    return <div ref={card} className={`card candidate ${chosen ? 'selected' : ''}`} onDoubleClick={() => openCandidate(c.id)}>
        <button className="open" aria-pressed={chosen} onClick={() => chooseCandidate(c.id)}>
            {picture ? <img src={picture} alt="" /> : <span className="noimage" />}
            <span><strong>{c.name}</strong>
                <small>{duration(c.t0 - start)} – {duration(c.t1 - start)}</small>
                {plan?.route ? <small>{km(plan.route.distance)} · {num(plan.route.ascent)} {t('hm', 'm up')}</small> : track && <small className="warn">{t('Nichts gefilmt', 'Nothing filmed')}</small>}
                <CandidateState candidate={c} />
                {lost && <small className="warn">{t('Vorschaubild fehlt', 'Preview image is missing')}</small>}</span>
        </button>
        <button className="close" title={t('Löschen', 'Delete')} onClick={() => deleteCandidate(c.id)}><Icon name="x" /></button>
        <button className="edit" onClick={() => openCandidate(c.id)}>{t('Bearbeiten', 'Edit')}</button>
    </div>
}

/** Only start and end of the videos: everything else is done in the open video */
export const CandidatesPanel = () => {
    const { track, placements, activeId, started, time, project: { candidates } } = useStudio()
    if (!track || !placements.length) return <Info>{t('Zuerst Fahrt und Aufnahmen einlesen.', 'Load the ride and the recordings first.')}</Info>
    const active = candidates.find(c => c.id === activeId)
    if (active) return <CandidateEditor key={active.id} candidate={active} />
    const perRecording = { label: t('Ein Video pro Aufnahme', 'One video per recording'), run: () => void suggestAgain() }, halfHour = { label: t('Videos von etwa 30 min', 'Videos of about 30 min'), run: () => void suggestAgain(HALF_HOUR) }
    return <>
        <h2>{t('Welche Videos sollen entstehen?', 'Which videos do you want?')}</h2>
        <p className="muted">{t('Hier legst du nur Start und Ende fest. Schnitte, Texte und Export kommen danach unter „Bearbeiten“.', 'Here you only set start and end. Cuts, texts and export come next, in “Edit”.')}</p>
        {candidates.map(c => <CandidateCard key={c.id} candidate={c} />)}
        {started !== undefined && <div className="card started"><strong>{t('Neues Video', 'New video')}</strong>
            <small>{t('Start bei', 'Starts at')} {duration(started - fullRange().t0)}{time > started && ` · ${t('bisher', 'so far')} ${km(currentSample(track, time)!.dist - currentSample(track, started)!.dist)}`}</small>
            <div className="row"><button onClick={() => useStudio.setState({ started: undefined })}>{t('Verwerfen', 'Discard')}</button><button onClick={() => seek(started, true)}>{t('Zum Start', 'Go to the start')}</button></div></div>}
        {!candidates.length && <><p>{t('Noch kein Video.', 'No video yet.')}</p><div className="row wrap">{[perRecording, halfHour].map(o => <button key={o.label} onClick={o.run}>{o.label}</button>)}</div></>}
        <h3 className="with-icon"><Icon name="plus" />{candidates.length ? t('Noch ein Video', 'Another video') : t('Selbst festlegen', 'Choose it yourself')}</h3>
        <p className="muted">{t('In der Aufnahme zum Anfang gehen und „Video hier starten“ drücken, dann am Ende „Video hier beenden“.', 'Go to its beginning in the recording and press “Start video here”, then “End video here” at its end.')}</p>
        {candidates.length > 0 && <button onClick={e => { const r = e.currentTarget.getBoundingClientRect(); openMenu({ clientX: r.left, clientY: r.top < window.innerHeight / 2 ? r.bottom : r.top }, t('Ersetzt alle Videos', 'Replaces all videos'), [perRecording, halfHour]) }}>{t('Neu aufteilen', 'Split again')}<Icon name="chevron-down" /></button>}
        {candidates.length > 0 && <Foot><button className={started === undefined ? 'primary' : ''} onClick={editVideo}>{t('Weiter: Bearbeiten', 'Next: edit')} →</button></Foot>}
    </>
}
