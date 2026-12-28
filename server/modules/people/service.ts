import type { App } from '../../core/app.ts'
import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { requirePerson, type Actor } from '../../core/actor.ts'
import { Problem, check, fail, missing } from '../../core/errors.ts'
import { newId, newSecret, sha256, sameText } from '../../core/ids.ts'
import { clearLimit, limit } from '../../core/limits.ts'
import { checkPassword, hashPassword, verifyPassword } from '../../core/passwords.ts'
import { membershipsOf } from '../../core/sessions.ts'
import { BRANDS, BRAND_IDS, isBrand, type BrandId } from '../../../shared/brands.ts'
import { ROLES, type Memberships, type Role } from '../../../shared/access.ts'
import { DAY } from '../../../shared/time.ts'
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

/** Open until the first owner exists, and only with the code from the host's settings. */
export const needsSetup = (app: App) => !app.db.get('SELECT 1 FROM users WHERE is_owner=1 AND password IS NOT NULL')

export async function setUp(app: App, ip: string, input: { code?: unknown; login?: unknown; name?: unknown; password?: unknown }): Promise<string> {
  limit(app.db, app.now(), 'setup', ip, 10, 15 * 60_000)
  check(needsSetup(app), 'This dashboard already has an owner. Sign in instead.', 409)
  check(app.config.setupCode.length >= 12, 'Setup is closed. Add SETUP_CODE to the settings of the host, with at least 12 characters.', 403)
  check(typeof input.code === 'string' && sameText(input.code.trim(), app.config.setupCode), 'That setup code is not right.', 403)
  const login = readLogin(input.login)
  const name = readName(input.name)
  checkPassword(input.password, login)
  const password = await hashPassword(input.password)
  const id = newId('us')
  app.db.tx(() => {
    check(needsSetup(app), 'This dashboard already has an owner. Sign in instead.', 409)
    app.db.run('INSERT INTO users (id, login, name, password, is_owner, created_at) VALUES (?, ?, ?, ?, 1, ?)', id, login, name, password, app.now())
    audit({ db: app.db, actor: { type: 'system', id: 'system', name: 'Setup' }, now: app.now() }, 'owner.created', { type: 'user', id, name })
  })
  return id
}

export async function signIn(app: App, ip: string, input: { login?: unknown; password?: unknown }): Promise<string> {
  const login = typeof input.login === 'string' ? input.login.normalize('NFKC').trim().toLowerCase().slice(0, 200) : ''
  const password = typeof input.password === 'string' ? input.password.slice(0, 300) : ''
  check(login && password, 'Enter your username and password.')
  const now = app.now()
  limit(app.db, now, 'signin-ip', ip, 60, 15 * 60_000)
  limit(app.db, now, 'signin', login, 10, 15 * 60_000)
  const user = app.db.get<User>('SELECT * FROM users WHERE login=?', login)
  const ok = await verifyPassword(password, user?.password)
  if (!ok || !user || user.disabled_at) throw new Problem(401, 'That username or password is not right.', {}, 'wrong')
  clearLimit(app.db, 'signin', login)
  app.db.run('UPDATE users SET seen_at=? WHERE id=?', now, user.id)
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
  if (sensitive) {
    limit(app.db, app.now(), 'signin', user.login, 10, 15 * 60_000)
    check(await verifyPassword(typeof input.current === 'string' ? input.current : '', user.password), 'Your current password is not right.', 403)
    clearLimit(app.db, 'signin', user.login)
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
    // A new password signs out every other device.
    if (input.password !== undefined) app.db.run('DELETE FROM sessions WHERE user_id=? AND id<>?', user.id, actor.sessionId)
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
  for (const s of app.db.all<{ id: string }>('SELECT id FROM sessions WHERE user_id=?', actor.id)) {
    if (ref === 'others' ? s.id !== actor.sessionId : sha256('ref:' + s.id).slice(0, 20) === ref) app.db.run('DELETE FROM sessions WHERE id=?', s.id)
  }
}

/* ---- The team of one brand ---- */

export function team(ctx: Ctx) {
  guard(ctx, 'view')
  const invited = new Map(
    ctx.db
      .all<{ user_id: string; expires_at: number }>("SELECT user_id, max(expires_at) AS expires_at FROM invites WHERE used_at IS NULL AND kind='join' GROUP BY user_id")
      .map((r) => [r.user_id, r.expires_at]),
  )
  const rows = ctx.db.all(
    `SELECT u.id, u.name, u.login, u.is_owner, u.password IS NOT NULL AS joined, u.seen_at, m.role, m.profit
     FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.brand_id = ?
     WHERE u.disabled_at IS NULL AND (m.user_id IS NOT NULL OR u.is_owner = 1) ORDER BY u.is_owner DESC, u.name COLLATE NOCASE`,
    ctx.brand,
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    login: r.login,
    owner: !!r.is_owner,
    role: (r.is_owner ? 'manager' : r.role) as Role,
    profit: !!r.is_owner || !!r.profit,
    joined: !!r.joined,
    seen: r.seen_at,
    invitedUntil: r.joined ? null : (invited.get(r.id) ?? null),
  }))
}

type Terms = { role?: unknown; profit?: unknown }
function readTerms(ctx: Ctx, input: Terms) {
  check(ROLES.includes(input.role as Role), 'Choose what this person may do.')
  const profit = input.profit === true
  const mine = ctx.actor.type === 'user' && (ctx.actor.owner || ctx.actor.memberships[ctx.brand]?.profit)
  check(!profit || mine, 'You can only share profit when you can see it yourself.', 403)
  return { role: input.role as Role, profit }
}

