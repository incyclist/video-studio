// Guides the user to an own ffmpeg. It knows nothing about projects or recordings.
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { MAC_PRIVACY_SETTINGS, problemOf, providerFor } from '../../core/ffmpegGuide'
import type { FfmpegState } from '../../main/ffmpegSetup'
import { t } from './i18n'
import { Icon, type IconName } from './Icon'

type Result = Exclude<FfmpegState, { state: 'missing' }>
/** `fresh`: of a choice that was just made */
type View = { name: 'guide', error?: string } | { name: 'checking' } | { name: 'result', result: Result, fresh?: boolean }

interface Props {
    appName: string
    /** what the app needs ffmpeg for */
    reason: string
    /** what happens now that it is there */
    doneText?: string
    system: { platform: string, arch: string }
    /** what has been found so far */
    current: FfmpegState
    /** a new choice, or the result of a new search */
    onChange: (ffmpeg: FfmpegState) => void
    onClose: () => void
}

const Message = ({ icon, kind, children }: { icon: IconName, kind: string, children: ReactNode }) =>
    <div className={`info ${kind} message`}><Icon name={icon} /><div>{children}</div></div>

const unusableReason = (state: FfmpegState['state']) => {
    if (state === 'too-old') return t('zu alt, mindestens Version 5 ist nötig', 'too old, at least version 5 is needed')
    return state === 'no-encoder' ? t('ohne H.264-Encoder, libx264 fehlt', 'no H.264 encoder, libx264 is missing') : t('lässt sich nicht starten', 'it cannot be started')
}

