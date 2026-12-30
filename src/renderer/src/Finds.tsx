// The places that are blurred: looking through them, and correcting single ones
import { useEffect, useMemo, useRef, useState } from 'react'
import { rideTime } from '../../core/job'
import { headAt, type PathPoint } from '../../core/heads'
import { type Find, span } from '../../core/privacy'
import { t } from './i18n'
import { Icon } from './Icon'
import { blurHere, cancelBox, cancelFollow, editFind, findsOfVideo, followBox, nextFind, seek, setFindEdge, showFind, sinceZero, toggleFind, useStudio } from './store'
import { Info } from './widgets'

/** small pictures that have been made, only for this session */
const pictures = new Map<string, Promise<string>>()
const waiting: (() => void)[] = []
let running = 0
const next = () => { if (running < 2 && waiting.length) { running++; waiting.shift()!() } }
const loadPicture = (file: string, place: PathPoint): Promise<string> => {
    const key = `${file}|${place}`, known = pictures.get(key)
    if (known) return known
    if (pictures.size > 1000) pictures.clear()
    const picture = new Promise<void>(resolve => { waiting.push(resolve); next() }).then(() => window.studio.detail(file, place)).finally(() => { running--; next() })
    // maybe the file is only missing for the moment
    picture.catch(() => pictures.delete(key))
    pictures.set(key, picture)
    return picture
}

/** one place without blur, otherwise nobody can judge it. It is made as soon as it can be seen */
const Picture = ({ file, place }: { file: string, place: PathPoint }) => {
    const box = useRef<HTMLSpanElement>(null), [url, setUrl] = useState<string>(), ffmpeg = useStudio(s => s.ffmpeg?.state === 'ok')
    useEffect(() => {
        let active = true
        const observer = new IntersectionObserver(([e]) => {
            if (!e.isIntersecting || !ffmpeg) return
            observer.disconnect()
            loadPicture(file, place).then(u => { if (active) setUrl(u) }, () => { /* stays empty */ })
        }, { rootMargin: '100px' })
        observer.observe(box.current!)
        return () => { active = false; observer.disconnect() }
    }, [file, place.join(), ffmpeg])
    return <span className="picture" ref={box}>{url && <img src={url} alt="" />}</span>
}
const placeAt = (find: Find, at: number): PathPoint => {
    const [begin, end] = span(find), h = headAt(find, Math.min(end, Math.max(begin, at)))!
    return [at, h.x, h.y, h.size]
}

const useFinds = () => {
    const { project, placements, activeId, track } = useStudio()
    return useMemo(findsOfVideo, [project, placements, activeId, track])
}

/** a new box, or another one for a find */
const BoxCard = () => {
    const { box, following, time } = useStudio(), done = useRef<HTMLButtonElement>(null)
    useEffect(() => { done.current?.focus() }, [])
    if (!box) return null
    const here = Math.abs(box.time - time) < 0.02
    return <div className="card form box-card" role="status"><strong>{box.find ? t('Rahmen ändern', 'Change the box') : t('Neue Stelle', 'New blur')} · {sinceZero(box.time)}</strong>
        {following ? <><small>{t('Wird verfolgt …', 'Following …')}</small><progress /><div className="row"><button className="right" onClick={cancelFollow}>{t('Abbrechen', 'Cancel')}</button></div></> : <>
            <small>{t('Den Rahmen über den ganzen Kopf oder das Kennzeichen ziehen. Video Studio folgt ihm dann vor und zurück.', 'Drag the box over the whole head or the number plate. Video Studio then follows it in both directions.')}</small>
            <div className="row">{!here && <button onClick={() => seek(box.time, true)}>{t('Zum Bild', 'Go to the picture')}</button>}<button className="right" onClick={cancelBox}>{t('Abbrechen', 'Cancel')}</button><button ref={done} className="primary" onClick={() => void followBox()}>{t('Fertig', 'Done')}</button></div></>}
    </div>
}

const lostText = (before: string | undefined, after: string | undefined) => before !== undefined && after !== undefined ? t(`Nur von ${before} bis ${after} gefunden. Weiter geht es mit einem neuen Rahmen am Beginn oder am Ende.`, `Only found from ${before} to ${after}. To go on, set a new box at the start or at the end.`)
    : before !== undefined ? t(`Vor ${before} nicht gefunden. Weiter geht es mit einem neuen Rahmen dort.`, `Not found before ${before}. To go on, set a new box there.`)
        : t(`Ab ${after} nicht mehr gefunden. Weiter geht es mit einem neuen Rahmen dort.`, `Lost from ${after} on. To go on, set a new box there.`)

