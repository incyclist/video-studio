import { useEffect, useMemo, useRef, useState } from 'react'
import { locate } from '../../core/job'
import { keptIntervals } from '../../core/suggest'
import { gradientAt } from '../../core/track'
import { BlurPreview } from './BlurPreview'
import { FindFrames, spotIn } from './FindFrames'
import { FindControls } from './Finds'
import { clock, num, t } from './i18n'
import { Icon } from './Icon'
import { openPlaceMenu } from './Menu'
import { TextPreview } from './Texts'
import { activeCandidate, currentSample, endHere, ffmpegMissing, fullRange, isFixed, seek, sinceZero, startHere, toggleCut, useStudio } from './store'

/** why there is no picture */
const Notice = () => {
    const { time, placements, media } = useStudio(), noFfmpeg = useStudio(ffmpegMissing), location = locate(placements, time), source = location && media[location.chapter.path]
    if (source?.url) return null
    const text = () => {
        if (!location) return placements.length ? t('Kamera war hier aus', 'Camera was off here') : t('Noch keine Aufnahme geladen', 'No recording loaded yet')
        if (source?.error) return source.error
        return noFfmpeg ? t('Die Vorschau braucht ffmpeg', 'The preview needs ffmpeg') : `${t('Vorschau wird erstellt', 'Creating the preview')} … ${num((source?.progress ?? 0) * 100)} %`
    }
    return <p className="overlay">{text()}</p>
}

/** the cut at this place, only in the open video */
const CutBadge = () => {
    const { time, project: { cuts } } = useStudio(), here = cuts.filter(c => time >= c.t0 && time < c.t1), cut = here.find(c => c.enabled) ?? here[0]
    return cut && <button className={`badge cut ${cut.enabled ? 'on' : ''}`} onClick={() => toggleCut(cut.id)}><Icon name="scissors" />{cut.enabled ? `${t('wird entfernt', 'will be removed')} · ${t('behalten', 'keep')}` : `${t('Stopp', 'Stop')} · ${t('entfernen', 'remove')}`}</button>
}

/** start and end of a video in the overview */
const EdgeControls = () => {
    const idle = useStudio(s => s.started === undefined)
    return <div className="edges">
        <button onClick={() => startHere()}><Icon name="log-in" />{idle ? t('Video hier starten', 'Start video here') : t('Neu beginnen', 'Start again')} <kbd>I</kbd></button>
        <button className={idle ? '' : 'primary'} disabled={idle} title={idle ? t('Zuerst ein Video starten', 'Start a video first') : undefined} onClick={() => endHere()}><Icon name="log-out" />{t('Video hier beenden', 'End video here')} <kbd>O</kbd></button>
    </div>
}

