import { type ComponentProps, useMemo, useState } from 'react'
import { pointAtRideTime } from '../../core/route'
import { rightsKey, textsOf } from '../../core/rights'
import { behindPrevious, checkText, inLanguage, isEmpty, needsUser, type PlacedText, placeTexts, wrap } from '../../core/texts'
import type { Candidate, InfoText, Translations } from '../../core/types'
import { getLang, km, t } from './i18n'
import { Icon } from './Icon'
import { addLanguage, addRightsText, addTextHere, canAddRightsText, deleteText, endGroup, followRights, inVideo, moveText, openText, removeLanguage, sinceZero, textLanguages, useStudio, writeText } from './store'
import { useFocus } from './useFocus'
import { type Plan, usePlan } from './widgets'

const nameOf = (lang: string) => new Intl.DisplayNames([getLang()], { type: 'language' }).of(lang) ?? lang
/** all with a code of two letters, without outdated ones */
const allLanguages = () => {
    const names = new Intl.DisplayNames([getLang()], { type: 'language', fallback: 'none' }), letters = [...'abcdefghijklmnopqrstuvwxyz']
    return letters.flatMap(a => letters.map(b => a + b)).filter(c => Intl.getCanonicalLocales(c)[0] === c)
        .flatMap(code => { const name = names.of(code); return name ? [{ code, name }] : [] }).sort((a, b) => a.name.localeCompare(b.name, getLang()))
}
const written = (text: Translations) => Object.keys(text).filter(l => text[l].trim())
/** what the user recognises it by */
export const firstLine = (text: Translations | undefined) => { const all = text ?? {}; return (inLanguage(all, getLang()) ?? Object.values(all).find(v => v.trim()) ?? '').trim().split('\n')[0] }

/** all texts at their places in the finished video, with the number of those that need the user */
export const useTexts = (c: Candidate | undefined, plan: Plan | undefined) => {
    const project = useStudio(s => s.project), { infoTexts, rights, created } = project, route = plan?.route
    return useMemo(() => {
        const placed = route && c ? placeTexts(route, c, textsOf(c, project)) : []
        return { placed, open: placed.filter(p => needsUser(checkText(placed, p.id))) }
    }, [route, c?.id, c?.t0, c?.t1, infoTexts, rights, created])
}

/** over the picture, as Incyclist will show it */
export const TextPreview = ({ candidate, playing }: { candidate: Candidate, playing: boolean }) => {
    const { time, step, textId, textLang, project } = useStudio()
    const plan = usePlan(candidate), { placed } = useTexts(candidate, plan)
    if (!plan?.route || (step === 'test' && !playing)) return null
    // the open card is visible at its place even if nobody will see the text there
    const open = step !== 'texts' ? undefined : textsOf(candidate, project).find(x => x.id === textId)
    const here = pointAtRideTime(plan.route, time)
    const text = open && Math.abs(open.t - time) < 0.05 ? open.text : placed.find(p => here.t - time < 3 && here.ms >= p.ms && here.ms < p.ms + 5000)?.text
    if (!text) return null
    const value = (step === 'texts' && textLang && text[textLang]?.trim() ? text[textLang] : undefined) ?? inLanguage(text, getLang())
    if (!value) return null
    const lines = wrap(value)
    return <div className={`info-text ${lines.length === 1 ? 'single' : ''}`}>{lines.map((l, i) => <p key={i}>{l || ' '}</p>)}</div>
}

/** The name of a language, or the code of any other one: Electron only knows the names of about 130 */
const AddLanguage = ({ used }: { used: string[] }) => {
    const [text, setText] = useState(''), [unknown, setUnknown] = useState(false), lang = getLang()
    const all = useMemo(allLanguages, [lang])
    const add = (value: string) => {
        const v = value.trim().toLowerCase()
        if (!v) return
        const code = all.find(l => l.name.toLowerCase() === v)?.code ?? (/^[a-z]{2,3}$/.test(v) ? v : undefined)
        if (!code) { setUnknown(true); return }
        setText('')
        if (used.includes(code)) useStudio.setState({ textLang: code })
        else addLanguage(code)
    }
    return <div className="language"><input list="languages" value={text} aria-label={t('Sprache hinzufügen', 'Add a language')} placeholder={t('+ Sprache', '+ Language')}
        onChange={e => { setText(e.target.value); setUnknown(false); if ((e.nativeEvent as InputEvent).inputType === 'insertReplacementText') add(e.target.value) }}
        onKeyDown={e => { if (e.key === 'Enter') add(text) }} onBlur={() => add(text)} />
        <datalist id="languages">{all.filter(l => !used.includes(l.code)).map(l => <option key={l.code} value={l.name} />)}</datalist>
        {unknown && <small className="warn">{t('Unbekannt. Auch der Code geht, z. B. „gsw“.', 'Unknown. The code works too, e.g. “gsw”.')}</small>}</div>
}

const Checks = ({ id, placed, plan, text }: { id: string, placed: PlacedText[], plan: Plan, text: Translations }) => {
    const { textId } = useStudio(), c = checkText(placed, id), open = textId === id
    const behind = c.tooClose && plan.route ? behindPrevious(plan.route, placed, id) : undefined
    const line = (label: string, button?: { label: string, run: () => void }) => <div className="row check"><small className="warn">◆ {label}</small>{button && <button className="right" onClick={button.run}>{button.label}</button>}</div>
    return <>
        {c.noEnglish && line(open ? t('Ohne Englisch sehen Fahrer mit anderer Sprache nichts.', 'Without English, riders with another language see nothing.') : t('Englisch fehlt', 'English is missing'),
            { label: t('Für alle Sprachen', 'For all languages'), run: () => { writeText(id, 'en', firstFull(text)); endGroup() } })}
        {c.tooClose && line(t('Zu nah am vorigen Text, wird nicht gesehen.', 'Too close to the previous text, it will not be seen.'), behind === undefined ? undefined : { label: t('Dahinter schieben', 'Move behind it'), run: () => moveText(id, behind) })}
        {c.long && <small>{t('Lang für 5 Sekunden.', 'Long for 5 seconds.')}</small>}
        {c.moved && <small>{t('Liegt in einem entfernten Stück, erscheint direkt danach.', 'In a removed part, appears directly after it.')}</small>}
    </>
}
const firstFull = (text: Translations) => inLanguage(text, getLang()) ?? Object.values(text).find(v => v.trim()) ?? ''

