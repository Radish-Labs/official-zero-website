import type { App } from '../../core/app.ts'
import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { can, requirePerson, type Actor } from '../../core/actor.ts'
import { Problem, check, fail, missing } from '../../core/errors.ts'
import { newId, newSecret, sha256, sameText } from '../../core/ids.ts'
import { clearLimit, limit } from '../../core/limits.ts'
import { checkPassword, hashPassword, verifyPassword } from '../../core/passwords.ts'
import { membershipsOf, type KnownBrowser } from '../../core/sessions.ts'
import { endGrants, rightsOf } from '../agents/grants.ts'
import { BRANDS, BRAND_IDS, isBrand } from '../../../shared/brands.ts'
import { ROLES, allows, type Memberships, type Role } from '../../../shared/access.ts'
import { DAY, HOUR, MINUTE } from '../../../shared/time.ts'
import type { Invitation } from '../../../shared/types.ts'

type User = { id: string; login: string; name: string; password: string | null; is_owner: number; lang: string; created_at: number; seen_at: number | null; disabled_at: number | null }

const readLogin = (value: unknown): string => {
  const login = typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : ''
  check(
    /^[a-z0-9][a-z0-9._-]{1,40}$/.test(login) || (login.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)),
    'Use an email address, or a username with letters, numbers, dots or dashes.',
  )
  return login
}
const readName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : ''
  check(name.length >= 2 && name.length <= 60, 'Enter a name.')
  return name
}

/**
 * The code in the settings of the host shows that somebody runs this host. Each code works once, so one that was left there cannot open
 * the dashboard a second time.
 */
function checkCode(app: App, code: unknown) {
  const { setupCode } = app.config
  check(setupCode.length >= 12, 'Setup is closed. Add SETUP_CODE to the settings of the host, with at least 12 characters.', 403)
  check(typeof code === 'string' && sameText(code.trim(), setupCode), 'That setup code is not right.', 403)
  const used = app.db.get<{ value: string }>("SELECT value FROM settings WHERE brand_id='' AND name='setup-code'")?.value
  check(used !== sha256(setupCode), 'This setup code was used before. Put a new one into the settings of the host.', 403)
}
const spendCode = (app: App) =>
  app.db.run(
    "INSERT INTO settings (brand_id, name, value, updated_at) VALUES ('', 'setup-code', ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
    sha256(app.config.setupCode),
    app.now(),
  )

/** Open until the first owner exists, and only with the code from the host's settings. */
export const needsSetup = (app: App) => !app.db.get('SELECT 1 FROM users WHERE is_owner=1 AND password IS NOT NULL')

export async function setUp(app: App, ip: string, input: { code?: unknown; login?: unknown; name?: unknown; password?: unknown }): Promise<string> {
  limit(app.db, app.now(), 'setup', ip, 10, 15 * MINUTE)
  check(needsSetup(app), 'This dashboard already has an owner. Sign in instead.', 409)
  checkCode(app, input.code)
  const login = readLogin(input.login)
  const name = readName(input.name)
  checkPassword(input.password, login)
  const password = await hashPassword(input.password)
  const id = newId('us')
  app.db.tx(() => {
    check(needsSetup(app), 'This dashboard already has an owner. Sign in instead.', 409)
    spendCode(app)
    app.db.run('INSERT INTO users (id, login, name, password, is_owner, created_at) VALUES (?, ?, ?, ?, 1, ?)', id, login, name, password, app.now())
    audit({ db: app.db, actor: SETUP, now: app.now() }, 'owner.created', { type: 'user', id, name })
  })
  return id
}
const SETUP: Actor = { type: 'system', id: 'system', name: 'Setup' }

