/** Finds faces and people with the models of the add-on. Used by the worker. */
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { type Box, FOLLOW_RATE, HeadFinder, type HeadTrack, isFace, LOOK, LOOK_SIZES, readFaces, readPeople, SEARCH_HEIGHT, SEARCH_RATE, TILE, withoutDoubles } from '../core/heads'
import type { Followed } from '../core/follow'
import { pictures, type PicturesOf } from './pictures'

/** `addon`: folder with the models, `runtime`: folder with the program that runs them */
export interface SearchTask extends PicturesOf { addon: string, runtime: string }
/** only starts the models and takes the time */
export interface MeasureTask { measure: true, addon: string, runtime: string }
export type SearchReply = { type: 'measured', rate: number } | { type: 'followed', followed: Followed } | { type: 'progress', at: number } | { type: 'done', heads: HeadTrack[] } | { type: 'error', message: string }

interface Tensor { data: Float32Array, dims: readonly number[] }
interface Session { inputMetadata: readonly { shape?: readonly (number | string)[] }[], inputNames: string[], outputNames: string[], run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }

const load = async ({ addon, runtime }: { addon: string, runtime: string }) => {
    const ort = createRequire(path.join(runtime, 'package.json'))('onnxruntime-node')
    const options = { executionProviders: ['cpu'], intraOpNumThreads: Math.max(1, Math.round(os.cpus().length / 2)), logSeverityLevel: 3 }
    const open = (name: string): Promise<Session> => ort.InferenceSession.create(path.join(addon, name), options)
    return { ort, faces: await open('faces.onnx'), people: await open('people.onnx') }
}
type Models = Awaited<ReturnType<typeof load>>

/** pixels are blue, green, red */
const findFaces = async ({ ort, faces }: Models, image: Buffer, width: number, height: number): Promise<Box[]> => {
    const w = Math.ceil(width / 32) * 32, h = Math.ceil(height / 32) * 32, plane = w * h, input = new Float32Array(3 * plane)
    for (let y = 0, i = 0; y < height; y++) for (let x = 0, o = y * w; x < width; x++, i += 3, o++) {
        input[o] = image[i]; input[o + plane] = image[i + 1]; input[o + 2 * plane] = image[i + 2]
    }
    const out = await faces.run({ [faces.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) })
    return withoutDoubles([8, 16, 32].flatMap(s => readFaces(out[`cls_${s}`].data, out[`obj_${s}`].data, out[`bbox_${s}`].data, w / s, s)), 0.3)
}

/** The second look at a face that was found: the picture around it is enlarged or reduced, the result is the best score in the middle for each size */
const lookAgain = async ({ ort, faces }: Models, image: Buffer, width: number, height: number, face: Box): Promise<number[]> => {
    const res: number[] = [], plane = LOOK * LOOK
    for (const size of LOOK_SIZES) {
        const scale = Math.max(face.w, face.h) / size, input = new Float32Array(3 * plane).fill(128)
        for (let y = 0, o = 0; y < LOOK; y++) for (let x = 0; x < LOOK; x++, o++) {
            const u = face.x + (x + 0.5 - LOOK / 2) * scale - 0.5, v = face.y + (y + 0.5 - LOOK / 2) * scale - 0.5, x0 = Math.floor(u), y0 = Math.floor(v)
            if (x0 < 0 || y0 < 0 || x0 > width - 2 || y0 > height - 2) continue
            const i = (y0 * width + x0) * 3, below = i + width * 3, fx = u - x0, fy = v - y0
            for (let c = 0; c < 3; c++) input[o + c * plane] = (image[i + c] * (1 - fx) + image[i + 3 + c] * fx) * (1 - fy) + (image[below + c] * (1 - fx) + image[below + 3 + c] * fx) * fy
        }
        const out = await faces.run({ [faces.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, LOOK, LOOK]) })
        const found = [8, 16, 32].flatMap(s => readFaces(out[`cls_${s}`].data, out[`obj_${s}`].data, out[`bbox_${s}`].data, LOOK / s, s))
        res.push(Math.max(0, ...found.filter(f => Math.hypot(f.x - LOOK / 2, f.y - LOOK / 2) < 0.5 * size).map(f => f.score)))
    }
    return res
}

const findPeople = async ({ ort, people }: Models, image: Buffer, width: number, height: number, left: number, size: number): Promise<Box[]> => {
    const plane = size * size, input = new Float32Array(3 * plane).fill(114), scale = TILE / size
    for (let y = 0; y < size; y++) {
        const y0 = Math.floor(y * scale), y1 = Math.min(height, Math.floor((y + 1) * scale))
        if (y0 >= height) break
        for (let x = 0; x < size; x++) {
            const x0 = left + Math.floor(x * scale), x1 = Math.min(width, left + Math.max(Math.floor((x + 1) * scale), Math.floor(x * scale) + 1))
            if (x0 >= width) break
            let b = 0, g = 0, r = 0, n = 0
            for (let v = y0; v < Math.max(y1, y0 + 1); v++) for (let u = x0, i = (v * width + x0) * 3; u < x1; u++, i += 3) { b += image[i]; g += image[i + 1]; r += image[i + 2]; n++ }
            const o = y * size + x
            input[o] = b / n; input[o + plane] = g / n; input[o + 2 * plane] = r / n
        }
    }
    const out = await people.run({ [people.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) })
    return readPeople(out[people.outputNames[0]].data, size, left, scale)
}

export const search = async (task: SearchTask, onProgress: (at: number) => void): Promise<HeadTrack[]> => {
    const height = SEARCH_HEIGHT, width = Math.round(task.width / task.height * height / 2) * 2
    const models = await load(task), finder = new HeadFinder(width, height)
    const size = Number(models.people.inputMetadata[0]?.shape?.[2]) || 640
    for await (const { n, time, image } of pictures({ ...task, width, height }, FOLLOW_RATE, 'bgr24')) {
        if (n % FOLLOW_RATE === 0) onProgress(time)
        if (n % (FOLLOW_RATE / SEARCH_RATE) && !finder.busy) continue
        const faces = await findFaces(models, image, width, height), people: Box[] = []
        for (const left of finder.tiles(time, faces)) people.push(...await findPeople(models, image, width, height, left, size))
        for (const { face, confirm } of finder.add(time, faces, people)) if (isFace(await lookAgain(models, image, width, height, face))) confirm()
    }
    return finder.finish(task.from, task.to)
}

/** seconds of computing for each second of a recording, with somebody in every second picture */
export const measure = async (task: MeasureTask) => {
    const models = await load(task), width = 1920, image = Buffer.alloc(width * SEARCH_HEIGHT * 3, 90), size = Number(models.people.inputMetadata[0]?.shape?.[2]) || 640
    const time = async (fn: () => Promise<unknown>) => {
        // the first time is slower
        await fn()
        const start = performance.now()
        for (let i = 0; i < 5; i++) await fn()
        return (performance.now() - start) / 5000
    }
    const DECODING = 0.15
    return DECODING + SEARCH_RATE * (await time(() => findFaces(models, image, width, SEARCH_HEIGHT)) + 0.5 * await time(() => findPeople(models, image, width, SEARCH_HEIGHT, 0, size)))
}
