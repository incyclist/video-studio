// The parts around the work area: toolbar, status bar and start view
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { GOOD_MATCH } from '../../core/sync'
import { getLang, num, t } from './i18n'
import { Icon, type IconName } from './Icon'
import logo from './logo.svg'
import { addFiles, ffmpegMissing, isFixed, searchPosition, openFfmpegSetup, openProject, openRoute, openTab, editVideo, redo, restoreUnfinished, saveProject, showOverview, undo, useCertainMatch, useStudio } from './store'

export const chooseGpx = async () => { const f = await window.studio.chooseGpx(); if (f) await addFiles([f]) }
export const chooseVideos = async () => addFiles(await window.studio.chooseVideos())
export const chooseVideoFolder = async () => addFiles(await window.studio.chooseVideoFolder())

/** the fixed parts of the panel, above and below the content that scrolls */
export const PanelParts = createContext<{ head: HTMLElement | null, foot: HTMLElement | null }>({ head: null, foot: null })
const part = (name: 'head' | 'foot') => ({ children }: { children: ReactNode }) => { const to = useContext(PanelParts)[name]; return to && createPortal(children, to) }
export const Head = part('head')
/** one main button, always visible */
export const Foot = part('foot')

export const canSave = (s: ReturnType<typeof useStudio.getState>) => s.project.videoFiles.length > 0 || !!s.project.gpxFile
const nameOf = (file: string) => file.split(/[\\/]/).at(-1)!.replace(/\.ivsproj$/i, '')
export const useProjectName = () => useStudio(s => s.file ? nameOf(s.file) : s.rideName)

export const Toolbar = ({ empty }: { empty: boolean }) => {
    const { tab, activeId, file, project, saved, undoStack, redoStack, recordings, track, syncInfo } = useStudio(), certain = useCertainMatch(), name = useProjectName(), save = useStudio(canSave), fixed = useStudio(isFixed)
    const loaded = !!track && recordings.length > 0
    const { candidates } = project, editing = tab === 'candidates' && candidates.some(c => c.id === activeId), first = t('Zuerst Fahrt und Aufnahmen einlesen', 'Load the ride and the recordings first')
    const noVideo = candidates.length ? undefined : t('Zuerst ein Video festlegen', 'Choose a video first')
    const all: { label: string, active: boolean, done: boolean, open: () => void, missing?: string, note?: string }[] = [
        { label: t('Einlesen', 'Load'), active: tab === 'files', done: loaded, open: () => openTab('files') },
        { label: t('Referenzpunkt', 'Reference point'), active: tab === 'sync', done: loaded && (certain || (!!syncInfo && syncInfo.confidence >= GOOD_MATCH)), open: () => openTab('sync'), missing: loaded ? undefined : first, note: certain ? t('optional', 'optional') : undefined },
        { label: t('Videos festlegen', 'Choose videos'), active: tab === 'candidates' && !editing, done: editing, open: showOverview, missing: loaded ? undefined : first },
        { label: t('Bearbeiten', 'Edit'), active: editing, done: false, open: editVideo, missing: loaded ? noVideo : first }
    ]
    // nothing to match and nothing to choose
    const steps = fixed ? [all[0], all[3]] : all
    const tool = (icon: IconName, label: string, key: string, run: () => void, disabled: boolean) => <button className="square" title={`${label} (${key})`} aria-label={label} disabled={disabled} onClick={run}><Icon name={icon} /></button>
    return <header>
        <div className="project">{!empty && <><img src={logo} alt="Incyclist Video Studio" title="Incyclist Video Studio" /><strong>{name || t('Neues Projekt', 'New project')}</strong>
            {file && project === saved && <small>{t('Gespeichert', 'Saved')}</small>}</>}</div>
        <nav>{steps.map(({ label, active, done, open, missing, note }, i) =>
            <button key={label} className={active ? 'active' : ''} aria-current={active ? 'step' : undefined} disabled={!!missing} title={missing} onClick={open}>
                <b className={done ? 'done' : ''}>{done ? <Icon name="check" size={12} /> : i + 1}</b><span>{label}{note && <small>{note}</small>}</span></button>)}</nav>
        <div className="row tools-right">
            {tool('undo-2', t('Rückgängig', 'Undo'), 'Ctrl+Z', undo, !undoStack.length)}
            {tool('redo-2', t('Wiederholen', 'Redo'), 'Ctrl+Shift+Z', redo, !redoStack.length)}
            <button onClick={saveProject} disabled={!save}><Icon name="save" />{t('Speichern', 'Save')}</button>
        </div>
    </header>
}

/** what is being done in the background, and how much of it is finished */
const useWork = (): [string, number] | undefined => {
    const { recordings, media, exportProgress, search, addonLoad, addon } = useStudio(), noFfmpeg = useStudio(ffmpegMissing)
    if (exportProgress) return [t('Export läuft', 'Exporting'), exportProgress.overall]
    const files = recordings.flatMap(r => r.chapters).map(c => media[c.path]).filter(m => !m?.error)
    const preview = files.length ? files.reduce((s, m) => s + (m?.progress ?? 0), 0) / files.length : 1
    if (preview < 1 && !noFfmpeg) return [t('Vorschau wird erstellt', 'Creating the preview'), preview]
    if (search) {
        const { done, total } = searchPosition(search)
        return [t('Gesichter werden gesucht', 'Finding faces'), done / Math.max(1, total)]
    }
    if (addonLoad === undefined) return undefined
    return [t('Zusatz wird geladen', 'Downloading the add-on'), typeof addonLoad === 'number' && addon?.state === 'off' ? addonLoad / (addon.size || 1) : 1]
}