/** the selected one */
const FindCard = ({ find, at: best }: { find: Find, at: number }) => {
    const { placements, lost } = useStudio(), [begin, end] = span(find), manual = find.kind === 'manual'
    const timeOf = (at: number) => rideTime(placements, find.file, at) ?? 0, own = find.points?.[0]
    const middle = own ?? best
    const moments: [string, number][] = [[t('Beginn', 'Start'), begin], [own === undefined ? t('Mitte', 'Middle') : t('Rahmen', 'Box'), middle], [t('Ende', 'End'), end]]
    const gone = lost?.id === find.id ? lost : undefined
    return <div className="card form"><strong>{manual ? t('Von Hand gesetzt', 'Set by hand') : t('Stelle', 'Blur')} · {sinceZero(timeOf(begin))} – {sinceZero(timeOf(end))}</strong>
        <div className="moments">{moments.map(([label, at]) => <button key={label} onClick={() => seek(timeOf(at), true)}><Picture file={find.file} place={placeAt(find, at)} />{label}</button>)}</div>
        <div className="row"><button onClick={() => setFindEdge(find.id, 'from')}>{t('Beginnt hier', 'Starts here')}</button><button onClick={() => setFindEdge(find.id, 'to')}>{t('Endet hier', 'Ends here')}</button>
            <button className="right" onClick={() => toggleFind(find.id)}>{manual ? <><Icon name="trash" size={14} />{t('Löschen', 'Delete')}</> : find.off ? t('Wieder unkenntlich', 'Blur again') : t('Nicht unkenntlich', 'Do not blur')}</button></div>
        {gone && <small>{lostText(gone.before === undefined ? undefined : sinceZero(timeOf(begin)), gone.after === undefined ? undefined : sinceZero(timeOf(end)))}</small>}
        {manual && <small>{t('Bitte Beginn und Ende prüfen: Video Studio merkt nicht immer, wenn etwas aus dem Bild verschwindet.', 'Please check start and end: Video Studio does not always notice when something leaves the picture.')}</small>}
        <small>{t('Sitzt der Rahmen an einer Stelle falsch? Dort anhalten und ihn', 'Is the box wrong at some place? Stop there and')} <button className="link inline" onClick={() => editFind(find.id)}>{t('verschieben', 'move it')}</button>.</small>
    </div>
}

/** the open card, above the list */
export const FindCards = () => {
    const { box, selectedId } = useStudio(), finds = useFinds(), selected = finds.find(f => f.find.id === selectedId)
    if (box) return <BoxCard key={`${box.file}${box.at}`} />
    return selected ? <FindCard key={selected.find.id} find={selected.find} at={selected.at} /> : null
}

/** all places of the open video, in small pictures */
export const FindList = () => {
    const { selectedId } = useStudio(), all = useFinds(), off = all.filter(f => f.find.off), [onlyOff, setOnlyOff] = useState(false), list = onlyOff && off.length ? off : all
    const selected = useRef<HTMLDivElement>(null)
    useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [selectedId])
    if (!all.length) return null
    return <>
        <h2>{t(`${all.length} ${all.length === 1 ? 'Stelle' : 'Stellen'}`, `${all.length} ${all.length === 1 ? 'blur' : 'blurs'}`)}</h2>
        <p className="muted">{t('Klick zeigt die Stelle. × macht sie nicht mehr unkenntlich, zum Beispiel wenn es gar kein Gesicht ist.', 'Click to go there. × stops blurring it, for example if it is not a face at all.')}</p>
        {off.length > 0 && <div className="choice"><button className={onlyOff ? '' : 'active'} onClick={() => setOnlyOff(false)}>{t('Alle', 'All')} ({all.length})</button><button className={onlyOff ? 'active' : ''} onClick={() => setOnlyOff(true)}>{t('Nicht unkenntlich', 'Not blurred')} ({off.length})</button></div>}
        {off.length === all.length && <Info>{t('Keine Stelle ist unkenntlich.', 'Nothing is blurred.')}</Info>}
        <div className="finds">{list.map(({ find, at, time }) => {
            const label = find.kind === 'manual' ? t('Löschen', 'Delete') : find.off ? t('Wieder unkenntlich machen', 'Blur again') : t('Nicht unkenntlich machen', 'Do not blur')
            return <div key={find.id} ref={find.id === selectedId ? selected : undefined} className={`find ${find.off ? 'off' : ''} ${find.id === selectedId ? 'selected' : ''}`}>
                <button className="open" aria-label={`${t('Stelle', 'Blur')} ${sinceZero(time)}`} onClick={() => showFind(find.id, time)}><Picture file={find.file} place={placeAt(find, at)} /><time>{find.kind === 'manual' && <Icon name="pencil" size={10} />}{sinceZero(time)}</time></button>
                <button className="close static" aria-label={label} title={label} onClick={() => toggleFind(find.id)}><Icon name={find.off ? 'eye-off' : 'x'} size={12} /></button>
            </div>
        })}</div>
    </>
}
/** below the player */
export const FindControls = () => {
    const finds = useFinds(), following = useStudio(s => s.following)
    return <div className="edges">
        <button disabled={!finds.length} title={t('Vorige Stelle (Umschalt+N)', 'Previous blur (Shift+N)')} aria-label={t('Vorige Stelle', 'Previous blur')} onClick={() => nextFind(-1)}><Icon name="chevron-left" /></button>
        <button disabled={!finds.length} onClick={() => nextFind(1)}>{t('Nächste Stelle', 'Next blur')} <kbd>N</kbd></button>
        <button disabled={following} onClick={() => blurHere()}><Icon name="eye-off" />{t('Hier unkenntlich machen', 'Blur here')} <kbd>B</kbd></button>
    </div>
}
