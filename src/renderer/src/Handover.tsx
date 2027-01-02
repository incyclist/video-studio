// The way of an exported route into Incyclist on the same computer
import { useEffect, useRef, useState } from 'react'
import { handoverProblem, handoverStep, isRemovable, type RouteState } from '../../core/handover'
import { fileSize, getLang, t } from './i18n'
import { Icon, type IconName } from './Icon'
import { closeIncyclistDialog, exportedRoutes, installRoutes, openIncyclist, type ReadyRoute, reasonText, runExport, useStudio } from './store'

const { platform } = window.studio.system

/** today, 14:32 */
const since = (at: string) => {
    const date = new Date(at), day = (d: Date) => d.toDateString(), yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const time = date.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' })
    const name = day(date) === day(new Date()) ? t('heute', 'today') : day(date) === day(yesterday) ? t('gestern', 'yesterday') : date.toLocaleDateString(getLang(), { day: 'numeric', month: 'long', year: 'numeric' })
    return `${name}, ${time}`
}

type Route = Pick<ReadyRoute, 'id' | 'xml' | 'video' | 'stamp'>
const stepOf = (route: Route, state: RouteState | undefined, quick = false) => handoverStep(state, route.stamp, route.video, quick)

/** the files next to the videos that are ready, looked at again after every change */
export const useExportedRoutes = () => {
    const { project, placements, track } = useStudio(), [routes, setRoutes] = useState<Record<string, ReadyRoute>>({})
    useEffect(() => {
        const timer = setTimeout(() => setRoutes(exportedRoutes()), 200)
        return () => clearTimeout(timer)
    }, [project, placements, track])
    return routes
}

/** where the route is now. `changed`: its video has to be encoded again */
export const HandoverStatus = ({ route, quick = false, changed = false }: { route: Route, quick?: boolean, changed?: boolean }) => {
    const incyclist = useStudio(s => s.incyclist), state = incyclist?.routes[route.id]
    if (!incyclist || incyclist.app === 'missing') return null
    const { installed, request, failed, unused = [] } = state ?? {}, step = stepOf(route, state, quick), other = handoverProblem(route.xml, route.video, incyclist.networkPaths, platform)
    const at = installed?.at && since(installed.at), plays = installed?.quick === quick && installed.video && (installed.video === route.video || !quick)
    return <>
        {!changed && step === 'answer' && <small role="status">{t('Incyclist übernimmt die Route …', 'Incyclist is taking the route …')}</small>}
        {!changed && step === 'wait' && <small role="status">{request?.waiting === 'RIDE' ? t('Bereit für Incyclist. Incyclist übernimmt die Route nach deiner Fahrt.', 'Ready for Incyclist. Incyclist takes the route over after your ride.')
            : t('Bereit für Incyclist. Incyclist übernimmt die Route, wenn du es öffnest, oder nach deiner Fahrt. Du kannst Video Studio schließen.', 'Ready for Incyclist. Incyclist takes the route over when you open it, or after your ride. You can close Video Studio.')}</small>}
        {!changed && step === 'retry' && <small className="warn" role="status">{reasonText(failed?.reason ?? request?.waiting ?? 'UNKNOWN')} {t('In Incyclist hat sich nichts geändert.', 'Nothing has changed in Incyclist.')}</small>}
        {!changed && step === 'open' && <small><b className="ok"><Icon name="check" size={12} /> {t(`In Incyclist seit ${at}`, `In Incyclist since ${at}`)}</b></small>}
        {(changed ? installed && !installed.quick : step === 'update') && <small>{at ? t(`Geändert. Incyclist hat noch den Stand von ${at}.`, `Changed. Incyclist still has the version of ${at}.`) : t('Incyclist hat diese Route schon.', 'Incyclist has this route already.')}</small>}
        {!quick && installed?.quick && <small>{t('Incyclist hat noch die Schnellvorschau.', 'Incyclist still has the quick preview.')}</small>}
        {other === 'NETWORK_PATH' && <small>{t('Incyclist kann diesen Netzwerkordner nur über einen Laufwerksbuchstaben öffnen.', 'Incyclist can open this network folder only with a drive letter.')}</small>}
        {!quick && plays && <small>{t('Incyclist spielt das Video aus diesem Ordner ab. Bitte nicht verschieben oder löschen.', 'Incyclist plays the video from this folder. Please do not move or delete it.')} {isRemovable(route.video, platform) && t('Dieses Laufwerk muss beim Fahren angeschlossen sein.', 'This drive must be connected when you ride.')}</small>}
        {!quick && unused.map(u => <small key={u.file}>{t(`Das alte Video wird nicht mehr benutzt (${fileSize(u.size)}).`, `The old video is no longer used (${fileSize(u.size)}).`)} <button className="link inline" onClick={() => window.studio.reveal(u.file)}>{t('Im Ordner zeigen', 'Show in folder')}</button></small>)}
    </>
}

