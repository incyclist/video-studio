import { type DragEvent, useEffect, useMemo, useState } from 'react'
import type { MenuAction } from '../../main/menu'
import { canSave, PanelParts, StartView, StatusBar, Toolbar, useProjectName } from './Frame'
import { IncyclistDialog } from './Handover'
import { Icon } from './Icon'
import { FfmpegDialog } from './FfmpegDialog'
import { getLang, setLang, t } from './i18n'
import { MapView } from './MapView'
import { ContextMenu } from './Menu'
import { CandidatesPanel, FilesPanel, SyncPanel } from './Panels'
import { Player } from './Player'
import { PrivacyDialog } from './Privacy'
import { ProfileView } from './ProfileView'
import { addCandidate, addCut, addFiles, addTextHere, blurHere, cancelBox, cancelCut, cancelFollow, closeFfmpegSetup, deleteSelected, dismiss, endHere, explainCutting, followBox, isEditing, isFixed, listenToMain, loadAddon, loadFfmpeg, loadPresets, loadUnfinished, loadUsage, newProject, nextFind, openAddonDialog, openFfmpegSetup, openProject, openRoute, openUsageDialog, redo, saveProject, seek, setFfmpeg, startHere, type Tab, undo, useStudio } from './store'
import { Timeline } from './Timeline'
import { UsageDialog } from './Usage'

const PANELS: Record<Tab, () => React.ReactNode> = { files: FilesPanel, sync: SyncPanel, candidates: CandidatesPanel }

/** keys I and O: the edge of a video in the overview, of a range in the open video */
const markEdge = (edge: 'start' | 'end') => {
    const state = useStudio.getState(), { time, selection, tab } = state
    if (isFixed(state)) return
    if (isEditing()) useStudio.setState({ selection: edge === 'start' ? { t0: time, t1: Math.max(time + 1, selection?.t1 ?? 0) } : { t0: Math.min(time - 1, selection?.t0 ?? time - 1), t1: time } })
    else if (tab === 'candidates') {
        if (edge === 'start') startHere()
        else endHere()
    }
}
/** ends what has been started last */
const escape = (privacy: boolean) => {
    const { selection, selectedId, tool, cutEdge, box, following } = useStudio.getState()
    if (privacy && following) cancelFollow()
    else if (privacy && box) cancelBox()
    else if (cutEdge) cancelCut()
    else useStudio.setState(selection || selectedId || tool !== 'select' ? { selection: undefined, selectedId: undefined, tool: 'select' } : { started: undefined })
}
/** seconds for an arrow key */
const stepOf = (e: KeyboardEvent) => {
    if (e.altKey) return 1 / 30
    return e.shiftKey ? 10 : 1
}

const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement
    const typing = target.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')
    const { time, playing, selection, tab, step, box } = useStudio.getState(), editing = isEditing(), privacy = editing && step === 'privacy', overview = tab === 'candidates' && !editing
    const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase()
    if (ctrl && key === 's') { e.preventDefault(); void saveProject(); return }
    // nothing behind an open dialog
    if (typing || document.querySelector('dialog[open]')) return
    const actions: Record<string, () => void> = ctrl
        ? { z: () => e.shiftKey ? redo() : undo(), y: redo }
        : {
            ' ': () => useStudio.setState({ playing: !playing }),
            arrowleft: () => seek(time - stepOf(e), true),
            arrowright: () => seek(time + stepOf(e), true),
            i: () => markEdge('start'),
            o: () => markEdge('end'),
            x: () => overview ? explainCutting() : editing && selection && addCut(selection),
            s: () => { if (selection && overview) addCandidate(selection) },
            t: () => addTextHere(),
            delete: deleteSelected,
            backspace: deleteSelected,
            ...privacy ? { n: () => nextFind(e.shiftKey ? -1 : 1), b: () => blurHere() } : {},
            ...privacy && box && !target.matches('button') ? { enter: () => void followBox() } : {},
            escape: () => escape(privacy)
        }
    if (actions[key]) { e.preventDefault(); actions[key]() }
}

const isText = (e: Element | null) => !!e?.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea')
/** macOS sends the keys of the menu also while the user is typing */
const inText = (inField: () => Promise<void>, run: () => void) => () => isText(document.activeElement) ? inField() : run()

/** entries of the menu that cannot be used now */
const useDisabled = (empty: boolean, blocked: boolean): MenuAction[] => {
    const { undoStack, redoStack, ffmpegDialog, addon, addonDialog } = useStudio(), save = useStudio(canSave)
    // on macOS also used for text fields
    const mac = window.studio.system.platform === 'darwin'
    const disabled: [MenuAction, boolean][] = [
        ['new', empty || blocked], ['open', blocked], ['import', blocked], ['save', !save], ['ffmpeg', ffmpegDialog], ['privacy', ffmpegDialog || addonDialog || !addon],
        ['undo', !undoStack.length && !mac], ['redo', !redoStack.length && !mac]
    ]
    return disabled.filter(([, off]) => off).map(([action]) => action)
}

