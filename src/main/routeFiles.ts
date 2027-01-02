import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEpp } from '../core/program'
import { parseRouteFile, type RouteFile } from '../core/routeImport'

/** A route of Incyclist with everything that belongs to it */
export interface RouteFiles {
    dir: string
    /** name of the XML file without extension */
    base: string
    route: RouteFile
    gpx?: string
    /** undefined: not found, or only on the internet */
    video?: string
    preview?: string
}

const byteOrder = (data: Buffer) => {
    if (data[0] === 0xff && data[1] === 0xfe) return 'utf-16le'
    return data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : undefined
}
/** Some files are Latin-1, and many claim to be UTF-16 without being it */
export const decodeXml = (data: Buffer): string => {
    const wide = byteOrder(data)
    const declared = /encoding\s*=\s*["']([\w-]+)/i.exec(data.subarray(0, 200).toString('latin1'))?.[1]
    try { return new TextDecoder(wide ?? (declared && !/^utf-?16/i.test(declared) ? declared : 'utf-8')).decode(data) }
    catch { return data.toString('utf8') }
}

const isFile = (file: string) => stat(file).then(s => s.isFile(), () => false)
/** routes come from Windows, where small and capital letters are the same */
const findFile = async (file: string) => {
    if (await isFile(file)) return file
    const names = await readdir(path.dirname(file)).catch(() => []), name = names.find(n => n.toLowerCase() === path.basename(file).toLowerCase())
    return name && path.join(path.dirname(file), name)
}
/** what a path in the XML means: relative, absolute or a URL. If the route has been moved, the file is next to it. */
const resolveFile = async (dir: string, ref: string | undefined) => {
    if (!ref || /^(https?|video|route):/i.test(ref)) return undefined
    let file = ref
    if (/^file:/i.test(ref)) try { file = fileURLToPath(ref) } catch { file = decodeURI(ref.replace(/^file:\/*/i, '')) }
    file = file.replaceAll('\\', '/')
    return await findFile(path.resolve(dir, file)) ?? await findFile(path.join(dir, path.posix.basename(file)))
}

export const readRouteFiles = async (file: string): Promise<RouteFiles> => {
    if (!/\.(xml|epm)$/i.test(file)) throw new Error('Not an XML or EPM file')
    const dir = path.dirname(file), base = path.basename(file).slice(0, -4), epm = /\.epm$/i.test(file)
    const epp = epm ? await findFile(path.join(dir, `${base}.epp`)) : undefined
    if (epm && !epp) throw new Error(`The EPP file of the route was not found: ${base}.epp`)
    const route = parseRouteFile(decodeXml(await readFile(file)), epp ? parseEpp(await readFile(epp)) : undefined), name = route.gpx ?? `${base}.gpx`
    const others = { dir, base, route, video: await resolveFile(dir, route.video), preview: await resolveFile(dir, route.preview) }
    if (route.program) return others
    if (!/\.gpx$/i.test(name)) throw new Error('Only routes with a GPX file can be opened')
    const gpx = await resolveFile(dir, name)
    if (!gpx) throw new Error(`The GPX file of the route was not found: ${name}`)
    return { ...others, gpx: decodeXml(await readFile(gpx)) }
}
