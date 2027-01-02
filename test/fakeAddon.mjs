// Models that are none, and a program that pretends to run them: it finds a head where the picture is magenta, or somebody who comes and goes if `always`
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const RUNTIME = always => `
let calls = 0, head
const find = ({ data, dims: [, , h, w] }) => {
    let n = 0, sx = 0, sy = 0, x0 = w, x1 = 0
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
        const i = y * w + x
        if (data[i] > 180 && data[i + w * h] < 90 && data[i + 2 * w * h] > 180) { n++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x) }
    }
    if (n > 3) return { x: sx / n, y: sy / n, size: x1 - x0 + 8 }
    // the second look is a small square around the face
    if (${always} && w === h) return { x: w / 2, y: h / 2, size: 60 }
    return ${always} && calls++ % 100 < 40 ? { x: w * (0.3 + calls % 100 / 200), y: h * 0.35, size: 120 } : undefined
}
const faces = input => {
    const [, , h, w] = input.dims, out = {}
    head = find(input)
    for (const s of [8, 16, 32]) {
        const columns = w / s, n = columns * h / s, cls = new Float32Array(n), box = new Float32Array(4 * n)
        if (head && s === 32) {
            const i = Math.floor(head.y / s) * columns + Math.floor(head.x / s)
            cls[i] = 0.9
            box.set([head.x / s % 1, head.y / s % 1, Math.log(head.size / s), Math.log(head.size / s)], 4 * i)
        }
        Object.assign(out, { ['cls_' + s]: { data: cls }, ['obj_' + s]: { data: cls }, ['bbox_' + s]: { data: box } })
    }
    return out
}
// a person below the head, in the square that is searched for it. Pictures are 1920 x 1080
const people = ({ dims: [, , size] }) => {
    const data = new Float32Array(85 * 21 * (size / 32) ** 2)
    if (head) {
        const height = head.size * 6, left = head.x < 750 ? 0 : head.x < 1170 ? 420 : 840, cell = 32 * 1080 / size
        const x = (head.x - left) / cell, y = (head.y - head.size / 2 + height / 2) / cell, column = Math.floor(x), row = Math.min(size / 32 - 1, Math.floor(y))
        // behind the cells of the two finer grids
        const index = (size / 8) ** 2 + (size / 16) ** 2 + row * size / 32 + column
        data.set([x - column, y - row, Math.log(height / 2.5 / cell), Math.log(height / cell), 0.9, 0.9], index * 85)
    }
    return { out: { data } }
}
exports.Tensor = class { constructor(type, data, dims) { Object.assign(this, { data, dims }) } }
exports.InferenceSession = { create: async file => {
    const isFaces = file.endsWith('faces.onnx')
    return { inputNames: ['in'], outputNames: ['out'], inputMetadata: [{ shape: [1, 3, 640, 640] }], run: async feeds => isFaces ? faces(feeds.in) : people(feeds.in) }
} }
`

export const makeFakeAddon = (dir, always = false) => {
    const runtime = path.join(dir, 'node_modules', 'onnxruntime-node')
    mkdirSync(runtime, { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), '{"private":true}')
    writeFileSync(path.join(runtime, 'package.json'), '{"name":"onnxruntime-node","main":"index.js"}')
    writeFileSync(path.join(runtime, 'index.js'), RUNTIME(always))
    for (const name of ['faces.onnx', 'people.onnx']) writeFileSync(path.join(dir, name), name)
    return dir
}
