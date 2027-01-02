// Signs a file of the Windows build with the key on the signing host. electron-builder calls this for every program it
// creates; an error stops the build. The host only signs a few files per session, so others are left as they are.
const { spawnSync } = require('node:child_process')
const { closeSync, openSync, renameSync, rmSync, statSync } = require('node:fs')
const path = require('node:path')

const APP = 'incyclist video studio.exe'
/** the app, its uninstaller and the installer */
const shouldSign = file => {
    const name = path.win32.basename(file).toLowerCase()
    return name === APP || name.includes('uninstaller') || name.endsWith('setup.exe')
}

const sshArgs = (file, env) => {
    const missing = ['SIGNER_HOST', 'SIGNER_PORT', 'SIGNER_USER', 'RUNNER_TEMP'].filter(key => !env[key])
    if (missing.length) throw new Error(`Cannot sign ${file}: missing ${missing.join(', ')}`)
    const dir = path.join(env.RUNNER_TEMP, 'signer')
    return ['-T', '-i', path.join(dir, 'id_ed25519'), '-p', env.SIGNER_PORT,
        ...['BatchMode=yes', 'IdentitiesOnly=yes', 'StrictHostKeyChecking=yes', `UserKnownHostsFile=${path.join(dir, 'known_hosts')}`, 'ConnectTimeout=30', 'ServerAliveInterval=15', 'ServerAliveCountMax=8', 'LogLevel=ERROR'].flatMap(o => ['-o', o]),
        // the host runs a fixed command, the name is only for its log
        `${env.SIGNER_USER}@${env.SIGNER_HOST}`, 'sign', path.win32.basename(file).replace(/[^A-Za-z0-9._-]/g, '_')]
}

/** OpenSSH of Windows */
const SSH = path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'OpenSSH', 'ssh.exe')

const signRemote = (file, env = process.env, ssh = SSH) => {
    const signed = `${file}.signed`, args = sshArgs(file, env)
    const input = openSync(file, 'r'), output = openSync(signed, 'w')
    let res
    try { res = spawnSync(ssh, args, { stdio: [input, output, 'inherit'], windowsHide: true }) }
    finally { closeSync(input); closeSync(output) }
    if (res.error || res.status !== 0 || !statSync(signed).size) {
        rmSync(signed, { force: true })
        throw new Error(`Signing ${file} failed: ${res.error?.message ?? 'exit code ' + res.status}`)
    }
    renameSync(signed, file)
}

/** electron-builder asks once per hash algorithm */
const done = new Set()
exports.default = async ({ path: file }) => {
    if (!shouldSign(file) || done.has(file)) return
    signRemote(file)
    done.add(file)
    console.log(`signed ${path.basename(file)}`)
}
exports.shouldSign = shouldSign
exports.signRemote = signRemote
