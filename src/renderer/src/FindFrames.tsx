import type { CSSProperties, PointerEvent } from 'react'
import { headAt } from '../../core/heads'
import { t } from './i18n'
import { Icon } from './Icon'
import { openFindMenu } from './Menu'
import { editFind, moveBox, toggleFind, useStudio } from './store'

interface Size { width: number, height: number }

/** the place in the picture under the mouse, as part of width and height. Undefined: beside the picture */
export const spotIn = (e: { clientX: number, clientY: number }, screen: DOMRect, { width, height }: Size) => {
    if (!width) return undefined
    const scale = Math.min(screen.width / width, screen.height / height)
    const x = (e.clientX - screen.left - (screen.width - width * scale) / 2) / (width * scale), y = (e.clientY - screen.top - (screen.height - height * scale) / 2) / (height * scale)
    return x < 0 || y < 0 || x > 1 || y > 1 ? undefined : { x, y }
}

const limit = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const place = ({ x, y, size }: { x: number, y: number, size: number }) => ({ '--x': x, '--y': y, '--size': size }) as CSSProperties

/** the box that the user is drawing: the middle moves it, the corners change its size */
const DrawnBox = ({ width, height }: Size) => {
    const box = useStudio(s => s.box)!, following = useStudio(s => s.following)
    const drag = (e: PointerEvent<HTMLElement>, corner: boolean) => {
        if (e.button || following) return
        e.preventDefault(); e.stopPropagation()
        const target = e.currentTarget, area = target.closest('.frames')!.getBoundingClientRect(), begin = spotIn(e, area, { width, height }) ?? box
        target.setPointerCapture(e.pointerId)
        target.onpointermove = m => {
            const x = (m.clientX - area.left) / area.width, y = (m.clientY - area.top) / area.height
            if (corner) moveBox({ size: limit(2 * Math.max(Math.abs(x - box.x) * width / height, Math.abs(y - box.y) / 1.16), 0.015, 0.9) })
            else moveBox({ x: limit(box.x + x - begin.x, 0, 1), y: limit(box.y + y - begin.y, 0, 1) })
        }
        target.onlostpointercapture = () => { target.onpointermove = null }
    }
    return <div className={`frame drawn ${following ? '' : 'movable'}`} style={place(box)} onPointerDown={e => drag(e, false)}>
        {!following && ['nw', 'ne', 'sw', 'se'].map(c => <i key={c} className={c} onPointerDown={e => drag(e, true)} />)}</div>
}

/** What is blurred in this picture, with a frame around each place. `at`: seconds in the file */
export const FindFrames = ({ file, at, width, height }: Size & { file: string, at: number }) => {
    const { project: { privacy }, selectedId, box, time } = useStudio()
    if (!width) return null
    const here = (privacy?.finds ?? []).flatMap(find => { const head = find.file === file && find.id !== box?.find ? headAt(find, at) : undefined; return head ? [{ find, head }] : [] })
    return <div className="frames" style={{ '--ratio': width / height } as CSSProperties}>
        {here.map(({ find, head }) => {
            const off = find.off || !privacy!.blur
            return <div key={find.id} className={`frame ${off ? 'off' : ''} ${find.id === selectedId ? 'selected' : ''}`} style={place(head)} title={t('Doppelklick: Rahmen ändern', 'Double-click: change the box')}
                onClick={() => useStudio.setState({ selectedId: find.id, playing: false })} onDoubleClick={() => editFind(find.id)} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); openFindMenu(e, find, time) }}>
                {find.off ? null : <button className="close" aria-label={find.kind === 'manual' ? t('Löschen', 'Delete') : t('Nicht unkenntlich machen', 'Do not blur')} title={find.kind === 'manual' ? t('Löschen', 'Delete') : t('Nicht unkenntlich machen', 'Do not blur')} onClick={e => { e.stopPropagation(); toggleFind(find.id) }} onDoubleClick={e => e.stopPropagation()}><Icon name="x" size={12} /></button>}</div>
        })}
        {box && box.file === file && Math.abs(box.time - time) < 0.02 && <DrawnBox width={width} height={height} />}
    </div>
}
