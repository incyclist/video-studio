// Making faces unrecognizable: the add-on that finds them, the search and the switch
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { type AddonProblem } from '../../core/addon'
import { lengthOf, privacyState } from '../../core/privacy'
import { visibleParts } from '../../core/job'
import type { Candidate } from '../../core/types'
import { duration, fileSize, num, roughly, t } from './i18n'
import { FindCards, FindList } from './Finds'
import { Icon } from './Icon'
import { privacyText } from './privacyTexts'
import { cancelAddon, closeAddonDialog, hasPrivacy, installAddon, openAddonDialog, removeAddon, searchPosition, setBlur, setStep, startSearch, stopSearch, useStudio } from './store'
import { Info } from './widgets'

const responsible = () => t('Es können Gesichter übersehen werden. Für das, was du veröffentlichst, bist du selbst verantwortlich.', 'Faces can be missed. You are responsible for what you publish.')

const problemText = (problem: AddonProblem) => ({
    offline: t('Keine Verbindung zum Internet.', 'No internet connection.'), server: t('Der Server antwortet nicht. Bitte später noch einmal versuchen.', 'The server does not answer. Please try again later.'),
    space: t('Auf dem Laufwerk ist zu wenig Platz (50 MB nötig).', 'Not enough space on the drive (50 MB needed).'), damaged: t('Die Datei ist beschädigt angekommen.', 'The file was damaged on the way.'),
    start: t('Ein Virenscanner kann der Grund sein.', 'A virus scanner may be the reason.')
})[problem]

/** Turns it on and off. Works without a project */
export const PrivacyDialog = () => {
    const { addon, addonLoad: load, addonProblem: problem } = useStudio(), dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => { dialog.current!.showModal() }, [])
    const size = addon?.state === 'off' ? addon.size : 0
    const row = (...buttons: ReactNode[]) => <div className="row actions"><span className="right" />{buttons}</div>
    const install = (text: string) => <button key="i" className="primary" onClick={() => void installAddon()}>{text}</button>

    const content = (): [string, ReactNode] => {
        const title = t('Gesichter unkenntlich machen', 'Blur faces')
        if (load !== undefined) return [title, <>
            <p><output>{load === 'checking' ? t('Der Zusatz wird geprüft …', 'Checking the add-on …') : t(`Der Zusatz wird geladen: ${num(load / 1e6)} von ${fileSize(size)}`, `Downloading the add-on: ${num(load / 1e6)} of ${fileSize(size)}`)}</output></p>
            {load === 'checking' ? <progress /> : <progress value={load} max={size || 1} />}
            {row(<button key="c" onClick={cancelAddon}>{t('Abbrechen', 'Cancel')}</button>, <button key="b" onClick={closeAddonDialog}>{t('Im Hintergrund laden', 'Continue in background')}</button>)}
        </>]
        if (problem) return [problem === 'start' ? t('Der Zusatz startet nicht', 'The add-on does not start') : t('Der Zusatz konnte nicht geladen werden', 'The add-on could not be downloaded'), <>
            <div className="info bad message"><Icon name="circle-x" /><div>{problemText(problem)} {t('Sonst funktioniert alles wie bisher.', 'Everything else works as before.')}</div></div>
            {row(<button key="l" onClick={closeAddonDialog}>{t('Später', 'Later')}</button>, install(t('Erneut versuchen', 'Try again')))}
        </>]
        if (addon?.state === 'on') return [title, <>
            <div className="info good message"><Icon name="circle-check" /><div><strong>{t('Aktiviert.', 'Turned on.')}</strong> {t('Zu finden unter „Bearbeiten“, Reiter „Privatsphäre“.', 'You find it in “Edit”, tab “Privacy”.')}</div></div>
            <div className="row actions"><button onClick={() => void removeAddon()}>{t('Deaktivieren', 'Turn off')}</button><span className="right" /><button className="primary" onClick={closeAddonDialog}>{t('Schließen', 'Close')}</button></div>
        </>]
        return [title, <>
            <p>{t('Für Videos, die du mit anderen teilst. Video Studio sucht Gesichter und macht sie in Vorschau und Export unkenntlich.', 'For videos that you share with others. Video Studio finds faces and blurs them in the preview and in the export.')}</p>
            <div className="info message"><Icon name="info" /><div>{responsible()}</div></div>
            <p className="muted">{t(`Dafür wird einmal ein Zusatz von GitHub geladen (${fileSize(size)}, ohne Anmeldung). Danach geht es ohne Internet. Deine Aufnahmen bleiben auf diesem Computer und werden nicht verändert.`, `An add-on is downloaded once from GitHub (${fileSize(size)}, no account needed). After that it works without internet. Your recordings stay on this computer and are not changed.`)}</p>
            {row(<button key="c" onClick={closeAddonDialog}>{t('Abbrechen', 'Cancel')}</button>, install(t('Laden und aktivieren', 'Download and turn on')))}
        </>]
    }
    const [title, body] = content()
    return <dialog ref={dialog} aria-labelledby="privacy-title" onCancel={e => { e.preventDefault(); closeAddonDialog() }}><h2 id="privacy-title">{title}</h2>{body}</dialog>
}

