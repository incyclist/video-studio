// The notice about usage data, the switch, and what really is sent: node test/ui-usage.mjs [folder for screenshots]
import { createServer } from 'node:http'
import { data, withApp } from './app.mjs'

const received = [], server = createServer((req, res) => {
    let body = ''
    req.on('data', d => { body += d }).on('end', () => { const { events } = JSON.parse(body); received.push(...events.map(e => ({ url: req.url, id: req.headers['x-uuid'], ...e.event }))); res.setHeader('content-type', 'application/json').end(JSON.stringify({ count: events.length })) })
})
await new Promise(r => server.listen(0, '127.0.0.1', r))

await withApp(async ({ page, shot, check, answer, menu, button }) => {
    const until = async (what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (what()) return true; await page.waitForTimeout(100) } return false }
    const dialog = page.locator('dialog'), send = dialog.getByRole('checkbox')
    await dialog.getByText('Nie gesendet werden').waitFor()
    await shot('1-notice')
    await page.waitForTimeout(11_000)
    check(!received.length, 'nothing is sent before the notice was closed')
    check(await send.isChecked(), 'on by default')
    await page.setViewportSize({ width: 1100, height: 700 })
    await shot('2-small')
    await dialog.getByRole('button', { name: 'OK' }).click()
    check(await until(() => received.some(e => e.message === 'app start')), 'sent after the notice')

    await answer([data])
    await button('Ordner wählen').click()
    await button('Weiter: Referenzpunkt').click()
    check(await until(() => received.some(e => e.message === 'recordings added')), 'recordings are reported')
    await page.evaluate(() => window.studio.openRoute('/home/secret/secret ride.xml').catch(() => {}))
    check(await until(() => received.some(e => e.message === 'error' && e.origin === 'openRoute')), 'errors are reported')
    check(received.every(e => e.productId === 'video-studio' && e.url === '/api/v1/log' && e.uuid === e.id), 'every event has the id of the product')
    const text = JSON.stringify(received)
    check(!/secret|testdata|\.mp4|\.gpx|\/home|\/tmp/i.test(text), `no names and no paths: ${text.slice(0, 1500)}`)

    await menu('usage'); await send.uncheck(); await menu('en')
    await shot('3-english')
    await dialog.getByRole('button', { name: 'OK' }).click()
    await page.waitForTimeout(500)
    const before = received.length
    await page.evaluate(() => window.studio.openRoute('/home/secret/other.xml').catch(() => {}))
    await page.waitForTimeout(11_000)
    check(received.length === before, 'nothing is sent after it was turned off')
}, {}, `http://127.0.0.1:${server.address().port}`)
server.close()
