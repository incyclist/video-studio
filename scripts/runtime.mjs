/**
 * Puts ONNX Runtime, which runs the models that find faces, into dist/runtime/<system>. The complete package has the programs for all systems
 * and is several times as large as the app needs. electron-builder calls this for each installer. During development: node scripts/runtime.mjs
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(import.meta.dirname, '..'), cache = path.join(root, 'dist', 'runtime-cache')
const V = '1.31.1', MAC_INTEL = '1.23.2'
/** newer versions do not support Macs with an Intel processor */
export const SYSTEMS = { 'linux-x64': V, 'win32-x64': V, 'darwin-arm64': V, 'darwin-x64': MAC_INTEL }
/** from the npm registry */
const INTEGRITY = {
    [`onnxruntime-node-${V}`]: 'sha512-ijnSghbDHVWaQ2nDPmVccPlCHI8kH1Mx1aJ4a/qzRP16bBcVs4E3EqZQKZCkhWnbqN1tuQWxagimFtDpbPYYQw==',
    [`onnxruntime-common-${V}`]: 'sha512-F+nnYNiQtmNJ95V6R/isBJqiVpdANCrsMEg1OaF+Bkbl3GAtzWLR7Ng17Ld0QtYtYJyotOHPJzOQn1Y6PLZjpg==',
    [`onnxruntime-node-${MAC_INTEL}`]: 'sha512-OBTsG0W8ddBVOeVVVychpVBS87A9YV5sa2hJ6lc025T97Le+J4v++PwSC4XFs1C62SWyNdof0Mh4KvnZgtt4aw==',
    [`onnxruntime-common-${MAC_INTEL}`]: 'sha512-5LFsC9Dukzp2WV6kNHYLNzp8sT6V02IubLCbzw2Xd6X5GOlr65gAX6xiJwyi2URJol/s71gaQLC5F2C25AAR2w=='
}
/** the models only use the processor. The last one is contained twice, the other name is the one that is used */
const UNUSED = new Set(['DirectML.dll', 'dxcompiler.dll', 'dxil.dll', `libonnxruntime.${V}.dylib`])

/** the one of the system, whatever else is installed */
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'tar.exe') : '/usr/bin/tar'

const download = async url => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
}
const load = async (name, version) => {
    const id = `${name}-${version}`, dir = path.join(cache, id)
    if (existsSync(dir)) return dir
    const content = await download(`https://registry.npmjs.org/${name}/-/${id}.tgz`), found = `sha512-${createHash('sha512').update(content).digest('base64')}`
    if (found !== INTEGRITY[id]) throw new Error(`${id} has another content: ${found}`)
    const temp = `${dir}.part`
    rmSync(temp, { recursive: true, force: true })
    mkdirSync(temp, { recursive: true })
    writeFileSync(path.join(cache, `${id}.tgz`), content)
    execFileSync(TAR, ['-xzf', `../${id}.tgz`, '--strip-components=1'], { cwd: temp, stdio: 'inherit' })
    renameSync(temp, dir)
    return dir
}

export const prepareRuntime = async system => {
    const version = SYSTEMS[system]
    if (!version) { console.log(`no search for faces on ${system}`); return }
    const runtime = await load('onnxruntime-node', version), common = await load('onnxruntime-common', version)
    const dir = path.join(root, 'dist', 'runtime', system), modules = path.join(dir, 'node_modules'), bin = path.join('bin', 'napi-v6', ...system.split('-'))
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    for (const name of ['LICENSE', 'ThirdPartyNotices.txt']) {
        const file = path.join(cache, `${version}-${name}`)
        if (!existsSync(file)) writeFileSync(file, await download(`https://raw.githubusercontent.com/microsoft/onnxruntime/v${version}/${name}`))
        cpSync(file, path.join(dir, name === 'LICENSE' ? 'ONNX-Runtime-LICENSE.txt' : 'ONNX-Runtime-ThirdPartyNotices.txt'))
    }
    cpSync(common, path.join(modules, 'onnxruntime-common'), { recursive: true, filter: f => !/\.map$|\/(lib|src)$/.test(f.replaceAll('\\', '/').slice(common.length)) })
    for (const part of ['package.json', 'dist', bin]) cpSync(path.join(runtime, part), path.join(modules, 'onnxruntime-node', part), { recursive: true, filter: f => !f.endsWith('.map') && !UNUSED.has(path.basename(f)) })
    // last: the app takes a folder with this file as complete
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, version }))
    console.log(`ONNX Runtime ${version} for ${system}`)
}

/** hook of electron-builder, `arch` is a number there */
export default function beforePack({ electronPlatformName, arch }) {
    return prepareRuntime(`${electronPlatformName}-${{ 1: 'x64', 3: 'arm64' }[arch]}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prepareRuntime(`${process.platform}-${process.arch}`)