const TextArea = ({ focus, ...props }: ComponentProps<'textarea'> & { focus: boolean }) => <textarea ref={useFocus<HTMLTextAreaElement>(focus)} {...props} />

const Fields = ({ id, text, focus, example }: { id: string, text: Translations, focus: boolean, example: string }) => {
    const { project: { infoTexts }, textLang } = useStudio(), chosen = textLanguages()
    const all = [...infoTexts.map(x => x.text), text]
    // also those of a project that somebody else has written
    const langs = [...new Set([...chosen.filter(l => l === getLang()), 'en', ...chosen, ...all.flatMap(written)])]
    const unused = (lang: string) => lang !== 'en' && !all.some(x => x[lang]?.trim())
    return <>
        {langs.map((lang, i) => <label className="field column text" key={lang}><span className="row">{nameOf(lang)}
            {unused(lang) && <button className="close static right" title={t('Sprache entfernen', 'Remove the language')} onClick={() => removeLanguage(lang)}><Icon name="x" size={12} /></button>}</span>
            <TextArea rows={2} lang={lang} value={text[lang] ?? ''} placeholder={i ? '' : example} focus={lang === textLang || (focus && !i)}
                onFocus={() => useStudio.setState({ textLang: lang })} onChange={e => writeText(id, lang, e.target.value)} onBlur={endGroup} /></label>)}
        <AddLanguage used={langs} />
    </>
}

/** the wording of the user is kept, also if the fields say something else now */
const RightsChanged = ({ text: { id, rights }, now }: { text: InfoText, now: string }) => rights?.edited === undefined || rights.edited === now || !now ? null :
    <div className="row check"><small>{t('Copyright oder Lizenz unter „Angaben“ sind inzwischen anders.', 'Copyright or licence in “Details” have changed since.')}</small><button className="right" onClick={() => followRights(id)}>{t('Text ersetzen', 'Replace the text')}</button></div>

export const TextsStep = ({ candidate: c, plan }: { candidate: Candidate, plan: Plan }) => {
    const { project, textId, draft, time } = useStudio(), addRights = useStudio(canAddRightsText), key = rightsKey(project.rights), { placed } = useTexts(c, plan)
    const texts: InfoText[] = [...textsOf(c, project), ...draft ? [{ ...draft, text: {} }] : []].filter(x => x.t >= c.t0 && x.t <= c.t1 && (x.id === textId || !isEmpty(x.text))).sort((a, b) => a.t - b.t)
    const example = t('z. B. Links: das Schloss aus dem 13. Jahrhundert', 'e.g. On the left: the castle from the 13th century')
    return <>
        <div className="row gap-after"><button disabled={!inVideo(time)} onClick={() => addTextHere()}><Icon name="plus" />{t('Infotext hier einfügen', 'Add info text here')} <kbd>T</kbd></button>
            <small className="right">{inVideo(time) ? t('beim aktuellen Bild', 'at the current picture') : t('nicht in diesem Video', 'not in this video')}</small></div>
        {addRights && <button className="gap-after" onClick={addRightsText}><Icon name="plus" />{t('Copyright und Lizenz am Anfang zeigen', 'Show copyright and licence at the beginning')}</button>}
        {texts.map(x => {
            const open = x.id === textId, place = plan.route && pointAtRideTime(plan.route, x.t)
            return <div className={`card text ${open ? 'selected' : ''}`} key={x.id}>
                {open ? <>
                    <div className="row"><strong>{sinceZero(x.t)}</strong>{place && <small>{km(place.distance)}</small>}
                        <button className="ghost right bad" title={t('Löschen', 'Delete')} onClick={() => deleteText(x.id)}><Icon name="trash" /></button></div>
                    {x.rights && x.rights.edited === undefined && <small>{t('Folgt Copyright und Lizenz unter „Angaben“, bis du den Text änderst.', 'Follows copyright and licence in “Details” until you change the text.')}</small>}
                    <Fields id={x.id} text={x.text} focus={draft?.id === x.id} example={example} />
                    <RightsChanged text={x} now={key} />
                    <Checks id={x.id} placed={placed} plan={plan} text={x.text} />
                    <button disabled={!inVideo(time) || Math.abs(time - x.t) < 0.05} onClick={() => moveText(x.id, time)}>{t('Zum aktuellen Bild verschieben', 'Move to the current picture')}</button>
                </> : <>
                    <button className="closed" onClick={() => openText(x.id)}><time>{sinceZero(x.t)}</time><span><strong>{firstLine(x.text)}</strong><small>{written(x.text).map(nameOf).join(', ')}</small></span></button>
                    <RightsChanged text={x} now={key} />
                    <Checks id={x.id} placed={placed} plan={plan} text={x.text} />
                </>}
            </div>
        })}
        {!texts.length && <p className="muted">{t('Noch kein Infotext. Damit zeigst du beim Fahren zum Beispiel, welche Burg gerade links liegt.', 'No info text yet. Use it to tell riders, for example, which castle is on the left.')}</p>}
    </>
}
