import { copyrightLine, licenceInfo, LICENCES, type LicenceId, PRIVATE_USE, yearsOf } from '../../core/rights'
import type { Candidate } from '../../core/types'
import { getLang, t } from './i18n'
import { endGroup, keepHolder, setRights, useStudio } from './store'

const nameOf = (id: LicenceId) => ({
    'all-rights-reserved': t('Alle Rechte vorbehalten', 'All rights reserved'), 'private-use-only': t('Nur private Nutzung', 'Private use only'), custom: t('Eigene …', 'Custom …')
} as Partial<Record<LicenceId, string>>)[id] ?? licenceInfo({ licence: id })!.name

/** Who owns the videos and what others may do with them. Nothing is mandatory */
export const RightsFields = ({ candidate: c }: { candidate: Candidate }) => {
    const { project: { rights = {}, created, candidates } } = useStudio(), { holder = '', licence, custom } = rights
    const line = copyrightLine(rights, yearsOf(created?.[c.id])), link = licenceInfo(rights)?.link
    return <>
        <h3>{t('Copyright und Lizenz (optional)', 'Copyright and licence (optional)')}</h3>
        {candidates.length > 1 && <p className="muted">{t('Gilt für alle Videos dieser Fahrt.', 'For all videos of this ride.')}</p>}
        <label className="field column">{t('Rechteinhaber', 'Copyright holder')}<input value={holder} placeholder={t('Person oder Firma', 'Person or company')} onChange={e => setRights({ holder: e.target.value }, 'holder')} onBlur={() => { endGroup(); keepHolder() }} /></label>
        {line && <small>{line}</small>}
        <label className="field column">{t('Lizenz', 'Licence')}<select aria-label={t('Lizenz', 'Licence')} value={licence ?? ''} onChange={e => setRights({ licence: (e.target.value || undefined) as LicenceId | undefined })}>
            <option value="">{t('Nicht angegeben', 'Not specified')}</option>{LICENCES.map(id => <option key={id} value={id}>{nameOf(id)}</option>)}</select></label>
        {licence === 'private-use-only' && <p className="muted">{PRIVATE_USE[getLang()]}</p>}
        {licence === 'custom' && <>
            <label className="field column">{t('Name der Lizenz', 'Name of the licence')}<input value={custom?.name ?? ''} onChange={e => setRights({ custom: { ...custom, name: e.target.value } }, 'licence-name')} onBlur={endGroup} /></label>
            <label className="field column">{t('Text oder Link (optional)', 'Text or link (optional)')}<input value={custom?.text ?? ''} onChange={e => setRights({ custom: { name: '', ...custom, text: e.target.value } }, 'licence-text')} onBlur={endGroup} /></label>
        </>}
        {licence !== 'custom' && link && <small><a href={link} target="_blank" rel="noreferrer">{link.replace('https://', '')}</a></small>}
    </>
}
