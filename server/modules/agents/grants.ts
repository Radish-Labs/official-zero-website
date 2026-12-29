import type { App } from '../../core/app.ts'
import type { Actor } from '../../core/actor.ts'
import { can, isAgent, requirePerson } from '../../core/actor.ts'
import { audit, touch, type Ctx } from '../../core/ctx.ts'
import { json, type Row } from '../../core/db.ts'
import { check, missing } from '../../core/errors.ts'
import { sha256 } from '../../core/ids.ts'
import { membershipsOf } from '../../core/sessions.ts'
import { allows, isScope, SCOPES, type Memberships, type Role, type Scope } from '../../../shared/access.ts'
import { BRAND_IDS, isBrand, type BrandId } from '../../../shared/brands.ts'
import { DAY } from '../../../shared/time.ts'
import { UNUSED } from './clients.ts'

/**
 * A connection is one row in agent_grants: this app, for this person, in these brands, with these scopes, until this day. What it may
 * really do is worked out again for every call, as the overlap of the connection and what its person may do at that moment.
 */
export type Agent = Extract<Actor, { type: 'agent' }>
export type Live = { agent: Agent; grant: Row; person: { id: string; name: string; owner: boolean; memberships: Memberships } }

export const resourceOf = (app: Pick<App, 'config'>) => `${app.config.origin}/mcp`

/** Everything that a person has, with the owner written out as manager of every brand. */
export function rightsOf(app: App, user: { id: string; is_owner: number | boolean }): Memberships {
  if (user.is_owner) return Object.fromEntries(BRAND_IDS.map((id) => [id, { role: 'manager' as Role, profit: true }]))
  return membershipsOf(app, user.id)
}

/** The same for whoever asks. For an app it is everything that the person behind it has, also what the app itself may never do. */
export function personRights(ctx: Pick<Ctx, 'app' | 'db' | 'actor'>): Memberships {
  const user = ctx.db.get<{ id: string; is_owner: number }>('SELECT id, is_owner FROM users WHERE id=?', isAgent(ctx.actor) ? ctx.actor.userId : ctx.actor.id)
  return user ? rightsOf(ctx.app, user) : {}
}

/** The app behind an access token, or null when the token is unknown, too old, taken back, or made for another address. */
export function liveAgent(app: App, token: string): Live | null {
  const now = app.now()
  const row = app.db.get(
    `SELECT g.*, t.resource AS token_resource, u.name AS user_name, u.is_owner FROM agent_tokens t
     JOIN agent_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id
     WHERE t.id=? AND t.kind='access' AND t.expires_at > ? AND g.revoked_at IS NULL AND g.expires_at > ? AND u.disabled_at IS NULL`,
    sha256(token),
    now,
    now,
  )
  if (!row || row.token_resource !== resourceOf(app) || !app.staff.vouches(row.user_id)) return null
  return liveOf(app, row)
}

/** Asks Executive about the person behind an access token when the last answer is too old. An app has no browser that would do it. */
export const freshToken = (app: App, token: string) =>
  app.staff.freshPerson(app.db.get<{ user_id: string }>('SELECT g.user_id FROM agent_tokens t JOIN agent_grants g ON g.id = t.grant_id WHERE t.id=?', sha256(token))?.user_id)

/** The app behind a connection with what it may do at this moment, or null when the connection has ended. */
export function agentOf(app: App, grantId: string): Agent | null {
  const row = app.db.get('SELECT g.*, u.name AS user_name, u.is_owner FROM agent_grants g JOIN users u ON u.id = g.user_id WHERE g.id=? AND g.revoked_at IS NULL AND g.expires_at > ? AND u.disabled_at IS NULL', grantId, app.now())
  return row && app.staff.vouches(row.user_id) ? liveOf(app, row).agent : null
}

export function liveOf(app: App, row: Row): Live {
  const mine = rightsOf(app, { id: row.user_id, is_owner: row.is_owner })
  const scopes = scopesOf(row)
  const memberships: Memberships = {}
  for (const brand of brandsOf(row)) {
    const member = mine[brand]
    if (!member) continue
    // An app never gets further than writing, whoever it works for: approving and running a team have no scope at all.
    memberships[brand] = { role: allows(member, 'create') ? 'creator' : 'viewer', profit: member.profit && scopes.includes('profit.read') }
  }
  return {
    grant: row,
    person: { id: row.user_id, name: row.user_name, owner: !!row.is_owner, memberships: mine },
    agent: { type: 'agent', id: row.id, name: row.name, userId: row.user_id, userName: row.user_name, memberships, scopes },
  }
}

