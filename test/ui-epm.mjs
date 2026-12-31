// Drives the built app with a route in the format EPM/EPP that has no positions: node test/ui-epm.mjs [folder for screenshots]
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { withApp } from './app.mjs'

const HEIGHTS = Array.from({ length: 30 }, (_, i) => 100 + 20 * Math.sin(i / 5)), SECONDS = 60
const epp = () => {
    const data = Buffer.alloc(388 + HEIGHTS.length * 12)
    data.write('EW2_EUP ', 0, 'latin1'); data.writeUInt32LE(7, 8); data.writeUInt32LE(20, 360)
    HEIGHTS.forEach((h, i) => { data.writeUInt32LE(20, 388 + i * 12); data.writeFloatLE(h, 392 + i * 12) })
    return data
}
const epm = video => `<?xml version="1.0" encoding="utf-8"?><roadmovie><name>DE_Old Film</name><id>abc123</id><video-file-path>${video}</video-file-path><framerate>25</framerate><start-frame>0</start-frame><end-frame>1500</end-frame>
<mappings><mapping frame="0" dpf="0.3" /><mapping frame="750" dpf="0.4" /></mappings><segments><segment name="Climb" start="60" end="180" /></segments><informations><information distance="120" text="Castle" /></informations></roadmovie>`

await withApp(async ({ app, page, temp, out, shot, check, canvas, answer, decide, questions, step, button, project, menu }) => {
    for (const name of ['old.avi', 'new.mp4']) execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=640x256:r=25:d=${SECONDS}`, ...name.endsWith('avi') ? ['-c:v', 'mpeg4'] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'], path.join(temp, name)])
    const film = path.join(temp, 'Film.epm'), ready = path.join(temp, 'Ready.epm')
    writeFileSync(film, epm('old.avi')); writeFileSync(ready, epm('new.mp4'))
    for (const f of ['Film.epp', 'Ready.epp']) writeFileSync(path.join(temp, f), epp())
    const stamp = file => { const { mtimeMs, size } = statSync(path.join(temp, file)); return `${mtimeMs} ${size}` }
    const avi = stamp('old.avi'), mp4 = stamp('new.mp4')

    await answer([film])
    await button('Route öffnen').click()
    await page.getByRole('tab').nth(2).waitFor({ timeout: 20_000 })
    check(JSON.stringify(await page.getByRole('tab').allInnerTexts()) === '["Texte","Angaben","Export"]', 'only what can be changed')
    check(await page.locator('.map').count() === 0 && await page.locator('nav button').count() === 2 && await button('Alle Videos').count() === 0, 'no map and nothing to choose')
    await page.locator('.card.text').getByText('Castle').waitFor()
    await page.waitForFunction(() => { const v = document.querySelector('video'); return v.readyState >= 2 && v.videoWidth > 0 }, undefined, { timeout: 30_000 })
    await shot('e1-texts')

    const box = await canvas()
    await page.mouse.click(box.x + box.width * 0.75, box.y + 150, { button: 'right' })
    check(JSON.stringify(await page.getByRole('menuitem').allInnerTexts()) === '["Infotext hier einfügen …","Bild an dieser Stelle zeigen"]', 'the menu has no cuts')
    await page.getByRole('menuitem', { name: 'Infotext hier' }).click()
    await page.locator('.card.text.selected textarea[lang=en]').fill('Bridge')
    await page.mouse.move(box.x + box.width * 0.3, box.y + 150); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.5, box.y + 150, { steps: 4 }); await page.mouse.up()
    check(await button('Herausschneiden').count() === 0, 'no range can be selected')

    await step('Angaben')
    await page.getByLabel('Titel').fill('Alter Film')
    await page.getByLabel('Rechteinhaber').fill('Test Rider')
    check(await page.getByText('Segmente').count() === 0, 'no segments')
    await page.locator('img.preview').waitFor()
    await shot('e2-details')

    await step('Export')
    await page.waitForTimeout(500)
    await shot('e3-export')
    await answer([out]); await decide(0)
    await button('Dieses Video exportieren').click()
    await page.getByText('Fertig!').waitFor({ timeout: 60_000 })
    await page.getByText('Fertig!').scrollIntoViewIfNeeded()
    await shot('e4-exported')
    const files = readdirSync(out).sort()
    check(JSON.stringify(files) === '["DE_Alter_Film.mp4","DE_Alter_Film.xml","DE_Alter_Film_preview.jpg"]', `files: ${files.join(', ')}`)
    const xml = readFileSync(path.join(out, 'DE_Alter_Film.xml'), 'utf8')
    check(['<kwt>', '<id>abc123</id>', '<mapping frame="750" dpf="0.4" />', '<altitude distance="20"', '<segment name="Climb" start="60" end="180"', '<information distance="120" en="Castle"', 'en="Bridge"', '<copyright-holder>Test Rider<'].every(s => xml.includes(s)), 'speed, elevation, segment and texts are in the XML')
    check(stamp('old.avi') === avi, 'the AVI is the same')

    await page.locator('nav').getByRole('button', { name: 'Einlesen' }).click()
    await shot('e5-loaded')
    check(await page.getByText('Diese Route hat keine Positionen').count() === 1, 'says why there is no map')
    await page.waitForTimeout(1700)
    await page.reload()
    await button('Fortsetzen').click()
    await page.locator('nav').getByRole('button', { name: 'Bearbeiten' }).click()
    check(await page.getByRole('tab').count() === 3 && (await project()).imported.program.mappings.length === 2, 'the project can be opened again')

    // an MP4 stays where it is
    await answer([ready])
    await menu('import')
    await page.getByRole('button', { name: 'Als Incyclist-Route speichern' }).or(page.getByRole('tab', { name: 'Texte' })).first().waitFor()
    await page.waitForFunction(() => document.querySelector('.head h2')?.textContent === 'Old Film')
    await menu('en')
    await step('Export')
    await page.getByRole('button', { name: 'Save as Incyclist route' }).waitFor()
    await shot('e6-mp4')
    await decide(0)
    await button('Save as Incyclist route').click()
    await page.getByText('Done!').waitFor()
    check(!(await questions()).length && ['DE_Old_Film.xml', 'DE_Old_Film_preview.jpg'].every(f => existsSync(path.join(temp, f))) && stamp('new.mp4') === mp4 && !existsSync(path.join(temp, 'DE_Old_Film.mp4')), 'the route is saved next to the MP4, nothing is encoded or replaced')
    await step('Details')
    await page.getByLabel('Title').fill('Another')
    await step('Export')
    await button('Update the exported route').click()
    await page.getByText('Done!').waitFor()
    check(existsSync(path.join(temp, 'DE_Another.xml')) && !existsSync(path.join(temp, 'DE_Old_Film.xml')) && stamp('new.mp4') === mp4, 'a new title does not rename the original video')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 700))
    await page.locator('nav').getByRole('button', { name: 'Load' }).click()
    await shot('e7-small')
})
