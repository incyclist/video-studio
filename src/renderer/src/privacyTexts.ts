import type { PrivacyState } from '../../core/privacy'
import { duration, t } from './i18n'

export const blurs = (n: number) => n === 1 ? t('1 Stelle ist unkenntlich', '1 blur') : t(`${n} Stellen sind unkenntlich`, `${n} blurs`)
const missed = () => t('Es können welche übersehen sein.', 'Some faces may have been missed.')
const count = (n: number) => t(`${n} ${n === 1 ? 'Stelle' : 'Stellen'} unkenntlich`, `${n} ${n === 1 ? 'blur' : 'blurs'}`)

/** What the export does with faces, one state for each video. `position`: of the search that is still running, seconds */
export const privacyText = (videos: PrivacyState[], position?: { done: number, total: number }): string => {
    const name = t('Gesichter', 'Faces'), sum = (key: 'found' | 'blurred' | 'missing') => videos.reduce((s, v) => s + v[key], 0)
    const found = sum('found'), blurred = sum('blurred'), missing = sum('missing'), several = videos.length > 1, finished = videos.filter(v => !v.missing).length
    const say = (de: string, en: string) => `${name}: ${t(de, en)}`
    if (position) return say(`Suche läuft noch, ${duration(position.done)} von ${duration(position.total)}. Exportiert wird mit dem, was bis jetzt gefunden ist.`, `still searching, ${duration(position.done)} of ${duration(position.total)}. The export uses what has been found so far.`)
    if (blurred && videos.every(v => !v.searched)) return say(`nicht gesucht. ${blurred} ${blurred === 1 ? 'Stelle' : 'Stellen'} von Hand unkenntlich.`, `not searched for. ${blurred} ${blurred === 1 ? 'blur' : 'blurs'} set by hand.`)
    if (!found && videos.every(v => !v.searched)) return say('nicht gesucht, nichts wird unkenntlich gemacht.', 'not searched for, nothing is blurred.')
    if (found && !videos.some(v => v.blur)) return say('bleiben sichtbar, „Unkenntlich machen“ ist aus.', 'stay visible, “Blur” is off.')
    if (several) return finished === videos.length ? `${name}: ${t(`in ${videos.length} Videos ${count(blurred)}.`, `${count(blurred)} in ${videos.length} videos.`)} ${missed()}`
        : say(`${finished} von ${videos.length} Videos ganz durchsucht, ${count(blurred)}.`, `${finished} of ${videos.length} videos fully searched, ${count(blurred)}.`)
    if (missing) return say(`${count(blurred)}, ${duration(missing)} min sind nicht durchsucht.`, `${count(blurred)}, ${duration(missing)} min have not been searched.`)
    if (!found) return say('keine gefunden, nichts wird unkenntlich gemacht.', 'none found, nothing is blurred.')
    if (!blurred) return say(`${found} ${found === 1 ? 'Stelle' : 'Stellen'} gefunden, keine wird unkenntlich gemacht.`, `${found} ${found === 1 ? 'place' : 'places'} found, none is blurred.`)
    return `${name}: ${count(blurred)}. ${missed()}`
}

/** about a video that stays, but was not made by this project */
export const keptText = () => t('Gesichter: Das vorhandene Video bleibt, wie es ist. Ob Gesichter darin unkenntlich sind, ist nicht bekannt.', 'Faces: the existing video stays as it is. It is not known whether faces are blurred in it.')