export const brandsOf = (row: Row): BrandId[] => json<unknown[]>(row.brands, []).filter(isBrand)
export const scopesOf = (row: Row): Scope[] => json<unknown[]>(row.scopes, []).filter(isScope)

/* ---- What people see and change under Settings ---- */

export type Connection = {
  id: string
  name: string
  via: string
  person: { id: string; name: string; me: boolean }
  brands: { id: BrandId; works: boolean }[]
  scopes: { id: Scope; works: boolean }[]
  createdAt: number
  usedAt: number | null
  expiresAt: number
  calls: number
  state: 'on' | 'paused' | 'expired' | 'off'
}

const LIST = `SELECT g.*, u.name AS user_name, u.is_owner, u.disabled_at FROM agent_grants g JOIN users u ON u.id = g.user_id WHERE g.connected_at IS NOT NULL`

function toConnection(app: App, row: Row, me: string): Connection {
  const mine = rightsOf(app, { id: row.user_id, is_owner: row.is_owner })
  const brands = brandsOf(row).map((id) => ({ id, works: !!mine[id] }))
  const scopes = scopesOf(row).map((id) => {
    const need = SCOPES.find((s) => s.id === id)!.need
    return { id, works: brands.some((b) => allows(mine[b.id], need)) }
  })
  return {
    id: row.id,
    name: row.name,
    via: row.via,
    person: { id: row.user_id, name: row.user_name, me: row.user_id === me },
    brands,
    scopes,
    createdAt: row.connected_at,
    usedAt: row.used_at,
    expiresAt: row.expires_at,
    calls: row.calls,
    state: row.revoked_at ? 'off' : row.expires_at <= app.now() ? 'expired' : row.disabled_at || !brands.some((b) => b.works) ? 'paused' : 'on',
  }
}

/** The owner sees every connection, everybody else their own. Ended ones stay visible for a month, so that nobody has to wonder. */
export function listConnections(app: App, actor: Actor): Connection[] {
  requirePerson(actor)
  return app.db
    .all(`${LIST} AND (? OR g.user_id = ?) AND (g.revoked_at IS NULL OR g.revoked_at > ?) AND g.expires_at > ? ORDER BY g.revoked_at IS NOT NULL, coalesce(g.used_at, g.connected_at) DESC, g.id`, actor.owner ? 1 : 0, actor.id, app.now() - 30 * DAY, app.now() - 30 * DAY)
    .map((row) => toConnection(app, row, actor.id))
}

export function connectionRow(app: App, actor: Actor, id: string): Row {
  requirePerson(actor)
  const row = app.db.get(`${LIST} AND g.id = ? AND (? OR g.user_id = ?)`, id, actor.owner ? 1 : 0, actor.id)
  if (!row) throw missing('This connection')
  return row
}

export const getConnection = (app: App, actor: Actor, id: string) => toConnection(app, connectionRow(app, actor, id), actor.id)

/** One line in the log of every brand that the connection reaches, so its manager sees who let what in. */
export function note(app: App, actor: Actor, action: string, row: { id: string; name: string }, brands: BrandId[], detail?: object) {
  for (const brand of brands) {
    audit({ db: app.db, brand, actor, now: app.now() }, action, { type: 'agent', id: row.id, name: row.name }, '', detail)
    touch({ db: app.db, brand }, 'agents')
  }
}

/** Takes brands or permissions away. Giving more always goes through the sign-in in the app itself, where the person sees the question. */
export function reduceConnection(app: App, actor: Actor, id: string, input: { brands?: string[]; scopes?: string[] }): Connection {
  const row = connectionRow(app, actor, id)
  check(!row.revoked_at, 'This connection has ended.', 409)
  const brands = brandsOf(row).filter((b) => !input.brands || input.brands.includes(b))
  const scopes = scopesOf(row).filter((s) => s === 'read' || !input.scopes || input.scopes.includes(s))
  check(brands.length, 'Keep at least one brand, or disconnect the app.')
  app.db.tx(() => {
    app.db.run('UPDATE agent_grants SET brands=?, scopes=? WHERE id=?', JSON.stringify(brands), JSON.stringify(scopes), id)
    note(app, actor, 'agent.reduced', row as any, brandsOf(row), { brands, scopes })
  })
  return getConnection(app, actor, id)
}