export const Player = () => {
    const { time, playing, skipCuts, placements, project, media, track, tab, step, activeId, speed } = useStudio()
    const fixed = useStudio(isFixed)
    const video = useRef<HTMLVideoElement>(null)
    /** the time the player has set itself: no seek needed */
    const reported = useRef(0)

    const [size, setSize] = useState({ width: 0, height: 0 })

    const location = locate(placements, time)
    const source = location && media[location.chapter.path]
    const candidate = tab === 'candidates' ? activeCandidate() : undefined
    const testing = step === 'test' ? candidate : undefined
    const editing = !!candidate, overview = tab === 'candidates' && !editing
    // start and end are chosen in the ride as it was filmed
    const skip = (editing && skipCuts) || !!testing
    const kept = useMemo(() => keptIntervals(testing ?? fullRange(), placements, skip ? project.cuts : []), [placements, project.cuts, skip, track, testing?.t0, testing?.t1])
    const rate = testing ? speed : 1

    // loading another file resets it
    useEffect(() => { if (video.current) { video.current.defaultPlaybackRate = rate; video.current.playbackRate = rate } }, [rate, activeId])

    // changes of the time from outside: show that picture
    useEffect(() => {
        const v = video.current
        if (!v || !location || !source?.url) return
        if (v.dataset.url !== source.url) {
            v.dataset.url = source.url
            v.src = source.url
            v.currentTime = location.time
        }
        else if (!playing || time !== reported.current) {
            if (Math.abs(v.currentTime - location.time) > 0.01) v.currentTime = location.time
        }
        if (playing && v.paused) v.play().catch(() => { /* interrupted by the next seek */ })
    }, [time, source?.url, location?.chapter.path, playing])

    useEffect(() => {
        const v = video.current
        if (!v) return
        if (!playing) { v.pause(); return }
        let frame = 0
        const tick = () => {
            frame = requestAnimationFrame(tick)
            const { time: now, placements } = useStudio.getState()
            const at = locate(placements, now)
            let next = now
            if (at && !v.seeking && v.readyState >= 2) {
                next = at.start + v.currentTime
                if (v.ended) next = at.start + (at.chapter.offset ?? 0) + at.chapter.duration + 0.02
            }
            const current = kept.find(k => next < k.t1 - 0.03)
            if (!current) { useStudio.setState({ playing: false }); return }
            if (next < current.t0) { seek(current.t0, true); return }
            if (next !== now) { reported.current = next; seek(next, true) }
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
    }, [playing, kept])

    const s = currentSample(track, time)
    const slope = track && s ? gradientAt(track, s.dist) : 0

    return <section className="player">
        <div className="screen" onContextMenu={e => { e.preventDefault(); if (track && tab === 'candidates' && !testing) openPlaceMenu(e, time, true, undefined, location && spotIn(e, e.currentTarget.getBoundingClientRect(), size)) }}>
            <video ref={video} muted playsInline preload="auto" onLoadedMetadata={e => setSize({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })} style={{ visibility: location && source?.url ? 'visible' : 'hidden' }} />
            {location && source?.url && candidate && <BlurPreview file={location.chapter.path} at={location.time} {...size} />}
            {location && source?.url && candidate && step === 'privacy' && !playing && <FindFrames file={location.chapter.path} at={location.time} {...size} />}
            <Notice />
            {candidate && (step === 'texts' || testing) && <TextPreview candidate={candidate} playing={playing} />}
            {editing && <CutBadge />}
            {s && <span className="badge values">{num(s.speed * 3.6, 1)} km/h · {num(s.ele)} m · {num(slope, 1)} %</span>}
        </div>
        <div className="controls">
            <output>{track || placements.length ? <>{sinceZero(time)} <small>{clock(time)}</small></> : '–:––'}</output>
            <div className="transport">
                {[-10, -1].map(d => <button key={d} className="ghost" onClick={() => seek(time + d, true)}><Icon name="chevron-left" />{-d} s</button>)}
                <button className="play" title={t('Start/Pause (Leertaste)', 'Play/pause (space)')} aria-label={playing ? t('Pause', 'Pause') : t('Abspielen', 'Play')} disabled={!placements.length} onClick={() => useStudio.setState({ playing: !playing })}><Icon name={playing ? 'pause' : 'play'} /></button>
                {[1, 10].map(d => <button key={d} className="ghost" onClick={() => seek(time + d, true)}>{d} s<Icon name="chevron-right" /></button>)}
                <button className="ghost" title={t('Einzelbild (Alt+Pfeil)', 'Single frame (Alt+arrow)')} onClick={() => seek(time + 1 / 30, true)}><Icon name="step-forward" />{t('Bild', 'Frame')}</button>
            </div>
            {editing && !testing && !fixed && <label className="skip" title={t('Schnitte überspringen', 'Skip cuts')}><input type="checkbox" checked={skipCuts} onChange={e => useStudio.setState({ skipCuts: e.target.checked })} /><Icon name="scissors" /><span>{t('Schnitte überspringen', 'Skip cuts')}</span></label>}
            {candidate && step === 'privacy' && <FindControls />}
            {overview && track && <EdgeControls />}
        </div>
    </section>
}
