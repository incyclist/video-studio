import { useEffect, useRef, useState } from 'react'
import { copyrightLine, licenceInfo, LICENCES, type LicenceId, PRIVATE_USE, yearsOf } from '../../core/rights'
import type { Candidate } from '../../core/types'
import { getLang, t } from './i18n'
import { endGroup, keepHolder, setRights, useStudio } from './store'

const nameOf = (id: LicenceId) => ({
    'all-rights-reserved': t('Alle Rechte vorbehalten', 'All rights reserved'), 'private-use-only': t('Nur private Nutzung', 'Private use only'), custom: t('Eigene …', 'Custom …')
} as Partial<Record<LicenceId, string>>)[id] ?? licenceInfo({ licence: id })!.name

/** What a licence means, in everyday words */
const meaningOf = (id: LicenceId | undefined): string => {
    switch (id) {
        case undefined: return t('Andere erfahren nicht, was sie mit dem Video dürfen. Frei nutzbar ist es dadurch nicht.', 'Others do not learn what they may do with the video. This does not make it free to use.')
        case 'all-rights-reserved': return t('Wer das Video weitergeben, verändern oder verkaufen will, muss dich vorher fragen.', 'Anyone who wants to pass the video on, change it or sell it has to ask you first.')
        case 'private-use-only': return PRIVATE_USE[getLang()]!
        case 'CC-BY-4.0': return t('Andere dürfen das Video weitergeben, verändern und damit Geld verdienen, wenn sie dich nennen.', 'Others may pass the video on, change it and earn money with it, if they name you.')
        case 'CC-BY-SA-4.0': return t('Andere dürfen das Video weitergeben, verändern und damit Geld verdienen, wenn sie dich nennen. Veränderte Fassungen müssen unter derselben Lizenz stehen.', 'Others may pass the video on, change it and earn money with it, if they name you. Changed versions must have the same licence.')
        case 'CC-BY-NC-4.0': return t('Andere dürfen das Video weitergeben und verändern, wenn sie dich nennen. Geld verdienen dürfen sie damit nicht.', 'Others may pass the video on and change it, if they name you. They may not earn money with it.')
        case 'CC-BY-NC-SA-4.0': return t('Andere dürfen das Video weitergeben und verändern, wenn sie dich nennen. Geld verdienen dürfen sie damit nicht, und veränderte Fassungen müssen unter derselben Lizenz stehen.', 'Others may pass the video on and change it, if they name you. They may not earn money with it, and changed versions must have the same licence.')
        case 'CC-BY-NC-ND-4.0': return t('Andere dürfen das Video unverändert weitergeben, wenn sie dich nennen. Geld verdienen dürfen sie damit nicht.', 'Others may pass the video on unchanged, if they name you. They may not earn money with it.')
        case 'CC0-1.0': return t('Du verzichtest auf deine Rechte: Jeder darf mit dem Video alles machen, auch ohne dich zu nennen.', 'You give up your rights: anyone may do anything with the video, even without naming you.')
        case 'custom': return t('Beschreibe selbst, was andere dürfen.', 'Describe yourself what others may do.')
    }
}

/** May others: pass it on, share a changed version, earn money with it. Must they name the holder */
const comparison = (): [LicenceId, string, string, string, string][] => {
    const yes = t('ja', 'yes'), no = t('nein', 'no'), ask = t('nur mit Erlaubnis', 'ask you first'), same = t('ja, gleiche Lizenz', 'yes, same licence')
    return [
        ['all-rights-reserved', ask, ask, ask, '–'], ['private-use-only', no, no, no, '–'],
        ['CC-BY-4.0', yes, yes, yes, yes], ['CC-BY-SA-4.0', yes, same, yes, yes], ['CC-BY-NC-4.0', yes, yes, no, yes], ['CC-BY-NC-SA-4.0', yes, same, no, yes],
        ['CC-BY-NC-ND-4.0', t('ja, unverändert', 'yes, unchanged'), no, no, yes], ['CC0-1.0', yes, yes, yes, no]
    ]
}

