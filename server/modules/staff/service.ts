import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { App } from '../../core/app.ts'
import type { Actor } from '../../core/actor.ts'
import { audit, touch } from '../../core/ctx.ts'
import { json, type Row } from '../../core/db.ts'
import { check } from '../../core/errors.ts'
import { newId, newSecret, sha256 } from '../../core/ids.ts'
import { seal, unseal } from '../../core/seal.ts'
import { PASS, membershipsOf, sessionId } from '../../core/sessions.ts'
import { endGrants } from '../agents/grants.ts'
import { BRAND_IDS, type BrandId } from '../../../shared/brands.ts'
import type { Memberships, Role } from '../../../shared/access.ts'

/**
 * One account for all Zero Foods Dashboards. Executive knows the accounts and what each person may do. Marketing sends the browser there
 * and gets a sign-in back that ends 90 days after the password was typed. About once a minute it asks whether the sign-in still counts.
 * Only a clear "no" ends it: while Executive cannot be reached, everybody stays in.
 */

/** An answer about a person counts this long. So whoever is archived is out within a minute. */
const FRESH = 45_000
const MODE_FRESH = 60_000
/** After a failed try, the next requests do not wait for Executive again. */
const PAUSE = 20_000
/** The longest that a sign-in may last, whatever comes in. */
const LONGEST = 91 * 86_400_000
const WATCH = 'staff-watch'
const EXECUTIVE: Actor = { type: 'system', id: 'system', name: 'Executive' }

/** What Executive says about somebody. Only what Marketing needs is read. */
type Person = { id: string; name: string; everything: boolean; owner: boolean; memberships: Memberships; email: string }
type Answer = { status: number; body: Record<string, any> }

const ROLE_OF: Record<string, Role> = { read: 'viewer', write: 'creator', publish: 'approver', manage: 'manager' }

function readPerson(body: Record<string, any>): Person | null {
  const said = body.person
  if (!said || typeof said.id !== 'string' || !said.id || typeof said.name !== 'string' || !said.name) return null
  const memberships: Memberships = {}
  for (const brand of BRAND_IDS) {
    const role = ROLE_OF[String(said.access?.[`marketing-${brand}`] ?? '')]
    if (role) memberships[brand] = { role, profit: said.access[`marketing-${brand}-profit`] === 'read' }
  }
  // An Admin has what is ticked, as Staff do. With every box ticked they get what belongs to all brands together too.
  const whole = BRAND_IDS.every((brand) => memberships[brand]?.role === 'manager' && memberships[brand]?.profit)
  return { id: said.id, name: said.name.slice(0, 60), owner: body.owner === true, everything: said.master === true || (said.admin === true && whole), memberships, email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : '' }
}

export class Staff {
  private app: App
  private pausedUntil = 0
  /** Several requests of one page ask the same question at once. They share one answer. */
  private asking = new Map<string, Promise<unknown>>()
  constructor(app: App) {
    this.app = app
  }

  /* ---- Which sign-in is in use ---- */

  /** Whether personal accounts are switched on in Executive. What it said last is kept, also over a restart. */
  get on(): boolean {
    return !!this.app.config.accountsUrl && this.memory().mode === 'on'
  }

  /** Whether a session counts: one with a pass as long as Executive can be asked about it, one from here until the switch. */
  counts(withPass: boolean): boolean {
    return withPass ? !!this.app.config.accountsUrl : !this.on
  }

  /** Asks Executive about once a minute which sign-in is in use. */
  async look(): Promise<void> {
    if (!this.app.config.accountsUrl) return
    const age = this.app.now() - this.memory().asked
    if (age >= 0 && age < MODE_FRESH) return
    await this.together('mode', async () => {
      const answer = await this.ask({ op: 'status' })
      // An Executive from before the accounts does not know this address. That is an answer too.
      if (answer.status === 404 && !this.on) this.remember('old')
    })
  }

  private memory(): { mode: string; asked: number } {
    return json(this.app.db.get<{ value: string }>("SELECT value FROM settings WHERE brand_id='' AND name='staff'")?.value ?? null, { mode: '', asked: 0 })
  }
  private remember(mode: 'on' | 'old') {
    const now = this.app.now()
    const last = this.memory()
    if (last.mode === mode && last.asked <= now && now - last.asked < 20_000) return
    this.app.db.run(
      "INSERT INTO settings (brand_id, name, value, updated_at) VALUES ('', 'staff', ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
      JSON.stringify({ mode, asked: now }),
      now,
    )
  }

  /** With personal accounts, people and passwords are changed in Executive and nowhere else. */
  mustBeOff() {
    check(!this.on, 'This is changed on the accounts page in Executive now.', 409, {}, 'accounts')
  }
  accountsPage(): string {
    return `${this.app.config.accountsUrl}/accounts/`
  }

  /* ---- Signing in and out ---- */