/** The way back for an owner who forgot the password. Nobody in the dashboard can open that account, but whoever runs the host can. */
export async function recover(app: App, ip: string, input: { code?: unknown; password?: unknown }): Promise<{ id: string; login: string }> {
  limit(app.db, app.now(), 'setup', ip, 10, 15 * MINUTE)
  checkCode(app, input.code)
  const owner = app.db.get<User>('SELECT * FROM users WHERE is_owner=1 AND password IS NOT NULL ORDER BY created_at')
  if (!owner) return fail(409, 'This dashboard has no owner yet. Load the page again to set it up.')
  checkPassword(input.password, owner.login)
  const password = await hashPassword(input.password)
  app.db.tx(() => {
    checkCode(app, input.code)
    spendCode(app)
    newPassword(app, owner.id, password, SETUP)
    audit({ db: app.db, actor: SETUP, now: app.now() }, 'owner.recovered', { type: 'user', id: owner.id, name: owner.name })
  })
  return { id: owner.id, login: owner.login }
}

/** A password that came through a link or through the host. Whoever was inside is out: every device, every app and every other link. */
function newPassword(app: App, userId: string, password: string, actor: Actor) {
  app.db.run('UPDATE users SET password=? WHERE id=?', password, userId)
  app.db.run('DELETE FROM sessions WHERE user_id=?', userId)
  app.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', userId)
  endGrants(app, userId, actor, 'new password')
}

/**
 * Wrong passwords count for the address that they come from, so nobody can use them up for somebody else. All addresses together have a
 * limit as well, and a browser on which this person has signed in before is outside of both: it has a count of its own.
 */
export async function signIn(app: App, ip: string, input: { login?: unknown; password?: unknown }, browser: KnownBrowser | null = null): Promise<string> {
  const login = typeof input.login === 'string' ? input.login.normalize('NFKC').trim().toLowerCase().slice(0, 200) : ''
  const password = typeof input.password === 'string' ? input.password.slice(0, 300) : ''
  check(login && password, 'Enter your username and password.')
  const now = app.now()
  const user = app.db.get<User>('SELECT * FROM users WHERE login=?', login)
  const known = !!user && !!browser?.users.includes(user.id)
  const [count, key] = known ? ['signin-browser', browser!.id] : ['signin', `${ip} ${login}`]
  limit(app.db, now, count, key, 10, 15 * MINUTE)
  if (!known) {
    limit(app.db, now, 'signin-ip', ip, 60, 15 * MINUTE)
    limit(app.db, now, 'signin-name', login, 300, HOUR)
  }
  const ok = await verifyPassword(password, user?.password)
  if (!ok || !user || user.disabled_at) throw new Problem(401, 'That username or password is not right.', {}, 'wrong')
  clearLimit(app.db, count, key)
  return user.id
}

/** What the page needs to draw itself for this person. */
export function profile(app: App, actor: Actor) {
  requirePerson(actor)
  const user = app.db.get<User>('SELECT * FROM users WHERE id=?', actor.id)!
  const memberships: Memberships = actor.owner ? (Object.fromEntries(BRAND_IDS.map((id) => [id, { role: 'manager', profit: true }])) as Memberships) : actor.memberships
  return {
    id: user.id,
    name: user.name,
    login: user.login,
    lang: user.lang,
    owner: actor.owner,
    brands: BRAND_IDS.filter((id) => memberships[id]).map((id) => ({ id, name: BRANDS[id].name, ...memberships[id]! })),
  }
}

export async function changeProfile(app: App, actor: Actor, input: { name?: unknown; login?: unknown; lang?: unknown; password?: unknown; current?: unknown }) {
  requirePerson(actor)
  const user = app.db.get<User>('SELECT * FROM users WHERE id=?', actor.id)!
  const sensitive = input.login !== undefined || input.password !== undefined
  // The language is the only thing that still belongs to this dashboard then.
  if (sensitive || input.name !== undefined) app.staff.mustBeOff()
  if (sensitive) {
    // This person is inside already, so what strangers try at the door does not count here.
    limit(app.db, app.now(), 'password', user.id, 10, 15 * MINUTE)
    check(await verifyPassword(typeof input.current === 'string' ? input.current : '', user.password), 'Your current password is not right.', 403)
    clearLimit(app.db, 'password', user.id)
  }
  const login = input.login === undefined ? user.login : readLogin(input.login)
  const name = input.name === undefined ? user.name : readName(input.name)
  const lang = input.lang === undefined ? user.lang : input.lang === 'id' || input.lang === 'en' ? input.lang : ''
  let password = user.password
  if (input.password !== undefined) {
    checkPassword(input.password, login)
    password = await hashPassword(input.password)
  }
  app.db.tx(() => {
    check(!app.db.get('SELECT 1 FROM users WHERE login=? AND id<>?', login, user.id), 'That username is taken.', 409)
    app.db.run('UPDATE users SET login=?, name=?, lang=?, password=? WHERE id=?', login, name, lang, password, user.id)
    // A new password signs out every other device. Connected apps go on, and the page asks about them.
    if (input.password !== undefined) {
      app.db.run('DELETE FROM sessions WHERE user_id=? AND id<>?', user.id, actor.sessionId)
      app.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
    }
    if (sensitive) audit({ db: app.db, actor, now: app.now() }, input.password !== undefined ? 'user.password' : 'user.login', { type: 'user', id: user.id, name })
  })
  return profile(app, { ...actor, name })
}

