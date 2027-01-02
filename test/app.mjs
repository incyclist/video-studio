// Starts the built app with an empty user folder, for the tests that drive the user interface
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')
export const data = path.resolve(process.env.TESTDATA ?? path.join(root, 'testdata'))

/** An invisible screen, so that no window opens while somebody works on this computer. Only on Linux. `SHOW=1`: use the real one */
const hiddenScreen = async () => {
    if (process.platform !== 'linux' || process.env.SHOW) return { env: process.env, args: [] }
    const server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x1000x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
    const [number] = await Promise.race([once(server.stdio[3], 'data'), once(server, 'exit').then(() => { throw new Error('Xvfb does not start') })])
        .catch(err => { throw new Error(`No invisible screen, install xvfb or set SHOW=1: ${err.message}`) })
    // it ends with the test, also after an error
    server.stdio[3].destroy()
    server.unref()
    process.on('exit', () => server.kill())
    // with Wayland, Electron would ignore DISPLAY and open its windows on the real screen
    const { WAYLAND_DISPLAY: _, ...env } = process.env
    return { env: { ...env, DISPLAY: `:${String(number).trim()}`, XDG_SESSION_TYPE: 'x11' }, args: ['--ozone-platform=x11'] }
}

/** Nothing is ever sent from a test, also not by an installed app. `server`: to this address instead
 * `run` gets everything that is needed to drive the app; screenshots go to the folder of the first argument. `env`: additional variables */
export const withApp = async (run, env, server = 'off') => {
    const temp = mkdtempSync(path.join(os.tmpdir(), 'ivs-ui-'))
    const shots = path.resolve(process.argv[2] ?? path.join(temp, 'shots')), out = path.join(temp, 'export')
    mkdirSync(shots, { recursive: true }); mkdirSync(out)
    const screen = await hiddenScreen()
    const app = await _electron.launch({ executablePath: process.env.APP ?? electron, args: [...(process.env.APP ? [] : [root]), `--user-data-dir=${path.join(temp, 'user')}`, '--lang=de', `--log-server=${server}`, ...screen.args], env: { ...screen.env, XDG_DATA_HOME: path.join(temp, 'share'), XDG_CONFIG_HOME: path.join(temp, 'config'), ...env } })
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    const problems = [], expected = []
    page.on('console', m => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()) })
    page.on('pageerror', e => problems.push(e.message))
    const shot = name => page.screenshot({ path: path.join(shots, `${name}.png`) })
    const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) process.exitCode = 1 }
    const canvas = () => page.locator('.canvas canvas').boundingBox()
    try {
        await page.evaluate(() => localStorage.setItem('lang', 'de'))
        await page.reload()
        await page.getByRole('button', { name: 'GPX/TCX-Datei wählen' }).waitFor()
        await run({
            app, page, temp, out, shot, check, canvas,
            /** beginnings of messages in the console that are no problem in this test */
            expected,
            /** files that the next dialog returns */
            answer: files => app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }) }, files),
            /** button that is pressed in the following questions; `questions` returns what was asked since */
            decide: response => app.evaluate(({ dialog }, response) => { globalThis.asked = []; dialog.showMessageBox = async (_, o) => { globalThis.asked.push(`${o.message}\n${o.detail ?? ''}`); return { response } } }, response),
            questions: () => app.evaluate(() => globalThis.asked),
            tab: name => page.locator('nav').getByRole('button', { name }).click(),
            /** an entry of the menu bar: new, open, save, undo, redo, ffmpeg, de, en */
            menu: id => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id),
            enabled: id => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).enabled, id),
            step: name => page.getByRole('tab', { name }).click(),
            button: name => page.getByRole('button', { name }).first(),
            /** as it is saved 1.5 s after the last change */
            project: () => page.evaluate(async () => { await new Promise(r => setTimeout(r, 1700)); return JSON.parse(await window.studio.loadAutosave()) }),
            select: async (from, to) => {
                const box = await canvas()
                await page.mouse.move(box.x + box.width * from, box.y + 150)
                await page.mouse.down()
                await page.mouse.move(box.x + box.width * to, box.y + 150, { steps: 5 })
                await page.mouse.up()
            }
        })
        const unexpected = [...new Set(problems)].filter(p => !expected.some(e => p.startsWith(e)))
        check(!unexpected.length, `no errors in the console ${unexpected.slice(0, 5).join(' | ')}`)
    }
    catch (err) { await shot('error'); console.error(err.message.split('\n').slice(0, 6).join('\n'), problems); process.exitCode = 1 }
    finally {
        await app.close()
        if (process.argv[2]) console.log(`screenshots: ${shots}`)
        rmSync(temp, { recursive: true, force: true })
    }
}
