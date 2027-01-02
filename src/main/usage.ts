import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { cleanEvent, DEFAULT_SERVER, errorFields, type EventFields, logServer, PRODUCT_ID, type StudioEvent, type UsageState } from '../core/usage'

const INTERVAL = 10_000
const MAX_WAIT = 10 * 60_000
const MAX_EVENTS = 5000
const BATCH = 500

/** `server`: can be added by hand, see README */
interface Settings { id: string, enabled: boolean, noticed: boolean, server?: string }
/** What a crash must not take away. `running` is only there until the app is closed */
interface Saved { running?: { session: string, version?: string }, events: object[] }
interface Options {
    folder: string
    packaged: boolean
    /** of this start, counts more than that of the settings */
    server?: string
    /** part of every event */
    fields: EventFields
    post: (url: string, init: { method: string, headers: Record<string, string>, body: string, signal: AbortSignal }) => Promise<Pick<Response, 'ok' | 'status' | 'headers'>>
}

const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }

/** Collects events and sends them. Nothing leaves the computer before the user has seen the notice, or after they have turned it off */
export class Usage {
    private settings: Settings
    private readonly server: string | undefined
    private queue: object[] = []
    /** what is in the file */
    private saved: object[] = []
    private readonly crashed: Saved['running']
    private readonly session = randomUUID()
    private readonly started = Date.now()
    private timer: NodeJS.Timeout | undefined
    private sending = false
    private failures = 0
    private waitUntil = 0
    private readonly known = new Set<string>()
    private readonly file = (name: string) => path.join(this.options.folder, name)

    constructor(private readonly options: Options) {
        const saved = readJson(this.file('usage.json')) as Partial<Settings> | undefined
        this.settings = { id: typeof saved?.id === 'string' && saved.id ? saved.id : randomUUID(), enabled: saved?.enabled !== false, noticed: saved?.noticed === true, ...saved?.server === undefined ? {} : { server: String(saved.server) } }
        this.server = logServer(options.server ?? this.settings.server, options.packaged)
        if (!this.settings.enabled) this.forget()
        if (!this.active) return
        const left = readJson(this.file('usage-events.json')) as Partial<Saved> | undefined
        if (Array.isArray(left?.events)) this.queue = left.events
        this.crashed = left?.running
    }

    private get active() { return !!this.server && this.settings.enabled }
    private forget() { try { rmSync(this.file('usage-events.json'), { force: true }) } catch { /* next time */ } }
    private write(name: string, data: unknown) {
        try { mkdirSync(this.options.folder, { recursive: true }); writeFileSync(this.file(name), JSON.stringify(data)) }
        catch (err) { console.warn(`${name} not written:`, err) }
    }

    /** the file always has what has not been sent yet */
    private save() {
        if (!this.active) return
        this.saved = [...this.queue]
        const data: Saved = { ...this.timer ? { running: { session: this.session, version: this.options.fields.version } } : {}, events: this.queue }
        if (this.timer || this.queue.length) this.write('usage-events.json', data)
        else this.forget()
    }
    private readonly isSaved = () => this.saved.length === this.queue.length && this.saved.at(-1) === this.queue.at(-1)

    state = (): UsageState => ({ available: !!this.server, enabled: this.settings.enabled, noticed: this.settings.noticed, ...this.server && this.server !== DEFAULT_SERVER ? { server: this.server } : {} })

    /** the user has seen what is sent, and has decided */
    choose = (enabled: boolean): UsageState => {
        this.settings = { ...this.settings, enabled, noticed: true }
        this.write('usage.json', this.settings)
        if (enabled) { this.save(); void this.send() }
        else { this.queue = []; this.forget() }
        return this.state()
    }

    start() {
        this.timer = setInterval(() => void this.send().then(() => { if (!this.isSaved()) this.save() }), INTERVAL)
        // also if it was killed, or the computer was switched off
        if (this.crashed) this.log({ message: 'app crashed', previousSession: this.crashed.session, version: this.crashed.version })
        this.log({ message: 'app start' })
        this.save()
    }

    /** What is left is sent after the next start: closing the app must not wait for a server */
    stop() {
        if (!this.timer) return
        clearInterval(this.timer)
        this.timer = undefined
        this.log({ message: 'app stop', duration: Date.now() - this.started })
        this.save()
    }

    log = (event: StudioEvent) => {
        if (!this.active) return
        const clean = cleanEvent({ ...this.options.fields, ...event })
        if (!clean) return
        this.queue.push({ context: 'VideoStudio', event: { ts: new Date().toISOString(), productId: PRODUCT_ID, uuid: this.settings.id, session: this.session, ...clean } })
        if (this.queue.length > MAX_EVENTS) this.queue.splice(0, this.queue.length - MAX_EVENTS)
    }

    /** the same error only once, for example for each picture of a damaged video */
    error = (err: unknown, origin: string) => {
        const fields = errorFields(err), key = `${origin} ${fields.error}`
        if (this.known.has(key)) return
        this.known.add(key)
        this.log({ message: 'error', origin, ...fields })
        // it may be the last thing that happens
        this.save()
    }

    async send() {
        if (!this.active || !this.settings.noticed || this.sending || !this.queue.length || Date.now() < this.waitUntil) return
        this.sending = true
        const events = this.queue.slice(0, BATCH), remove = () => { const sent = new Set(events); this.queue = this.queue.filter(e => !sent.has(e)) }
        try {
            const res = await this.options.post(`${this.server}/api/v1/log`, {
                method: 'POST', headers: { 'content-type': 'application/json', 'x-uuid': this.settings.id }, body: JSON.stringify({ events }), signal: AbortSignal.timeout(30_000)
            })
            // 4xx: they would be refused again
            if (res.ok || res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) { remove(); this.failures = 0 }
            else this.wait(Number(res.headers.get('retry-after')) * 1000)
        }
        // offline
        catch { this.wait() }
        finally { this.sending = false }
    }
    private wait(asked = 0) { this.waitUntil = Date.now() + Math.min(MAX_WAIT, asked > 0 ? asked : INTERVAL * 2 ** this.failures++) }
}