export const devices = (app: App, actor: Actor) => {
  requirePerson(actor)
  return app.db
    .all('SELECT id, device, created_at, seen_at FROM sessions WHERE user_id=? AND expires_at > ? ORDER BY seen_at DESC', actor.id, app.now())
    .map((s) => ({ ref: sha256('ref:' + s.id).slice(0, 20), device: s.device, since: s.created_at, seen: s.seen_at, here: s.id === actor.sessionId }))
}

export function signOutDevice(app: App, actor: Actor, ref: string) {
  requirePerson(actor)
  // Executive would let that device straight back in. The accounts page ends a sign-in everywhere.
  app.staff.mustBeOff()
  for (const s of app.db.all<{ id: string }>('SELECT id FROM sessions WHERE user_id=?', actor.id)) {
    if (ref === 'others' ? s.id !== actor.sessionId : sha256('ref:' + s.id).slice(0, 20) === ref) app.db.run('DELETE FROM sessions WHERE id=?', s.id)
  }
}

/* ---- The team of one brand ---- */

export function team(ctx: Ctx) {
  guard(ctx, 'view')
  const invited = new Map(ctx.db.all<Link>("SELECT * FROM invites WHERE used_at IS NULL AND kind='join' ORDER BY expires_at").filter((row) => stillGood(ctx.app, row)).map((row) => [row.user_id, row.expires_at]))
  // The usernames are for the people who run the team. Everybody else sees who is here.
  const manager = can(ctx.actor, ctx.brand, 'manage')
  // With personal accounts, somebody without one cannot come in any more, so they are not in the team either.
  const inside = ctx.app.staff.on ? 'AND u.staff_id IS NOT NULL' : ''
  const rows = ctx.db.all(
    `SELECT u.id, u.name, u.login, u.is_owner, (u.password IS NOT NULL OR u.staff_id IS NOT NULL) AS joined, u.seen_at, m.role, m.profit
     FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.brand_id = ?
     WHERE u.disabled_at IS NULL AND (m.user_id IS NOT NULL OR u.is_owner = 1) ${inside} ORDER BY u.is_owner DESC, u.name COLLATE NOCASE`,
    ctx.brand,
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    login: manager || r.id === ctx.actor.id ? (r.login as string) : null,
    owner: !!r.is_owner,
    role: (r.is_owner ? 'manager' : r.role) as Role,
    profit: !!r.is_owner || !!r.profit,
    joined: !!r.joined,
    seen: r.seen_at,
    invitedUntil: r.joined ? null : (invited.get(r.id) ?? null),
  }))
}

type Terms = { role?: unknown; profit?: unknown }
/** `before` is whether this person sees profit already. Only somebody who sees it decides about it; all else a manager can change without. */
function readTerms(ctx: Ctx, input: Terms, before = false) {
  check(ROLES.includes(input.role as Role), 'Choose what this person may do.')
  const profit = input.profit === true
  check(profit === before || can(ctx.actor, ctx.brand, 'profit'), 'Only somebody who can see profit decides who else sees it.', 403)
  return { role: input.role as Role, profit }
}

/**
 * Whoever holds a link to join or to choose a new password can become that person, with every brand and every right that the person has.
 * So a link comes only from somebody who runs all of those brands and sees profit wherever the person sees it, or from the owner.
 */