export const FfmpegDialog = ({ appName, reason, doneText, system, current, onChange, onClose }: Props) => {
    const [view, setView] = useState<View>(current.state === 'ok' ? { name: 'result', result: current } : { name: 'guide' })
    const dialog = useRef<HTMLDialogElement>(null), running = useRef(0)
    const provider = providerFor(system), mac = system.platform === 'darwin'
    useEffect(() => { dialog.current!.showModal() }, [])

    /** `search`: its result replaces what is in use, also if nothing works */
    const check = async (select: () => Promise<FfmpegState | undefined>, search = false) => {
        const mine = ++running.current, before = view
        const show = (v: View) => { if (mine === running.current) setView(v) }
        setView({ name: 'checking' })
        try {
            const result = await select()
            // also if the user did not want to wait: it is in use now
            if (result && (search || result.state === 'ok')) onChange(result)
            if (search) show(result?.state === 'ok' ? { name: 'result', result, fresh: true } : { name: 'guide', error: result?.state === 'missing' ? t('Es wurde kein ffmpeg gefunden.', 'No ffmpeg was found.') : undefined })
            else show(result && result.state !== 'missing' ? { name: 'result', result, fresh: true } : before)
        }
        catch (err) { show({ name: 'guide', error: err instanceof Error ? err.message : String(err) }) }
    }
    const choose = () => check(() => window.studio.chooseFfmpeg())
    const chooseProgram = () => check(() => window.studio.chooseFfmpeg(true))
    const search = () => check(() => window.studio.ffmpeg(true), true)
    const select = (file: string) => check(() => window.studio.selectFfmpeg(file))
    const cancel = () => { running.current++; setView({ name: 'guide' }) }
    const drop = (e: DragEvent) => {
        e.preventDefault()
        // not for the window behind, which would take it as a recording
        e.stopPropagation()
        const file = e.dataTransfer.files[0]
        if (file && view.name !== 'checking' && !(view.name === 'result' && view.result.state === 'ok')) void select(window.studio.pathOf(file))
    }

    const later = <button onClick={onClose}>{t('Später', 'Later')}</button>
    const page = <button className="primary" onClick={() => window.open(provider.url)}>{t('Download-Seite öffnen', 'Open download page')}<Icon name="external-link" /></button>
    const file = <code>{provider.file}</code>
    const actions = (...buttons: ReactNode[]) => <div className="row actions">{view.name === 'result' && <button className="link inline" onClick={choose}>{t('Andere Datei wählen …', 'Choose another file …')}</button>}
        <span className="right" />{buttons}</div>

    /** an installed one that was found, but cannot be used */
    const unusable = () => {
        if (current.state === 'ok' || current.state === 'missing') return undefined
        return <p className="warn">{t('Gefunden', 'Found')}: <code>{current.path}</code>{current.version && `, Version ${current.version}`}: {unusableReason(current.state)}. {t('Daran wird nichts geändert.', 'It is not changed.')}</p>
    }

    const content = (): [string, ReactNode] => {
        if (view.name === 'checking') return [t('ffmpeg einrichten', 'Set up ffmpeg'), <>
            <Message icon="info" kind=""><strong>{t('ffmpeg wird geprüft …', 'Checking ffmpeg …')}</strong><br />{t('Das dauert ein paar Sekunden.', 'This takes a few seconds.')}</Message>
            {actions(<button key="c" onClick={cancel}>{t('Abbrechen', 'Cancel')}</button>)}
        </>]
        if (view.name === 'guide') return [t('ffmpeg einrichten', 'Set up ffmpeg'), <>
            <p>{t('ffmpeg ist ein kostenloses Programm, das Videos liest und schreibt.', 'ffmpeg is a free program that reads and writes videos.')} {reason} {t('Es kommt von anderen Entwicklern, darum holst du es direkt dort. Das ist nur einmal nötig.', 'It is made by other developers, so you get it directly from there. This is only needed once.')}</p>
            {view.error && <Message icon="circle-x" kind="bad">{view.error}</Message>}
            <ol className="steps">
                <li>{t(`Die Seite von ${provider.site} im Browser öffnen.`, `Open the page of ${provider.site} in the browser.`)}<div>{page}</div></li>
                <li>{t(...provider.where)}<div className="row">{file}{provider.copy && <button onClick={() => void navigator.clipboard.writeText(provider.file)}>{t('Kopieren', 'Copy')}</button>}</div></li>
                <li>{t('Die geladene Datei hier wählen. Entpacken ist nicht nötig.', 'Choose the downloaded file here. You do not need to unpack it.')}
                    <div className="drop"><span>{t('Datei hierher ziehen oder', 'Drop the file here or')}</span><button onClick={choose}>{t('Datei wählen …', 'Choose file …')}</button></div></li>
            </ol>
            <div className="installed">
                <strong>{t('ffmpeg ist schon auf diesem Computer installiert?', 'ffmpeg is already installed on this computer?')}</strong>
                {unusable()}
                <div className="row"><button onClick={search}>{t('Erneut suchen', 'Search again')}</button><button onClick={chooseProgram}>{t('Programm wählen …', 'Choose program …')}</button></div>
            </div>
            {actions(<span key="l">{later}</span>)}
        </>]

        const { result } = view
        if (result.state === 'ok') return [t('ffmpeg ist bereit', 'ffmpeg is ready'), <>
            <Message icon="circle-check" kind="good"><strong>{t('Vorschau, Abgleich und Export funktionieren.', 'Preview, matching and export work.')}</strong>{view.fresh && doneText && <><br />{doneText}</>}</Message>
            <p className="muted">Version {result.version}{result.copied ? ' · ' : <br />}{result.copied ? t(`eigene Kopie in ${appName}, die geladene Datei kannst du löschen.`, `own copy in ${appName}, you can delete the downloaded file.`) : <code>{result.path}</code>}</p>
            <div className="row actions"><button className="link inline" onClick={() => setView({ name: 'guide' })}>{t('Anderes ffmpeg verwenden …', 'Use another ffmpeg …')}</button>
                <span className="right" /><button className="primary" onClick={onClose}>{t('Weiter', 'Continue')}</button></div>
        </>]

        const again = () => void select(result.path)
        const problem = problemOf(result.state)
        if (problem === 'blocked' && mac) return [t('macOS hat ffmpeg blockiert', 'macOS has blocked ffmpeg'), <>
            <Message icon="shield-alert" kind="warn">{t('Das kommt bei Programmen aus dem Internet vor. Du kannst ffmpeg einmal erlauben:', 'This happens with programs from the internet. You can allow ffmpeg once:')}</Message>
            <ol className="steps">
                <li><button className="primary" onClick={() => window.open(MAC_PRIVACY_SETTINGS)}>{t('Systemeinstellungen öffnen', 'Open System Settings')}<Icon name="external-link" /></button></li>
                <li>{t('Unter „Datenschutz & Sicherheit“ nach unten gehen. Bei ffmpeg auf „Dennoch öffnen“ klicken.', 'Scroll down in “Privacy & Security”. Click “Open Anyway” at ffmpeg.')}</li>
                <li><button onClick={again}>{t('Erneut prüfen', 'Check again')}</button></li>
            </ol>
            {actions(<span key="l">{later}</span>)}
        </>]
        if (problem === 'blocked') return [t('ffmpeg ist blockiert', 'ffmpeg is blocked'), <>
            <Message icon="shield-alert" kind="warn">{t('Dein Computer lässt ffmpeg nicht starten. Ein Virenscanner kann der Grund sein.', 'Your computer does not let ffmpeg start. A virus scanner may be the reason.')}</Message>
            {actions(<span key="l">{later}</span>, <button key="a" className="primary" onClick={again}>{t('Erneut prüfen', 'Check again')}</button>)}
        </>]

        const wrong = (): [string, ReactNode] => {
            if (problem === 'too-old') return [t('Dieses ffmpeg ist zu alt', 'This ffmpeg is too old'), <>{t('Gefunden wurde Version', 'Found version')} <strong>{result.version}</strong>. {t(`Damit klappt der Export nicht richtig. Dein installiertes ffmpeg bleibt, wie es ist. ${appName} braucht nur eine neuere Datei.`, `The export does not work properly with it. Your installed ffmpeg stays as it is. ${appName} only needs a newer file.`)}</>]
            if (problem === 'encoder') return [t('Diesem ffmpeg fehlt ein Teil', 'A part of this ffmpeg is missing'), <>{t('Von ffmpeg gibt es mehrere Ausgaben. Diese kann keine H.264-Videos schreiben. Bitte genau diese Datei laden:', 'There are several editions of ffmpeg. This one cannot write H.264 videos. Please download exactly this file:')}<br />{file}</>]
            return [t('Das passt nicht', 'This file does not fit'), <>{t('In', 'In')} <strong>{result.path.split(/[\\/]/).at(-1)}</strong> {t('ist kein Programm, das auf diesem Computer startet. Bitte genau diese Datei laden:', 'there is no program that starts on this computer. Please download exactly this file:')}<br />{file}</>]
        }
        const [title, text] = wrong()
        return [title, <>
            <Message icon="circle-x" kind="bad">{text}</Message>
            {actions(<span key="l">{later}</span>, <span key="p">{page}</span>)}
        </>]
    }

    const [title, body] = content()
    return <dialog ref={dialog} aria-labelledby="ffmpeg-title" onCancel={e => { e.preventDefault(); onClose() }} onClose={onClose} onDragOver={e => { e.preventDefault(); e.stopPropagation() }} onDrop={drop}>
        <h2 id="ffmpeg-title">{title}</h2>
        {body}
    </dialog>
}