/** what has been searched and found, for each of these videos */
const usePrivacy = (videos: Candidate[]) => {
    const { project, placements, track } = useStudio(), { cuts, markers, exportSettings: { fps }, privacy } = project
    const parts = useMemo(() => track ? videos.map(c => visibleParts(c, project, placements, track)) : [], [videos, cuts, markers, fps, placements, track])
    return useMemo(() => ({ each: parts.map(p => privacyState(privacy, p)), all: privacyState(privacy, parts.flat()), length: lengthOf(parts.flat()) }), [parts, privacy])
}
const useVideos = (only?: string) => { const { candidates } = useStudio(s => s.project); return useMemo(() => candidates.filter(c => !only || c.id === only), [candidates, only]) }

/** `mark`: something is blurred, but not everything has been searched. `missing`: the button for the search, or for the box that is drawn, is the main one */
export const usePrivacyOpen = (c: Candidate) => {
    const { all } = usePrivacy(useVideos(c.id)), searching = useStudio(s => !!s.search), drawing = useStudio(s => !!s.box), possible = useStudio(s => !!s.addon && s.addon.state !== 'unavailable')
    return { mark: all.blur && !searching && all.searched && all.missing > 0, missing: drawing || possible && !searching && all.missing > 0 }
}

/** how long the search takes for one second of a recording */
const useRate = () => useStudio(s => s.addon?.state === 'on' ? s.addon.rate : 1)

/** while it is running */
const SearchCard = ({ search }: { search: NonNullable<ReturnType<typeof useStudio.getState>['search']> }) => {
    const usual = useRate(), { done, total } = searchPosition(search), left = Math.max(0, total - done) * (search.done > 30 ? search.spent / 1000 / search.done : usual)
    return <output className="card form"><strong>{t('Gesichter werden gesucht', 'Finding faces')}</strong>
        <progress value={done / Math.max(1, total)} />
        <small>{search.waiting ? t('Die Suche wartet, bis der Export fertig ist.', 'The search waits until the export is finished.') : <>{duration(done)} {t('von', 'of')} {duration(total)} · {t('noch', 'still')} {roughly(left)}</>}</small>
        <small>{t('Gefundenes ist gespeichert.', 'Finds are saved.')}</small>
        <button onClick={stopSearch}>{t('Anhalten', 'Stop')}</button></output>
}

/** why a part has not been searched. `done`, `total`: seconds */
const MissingInfo = ({ done, total }: { done: number, total: number }) => {
    const { searchFailed, unreadable } = useStudio(), unfinished = useStudio(s => s.project.privacy?.unfinished)
    const text = () => {
        if (unreadable.length) return t(`${duration(lengthOf(unreadable))} min lassen sich nicht durchsuchen. Bitte selbst ansehen.`, `${duration(lengthOf(unreadable))} min cannot be searched. Please look at them yourself.`)
        if (searchFailed) return t(`Die Suche wurde unterbrochen. ${duration(done)} von ${duration(total)} sind durchsucht und gespeichert.`, `The search was interrupted. ${duration(done)} of ${duration(total)} have been searched and saved.`)
        if (unfinished) return t(`Angehalten. ${duration(done)} von ${duration(total)} sind durchsucht.`, `Stopped. ${duration(done)} of ${duration(total)} have been searched.`)
        return t(`${duration(total - done)} min sind noch nicht durchsucht, weil sich Start, Ende oder Schnitte geändert haben.`, `${duration(total - done)} min have not been searched yet, because start, end or cuts have changed.`)
    }
    return <Info>{text()}</Info>
}