function covers(maker: Memberships, theirs: Memberships): boolean {
  return BRAND_IDS.every((brand) => !theirs[brand] || (allows(maker[brand], 'manage') && (allows(maker[brand], 'profit') || !theirs[brand].profit)))
}
const rightsOfActor = (ctx: Ctx) => rightsOf(ctx.app, { id: ctx.actor.id, is_owner: ctx.actor.type === 'user' && ctx.actor.owner })

type Link = { id: string; user_id: string; created_by: string; expires_at: number }
/** The same question when the link is used: by then the person may have got more, or whoever made the link may be gone. */
function stillGood(app: App, link: Link): boolean {
  const maker = app.db.get<User>('SELECT * FROM users WHERE id=? AND disabled_at IS NULL', link.created_by)
  return !!maker && link.expires_at > app.now() && covers(rightsOf(app, maker), membershipsOf(app, link.user_id))
}

/** Adds somebody to this brand. A new person gets a link that works once; the manager sends it to them. */
export function invite(ctx: Ctx, input: Terms & { login?: unknown; name?: unknown; known?: unknown }): { id: string; name: string } & Partial<NewLink> {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  ctx.app.staff.mustBeOff()
  const login = readLogin(input.login)
  const terms = readTerms(ctx, input)
  return ctx.db.tx(() => {
    let user = ctx.db.get<User>('SELECT * FROM users WHERE login=?', login)
    if (user) {
      check(!user.is_owner, 'The owner already has every brand.', 409)
      check(!ctx.db.get('SELECT 1 FROM memberships WHERE user_id=? AND brand_id=?', user.id, ctx.brand), 'This person is already in the team.', 409)
      if (user.password) {
        // Somebody signs in with this username already, and it can be a namesake. The manager sees who it is and says yes to exactly that person.
        check(input.known === user.name, 'This username belongs to {name}.', 409, { name: user.name, since: user.created_at }, 'known')
      } else {
        // Nobody has opened this account yet, so it belongs to whoever has its link. More rights must not end up in the hands of another brand.
        check(covers(rightsOfActor(ctx), membershipsOf(ctx.app, user.id)), 'Another brand has invited {name}, who has not joined yet. Add {name} after that, or ask the owner.', 409, { name: user.name })
        ctx.db.run('UPDATE users SET name=? WHERE id=?', readName(input.name), user.id)
      }
      ctx.db.run('UPDATE users SET disabled_at=NULL WHERE id=?', user.id)
    } else {
      const id = newId('us')
      ctx.db.run('INSERT INTO users (id, login, name, created_at) VALUES (?, ?, ?, ?)', id, login, readName(input.name), ctx.now)
    }
    user = ctx.db.get<User>('SELECT * FROM users WHERE login=?', login)!
    ctx.db.run('INSERT INTO memberships (user_id, brand_id, role, profit, created_at) VALUES (?, ?, ?, ?, ?)', user.id, ctx.brand, terms.role, terms.profit ? 1 : 0, ctx.now)
    audit(ctx, 'team.added', { type: 'user', id: user.id, name: user.name }, '', terms)
    touch(ctx, 'team')
    return { id: user.id, name: user.name, ...(user.password ? {} : makeLink(ctx, user, 'join')) }
  })
}