/** Left: explains what is under the mouse (`data-hint`), right: work in the background */
export const StatusBar = () => {
    const [hint, setHint] = useState<string>()
    const work = useWork()
    useEffect(() => {
        const over = (e: Event) => setHint((e.target as Element).closest?.<HTMLElement>('[data-hint]')?.dataset.hint)
        window.addEventListener('pointerover', over)
        return () => window.removeEventListener('pointerover', over)
    }, [])
    // the text is in the old language until the mouse moves
    useEffect(() => setHint(undefined), [getLang()])
    return <footer><span>{hint}</span>{work && <span className="work">{work[0]}<progress value={work[1]} />{num(work[1] * 100)} %</span>}</footer>
}

/** as long as nothing is loaded */
export const StartView = () => {
    const { unfinished, backups } = useStudio(), noFfmpeg = useStudio(ffmpegMissing)
    const count = (n: number) => `${n} ${n === 1 ? t('Aufnahmedatei', 'recording file') : t('Aufnahmedateien', 'recording files')}`
    const last = ((): { folder: string, videos: number } | undefined => {
        try { const { videoFiles = [], gpxFile } = JSON.parse(unfinished!); const first = videoFiles[0] ?? gpxFile; return { folder: first?.split(/[\\/]/).at(-2) ?? '', videos: videoFiles.length } }
        catch { return undefined }
    })()
    const others = backups.slice(0, last ? 4 : 5)
    return <main className="start" data-hint={t('Dateien und Ordner können auch in das Fenster gezogen werden.', 'You can also drop files and folders onto the window.')}>
        <h1><img src={logo} alt="Incyclist" />Video Studio</h1>
        <section className="new">
            <h2>{t('Neues Projekt', 'New project')}</h2>
            <p className="muted">{t('Aus Aufnahmen und GPS-Aufzeichnung einer Fahrt werden Incyclist-Videos.', 'Recordings and the GPS recording of a ride become Incyclist videos.')}</p>
            <ol className="steps">
                <li><h3>{t('GPS-Aufzeichnung', 'GPS recording')}</h3>
                    <p className="muted">{t('Die aufgezeichnete Fahrt, als GPX oder TCX, z. B. aus Garmin Connect exportiert.', 'The recorded ride, exported as GPX or TCX, e.g. from Garmin Connect.')}</p>
                    <button className="primary" onClick={chooseGpx}><Icon name="route" />{t('GPX/TCX-Datei wählen …', 'Choose GPX/TCX file …')}</button></li>
                <li><h3>{t('Aufnahmen', 'Recordings')}</h3>
                    <p className="muted">{t('Am einfachsten den Ordner der Kamera wählen, z. B. DCIM/100GOPRO. Geteilte Aufnahmen werden zusammengesetzt.', 'The easiest way is to choose the folder of the camera, e.g. DCIM/100GOPRO. Split recordings are joined.')}</p>
                    <div className="row"><button onClick={chooseVideoFolder}><Icon name="folder-open" />{t('Ordner wählen …', 'Choose folder …')}</button><button onClick={chooseVideos}><Icon name="film" />{t('Einzelne Dateien …', 'Single files …')}</button></div></li>
            </ol>
        </section>
        <section className="others">
            {(last || others.length > 0) && <><h2>{t('Nicht abgeschlossene Projekte', 'Unfinished projects')}</h2>
                <div className="card">
                    {last && <div className="item"><Icon name="film" /><span><strong>{last.folder || t('Ohne Ordner', 'No folder')}</strong><small>{t('Zuletzt bearbeitet', 'Last edited')} · {count(last.videos)}</small></span><button onClick={() => restoreUnfinished()}>{t('Fortsetzen', 'Continue')}</button></div>}
                    {others.map(b => <div className="item" key={b.name}><Icon name="film" /><span><strong>{b.folder || t('Ohne Ordner', 'No folder')}</strong><small>{new Date(b.changed).toLocaleString(getLang(), { dateStyle: 'medium', timeStyle: 'short' })} · {count(b.videos)}</small></span><button onClick={() => restoreUnfinished(b.name)}>{t('Öffnen', 'Open')}</button></div>)}
                </div></>}
            <button onClick={openProject}><Icon name="folder-open" />{t('Projekt öffnen …', 'Open project …')}</button>
            <button onClick={() => openRoute()} title={t('Eine Videoroute von Incyclist, um sie zu verbessern, oder eine im Format EPM/EPP, um sie umzuwandeln', 'A video route of Incyclist, to improve it, or one in the format EPM/EPP, to convert it')}><Icon name="route" />{t('Route öffnen (XML, EPM) …', 'Open route (XML, EPM) …')}</button>
            {noFfmpeg && <div className="info warn"><Icon name="triangle-alert" /><div><strong>{t('ffmpeg fehlt noch', 'ffmpeg is still missing')}</strong>
                <p className="muted">{t('Das kostenlose Programm wird für Vorschau und Export gebraucht. Einmal einrichten genügt.', 'This free program is needed for preview and export. You set it up only once.')}</p>
                <button onClick={openFfmpegSetup}>{t('Einrichten …', 'Set up …')}</button></div></div>}
        </section>
    </main>
}
