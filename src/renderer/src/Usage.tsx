// What the app reports about its use: the notice at the first start and the switch, both in one dialog
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { chooseUsage, useStudio } from './store'

export const UsageDialog = () => {
    const usage = useStudio(s => s.usage!), dialog = useRef<HTMLDialogElement>(null), [on, setOn] = useState(usage.enabled)
    useEffect(() => { dialog.current!.showModal() }, [])
    return <dialog ref={dialog} aria-labelledby="usage-title" onCancel={e => { e.preventDefault(); void chooseUsage(on) }}>
        <h2 id="usage-title">{t('Nutzungsdaten', 'Usage data')}</h2>
        <p>{t('Video Studio sendet Nutzungsdaten, damit Fehler gefunden werden und klar wird, welche Funktionen gebraucht werden.', 'Video Studio sends usage data, to find defects and to see which features are needed.')}</p>
        <p><strong>{t('Gesendet werden:', 'Sent:')}</strong> {t('Version von App und Betriebssystem, eine zufällige Nummer dieser Installation, benutzte Funktionen und ihre Dauer, Format und Größe der Videos, Encoder, Fehler.', 'version of app and operating system, a random number of this installation, features used and how long they took, format and size of the videos, encoder, errors.')}</p>
        <p><strong>{t('Nie gesendet werden:', 'Never sent:')}</strong> {t('Aufnahmen, Dateinamen und Ordner, GPS-Positionen, Titel, Infotexte und der Name des Rechteinhabers.', 'recordings, file names and folders, GPS positions, titles, info texts and the name of the copyright holder.')}</p>
        {usage.server && <p className="muted">{t('Server', 'Server')}: <code>{usage.server}</code></p>}
        <label className="radio"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} /><strong>{t('Nutzungsdaten senden', 'Send usage data')}</strong></label>
        <p className="muted">{t('Du kannst das jederzeit ändern: Menü „Hilfe“, „Nutzungsdaten …“.', 'You can change this at any time: menu “Help”, “Usage data …”.')}</p>
        <div className="row actions"><button className="link inline" onClick={() => window.open('https://incyclist.com/privacy/', '_blank', 'noopener')}>{t('Datenschutzerklärung', 'Privacy statement')}</button><span className="right" /><button className="primary" autoFocus onClick={() => void chooseUsage(on)}>OK</button></div>
    </dialog>
}
