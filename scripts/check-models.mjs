/**
 * Checks what Dependabot does not see: the models that users load from their makers, and ONNX Runtime, which is put into the installers.
 * Prints what needs somebody, and ends with an error then: node scripts/check-models.mjs
 */
import { createHash } from 'node:crypto'
import { ADDON_FILES } from '../src/core/addon.ts'
import { SYSTEMS } from './runtime.mjs'

/** What was there when the models were chosen. Add a newer one here if it was looked at and is not used */
const KNOWN_YUNET = ['face_detection_yunet_2023mar.onnx', 'face_detection_yunet_2026may.onnx'], KNOWN_YOLOX = '0.3.0'

const found = []
const json = async (url, options = {}) => {
    const token = url.startsWith('https://api.github.com/') && process.env.GH_TOKEN
    const res = await fetch(url, { ...options, headers: token ? { authorization: `Bearer ${token}` } : {} })
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    return res.json()
}
/** a check that cannot be done is a result as well */
const check = async (name, fn) => {
    try { for (const text of await fn()) found.push(`- **${name}:** ${text}`) }
    catch (err) { found.push(`- **${name}:** could not be checked (${err.message})`) }
}

for (const { name, url, sha256 } of ADDON_FILES) await check(name, async () => {
    const res = await fetch(url)
    if (!res.ok) return [`users cannot load it any more, status ${res.status}: ${url}`]
    return createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex') === sha256 ? [] : [`has another content, users cannot use it: ${url}`]
})
await check('YuNet', async () => (await json('https://api.github.com/repos/opencv/opencv_zoo/contents/models/face_detection_yunet'))
    .map(f => f.name).filter(n => n.endsWith('.onnx') && !/int8/.test(n) && !KNOWN_YUNET.includes(n)).map(n => `there is a new model, ${n}`))
await check('YOLOX', async () => {
    const { tag_name: tag, html_url: page } = await json('https://api.github.com/repos/Megvii-BaseDetection/YOLOX/releases/latest')
    return tag === KNOWN_YOLOX ? [] : [`there is a new release, ${tag}: ${page}`]
})

const versions = [...new Set(Object.values(SYSTEMS))]
await check('ONNX Runtime', async () => {
    const { version } = await json('https://registry.npmjs.org/onnxruntime-node/latest')
    // the older one is only for Macs that newer ones do not support
    return versions.includes(version) ? [] : [`version ${version} is available, used: ${versions[0]}`]
})
for (const version of versions) await check(`ONNX Runtime ${version}`, async () => {
    const { vulns = [] } = await json('https://api.osv.dev/v1/query', { method: 'POST', body: JSON.stringify({ package: { name: 'onnxruntime-node', ecosystem: 'npm' }, version }) })
    return vulns.map(v => `known vulnerability ${v.id}: ${v.summary ?? ''}`)
})

console.log(found.length ? found.join('\n') : 'Models and ONNX Runtime are up to date.')
if (found.length) process.exitCode = 1
