import type { CSSProperties } from 'react'
import { blursIn, headsAt } from '../../core/privacy'
import { useStudio } from './store'

/** The same places as in the export, over the picture of the player. `at`: seconds in the file */
export const BlurPreview = ({ file, at, width, height }: { file: string, at: number, width: number, height: number }) => {
    const privacy = useStudio(s => s.project.privacy)
    const heads = headsAt(blursIn(privacy, { file, from: at - 0.01, to: at + 0.01 }) ?? [], at)
    if (!heads.length || !width) return null
    return <div className="blurs" style={{ '--ratio': width / height } as CSSProperties}>
        {heads.map((h, i) => <i key={i} style={{ '--x': h.x, '--y': h.y, '--size': h.size } as CSSProperties} />)}</div>
}