type NewLink = { link: string; until: number }
function makeLink(ctx: Ctx, user: User, kind: 'join' | 'reset'): NewLink {
  const token = newSecret()
  const until = ctx.now + (kind === 'join' ? 7 * DAY : DAY)
  ctx.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
  ctx.db.run('INSERT INTO invites (id, token, user_id, kind, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('in'), sha256(token), user.id, kind, ctx.actor.id, ctx.now, until)
  return { link: `${ctx.app.config.origin}/join/${token}`, until }
}

/** A member of this brand. Nobody but the host acts on the owner. */
function manageable(ctx: Ctx, userId: string): User {
  const user = ctx.db.get<User>('SELECT u.* FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.id=? AND m.brand_id=?', userId, ctx.brand)
  if (!user || user.is_owner) throw missing('This person')
  return user
}

export function newLink(ctx: Ctx, userId: string): NewLink {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  ctx.app.staff.mustBeOff()
  const user = manageable(ctx, userId)
  check(covers(rightsOfActor(ctx), membershipsOf(ctx.app, user.id)), '{name} may do more than you, here or in another brand, so only the owner can make a new link.', 403, { name: user.name })
  return ctx.db.tx(() => {
    const link = makeLink(ctx, user, user.password ? 'reset' : 'join')
    audit(ctx, user.password ? 'team.reset-link' : 'team.join-link', { type: 'user', id: user.id, name: user.name })
    return link
  })
}

export function changeMember(ctx: Ctx, userId: string, input: Terms) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  ctx.app.staff.mustBeOff()
  const user = manageable(ctx, userId)
  check(user.id !== ctx.actor.id, 'Somebody else has to change your own access.', 403)
  const terms = readTerms(ctx, input, !!membershipsOf(ctx.app, user.id)[ctx.brand]?.profit)
  ctx.db.tx(() => {
    ctx.db.run('UPDATE memberships SET role=?, profit=? WHERE user_id=? AND brand_id=?', terms.role, terms.profit ? 1 : 0, user.id, ctx.brand)
    audit(ctx, 'team.changed', { type: 'user', id: user.id, name: user.name }, '', terms)
    touch(ctx, 'team')
  })
}

export function removeMember(ctx: Ctx, userId: string) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  ctx.app.staff.mustBeOff()
  const user = manageable(ctx, userId)
  check(user.id !== ctx.actor.id, 'Somebody else has to change your own access.', 403)
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM memberships WHERE user_id=? AND brand_id=?', user.id, ctx.brand)
    if (!Object.keys(membershipsOf(ctx.app, user.id)).length) {
      ctx.db.run('UPDATE users SET disabled_at=? WHERE id=?', ctx.now, user.id)
      ctx.db.run('DELETE FROM sessions WHERE user_id=?', user.id)
      ctx.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
      endGrants(ctx.app, user.id, ctx.actor)
    }
    audit(ctx, 'team.removed', { type: 'user', id: user.id, name: user.name })
    touch(ctx, 'team')
  })
}

/* ---- Opening an invitation or a reset link ---- */

const openInvite = (app: App, token: string) => {
  const row = app.db.get<Link & { kind: 'join' | 'reset'; login: string; name: string }>(
    'SELECT i.*, u.login, u.name FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token=? AND i.used_at IS NULL AND u.disabled_at IS NULL',
    sha256(token),
  )
  return row && stillGood(app, row) ? row : fail(410, 'This link has been used or is too old. Ask for a new one.', {}, 'link-gone')
}

export function readInvite(app: App, ip: string, token: string): Invitation {
  limit(app.db, app.now(), 'invite', ip, 40, 15 * 60_000)
  const row = openInvite(app, token)
  const theirs = membershipsOf(app, row.user_id)
  return { kind: row.kind, login: row.login, name: row.name, brands: BRAND_IDS.flatMap((id) => (theirs[id] ? [{ id, role: theirs[id].role }] : [])) }
}

export async function useInvite(app: App, ip: string, token: string, input: { name?: unknown; password?: unknown }): Promise<string> {
  limit(app.db, app.now(), 'invite', ip, 40, 15 * 60_000)
  const row = openInvite(app, token)
  checkPassword(input.password, row.login)
  const password = await hashPassword(input.password)
  const name = row.kind === 'join' && input.name !== undefined ? readName(input.name) : row.name
  app.db.tx(() => {
    openInvite(app, token)
    const person: Actor = { type: 'user', id: row.user_id, name, owner: false, memberships: {}, sessionId: '' }
    app.db.run('UPDATE invites SET used_at=? WHERE id=?', app.now(), row.id)
    app.db.run('UPDATE users SET name=? WHERE id=?', name, row.user_id)
    newPassword(app, row.user_id, password, person)
    audit({ db: app.db, actor: person, now: app.now() }, row.kind === 'join' ? 'user.joined' : 'user.password', { type: 'user', id: row.user_id, name })
    for (const brand of Object.keys(membershipsOf(app, row.user_id)).filter(isBrand)) touch({ db: app.db, brand }, 'team')
  })
  return row.user_id
}