/** Adds somebody to this brand. A new person gets a link that works once; the manager sends it to them. */
export function invite(ctx: Ctx, input: Terms & { login?: unknown; name?: unknown }) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const login = readLogin(input.login)
  const terms = readTerms(ctx, input)
  return ctx.db.tx(() => {
    let user = ctx.db.get<User>('SELECT * FROM users WHERE login=?', login)
    if (user) {
      check(!user.is_owner, 'The owner already has every brand.', 409)
      check(!ctx.db.get('SELECT 1 FROM memberships WHERE user_id=? AND brand_id=?', user.id, ctx.brand), 'This person is already in the team.', 409)
      if (user.disabled_at) ctx.db.run('UPDATE users SET disabled_at=NULL WHERE id=?', user.id)
    } else {
      const id = newId('us')
      ctx.db.run('INSERT INTO users (id, login, name, created_at) VALUES (?, ?, ?, ?)', id, login, readName(input.name), ctx.now)
      user = ctx.db.get<User>('SELECT * FROM users WHERE id=?', id)!
    }
    ctx.db.run('INSERT INTO memberships (user_id, brand_id, role, profit, created_at) VALUES (?, ?, ?, ?, ?)', user.id, ctx.brand, terms.role, terms.profit ? 1 : 0, ctx.now)
    audit(ctx, 'team.added', { type: 'user', id: user.id, name: user.name }, '', terms)
    touch(ctx, 'team')
    return { id: user.id, link: user.password ? null : makeLink(ctx, user, 'join') }
  })
}

function makeLink(ctx: Ctx, user: User, kind: 'join' | 'reset') {
  const token = newSecret()
  ctx.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
  ctx.db.run(
    'INSERT INTO invites (id, token, user_id, kind, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('in'),
    sha256(token),
    user.id,
    kind,
    ctx.actor.id,
    ctx.now,
    ctx.now + (kind === 'join' ? 7 * DAY : DAY),
  )
  return `${ctx.app.config.origin}/join/${token}`
}

/** A manager may only act on people whose whole access is inside brands that the manager runs. */
function manageable(ctx: Ctx, userId: string): User {
  const user = ctx.db.get<User>('SELECT u.* FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.id=? AND m.brand_id=?', userId, ctx.brand)
  if (!user || user.is_owner) throw missing('This person')
  return user
}

export function newLink(ctx: Ctx, userId: string) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const user = manageable(ctx, userId)
  const { actor } = ctx
  const theirs = Object.keys(membershipsOf(ctx.app, user.id)) as BrandId[]
  check(
    actor.owner || theirs.every((b) => actor.memberships[b]?.role === 'manager'),
    'This person also works for another brand, so only the owner can make a new link.',
    403,
  )
  return ctx.db.tx(() => {
    const link = makeLink(ctx, user, user.password ? 'reset' : 'join')
    audit(ctx, user.password ? 'team.reset-link' : 'team.join-link', { type: 'user', id: user.id, name: user.name })
    return { link }
  })
}

export function changeMember(ctx: Ctx, userId: string, input: Terms) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const user = manageable(ctx, userId)
  check(user.id !== ctx.actor.id, 'Somebody else has to change your own access.', 403)
  const terms = readTerms(ctx, input)
  ctx.db.tx(() => {
    ctx.db.run('UPDATE memberships SET role=?, profit=? WHERE user_id=? AND brand_id=?', terms.role, terms.profit ? 1 : 0, user.id, ctx.brand)
    audit(ctx, 'team.changed', { type: 'user', id: user.id, name: user.name }, '', terms)
    touch(ctx, 'team')
  })
}

export function removeMember(ctx: Ctx, userId: string) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const user = manageable(ctx, userId)
  check(user.id !== ctx.actor.id, 'Somebody else has to change your own access.', 403)
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM memberships WHERE user_id=? AND brand_id=?', user.id, ctx.brand)
    if (!Object.keys(membershipsOf(ctx.app, user.id)).length) {
      ctx.db.run('UPDATE users SET disabled_at=? WHERE id=?', ctx.now, user.id)
      ctx.db.run('DELETE FROM sessions WHERE user_id=?', user.id)
      ctx.db.run('UPDATE agent_grants SET revoked_at=?, revoked_by=? WHERE user_id=? AND revoked_at IS NULL', ctx.now, ctx.actor.id, user.id)
      ctx.db.run('DELETE FROM invites WHERE user_id=? AND used_at IS NULL', user.id)
    }
    audit(ctx, 'team.removed', { type: 'user', id: user.id, name: user.name })
    touch(ctx, 'team')
  })
}

/* ---- Opening an invitation or a reset link ---- */

const openInvite = (app: App, token: string) => {
  const row = app.db.get(
    `SELECT i.id, i.kind, u.id AS user_id, u.login, u.name FROM invites i JOIN users u ON u.id = i.user_id
     WHERE i.token=? AND i.used_at IS NULL AND i.expires_at > ? AND u.disabled_at IS NULL`,
    sha256(token),
    app.now(),
  )
  return row ?? fail(410, 'This link has been used or is too old. Ask for a new one.', {}, 'link-gone')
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
    app.db.run('UPDATE invites SET used_at=? WHERE id=?', app.now(), row.id)
    app.db.run('UPDATE users SET password=?, name=? WHERE id=?', password, name, row.user_id)
    app.db.run('DELETE FROM sessions WHERE user_id=?', row.user_id)
    audit({ db: app.db, actor: { type: 'user', id: row.user_id, name, owner: false, memberships: {}, sessionId: '' }, now: app.now() }, row.kind === 'join' ? 'user.joined' : 'user.password', {
      type: 'user',
      id: row.user_id,
      name,
    })
    for (const brand of Object.keys(membershipsOf(app, row.user_id)).filter(isBrand)) touch({ db: app.db, brand }, 'team')
  })
  return row.user_id
}
