// Blurring faces, from turning it on to the exported video, with an add-on without real models: node test/ui-privacy.mjs [folder for screenshots]
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { data, withApp } from './app.mjs'
import { makeFakeAddon } from './fakeAddon.mjs'

const folder = mkdtempSync(path.join(os.tmpdir(), 'ivs-addon-'))
const setUp = async ({ answer, button, page, tab }) => {
    await answer([data])
    await button('Ordner wählen').click()
    await button('Weiter: Referenzpunkt').click()
    await page.getByText('Automatisch über Stopps und Bewegung abgeglichen').waitFor({ timeout: 90_000 })
    await tab('Videos festlegen')
    await page.locator('.candidate .edit').first().click()
}
const messages = page => page.locator('.messages')

try {
    // without the internet nothing changes
    await withApp(async ({ app, page, shot, check, button, menu, enabled }) => {
        await app.evaluate(({ net }) => { net.fetch = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED') } })
        await page.waitForTimeout(500)
        const offered = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('privacy').visible)
        if (!offered) { console.log('skipped: no add-on for this system'); return }
        check(await enabled('privacy'), 'the menu offers it without a project')
        await menu('privacy')
        await page.getByText('Für Videos, die du mit anderen teilst').waitFor()
        await shot('p1-dialog')
        await button('Laden und aktivieren').click()
        await page.getByText('Keine Verbindung zum Internet').waitFor()
        await shot('p2-offline')
        await button('Später').click()
        check(await page.locator('dialog').count() === 0, 'a failed download is explained and changes nothing')
    })

    await withApp(async tools => {
        const { app, page, out, shot, check, answer, decide, questions, step, button, project, menu, canvas } = tools
        await setUp(tools)
        // short, with one stop
        await step('Start/Ende')
        const end = page.getByLabel('Ende', { exact: true })
        await end.fill('0:02:20')
        await end.press('Enter')
        check(await page.getByRole('tab', { name: 'Privatsphäre' }).count() === 0 && await page.getByRole('tab').count() === 7, 'nothing to see before it is turned on')
        await step('Export')
        check(await page.locator('.privacy-line').count() === 0, 'nor in the export')

        await menu('privacy')
        await button('Laden und aktivieren').click()
        await page.getByRole('tab', { name: 'Privatsphäre', selected: true }).waitFor({ timeout: 20_000 })
        await page.getByText('Dauert auf diesem Computer').waitFor()
        await page.waitForTimeout(400)
        await shot('p3-tab')
        check(await page.locator('button.primary:visible').count() === 1, 'only one orange button')
        await step('Export')
        check(/nicht gesucht/.test(await page.locator('.privacy-line').innerText()), 'the export says that nothing was searched')
        await step('Privatsphäre')

        // stop and go on
        await page.getByRole('button', { name: 'Gesichter suchen' }).click()
        await page.locator('footer .work', { hasText: 'Gesichter werden gesucht' }).waitFor()
        await shot('p4-searching')
        await button('Anhalten').click()
        await page.getByText('Angehalten').waitFor()
        await shot('p5-stopped')
        await button('Weitersuchen').click()
        await messages(page).getByText('Suche fertig').waitFor({ timeout: 180_000 })
        const { privacy } = await project()
        check(privacy.blur && privacy.finds.length > 1 && privacy.searched.length > 0, `${privacy.finds.length} finds are saved, the blur is on`)
        await page.getByText('Alles durchsucht').waitFor()

        // the blur is visible in the player
        const box = await canvas()
        let seen = 0
        for (let i = 0; i < 40 && !seen; i++) { await page.mouse.click(box.x + box.width * (i + 0.5) / 40, box.y + 150); await page.waitForTimeout(60); seen = await page.locator('.blurs i').count() }
        await page.waitForTimeout(500)
        check(seen > 0, 'the player shows the blur')
        await shot('p6-blur')
        await page.getByRole('checkbox', { name: 'Unkenntlich machen' }).uncheck()
        check(await page.locator('.blurs').count() === 0, 'switched off')
        await shot('p7-off')
        await step('Export')
        check(/bleiben sichtbar/.test(await page.locator('.privacy-line').innerText()), 'the export says that faces stay visible')
        await button('Rückgängig').click()
        check((await project()).privacy.blur && (await project()).privacy.finds.length === privacy.finds.length, 'undo brings back the switch, not another search')
        check(/unkenntlich\. Es können welche übersehen sein/.test(await page.locator('.privacy-line').innerText()), 'the export says how many are blurred')
        await shot('p8-export')

        // looking through what was found
        await step('Privatsphäre')
        const finds = page.locator('.find'), saved = async () => (await project()).privacy.finds, count = await finds.count()
        check(count === privacy.finds.length, `the list shows all ${count}`)
        await finds.first().locator('img').waitFor({ timeout: 20_000 })
        await finds.nth(1).locator('.open').click()
        await page.locator('.frame.selected').waitFor()
        await finds.nth(1).locator('.close').click()
        await page.waitForTimeout(500)
        check((await saved())[1].off && await finds.count() === count - 1 && await page.locator('.frame.selected').count() === 0, 'a deleted place is gone from the list and the picture')
        await shot('p14-review')
        await messages(page).getByRole('button', { name: 'Rückgängig' }).last().click()
        check((await saved()).every(f => !f.off) && await finds.count() === count, 'undo brings it back')
        const clock = () => page.locator('.controls output').innerText()
        await page.locator('.screen').click({ position: { x: 5, y: 5 } })
        await page.keyboard.press('Shift+N')
        const previous = await clock()
        await page.keyboard.press('n')
        check(previous !== await clock(), 'N goes to the next one')
        await page.keyboard.press('Delete')
        check((await saved()).filter(f => f.off).length === 1, 'Delete takes it away')
        await button('Rückgängig').click()

        // a missed face: right-click in any tab, draw the box, follow it
        await step('Strecke')
        const picture = await page.locator('.screen').boundingBox()
        await page.mouse.click(picture.x + picture.width * 0.4, picture.y + picture.height * 0.6, { button: 'right' })
        await page.getByRole('menuitem', { name: 'Hier unkenntlich machen' }).click()
        await page.getByText('Neue Stelle').waitFor()
        const drawn = page.locator('.frame.drawn'), before = await drawn.boundingBox()
        await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
        await page.mouse.down()
        await page.mouse.move(before.x + before.width / 2 + 40, before.y + before.height / 2 - 20, { steps: 4 })
        await page.mouse.up()
        const corner = await drawn.locator('.se').boundingBox()
        await page.mouse.move(corner.x + 6, corner.y + 6)
        await page.mouse.down()
        await page.mouse.move(corner.x + 26, corner.y + 30, { steps: 4 })
        await page.mouse.up()
        const after = await drawn.boundingBox()
        check(Math.abs(after.x + after.width / 2 - before.x - before.width / 2 - 40) < 3 && after.width > before.width + 20, 'the box is moved and made larger')
        check(await page.locator('button.primary:visible').count() === 1, 'only one orange button while drawing')
        await shot('p15-box')
        await button('Fertig').click()
        await page.getByText('Von Hand gesetzt').waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1500)
        await shot('p16-by-hand')
        const byHand = async () => (await saved()).find(f => f.kind === 'manual')
        const own = await byHand()
        check(own && own.path.length > 5, `followed for ${own && (own.path.at(-1)[0] - own.path[0][0]).toFixed(1)} s`)
        // one picture: how long it can be followed depends on the noise of the test video
        await page.keyboard.press('Alt+ArrowRight')
        await button('Endet hier').click()
        check((await byHand()).to < own.path.at(-1)[0], 'another end')
        // Escape gives up a box
        await page.locator('.screen').click({ position: { x: 5, y: 5 } })
        await page.keyboard.press('b')
        await drawn.waitFor()
        await page.keyboard.press('Escape')
        check(await drawn.count() === 0, 'Escape cancels the box')
        await finds.filter({ has: page.locator('time .i') }).locator('.close').click()
        check(!await byHand(), 'deleted')
        await messages(page).getByRole('button', { name: 'Rückgängig' }).last().click()
        check(!!await byHand(), 'and back again')

        // the video gets a part that was not searched
        await step('Schnitte')
        await page.locator('.toggle.on').first().click()
        check(await page.locator('.steps-nav .count', { hasText: '!' }).count() === 1, 'a stop that is kept has not been searched yet')
        await step('Privatsphäre')
        await page.getByText('noch nicht durchsucht').waitFor()
        await shot('p9-rest')
        await button('Rest durchsuchen').click()
        await page.getByText('Alles durchsucht').waitFor({ timeout: 60_000 })

        await step('Export')
        await answer([out])
        await decide(0)
        await button('Dieses Video exportieren').click()
        await page.getByText('Fertig! In Incyclist').waitFor({ timeout: 180_000 })
        check(/Gesichter: \d+ Stellen? unkenntlich/.test((await questions())[0]), 'the question before the export says it as well')
        check(/\d Stellen? unkenntlich/.test(await page.locator('.panel .card').last().innerText()), 'and the result')
        check(readdirSync(out, { recursive: true }).some(f => f.endsWith('.mp4')), 'exported')
        await shot('p10-exported')
        await menu('en')
        await page.getByRole('tab', { name: 'Privacy' }).click()
        await shot('p11-english')
        await page.locator('.find .open').nth(1).click()
        await page.waitForTimeout(800)
        await shot('p17-english-review')
        await menu('de')

        // turned off: the blurs of this project stay
        await decide(0)
        await menu('privacy')
        await shot('p12-on')
        await button('Deaktivieren').click()
        await messages(page).getByText('Deaktiviert').waitFor()
        check(/bleiben \d+ Stellen|bleibt 1 Stelle/.test((await questions())[0]) && await page.getByRole('tab', { name: 'Privatsphäre' }).count() === 1, 'turned off, this project still shows its blurs')
        await page.setViewportSize({ width: 1100, height: 700 }).catch(() => {})
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
        await page.waitForTimeout(400)
        await shot('p13-small')
        await step('Privatsphäre')
        await page.waitForTimeout(400)
        await shot('p18-small-review')
    }, { PRIVACY_ADDON: makeFakeAddon(folder, true) })

    // a project that was edited by hand, and a recording that cannot be read at its beginning
    await withApp(async tools => {
        const { app, page, temp, shot, check, answer, button, project, menu, step, expected } = tools
        expected.push('search failed')
        await setUp(tools)
        // nothing is saved before the first change
        await step('Start/Ende')
        const end = page.getByLabel('Ende', { exact: true })
        await end.fill('0:08:20')
        await end.press('Enter')
        await menu('privacy')
        await button('Laden und aktivieren').click()
        await page.getByRole('tab', { name: 'Privatsphäre', selected: true }).waitFor({ timeout: 20_000 })
        const file = path.join(temp, 'edited.ivsproj'), edited = { ...await project(), privacy: { blur: true, find: [], searched: [], unfinished: true } }
        edited.cuts = [...edited.cuts, { id: 'wrong', t0: 'x' }]
        writeFileSync(file, JSON.stringify(edited))
        // nothing is asked, the changes are in the autosave
        await tools.decide(0)
        await answer([file])
        await menu('open')
        await messages(page).getByText('1 Eintrag der Projektdatei ist beschädigt').waitFor({ timeout: 60_000 })
        await shot('p20-damaged')
        await app.evaluate(({ ipcMain }) => {
            const searched = globalThis.searched = []
            ipcMain.removeHandler('searchFaces')
            ipcMain.handle('searchFaces', (_, part) => {
                const key = `${part.file.split(/[\\/]/).at(-1)} ${part.from}`
                searched.push(key)
                if (searched[0] === key) throw new Error('damaged')
                return [{ path: [[part.from + 1, 0.5, 0.5, 0.1], [part.from + 2, 0.5, 0.5, 0.1]] }]
            })
        })
        await tools.tab('Videos festlegen')
        await page.locator('.candidate .edit').first().click()
        await page.getByRole('tab', { name: 'Privatsphäre' }).click()
        await button('Weitersuchen').click()
        await page.getByText('lassen sich nicht durchsuchen').waitFor({ timeout: 20_000 })
        await shot('p21-unreadable')
        const calls = () => app.evaluate(() => globalThis.searched), first = await calls(), { privacy } = await project()
        check(first.length > 1 && privacy.finds.length === first.length - 1 && privacy.searched.length > 0, `the search goes on behind a part that cannot be read, ${privacy.finds.length} finds are saved (${first.join(', ')})`)
        await button('Rest durchsuchen').click()
        await page.waitForTimeout(1000)
        check((await calls()).slice(first.length).join() === first[0], 'searching again only tries the part that is missing')
    }, { PRIVACY_ADDON: makeFakeAddon(path.join(folder, 'edited')) })
}
finally { rmSync(folder, { recursive: true, force: true }) }
