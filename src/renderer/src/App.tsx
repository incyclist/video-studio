import { type DragEvent, useEffect, useState } from 'react'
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

const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement
    const typing = target.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')
    const { time, playing, selection, selectedId, tab, tool, cutEdge, step, box, following } = useStudio.getState(), editing = isEditing(), privacy = editing && step === 'privacy', overview = tab === 'candidates' && !editing, fixed = isFixed(useStudio.getState())
    const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase()
    if (ctrl && key === 's') { e.preventDefault(); void saveProject(); return }
    // nothing behind an open dialog
    if (typing || document.querySelector('dialog[open]')) return
    const actions: Record<string, () => void> = ctrl
        ? { z: () => e.shiftKey ? redo() : undo(), y: redo }
        : {
            ' ': () => useStudio.setState({ playing: !playing }),
            arrowleft: () => seek(time - (e.altKey ? 1 / 30 : e.shiftKey ? 10 : 1), true),
            arrowright: () => seek(time + (e.altKey ? 1 / 30 : e.shiftKey ? 10 : 1), true),
            i: () => fixed ? undefined : overview ? startHere() : editing && useStudio.setState({ selection: { t0: time, t1: Math.max(time + 1, selection?.t1 ?? 0) } }),
            o: () => fixed ? undefined : overview ? endHere() : editing && useStudio.setState({ selection: { t0: Math.min(time - 1, selection?.t0 ?? time - 1), t1: time } }),
            x: () => overview ? explainCutting() : editing && selection && addCut(selection),
            s: () => { if (selection && overview) addCandidate(selection) },
            t: () => addTextHere(),
            delete: deleteSelected,
            backspace: deleteSelected,
            ...privacy ? { n: () => nextFind(e.shiftKey ? -1 : 1), b: () => blurHere() } : {},
            ...privacy && box && !target.matches('button') ? { enter: () => void followBox() } : {},
            escape: () => privacy && following ? cancelFollow() : privacy && box ? cancelBox() : cutEdge ? cancelCut() : useStudio.setState(selection || selectedId || tool !== 'select' ? { selection: undefined, selectedId: undefined, tool: 'select' } : { started: undefined })
        }
    if (actions[key]) { e.preventDefault(); actions[key]() }
}

const isText = (e: Element | null) => !!e?.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea')
/** macOS sends the keys of the menu also while the user is typing */
const inText = (command: 'undo' | 'redo', run: () => void) => () => { if (isText(document.activeElement)) document.execCommand(command); else run() }

export const App = () => {
    const { tab, busy, cancel, messages, project, undoStack, redoStack, recordings, track, step, activeId, menu, exportProgress, ffmpeg, ffmpegDialog, addon, addonDialog, incyclistDialog, usage, usageDialog } = useStudio()
    const [lang, showLang] = useState(getLang()), name = useProjectName(), save = useStudio(canSave), fixed = useStudio(isFixed)
    const [head, setHead] = useState<HTMLElement | null>(null), [foot, setFoot] = useState<HTMLElement | null>(null)
    const Panel = PANELS[tab]
    const empty = !recordings.length && !track, blocked = !!busy || !!exportProgress || ffmpegDialog

    useEffect(() => {
        const off = listenToMain()
        const actions: Record<MenuAction, () => unknown> = {
            new: newProject, open: openProject, import: () => openRoute(), save: saveProject, undo: inText('undo', undo), redo: inText('redo', redo), ffmpeg: openFfmpegSetup, privacy: openAddonDialog, usage: openUsageDialog,
            de: () => { setLang('de'); showLang('de') }, en: () => { setLang('en'); showLang('en') }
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

    const disabled: MenuAction[] = [
        ...empty || blocked ? ['new' as const] : [], ...blocked ? ['open' as const, 'import' as const] : [], ...save ? [] : ['save' as const], ...ffmpegDialog ? ['ffmpeg' as const] : [], ...ffmpegDialog || addonDialog || !addon ? ['privacy' as const] : [],
        // on macOS also used for text fields
        ...undoStack.length || window.studio.system.platform === 'darwin' ? [] : ['undo' as const], ...redoStack.length || window.studio.system.platform === 'darwin' ? [] : ['redo' as const]
    ]
    // there is nothing for this computer
    const hidden: MenuAction[] = [...addon?.state === 'unavailable' ? ['privacy' as const] : [], ...usage?.available ? [] : ['usage' as const]]
    useEffect(() => { void window.studio.setMenu({ lang, disabled, hidden }) }, [lang, disabled.join(), hidden.join()])
    useEffect(() => { document.documentElement.lang = lang }, [lang])
    useEffect(() => { document.title = `${empty ? '' : `${name || t('Neues Projekt', 'New project')} · `}Incyclist Video Studio` }, [name, empty, lang])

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
                <PanelParts.Provider value={{ head, foot }}><div className="panel" key={`${tab}-${activeId}-${step}`}><Panel /></div></PanelParts.Provider>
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