  /** Where the browser goes to sign in, and what it has to bring back. */
  begin(to: string): { address: string; state: string; note: string } {
    const state = randomBytes(16).toString('hex')
    const verifier = newSecret()
    const query = new URLSearchParams({ app: 'marketing', state, challenge: sha256(verifier) })
    return { address: `${this.app.config.accountsUrl}/accounts/sign-in/?${query}`, state, note: seal(this.app.config.key, JSON.stringify({ verifier, to }), `staff-door:${state}`) }
  }

  /** The browser is back. The code that it brings only works together with the note that it got from here. */
  async finish(state: string, code: string, note: string): Promise<{ user: string; pass: string; until: number; to: string } | 'old' | 'unreachable'> {
    const flow = json<{ verifier: string; to: string } | null>(this.open(note, `staff-door:${state}`) || null, null)
    if (!flow || !code) return 'old'
    const { status, body } = await this.ask({ op: 'exchange', code, verifier: flow.verifier }, true)
    const person = status === 200 ? readPerson(body) : null
    const until = Number(body.until) * 1000
    if (!person || typeof body.pass !== 'string' || !(until > this.app.now()) || until > this.app.now() + LONGEST) return status === 0 ? 'unreachable' : 'old'
    const user = this.apply(person, typeof body.watch === 'string' ? body.watch : '')
    return { user, pass: body.pass, until, to: flow.to }
  }

  /** Ends the sign-in on every dashboard in this browser, and says where the browser goes next. */
  async leave(session: string): Promise<string | null> {
    const row = this.app.db.get<{ pass: string | null }>('SELECT pass FROM sessions WHERE id=?', session)
    if (!row?.pass || !this.app.config.accountsUrl) return null
    const pass = this.open(row.pass, PASS)
    if (pass) await this.ask({ op: 'end', pass }, true)
    return `${this.app.config.accountsUrl}/logout/?app=marketing`
  }

  /* ---- Does it still count? ---- */

  /** Before every request of a person: is the last answer about this sign-in too old? */
  async fresh(req: IncomingMessage): Promise<void> {
    if (!this.app.config.accountsUrl) return
    await this.look()
    const id = sessionId(this.app, req)
    const row = this.app.db.get('SELECT s.id, s.pass, s.checked_at, s.user_id FROM sessions s WHERE s.id=? AND s.expires_at > ?', id, this.app.now())
    if (!row?.pass || !this.stale(row.checked_at)) return
    await this.together(`session ${id}`, async () => {
      const pass = this.open(row.pass, PASS)
      const { status, body } = pass ? await this.ask({ op: 'check', pass }) : { status: 403, body: {} }
      if (status === 403) return this.endSession(id)
      if (status !== 200 || typeof body.active !== 'boolean') return
      if (!body.active) return this.end(row, String(body.reason ?? 'ended'))
      const person = readPerson(body)
      if (person) this.apply(person)
      this.app.db.run('UPDATE sessions SET checked_at=? WHERE id=?', this.app.now(), id)
    })
  }

  /** The same for an app that works for somebody, such as Claude: its person may have left while no browser is open. */
  async freshPerson(userId: string | undefined): Promise<void> {
    if (!this.app.config.accountsUrl || !userId) return
    await this.look()
    const user = this.app.db.get('SELECT id, staff_id, staff_watch, staff_checked_at FROM users WHERE id=?', userId)
    if (!user?.staff_id || !user.staff_watch || !this.stale(user.staff_checked_at)) return
    await this.together(`person ${userId}`, async () => {
      const watch = this.open(user.staff_watch, WATCH)
      const { status, body } = watch ? await this.ask({ op: 'check', watch }) : { status: 403, body: {} }
      if (status === 403) return this.end({ user_id: userId }, 'no-access')
      if (status !== 200 || typeof body.active !== 'boolean') return
      if (!body.active) return this.end({ user_id: userId }, String(body.reason ?? 'archived'))
      const person = readPerson(body)
      if (person) this.apply(person)
    })
  }

  /** Whether an app may still work for this person. Without an account in Executive nobody can say whether the person is still here. */
  vouches(userId: string): boolean {
    return !this.on || !!this.app.db.get('SELECT 1 FROM users WHERE id=? AND staff_id IS NOT NULL', userId)
  }

  private stale(at: number | null): boolean {
    const age = this.app.now() - (at ?? 0)
    return age < 0 || age >= FRESH
  }

  private endSession(id: string) {
    this.app.db.run('DELETE FROM sessions WHERE id=?', id)
  }

  /** A clear "no". An ended sign-in closes this browser, an archived account closes everything that the person had here. */
  private end(row: Row, reason: string) {
    if (reason !== 'archived' && reason !== 'no-access') return row.id && this.endSession(row.id)
    const { app } = this
    const user = app.db.get('SELECT id, name, disabled_at FROM users WHERE id=?', row.user_id)
    if (!user) return
    app.db.tx(() => {
      app.db.run('DELETE FROM sessions WHERE user_id=?', user.id)
      if (reason === 'no-access') this.setAccess(user.id, user.name, false, {})
      else if (!user.disabled_at) {
        app.db.run('UPDATE users SET disabled_at=? WHERE id=?', app.now(), user.id)
        app.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
        endGrants(app, user.id, EXECUTIVE)
        for (const brand of BRAND_IDS) if (membershipsOf(app, user.id)[brand]) this.tell(brand, 'team.removed', user)
      }
    })
  }

