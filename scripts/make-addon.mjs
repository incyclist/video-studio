/**
 * Builds the add-on that finds faces, for all systems, into dist/addon, and writes size and checksum into src/core/addonFiles.json.
 * Runs on Linux, and gives the same files every time.
 * These files belong to the release `privacy-<version>`. Change the version if anything in them changes: they are never replaced.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const VERSION = '1'
const root = path.resolve(import.meta.dirname, '..'), cache = path.join(root, 'dist', 'addon-cache'), out = path.join(root, 'dist', 'addon')
const ZOO = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models', TEXT = 'https://raw.githubusercontent.com'
/** `sha256` is checked: the addresses do not have a fixed version */
const FILES = [
    { name: 'faces.onnx', url: `${ZOO}/face_detection_yunet/face_detection_yunet_2026may.onnx`, sha256: 'ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0' },
    { name: 'people.onnx', url: 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx', sha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7' },
    { name: 'YuNet-LICENSE.txt', url: `${TEXT}/opencv/opencv_zoo/main/models/face_detection_yunet/LICENSE` },
    { name: 'YOLOX-LICENSE.txt', url: `${TEXT}/Megvii-BaseDetection/YOLOX/main/LICENSE` },
    { name: 'ONNX-Runtime-LICENSE.txt', url: `${TEXT}/microsoft/onnxruntime/v1.31.1/LICENSE` },
    { name: 'ONNX-Runtime-ThirdPartyNotices.txt', url: `${TEXT}/microsoft/onnxruntime/v1.31.1/ThirdPartyNotices.txt` }
]
/** by system: version of ONNX Runtime. Newer ones do not support Macs with an Intel processor */
const SYSTEMS = { 'linux-x64': '1.31.1', 'win32-x64': '1.31.1', 'darwin-arm64': '1.31.1', 'darwin-x64': '1.23.2' }
/** the models only use the processor. The last one is contained twice, the other name is the one that is used */
const UNUSED = ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll', 'libonnxruntime.1.31.1.dylib']

const run = (program, args, cwd) => execFileSync(program, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString()
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')

mkdirSync(cache, { recursive: true })
for (const { name, url, sha256 } of FILES) {
    const file = path.join(cache, name)
    if (!existsSync(file)) {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`${url}: ${res.status}`)
        writeFileSync(file, Buffer.from(await res.arrayBuffer()))
    }
    if (sha256 && hash(file) !== sha256) throw new Error(`${name} has another content: ${hash(file)}`)
}
/** the package as it is in the npm registry, npm checks its content */
const runtimeOf = version => ['node', 'common'].map(part => {
    const name = `onnxruntime-${part}`, dir = path.join(cache, `${name}-${version}`)
    if (!existsSync(dir)) {
        run('npm', ['pack', '--silent', `${name}@${version}`], cache)
        mkdirSync(dir)
        run('tar', ['xzf', `${name}-${version}.tgz`, '-C', path.basename(dir), '--strip-components=1'], cache)
    }
    return dir
})

rmSync(out, { recursive: true, force: true })
const files = {}
for (const [system, version] of Object.entries(SYSTEMS)) {
    const dir = path.join(out, system), [runtime, common] = runtimeOf(version), modules = path.join(dir, 'node_modules')
    mkdirSync(path.join(dir, 'models'), { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, version: VERSION }))
    for (const { name } of FILES) cpSync(path.join(cache, name), path.join(dir, name.endsWith('.onnx') ? 'models' : '', name))
    cpSync(common, path.join(modules, 'onnxruntime-common'), { recursive: true, filter: f => !/\.map$|\/(lib|src)$/.test(f.replaceAll('\\', '/')) })
    for (const part of ['package.json', 'dist', 'README.md']) cpSync(path.join(runtime, part), path.join(modules, 'onnxruntime-node', part), { recursive: true, filter: f => !f.endsWith('.map') })
    const bin = path.join('bin', 'napi-v6', ...system.split('-'))
    cpSync(path.join(runtime, bin), path.join(modules, 'onnxruntime-node', bin), { recursive: true, filter: f => !UNUSED.includes(path.basename(f)) })
    const name = `privacy-${VERSION}-${system}.tgz`
    run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '--mode=u+rwX,go+rX,go-w', '-I', 'gzip -9n', '-cf', name, '-C', system, '.'], out)
    rmSync(dir, { recursive: true })
    files[system] = { size: statSync(path.join(out, name)).size, sha256: hash(path.join(out, name)) }
    console.log(name, `${(files[system].size / 1e6).toFixed(1)} MB`)
}
writeFileSync(path.join(root, 'src', 'core', 'addonFiles.json'), `${JSON.stringify({ version: VERSION, files }, null, 4)}\n`)
