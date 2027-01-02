import type { Candidate, InfoText, Project, Rights, Translations } from './types'

/** Copyright and licence of the videos of a project */

export const LICENCES = ['all-rights-reserved', 'private-use-only', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0', 'CC-BY-NC-ND-4.0', 'CC0-1.0', 'custom'] as const
export type LicenceId = typeof LICENCES[number]

/** What it allows, as it is written to the files and shown to riders */
export const PRIVATE_USE: Translations = {
    en: 'For private use only: you may ride it, but not pass it on or sell it.',
    de: 'Nur für private Nutzung: fahren ja, weitergeben oder verkaufen nein.'
}
const RESERVED: Translations = { en: 'All rights reserved', de: 'Alle Rechte vorbehalten' }

const isLink = (s: string) => /^https?:\/\/\S+$/i.test(s)

export interface LicenceInfo { id: LicenceId, name: string, link?: string, text?: string }
/** in English, undefined: not specified */
export const licenceInfo = ({ licence, custom }: Rights): LicenceInfo | undefined => {
    if (!licence) return undefined
    if (licence === 'all-rights-reserved') return { id: licence, name: RESERVED.en }
    if (licence === 'private-use-only') return { id: licence, name: 'Private use only', text: PRIVATE_USE.en }
    if (licence === 'custom') {
        const name = custom?.name.trim() ?? '', text = custom?.text?.trim()
        if (!name) return undefined
        if (!text) return { id: licence, name }
        return isLink(text) ? { id: licence, name, link: text } : { id: licence, name, text }
    }
    const kind = /^CC-(.+)-4\.0$/.exec(licence)?.[1]
    return kind ? { id: licence, name: `CC ${kind} 4.0`, link: `https://creativecommons.org/licenses/${kind.toLowerCase()}/4.0/` }
        : { id: licence, name: 'CC0 1.0', link: 'https://creativecommons.org/publicdomain/zero/1.0/' }
}

export interface Years { from: number, to: number }
export const thisYear = () => new Date().getFullYear()
/** from the first export until now */
export const yearsOf = (created: number | undefined, now = thisYear()): Years => ({ from: Math.min(created ?? now, now), to: now })
const yearText = ({ from, to }: Years, dash = '–') => from < to ? `${from}${dash}${to}` : String(to)

/** © 2026–2027 Jane Doe */
export const copyrightLine = ({ holder }: Rights, years: Years): string | undefined => holder?.trim() ? `© ${yearText(years)} ${holder.trim()}` : undefined

export const hasRights = (r: Rights | undefined): r is Rights => !!r && (!!r.holder?.trim() || !!licenceInfo(r))

/** default wording of the info text */
export const rightsText = (r: Rights | undefined, years: Years): Translations => {
    if (!hasRights(r)) return {}
    const line = copyrightLine(r, years), info = licenceInfo(r)
    const lines = (licence: string | undefined) => [line, licence].filter(Boolean).join('\n')
    if (!info) return { en: lines(undefined) }
    if (info.id === 'all-rights-reserved') return { en: lines(RESERVED.en), de: lines(RESERVED.de) }
    if (info.id === 'private-use-only') return { en: lines(PRIVATE_USE.en), de: lines(PRIVATE_USE.de) }
    const name = info.text ? `${info.name}: ${info.text}` : info.name
    return { en: lines(`Licence: ${name}`), de: lines(`Lizenz: ${name}`) }
}

/** for the metadata of the MP4, one line */
export const copyrightTag = (r: Rights | undefined, years: Years): string | undefined => {
    if (!hasRights(r)) return undefined
    const info = licenceInfo(r)
    return [copyrightLine(r, years), info && [info.id === 'all-rights-reserved' ? info.name : `Licence: ${info.name}`, info.link ?? info.text].filter(Boolean).join(', ')].filter(Boolean).join('. ').replaceAll(/\s+/g, ' ')
}

/** changes with the fields, not with the year */
export const rightsKey = (r: Rights | undefined): string => hasRights(r) ? JSON.stringify([r.holder?.trim() ?? '', licenceInfo(r) ?? '']) : ''

/** value by name of the element in the XML */
export const rightsFields = (r: Rights | undefined, years: Years): [string, string][] => {
    if (!hasRights(r)) return []
    const info = licenceInfo(r), fields: [string, string | undefined][] = [
        ['copyright-holder', r.holder?.trim()], ['copyright-years', yearText(years, '-')],
        ['licence-id', info?.id], ['licence-name', info?.name], ['licence-link', info?.link], ['licence-text', info?.text]
    ]
    return fields.filter((f): f is [string, string] => !!f[1])
}
/** the other way round. A licence that is not known here is kept as a custom one */
export const readRights = (field: (name: string) => string | undefined): { rights?: Rights, created?: number } => {
    const holder = field('copyright-holder'), id = field('licence-id'), name = field('licence-name'), from = Number(/^\d{4}/.exec(field('copyright-years') ?? '')?.[0])
    const known = LICENCES.find(l => l === id && l !== 'custom'), text = field('licence-link') ?? field('licence-text')
    const rights: Rights = holder ? { holder } : {}
    if (known) rights.licence = known
    else if (name ?? id) {
        rights.licence = 'custom'
        rights.custom = { name: (name ?? id)!, ...text ? { text } : {} }
    }
    return { ...hasRights(rights) ? { rights } : {}, ...from ? { created: from } : {} }
}

type WithTexts = Pick<Project, 'infoTexts' | 'rights' | 'created'>
/** The info texts of one video as they are shown. The one about copyright and licence belongs to its video and follows the fields until it is changed. */
export const textsOf = (c: Pick<Candidate, 'id' | 't0'>, { infoTexts, rights, created }: WithTexts, now?: number): InfoText[] => infoTexts.filter(x => !x.rights || x.rights.video === c.id).map(x => !x.rights ? x : {
    ...x, t: x.rights.start ? c.t0 : x.t, text: x.rights.edited === undefined ? rightsText(rights, yearsOf(created?.[c.id], now)) : x.text
})