export const App = () => {
    const { tab, busy, cancel, messages, project, recordings, track, step, activeId, menu, exportProgress, ffmpeg, ffmpegDialog, addon, addonDialog, incyclistDialog, usage, usageDialog } = useStudio()
    const [language, setLanguage] = useState(getLang()), name = useProjectName(), fixed = useStudio(isFixed)
    const [head, setHead] = useState<HTMLElement | null>(null), [foot, setFoot] = useState<HTMLElement | null>(null)
    const Panel = PANELS[tab]
    const empty = !recordings.length && !track, blocked = !!busy || !!exportProgress || ffmpegDialog, disabled = useDisabled(empty, blocked), parts = useMemo(() => ({ head, foot }), [head, foot])

    useEffect(() => {
        const off = listenToMain()
        const actions: Record<MenuAction, () => unknown> = {
            new: newProject, open: openProject, import: () => openRoute(), save: saveProject, undo: inText(window.studio.undoText, undo), redo: inText(window.studio.redoText, redo), ffmpeg: openFfmpegSetup, privacy: openAddonDialog, usage: openUsageDialog,
            de: () => { setLang('de'); setLanguage('de') }, en: () => { setLang('en'); setLanguage('en') }
        }
        const offMenu = window.studio.onMenu(action => void actions[action]())
        window.addEventListener('keydown', onKey)
        void loadPresets()
        void loadUnfinished()
        void loadFfmpeg()
        void loadAddon()
        void loadUsage()
        return () => { off(); offMenu(); window.removeEventListener('keydown', onKey) }
    }, [])

    // there is nothing for this computer
    const hidden: MenuAction[] = [...addon?.state === 'unavailable' ? ['privacy' as const] : [], ...usage?.available ? [] : ['usage' as const]]
    useEffect(() => { void window.studio.setMenu({ lang: language, disabled, hidden }) }, [language, disabled.join(), hidden.join()])
    useEffect(() => { document.documentElement.lang = language }, [language])
    useEffect(() => { document.title = empty ? 'Incyclist Video Studio' : `${name || t('Neues Projekt', 'New project')} · Incyclist Video Studio` }, [name, empty, language])

    const drop = (e: DragEvent) => {
        e.preventDefault()
        void addFiles([...e.dataTransfer.files].map(f => window.studio.pathOf(f)))
    }
    const testing = tab === 'candidates' && step === 'test' ? project.candidates.find(c => c.id === activeId) : undefined

    return <div className={`app ${empty ? 'empty' : ''}`} onDragOver={e => e.preventDefault()} onDrop={drop}>
        <Toolbar empty={empty} />
        {empty ? <StartView /> : <div className={`work ${testing ? 'testing' : ''} ${fixed ? 'fixed' : ''}`}>
            <Player />
            {!fixed && <MapView />}
            <aside>
                <div className="panel-head" ref={setHead} />
                <PanelParts.Provider value={parts}><div className="panel" key={`${tab}-${activeId}-${step}`}><Panel /></div></PanelParts.Provider>
                <div className="foot" ref={setFoot} />
            </aside>
            {testing ? <ProfileView candidate={testing} /> : <Timeline />}
        </div>}
        <StatusBar />
        {ffmpegDialog && <FfmpegDialog appName="Video Studio" system={window.studio.system} current={ffmpeg!} onChange={setFfmpeg} onClose={closeFfmpegSetup}
            reason={t('Video Studio braucht es für die Vorschau, den automatischen Abgleich und den Export.', 'Video Studio needs it for the preview, the automatic matching and the export.')}
            doneText={recordings.length ? t('Die Vorschau deiner Aufnahmen wird jetzt erstellt.', 'The preview of your recordings is being created now.') : undefined} />}
        {addonDialog && <PrivacyDialog />}
        {incyclistDialog && <IncyclistDialog />}
        {usageDialog && <UsageDialog />}
        {busy && <div className="busy"><p>{busy}{cancel && <button onClick={cancel}>{t('Abbrechen', 'Cancel')}</button>}</p></div>}
        {menu && <ContextMenu key={`${menu.x}-${menu.y}-${menu.title}`} {...menu} />}
        <div className="messages" role="alert">{messages.map(m => <p key={m.id} className={m.good ? 'good' : 'bad'}><Icon name={m.good ? 'circle-check' : 'circle-x'} /><span>{m.text}</span>{m.action && <button onClick={() => { m.action!.run(); dismiss(m.id) }}>{m.action.label}</button>}<button className="close static" aria-label={t('Schließen', 'Close')} onClick={() => dismiss(m.id)}><Icon name="x" /></button></p>)}</div>
    </div>
}
