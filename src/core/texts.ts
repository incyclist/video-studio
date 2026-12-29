import { pointAtRideTime, type Route } from './route'
import type { InfoText, Interval, Licence, Translations } from './types'

/** Incyclist shows a text for this long, seconds of the video */
export const TEXT_SECONDS = 5
/** Incyclist makes the box as high as the number of lines, a longer line would run out of it */
const LINE = 55
/** more is hard to read while riding */
const MAX_LENGTH = 120, MAX_LINES = 4
/** languages that can be added, two letters as in Incyclist */
export const LANGUAGES = ['de', 'en', 'cs', 'da', 'es', 'fi', 'fr', 'hu', 'it', 'nl', 'no', 'pl', 'pt', 'sv']

export const isEmpty = (text: Translations | undefined): boolean => !Object.values(text ?? {}).some(v => v.trim())
/** as Incyclist does it: the language of the rider, then English, otherwise nothing is shown */
export const inLanguage = (text: Translations, lang: string): string | undefined => [text[lang], text.en].find(v => v?.trim())
/** all lines that Incyclist will show */
export const wrap = (text: string): string[] => text.trim().split(/\r?\n/).flatMap(line => {
    const res: string[] = []
    for (const word of line.trimEnd().split(' ')) {
        if (res.length && `${res.at(-1)} ${word}`.length <= LINE) res[res.length - 1] += ` ${word}`
        else res.push(word)
    }
    return res
})

/** a text at its place in the finished video */
export interface PlacedText {
    /** of the text, undefined: the licence at the beginning */
    id?: string
    text: Translations
    /** metres */
    distance: number
    /** milliseconds */
    ms: number
    /** the place was not filmed or is cut out: it appears directly after it */
    moved: boolean
}

export const placeTexts = (route: Route, range: Interval, texts: InfoText[], licence?: Licence): PlacedText[] => [
    ...licence?.enabled && !isEmpty(licence.text) ? [{ text: licence.text, distance: 0, ms: 0, moved: false }] : [],
    ...texts.filter(x => x.t >= range.t0 && x.t <= range.t1 && !isEmpty(x.text)).sort((a, b) => a.t - b.t).map(x => {
        const p = pointAtRideTime(route, x.t)
        return { id: x.id, text: x.text, distance: p.distance, ms: p.ms, moved: p.t - x.t > 3 }
    })
]

/** what is visible at that time of the video: Incyclist takes the first one that fits */
export const textAt = (placed: PlacedText[], ms: number): PlacedText | undefined => placed.find(p => ms >= p.ms && ms < p.ms + TEXT_SECONDS * 1000)

export interface TextCheck { noEnglish: boolean, tooClose: boolean, long: boolean, moved: boolean }

export const checkText = (placed: PlacedText[], id: string | undefined): TextCheck => {
    const i = placed.findIndex(p => p.id === id), p = placed[i]
    if (!p) return { noEnglish: false, tooClose: false, long: false, moved: false }
    return {
        noEnglish: !p.text.en?.trim(), tooClose: i > 0 && p.ms - placed[i - 1].ms < TEXT_SECONDS * 1000, moved: p.moved,
        long: Object.values(p.text).some(v => v.trim().length > MAX_LENGTH || wrap(v).length > MAX_LINES)
    }
}
/** these need something from the user, the others are hints */
export const needsUser = (c: TextCheck): boolean => c.noEnglish || c.tooClose

/** the ride time at which a text has to be so that the one before it can be read */
export const behindPrevious = (route: Route, placed: PlacedText[], id: string): number | undefined => {
    const i = placed.findIndex(p => p.id === id)
    return i > 0 ? route.points.find(p => p.ms >= placed[i - 1].ms + TEXT_SECONDS * 1000)?.t : undefined
}
