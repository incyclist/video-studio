// Drives the built app: matching the ride to the road, with prepared road data instead of the server. TESTDATA=<folder> node test/ui-roads.mjs [folder for screenshots]
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { simulate } from '../scripts/ride-model.mjs'
import { data, withApp } from './app.mjs'
import { BESIDE, encodeTile, PATH, testRoads } from './road-tiles.mjs'

await withApp(async ({ app, page, temp, shot, check, canvas, answer, tab, step, button, project, select }) => {
    // the app only asks the server for what is not there
    const lines = testRoads(), roads = path.join(temp, 'user', 'roads'), n = 2 ** 14
    mkdirSync(roads, { recursive: true })
    for (let x = 8588; x <= 8596; x++) for (let y = 5484; y <= 5500; y++) writeFileSync(path.join(roads, `14-${x}-${y}.mvt`), encodeTile(lines, x, y))
    const [lat, lng] = lines[0].line[0]
    const files = readdirSync(roads), tile = `14-${Math.floor((lng + 180) / 360 * n)}-${Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n)}.mvt`
    check(files.includes(tile), `road data is prepared (${tile})`)

    await answer([data])
    await button('Ordner wählen').click()
    await page.getByText('GH010043.MP4').first().waitFor()
    await tab('Videos festlegen')
    await page.locator('.candidate').nth(1).waitFor({ timeout: 90_000 })
    await page.locator('.candidate').nth(1).getByRole('button', { name: 'Bearbeiten' }).click()
    await step('Strecke')
    const messages = page.locator('.messages'), match = async () => (await project()).corrections.find(c => c.kind === 'road')
    const clean = async () => { while (await messages.locator('.close').count()) await messages.locator('.close').first().click() }

    await button('Ganzes Video an Straße anpassen').click()
    await messages.getByText('An Straße angepasst.').waitFor()
    await shot('r1-matched')
    const first = await match()
    check(first.parts.length === 1 && !first.choices.length, 'the video is on the road')
    check(await page.locator('.panel .item', { hasText: 'An Straße angepasst' }).count() === 1, 'it is in the list of corrections')
    await clean()
    await step('Aufgaben')
    check(await page.getByText('Geschwindigkeitssprung').count() === 0, 'no jumps in speed because of it')
    await step('Strecke')

    // the user has been on the cycle path: right-click there
    const ride = simulate(), middle = (PATH.from + PATH.to) / 2
    let t = ride.clips[1].t0
    while (ride.at(t).s < middle) t++
    const at = ride.at(t), chart = await canvas(), { t0, t1 } = (await project()).candidates[1]
    await page.mouse.click(chart.x + chart.width * (t - t0) / (t1 - t0), chart.y + 150)
    await page.locator('.leaflet-control-zoom-in').click(); await page.waitForTimeout(400)
    await page.locator('.leaflet-control-zoom-in').click(); await page.waitForTimeout(400)
    await page.locator('.leaflet-control-zoom-in').click(); await page.waitForTimeout(600)
    // the map follows the bike as soon as it is moved
    await page.locator('.controls').getByRole('button', { name: '1 s' }).last().click(); await page.waitForTimeout(500)
    const bike = await page.locator('.bike').boundingBox(), zoom = await page.evaluate(() => Number(document.querySelector('.leaflet-tile')?.src.match(/\/(\d+)\/\d+\/\d+\.png/)?.[1] ?? 0))
    const metre = 256 * 2 ** (zoom || 16) / (40_075_017 * Math.cos(at.lat * Math.PI / 180))
    const beside = { x: bike.x + 9, y: bike.y + 9 - BESIDE * metre }
    await page.mouse.click(beside.x, beside.y, { button: 'right' })
    await shot('r2-menu')
    await page.getByRole('menuitem', { name: 'Strecke über diese Straße führen' }).click()
    await page.locator('.panel .item', { hasText: 'Andere Straße gewählt' }).waitFor()
    await shot('r3-other-road')
    const second = await match()
    check(second.choices.length === 1 && JSON.stringify(second.parts) !== JSON.stringify(first.parts), 'the track follows the road that was clicked')
    await page.locator('.panel .item', { hasText: 'Andere Straße gewählt' }).locator('.close').click()
    await page.locator('.panel .item', { hasText: 'Andere Straße gewählt' }).waitFor({ state: 'detached' })
    check(JSON.stringify((await match()).parts) === JSON.stringify(first.parts), 'and goes back without that choice')
    await page.mouse.click(bike.x + 9, bike.y - 60 * metre, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Strecke über diese Straße führen' }).click()
    await messages.getByText('Hier ist keine Straße').waitFor()
    check((await match()).choices.length === 0, 'a click beside the road changes nothing')
    await clean()

    // an uncertain place, as it is found with a worse recording
    const line = lines[1].line, unsure = { t0: t - 40, t1: t + 40, t, other: [at.lat + BESIDE / 111195, at.lng], away: BESIDE, line }
    const file = path.join(temp, 'unsure.ivsproj'), saved = await project()
    writeFileSync(file, JSON.stringify({ ...saved, corrections: saved.corrections.map(c => c.kind === 'road' ? { ...c, uncertain: [unsure] } : c) }))
    await answer([file])
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }) })
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('open').click())
    await page.waitForTimeout(3000)
    await tab('Videos festlegen')
    await page.locator('.candidate').nth(1).getByRole('button', { name: 'Bearbeiten' }).click()
    await step('Aufgaben')
    const task = page.locator('.task', { hasText: 'Straße unsicher' })
    await task.locator('.link').click()
    await page.waitForTimeout(700)
    await shot('r4-task')
    check(await task.getByText(`andere ${BESIDE} m daneben`).count() === 1, 'an uncertain place is a task')
    await task.locator('select').selectOption({ label: 'Andere Straße nehmen' })
    await page.locator('.task.solved', { hasText: 'Straße unsicher' }).waitFor()
    check((await match()).choices.length === 1, 'the other road is taken')
    await page.locator('.task.solved', { hasText: 'Straße unsicher' }).getByRole('button', { name: 'Wieder öffnen' }).click()
    await page.waitForTimeout(800)
    check((await match()).choices.length === 0, 'and given back')

    // the GPS again, for a part of the video
    await step('Strecke')
    check(await button('GPS behalten').isDisabled(), 'keeping the GPS needs a range')
    await select(0.3, 0.4)
    await button('GPS behalten').click()
    check((await project()).corrections.some(c => c.kind === 'gps'), 'the GPS is kept in the range')
    await shot('r5-gps')

    // no internet
    rmSync(roads, { recursive: true })
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://vector.openstreetmap.org/*'] }, (_, done) => done({ cancel: true })))
    const before = JSON.stringify((await project()).corrections)
    await button('Bereich an Straße anpassen').or(button('Ganzes Video an Straße anpassen')).first().click()
    await messages.getByText('Straßen konnten nicht geladen werden').waitFor()
    check(JSON.stringify((await project()).corrections) === before, 'offline: a message, and nothing is changed')
    await shot('r6-offline')
    await clean()
})
