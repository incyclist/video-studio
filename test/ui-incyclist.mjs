// The way of a route into Incyclist, with a folder that looks like that of the real app: node test/ui-incyclist.mjs [folder for screenshots]
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { data, withApp } from './app.mjs'

await withApp(async ({ app, page, temp, out, shot, check, answer, decide, questions, step, button }) => {
    const appDir = path.join(temp, 'config', 'Incyclist'), folder = name => path.join(appDir, 'video-studio', name), list = path.join(appDir, 'routes', 'db.json')
    const json = (file, content) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(content)) }
    const requests = () => existsSync(folder('requests')) ? readdirSync(folder('requests')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(path.join(folder('requests'), f), 'utf8'))) : []
    const until = async (what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (what()) return true; await page.waitForTimeout(100) } return false }
    /** what Incyclist does with the next request */
    const incyclist = async (status, reason) => {
        await until(() => requests().some(r => r.type === 'install'))
        const { requestId, routeId, xml } = requests().find(r => r.type === 'install'), video = path.join(path.dirname(xml), /<video-file-path>(.*)<\//.exec(readFileSync(xml, 'utf8'))[1])
        if (status === 'done') json(list, [{ id: routeId, videoUrl: `file://${encodeURI(video)}` }])
        json(path.join(folder('receipts'), `${requestId}.json`), { version: 1, requestId, status, reason, updatedAt: new Date().toISOString() })
        if (status !== 'waiting') rmSync(path.join(folder('requests'), `${requestId}.json`))
        return path.basename(video)
    }
    const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const files = () => readdirSync(out).sort().join(', '), exported = async () => { await page.locator('.exporting').waitFor(); await page.locator('.exporting').waitFor({ state: 'detached', timeout: 120_000 }) }
    const format = async height => {
        if (!await page.getByLabel('Auflösung').isVisible()) await page.locator('summary', { hasText: 'Einstellungen anpassen' }).click()
        await page.getByLabel('Auflösung').selectOption(height)
        await button('Dieses Video exportieren').waitFor()
    }

    await answer([data])
    await button('Ordner wählen').click()
    await button('Weiter: Referenzpunkt').click()
    await page.getByText('Automatisch über Stopps und Bewegung abgeglichen').waitFor({ timeout: 90_000 })
    await button('Weiter: Videos').click()
    await page.locator('.candidate .edit').first().click()
    await step('Angaben')
    await page.getByLabel('Titel').fill('Col')
    await step('Export')
    await page.getByLabel('Vorlage', { exact: true }).selectOption('small')
    await answer([out]); await decide(0)
    await button('Dieses Video exportieren').click()
    await exported()
    await shot('1-exported')

    // not found, too old, then it goes on by itself
    await button('In Incyclist installieren').click()
    const dialog = page.locator('dialog')
    await dialog.getByText('nicht gefunden').waitFor()
    await shot('2-missing')
    json(path.join(appDir, 'settings.json'), {}); await comeBack()
    await dialog.getByText('braucht zuerst ein Update').waitFor()
    await shot('3-old')
    json(path.join(folder('app.json')), { versions: [1], appVersion: '1', uiVersion: '1', startedAt: new Date().toISOString(), routes: list, networkPaths: true })
    await comeBack()
    check(await until(() => requests().length === 1) && await dialog.count() === 0, 'installs as soon as Incyclist is there')
    await page.getByText('Incyclist übernimmt die Route …').waitFor()
    await incyclist('done')
    await page.getByText('In Incyclist seit heute').waitFor()
    await page.locator('.messages').getByText('ist jetzt in Incyclist').waitFor()
    await shot('4-installed')

    // the title changes: the files keep their names
    const before = files()
    await step('Angaben'); await page.getByLabel('Titel').fill('Col de Pennes'); await step('Export')
    await page.getByText('Geändert. Incyclist hat noch den Stand von heute').waitFor()
    await shot('5-changed')
    await button('In Incyclist aktualisieren').click()
    await incyclist('done')
    await page.getByText('In Incyclist seit heute').waitFor()
    const sheet = readdirSync(out).find(f => f.endsWith('.xml')), base = sheet.slice(0, -4)
    check(files() === before && readFileSync(path.join(out, sheet), 'utf8').includes('<title>Col de Pennes</title>'), `a new title, the files keep their names: ${files()}`)

    // another format: replace. Incyclist does not answer for a while
    await format('1080'); await shot('6-format')
    await decide(0)
    await button('Dieses Video exportieren').click()
    await exported()
    const [replace] = await questions()
    check((await questions()).length === 1 && replace.includes('Das Video ersetzen, das Incyclist benutzt?') && replace.includes('Danach wird das alte gelöscht'), `one question: ${replace.replaceAll('\n', ' | ').replace(/Ordner: .*/, '')}`)
    check(readdirSync(out).includes(`${base}.mp4`) && readdirSync(out).includes(`${base}_v2.mp4`), 'the old video is still there')
    await page.getByText('Bereit für Incyclist').waitFor({ timeout: 20_000 })
    await shot('7-waiting')
    await button('Incyclist öffnen').click()
    check(await until(() => requests().some(r => r.type === 'open')), 'asks Incyclist to show the route')
    const open = requests().find(r => r.type === 'open')
    json(path.join(folder('receipts'), `${open.requestId}.json`), { version: 1, requestId: open.requestId, status: 'failed', reason: 'RIDE', updatedAt: new Date().toISOString() })
    rmSync(path.join(folder('requests'), `${open.requestId}.json`))
    await page.locator('.messages').getByText('läuft gerade eine Fahrt').waitFor()
    check(await incyclist('done') === `${base}_v2.mp4`, 'Incyclist gets the new video')
    check(await until(() => !readdirSync(out).includes(`${base}.mp4`)), 'the old video is deleted after Incyclist has confirmed')

    // keep both
    await format('720')
    await decide(1)
    await button('Dieses Video exportieren').click()
    await exported()
    check(!requests().length && readdirSync(out).filter(f => f.endsWith('.mp4')).join() === `${base}_v2.mp4,${base}_v3.mp4`, `keep both: ${files()}`)
    await button('In Incyclist aktualisieren').click()
    await incyclist('failed', 'NO_PERMISSION')
    await page.getByText('In Incyclist hat sich nichts geändert').waitFor()
    await shot('8-failed')
    await button('Erneut versuchen').click()
    await incyclist('done')
    await page.getByText('Das alte Video wird nicht mehr benutzt').waitFor()
    await page.getByText('Das alte Video wird nicht mehr benutzt').scrollIntoViewIfNeeded()
    await shot('9-unused')
    check(readdirSync(out).includes(`${base}_v2.mp4`), 'it is not deleted without being asked')

    // quick preview
    await button('Schnellvorschau').click()
    await button('In Incyclist ausprobieren').waitFor({ timeout: 60_000 })
    await button('In Incyclist ausprobieren').scrollIntoViewIfNeeded()
    await shot('10-quick')
    check(!requests().length, 'Incyclist gets a quick preview only if the user wants it')
    await button('In Incyclist ausprobieren').click()
    const quick = await incyclist('done')
    await page.getByText('Incyclist hat noch die Schnellvorschau').waitFor()
    await shot('11-quick-installed')
    await button('Schnellvorschau').click()
    const next = await incyclist('done'), quickFolder = path.join(temp, 'user', 'quick')
    check(quick !== next && await until(() => readdirSync(quickFolder, { recursive: true }).filter(f => f.endsWith('.mp4')).length === 1), `the next one goes to Incyclist at once: ${quick} -> ${next}`)

    // deleted in Incyclist
    json(list, []); await comeBack()
    await page.getByText('Incyclist hat noch die Schnellvorschau').waitFor({ state: 'detached' })
    await button('In Incyclist installieren').waitFor()
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('en').click())
    await shot('12-english')
})