export function endConnection(app: App, actor: Actor, id: string) {
  const row = connectionRow(app, actor, id)
  if (row.revoked_at) return
  endGrant(app, row, actor, 'agent.ended')
}

/** Ends a connection at once: its keys stop working with this write. */
export function endGrant(app: App, row: Row, actor: Actor, action: 'agent.ended' | 'agent.replaced' | 'agent.stopped', why = '') {
  app.db.tx(() => {
    app.db.run('UPDATE agent_grants SET revoked_at=?, revoked_by=? WHERE id=? AND revoked_at IS NULL', app.now(), actor.id, row.id)
    app.db.run('DELETE FROM agent_tokens WHERE grant_id=?', row.id)
    app.db.run('DELETE FROM oauth_codes WHERE grant_id=?', row.id)
    note(app, actor, action, row as any, brandsOf(row), why ? { why } : undefined)
  })
}

/** Ends everything that one person connected. What was allowed and never picked up goes without a word. */
export function endGrants(app: App, userId: string, actor: Actor, why = '') {
  app.db.tx(() => {
    app.db.run('DELETE FROM agent_grants WHERE user_id=? AND connected_at IS NULL', userId)
    for (const row of app.db.all('SELECT * FROM agent_grants WHERE user_id=? AND revoked_at IS NULL AND expires_at > ?', userId, app.now())) endGrant(app, row, actor, 'agent.ended', why)
  })
}

export type CallLine = { id: number; at: number; title: string; area: string; reads: boolean; brand: BrandId | null; about: string; ok: boolean; why: { message: string; vars: Record<string, string | number> } | null }

const NAMES = { po: ['posts', 'title', 'id'], as: ['assets', 'title', 'id'], ca: ['campaigns', 'name', 'id'], pg: ['pages', 'title', 'id'], st: ['streams', 'title', 'id'], li: ['links', 'label', 'id'], code: ['campaigns', 'name', 'code'] } as const
/** The name of the first thing that a call was about. An app can ask with any id, so a name only shows when the thing is in the brand of the call. */
function named(app: App, brand: BrandId, target: string): string {
  for (const id of target.split(' ')) {
    const place = NAMES[(/^[A-Z]+-\d+$/.test(id) ? 'code' : id.slice(0, 2)) as keyof typeof NAMES]
    const found = place && app.db.get<{ name: string }>(`SELECT ${place[1]} AS name FROM ${place[0]} WHERE ${place[2]}=? AND brand_id=?`, id, brand)
    if (found?.name) return found.name
  }
  return ''
}

/** What a connection did, newest first. Reading is in here too, and what was refused. */
export function listCalls(app: App, actor: Actor, id: string, before = Number.MAX_SAFE_INTEGER): { items: CallLine[]; more: boolean } {
  connectionRow(app, actor, id)
  const rows = app.db.all('SELECT * FROM agent_calls WHERE grant_id=? AND id < ? ORDER BY id DESC LIMIT 41', id, before)
  return {
    items: rows.slice(0, 40).map((r) => {
      const tool = app.tools.find(r.tool)
      const [message, vars] = json<[string, Record<string, string | number>] | []>(r.note || null, [])
      const brand = isBrand(r.brand_id) ? r.brand_id : null
      return { id: r.id, at: r.at, title: tool?.title ?? '', area: r.tool.split('_')[0], reads: tool?.readOnly ?? true, brand, about: brand && can(actor, brand, 'view') ? named(app, brand, r.target) : '', ok: !!r.ok, why: message ? { message, vars: vars ?? {} } : null }
    }),
    more: rows.length > 40,
  }
}

/** Clears what nobody needs any more. The history of calls stays for 13 months. */
export function sweepAgents(app: App) {
  const now = app.now()
  app.db.tx(() => {
    app.db.run('DELETE FROM oauth_codes WHERE expires_at < ?', now - DAY)
    // A used refresh token stays until it would have ended, because meeting it again means that somebody copied it.
    app.db.run('DELETE FROM agent_tokens WHERE expires_at < ?', now)
    app.db.run('DELETE FROM agent_grants WHERE connected_at IS NULL AND created_at < ?', now - DAY)
    app.db.run(`DELETE FROM oauth_clients WHERE ${UNUSED} AND created_at < ?`, now - DAY)
    app.db.run('DELETE FROM agent_calls WHERE at < ?', now - 400 * DAY)
  })
}