  /* ---- The person here that belongs to an account ---- */

  /** Writes down what Executive says about somebody, and returns their id here. */
  private apply(person: Person, watch = ''): string {
    const { app } = this
    return app.db.tx(() => {
      const now = app.now()
      let user = this.find(person)
      if (!user) {
        const id = newId('us')
        const free = person.email && !app.db.get('SELECT 1 FROM users WHERE login=?', person.email)
        app.db.run('INSERT INTO users (id, login, name, created_at) VALUES (?, ?, ?, ?)', id, free ? person.email : `account:${person.id}`, person.name, now)
        user = app.db.get('SELECT * FROM users WHERE id=?', id)!
      }
      app.db.run('UPDATE users SET staff_id=?, name=?, disabled_at=NULL, staff_checked_at=? WHERE id=?', person.id, person.name, now, user.id)
      if (watch) app.db.run('UPDATE users SET staff_watch=? WHERE id=?', seal(app.config.key, watch, WATCH), user.id)
      this.setAccess(user.id, person.name, person.everything, person.memberships)
      return user.id as string
    })
  }

  /** Somebody who worked here before keeps their posts, their history and their apps. */
  private find(person: Person): Row | undefined {
    const { db } = this.app
    const linked = db.get('SELECT * FROM users WHERE staff_id=?', person.id)
    if (linked) return linked
    const byEmail = person.email && db.get('SELECT * FROM users WHERE login=? AND staff_id IS NULL', person.email)
    if (byEmail) return byEmail
    // Executive says who has been the owner all along. Somebody else with the Master tier starts anew.
    if (person.owner) return db.get('SELECT * FROM users WHERE is_owner=1 AND staff_id IS NULL ORDER BY created_at')
    return db.get('SELECT * FROM users WHERE login=? AND name=? COLLATE NOCASE AND staff_id IS NULL', person.id, person.name)
  }

  private setAccess(userId: string, name: string, everything: boolean, wanted: Memberships) {
    const { app } = this
    const before = app.db.get<{ is_owner: number }>('SELECT is_owner FROM users WHERE id=?', userId)!
    if (!!before.is_owner !== everything) {
      app.db.run('UPDATE users SET is_owner=? WHERE id=?', everything ? 1 : 0, userId)
      for (const brand of BRAND_IDS) touch({ db: app.db, brand }, 'team')
    }
    // Every brand is theirs. What is ticked for them stays written down in Executive.
    if (everything) return
    const now = membershipsOf(app, userId)
    for (const brand of BRAND_IDS) {
      const [old, next] = [now[brand], wanted[brand]]
      if (old?.role === next?.role && old?.profit === next?.profit) continue
      if (!next) app.db.run('DELETE FROM memberships WHERE user_id=? AND brand_id=?', userId, brand)
      else
        app.db.run(
          'INSERT INTO memberships (user_id, brand_id, role, profit, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, brand_id) DO UPDATE SET role=excluded.role, profit=excluded.profit',
          userId,
          brand,
          next.role,
          next.profit ? 1 : 0,
          app.now(),
        )
      this.tell(brand, !next ? 'team.removed' : old ? 'team.changed' : 'team.added', { id: userId, name }, next)
    }
  }

  private tell(brand: BrandId, action: string, user: { id?: string; name?: string } | Row, detail?: object) {
    audit({ db: this.app.db, brand, actor: EXECUTIVE, now: this.app.now() }, action, { type: 'user', id: String(user.id), name: String(user.name) }, '', detail)
    touch({ db: this.app.db, brand }, 'team')
  }

  /* ---- Talking to Executive ---- */

  private together(name: string, work: () => Promise<unknown>): Promise<unknown> {
    const running = this.asking.get(name)
    if (running) return running
    const run = work().finally(() => this.asking.delete(name))
    this.asking.set(name, run)
    return run
  }

  private open(sealed: string, purpose: string): string {
    try {
      return unseal(this.app.config.key, sealed, purpose)
    } catch {
      return ''
    }
  }

  /** Status 0 means that there was no usable answer: no connection, an error page, a maintenance page or half an answer. */
  private async ask(fields: Record<string, string>, now = false): Promise<Answer> {
    const none = { status: 0, body: {} }
    if (!now && this.pausedUntil > Date.now()) return none
    let status = 0
    let body: any = null
    try {
      const response = await fetch(`${this.app.config.accountsUrl}/api/staff-login/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...fields, app: 'marketing' }),
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      })
      status = response.status
      const text = await response.text()
      body = text.length < 100_000 ? json(text, null) : null
    } catch {
      status = 0
    }
    if (status === 404) return { status, body: {} }
    if (!body || body.staff !== 1 || ![200, 400, 403].includes(status)) {
      this.pausedUntil = Date.now() + PAUSE
      return none
    }
    this.pausedUntil = 0
    if (status === 200 && (body.mode === 'on' || body.mode === 'old')) this.remember(body.mode)
    return { status, body }
  }
}