const LicenceDialog = ({ current, onChoose, onClose }: { current?: LicenceId, onChoose: (id: LicenceId) => void, onClose: () => void }) => {
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => { dialog.current!.showModal() }, [])
    return <dialog ref={dialog} className="licences" aria-labelledby="licences-title" onClose={onClose}>
        <h2 id="licences-title">{t('Was dürfen andere mit deinem Video?', 'What may others do with your video?')}</h2>
        <table>
            <thead><tr><th>{t('Lizenz', 'Licence')}</th><th>{t('Weitergeben', 'Pass it on')}</th><th>{t('Verändert weitergeben', 'Share a changed version')}</th><th>{t('Geld damit verdienen', 'Earn money with it')}</th><th>{t('Müssen dich nennen', 'Must name you')}</th></tr></thead>
            <tbody>{comparison().map(([id, share, change, earn, name]) => <tr key={id} className={id === current ? 'active' : ''} onClick={() => onChoose(id)}>
                <td><button className="link inline" aria-pressed={id === current}>{nameOf(id)}</button></td><td>{share}</td><td>{change}</td><td>{earn}</td><td>{name}</td></tr>)}</tbody>
        </table>
        <ul className="muted">
            <li>{t('Creative Commons (CC) lässt sich nicht zurücknehmen: Wer das Video schon hat, behält diese Rechte.', 'Creative Commons (CC) cannot be taken back: anyone who already has the video keeps these rights.')}</li>
            <li>{t('Du kannst nur erlauben, was dir gehört. Für fremde Musik oder Aufnahmen gilt deine Lizenz nicht.', 'You can only allow what is yours. Your licence does not cover music or recordings of others.')}</li>
            <li>{t('Das ist eine Kurzfassung und keine Rechtsberatung. Es gilt der Text der Lizenz.', 'This is a summary, not legal advice. The text of the licence applies.')}</li>
        </ul>
        <div className="row actions"><span className="right" /><button onClick={onClose}>{t('Schließen', 'Close')}</button></div>
    </dialog>
}

/** Who owns the videos and what others may do with them. Nothing is mandatory */
export const RightsFields = ({ candidate: c }: { candidate: Candidate }) => {
    const { project: { rights = {}, created, candidates } } = useStudio(), { holder = '', licence, custom } = rights
    const line = copyrightLine(rights, yearsOf(created?.[c.id])), link = licenceInfo(rights)?.link, [comparing, setComparing] = useState(false)
    return <>
        <h3>{t('Copyright und Lizenz (optional)', 'Copyright and licence (optional)')}</h3>
        {candidates.length > 1 && <p className="muted">{t('Gilt für alle Videos dieser Fahrt.', 'For all videos of this ride.')}</p>}
        <label className="field column">{t('Rechteinhaber', 'Copyright holder')}<input value={holder} placeholder={t('Person oder Firma', 'Person or company')} onChange={e => setRights({ holder: e.target.value }, 'holder')} onBlur={() => { endGroup(); keepHolder() }} /></label>
        {line && <small>{line}</small>}
        <label className="field column">{t('Lizenz', 'Licence')}<select aria-label={t('Lizenz', 'Licence')} value={licence ?? ''} onChange={e => setRights({ licence: (e.target.value || undefined) as LicenceId | undefined })}>
            <option value="">{t('Nicht angegeben', 'Not specified')}</option>{LICENCES.map(id => <option key={id} value={id}>{nameOf(id)}</option>)}</select></label>
        <p className="muted">{meaningOf(licence)} <button className="link inline" onClick={() => setComparing(true)}>{t('Lizenzen vergleichen …', 'Compare licences …')}</button></p>
        {comparing && <LicenceDialog current={licence} onClose={() => setComparing(false)} onChoose={id => { setRights({ licence: id }); setComparing(false) }} />}
        {licence === 'custom' && <>
            <label className="field column">{t('Name der Lizenz', 'Name of the licence')}<input value={custom?.name ?? ''} onChange={e => setRights({ custom: { ...custom, name: e.target.value } }, 'licence-name')} onBlur={endGroup} /></label>
            <label className="field column">{t('Text oder Link (optional)', 'Text or link (optional)')}<input value={custom?.text ?? ''} onChange={e => setRights({ custom: { name: '', ...custom, text: e.target.value } }, 'licence-text')} onBlur={endGroup} /></label>
        </>}
        {licence !== 'custom' && link && <small><a href={link} target="_blank" rel="noreferrer">{link.replace('https://', '')}</a></small>}
    </>
}
