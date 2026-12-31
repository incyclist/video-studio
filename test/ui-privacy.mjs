// Blurring faces, from turning it on to the exported video, with an add-on without real models: node test/ui-privacy.mjs [folder for screenshots]
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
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
        await page.getByLabel('Unkenntlich machen').uncheck()
        check(await page.locator('.blurs').count() === 0, 'switched off')
        await shot('p7-off')
        await step('Export')
        check(/bleiben sichtbar/.test(await page.locator('.privacy-line').innerText()), 'the export says that faces stay visible')
        await button('Rückgängig').click()
        check((await project()).privacy.blur && (await project()).privacy.finds.length === privacy.finds.length, 'undo brings back the switch, not another search')
        check(/unkenntlich\. Es können welche übersehen sein/.test(await page.locator('.privacy-line').innerText()), 'the export says how many are blurred')
        await shot('p8-export')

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
        check(/\d+ Stellen? unkenntlich/.test(await page.locator('.panel .card').last().innerText()), 'and the result')
        check(readdirSync(out, { recursive: true }).some(f => f.endsWith('.mp4')), 'exported')
        await shot('p10-exported')
        await menu('en')
        await page.getByRole('tab', { name: 'Privacy' }).click()
        await shot('p11-english')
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
    }, { PRIVACY_ADDON: makeFakeAddon(folder, true) })
}
finally { rmSync(folder, { recursive: true, force: true }) }
