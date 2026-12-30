import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { desktopEntry, registerAppImage } from '../src/main/linuxEntry'
import pkg from '../package.json'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'incyclist-entry-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// not on Windows, where the paths are different
test.skipIf(process.platform === 'win32')('the AppImage is registered under the name of its window, and again only after it was moved', async () => {
    const entry = path.join(dir, 'applications', pkg.desktopName), icon = path.join(dir, 'icons/hicolor/512x512/apps/incyclist-video-studio.png')
    await registerAppImage('/apps/a.AppImage', Buffer.from('icon'), dir)
    expect(readFileSync(entry, 'utf8')).toContain(`Exec="/apps/a.AppImage"\nTryExec=/apps/a.AppImage\nIcon=${icon}\n`)
    expect(readFileSync(icon, 'utf8')).toBe('icon')

    const before = statSync(entry, { bigint: true }).mtimeNs
    await registerAppImage('/apps/a.AppImage', Buffer.from('icon'), dir)
    expect(statSync(entry, { bigint: true }).mtimeNs).toBe(before)

    await registerAppImage('/apps/b.AppImage', Buffer.from('new'), dir)
    expect(readFileSync(entry, 'utf8')).toContain('TryExec=/apps/b.AppImage\n')
    expect(readFileSync(icon, 'utf8')).toBe('new')
})

test('special characters in the path', () => {
    const entry = desktopEntry('/my apps/100% $a\\b.AppImage', '/i.png')
    expect(entry).toContain(String.raw`Exec="/my apps/100%% \\$a\\\\b.AppImage"` + '\n')
    expect(entry).toContain(String.raw`TryExec=/my apps/100% $a\\b.AppImage` + '\n')
})