/** the next step for these routes. undefined: Incyclist cannot take them from where they are */
export const useHandoverButton = (routes: Route[], only?: string, quick = false): { icon: IconName, text: string, disabled?: boolean, run: () => unknown } | undefined => {
    const incyclist = useStudio(s => s.incyclist), n = routes.length
    if (!n || !incyclist || routes.some(r => handoverProblem(r.xml, r.video, incyclist.app !== 'ready' || incyclist.networkPaths, platform))) return undefined
    const steps = routes.map(r => stepOf(r, incyclist.routes[r.id], quick)), has = (step: typeof steps[number]) => steps.includes(step), install = () => installRoutes(only, quick)
    if (has('retry')) return { icon: 'redo-2', text: t('Erneut versuchen', 'Try again'), run: install }
    if (has('install')) return { icon: 'download', run: install, text: quick ? t('In Incyclist ausprobieren', 'Try it in Incyclist') : n === 1 ? t('In Incyclist installieren', 'Install into Incyclist') : t(`${n} Videos in Incyclist installieren`, `Install ${n} videos into Incyclist`) }
    if (has('update')) return { icon: 'download', run: install, text: t('In Incyclist aktualisieren', 'Update in Incyclist') }
    if (has('wait')) return { icon: 'external-link', run: () => openIncyclist(n === 1 ? routes[0].id : undefined), text: t('Incyclist öffnen', 'Open Incyclist') }
    // it has been asked a moment ago: the answer decides what is next
    return { icon: 'external-link', disabled: has('answer'), run: () => openIncyclist(n === 1 ? routes[0].id : undefined), text: n === 1 ? t('In Incyclist öffnen', 'Open in Incyclist') : t('Incyclist öffnen', 'Open Incyclist') }
}

/** when all videos are ready */
export const HandoverFoot = ({ routes, only }: { routes: ReadyRoute[], only?: string }) => {
    const button = useHandoverButton(routes, only), here = useStudio(s => s.incyclist?.app === 'ready'), busy = useStudio(s => !!s.busy), current = routes.every(r => r.current)
    const save = <>{t('Exportierte Route aktualisieren', 'Update the exported route')}</>, again = () => runExport(only)
    const still = only ? t('Das exportierte Video passt noch, es wird nicht neu berechnet.', 'The exported video still fits, it is not encoded again.') : t('Die exportierten Videos passen noch, sie werden nicht neu berechnet.', 'The exported videos still fit, they are not encoded again.')
    if (!button) return <>
        <button className="primary" onClick={() => runExport(only, true)}><Icon name="save" />{save}</button>
        <p className="muted foot-note">{still} <button className="link inline" onClick={again}>{t('In anderen Ordner …', 'To another folder …')}</button></p>
    </>
    return <>
        <button className="primary" disabled={button.disabled || busy} onClick={button.run}><Icon name={button.icon} />{button.text}</button>
        <p className="muted foot-note">{still} {(!current || !here) && <><button className="link inline" onClick={() => runExport(only, true)}>{save}</button> · </>}<button className="link inline" onClick={again}>{t('Erneut exportieren …', 'Export again …')}</button></p>
    </>
}

export const IncyclistDialog = () => {
    const { incyclist, incyclistDialog } = useStudio(), dialog = useRef<HTMLDialogElement>(null), old = incyclist?.app === 'old', xml = incyclistDialog?.xml
    useEffect(() => { dialog.current!.showModal() }, [])
    return <dialog ref={dialog} aria-labelledby="incyclist-title" onCancel={e => { e.preventDefault(); closeIncyclistDialog() }}>
        <h2 id="incyclist-title">{old ? t('Incyclist braucht zuerst ein Update', 'Incyclist needs an update first') : t('Incyclist wurde auf diesem Computer nicht gefunden', 'Incyclist was not found on this computer')}</h2>
        <p>{old ? t('Öffne Incyclist einmal, während du online bist: Es aktualisiert sich selbst. Falls sich danach nichts ändert, schließe es und öffne es noch einmal.', 'Open Incyclist once while you are online: it updates itself. If nothing changes after that, close it and open it again.')
            : t('Installiere Incyclist und öffne es einmal.', 'Install Incyclist and open it once.')} {t('Komm dann hierher zurück, es geht von selbst weiter.', 'Then come back here, it goes on by itself.')}</p>
        {!old && <div className="info message"><Icon name="info" /><div>{t('Du fährst an einem anderen Computer? Importiere den Ordner dort in Incyclist.', 'Do you ride on another computer? Import the folder in Incyclist there.')} {xml && <button className="link inline" onClick={() => window.studio.reveal(xml)}>{t('Im Ordner zeigen', 'Show in folder')}</button>}</div></div>}
        <div className="row actions"><span className="right" /><button onClick={closeIncyclistDialog}>{t('Schließen', 'Close')}</button>
            {!old && <button className="primary" onClick={() => window.open('https://incyclist.com', '_blank', 'noopener')}><Icon name="external-link" />{t('Incyclist holen', 'Get Incyclist')}</button>}
            {old && platform === 'darwin' && <button className="primary" onClick={() => openIncyclist()}><Icon name="external-link" />{t('Incyclist öffnen', 'Open Incyclist')}</button>}</div>
    </dialog>
}
