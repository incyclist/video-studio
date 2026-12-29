import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const { shouldSign, signRemote } = createRequire(import.meta.url)('../scripts/sign-windows.cjs')
const env = { SIGNER_HOST: 'h', SIGNER_PORT: '1', SIGNER_USER: 'u', RUNNER_TEMP: '/tmp' }

test('only the app, the uninstaller and the installer are signed', () => {
    const names = ['Incyclist Video Studio.exe', 'Incyclist-Video-Studio-1.0.0-win-x64-setup.__uninstaller.exe', 'Incyclist-Video-Studio-1.0.0-win-x64-setup.exe', 'elevate.exe', 'ffmpeg.dll']
    expect(names.map(n => shouldSign(`D:\\a\\dist\\${n}`))).toEqual([true, true, true, false, false])
})

// a shell script in place of ssh, which Windows cannot start
describe.skipIf(process.platform === 'win32')('signing', () => {
    let dir: string, file: string
    beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-sign-')); file = path.join(dir, 'app.exe'); writeFileSync(file, 'program') })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))
    const ssh = (text: string) => { const f = path.join(dir, 'ssh'); writeFileSync(f, `#!/bin/sh\n${text}\n`); chmodSync(f, 0o755); return f }

    test('the file is replaced by the signed one', () => {
        signRemote(file, env, ssh('cat; printf " signed"'))
        expect(readFileSync(file, 'utf8')).toBe('program signed')
    })
    test.each([['refused', 'exit 3'], ['empty answer', 'exit 0']])('%s: error, the file stays as it is', (_, text) => {
        expect(() => signRemote(file, env, ssh(text))).toThrow('failed')
        expect(readFileSync(file, 'utf8')).toBe('program')
        expect(readdirSync(dir).sort()).toEqual(['app.exe', 'ssh'])
    })
    test('missing settings', () => { expect(() => signRemote(file, {})).toThrow('SIGNER_HOST') })
})