export const PrivacyStep = ({ candidate: c }: { candidate: Candidate }) => {
    const { project: { candidates, privacy }, addon, search } = useStudio(), rate = useRate()
    const [everything, setEverything] = useState(false), several = candidates.length > 1, only = everything && several ? undefined : c.id
    const videos = useVideos(only), { all } = usePrivacy(videos), here = usePrivacy(useVideos(c.id)).all, ids = videos.map(v => v.id)
    const { found, missing, total, searched } = all, done = total - missing, time = roughly(missing * rate), entire = roughly(total * rate)
    // if only other videos are left, going on is the main thing
    const drawing = useStudio(s => !!s.box), main = here.missing && !drawing ? 'primary' : ''
    const start = (text: string) => {
        if (addon?.state === 'on') return <button className={main} onClick={() => void startSearch(ids)}>{text}</button>
        return addon?.state === 'off' && <button className={main} onClick={openAddonDialog}>{t('Zusatz laden und suchen …', 'Download the add-on and search …')}</button>
    }
    const again = async () => {
        if (await window.studio.ask({ message: t('Noch einmal suchen?', 'Search again?'), detail: t(`Das dauert ${entire}. Deine Änderungen bleiben erhalten.`, `This takes ${entire}. Your changes are kept.`), yes: t('Suchen', 'Search'), no: t('Abbrechen', 'Cancel') })) void startSearch(ids, true)
    }

    const card = () => {
        if (search) return <SearchCard search={search} />
        const choice = several && <div className="choice"><button className={only ? 'active' : ''} onClick={() => setEverything(false)}>{t('Dieses Video', 'This video')}</button><button className={only ? '' : 'active'} onClick={() => setEverything(true)}>{t(`Alle ${candidates.length} Videos`, `All ${candidates.length} videos`)}</button></div>
        if (missing && !searched && !privacy?.unfinished) return <>
            <h2>{t('Gesichter suchen', 'Find faces')}</h2>
            <p>{t('Video Studio sucht Gesichter und macht sie unkenntlich. Danach kannst du jede Stelle ansehen und ändern.', 'Video Studio finds faces and blurs them. After that you can look at every place and change it.')}</p>
            {choice}
            {addon?.state === 'on' && <p><strong>{t(`Dauert auf diesem Computer ${time}.`, `Takes ${time} on this computer.`)}</strong></p>}
            <p className="muted">{t('Du kannst währenddessen weiterarbeiten, jederzeit anhalten und später weitersuchen.', 'You can go on working meanwhile, stop at any time and continue later.')}</p>
            {start(t('Gesichter suchen', 'Find faces'))}
            <Info>{responsible()}</Info>
            <p className="muted gap">{t('Nur einzelne Stellen? Rechtsklick auf das Gesicht im Bild: „Hier unkenntlich machen“. Das geht ohne Suche und auch mit einem Kennzeichen.', 'Only single places? Right-click the face in the picture: “Blur here”. This works without a search, and also for a number plate.')}</p>
        </>
        if (missing) return <>{choice}<MissingInfo done={done} total={total} />
            {start(privacy?.unfinished ? t(`Weitersuchen (${time})`, `Continue the search (${time})`) : t(`Rest durchsuchen (${time})`, `Search the rest (${time})`))}</>
        return <>{choice}{!found && <Info>{t('Keine Gesichter gefunden. Bitte sieh das Video vor dem Teilen trotzdem einmal an.', 'No faces found. Please still watch the video once before you share it.')}</Info>}
            <p className="muted">{t('Alles durchsucht', 'Everything searched')}{addon?.state === 'on' && <> · <button className="link inline" onClick={() => void again()}>{t('Noch einmal suchen …', 'Search again …')}</button></>}</p></>
    }
    return <>
        {card()}
        {privacy && <div className="card form">
            <label className="radio"><input type="checkbox" checked={privacy.blur} onChange={e => setBlur(e.target.checked)} /><strong>{t('Unkenntlich machen', 'Blur')}</strong></label>
            <small>{privacy.blur ? t('Gilt für alle Videos dieses Projekts: in der Vorschau, im Export und im Vorschaubild aus dem Film.', 'For all videos of this project: in the preview, in the export and in the preview image from the film.')
                : t('Ausgeschaltet: Alle Gesichter sind in Vorschau und Export zu sehen.', 'Off: all faces can be seen in the preview and in the export.')}</small>
        </div>}
        <FindCards />
        <FindList />
    </>
}

/** in the tab for the export: says what happens, but never asks for anything */
export const PrivacyLine = ({ only }: { only?: string }) => {
    const visible = useStudio(hasPrivacy), search = useStudio(s => s.search), { each, all } = usePrivacy(useVideos(only))
    if (!visible) return null
    return <p className="muted privacy-line"><Icon name={all.blur && !all.missing ? 'eye-off' : 'eye'} /><span>{privacyText(each, search && searchPosition(search))} <button className="link inline" onClick={() => setStep('privacy')}>{t('ansehen', 'show')}</button></span></p>
}
