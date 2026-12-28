import { createHash } from 'node:crypto'
import type { App } from '../../core/app.ts'
import { requirePerson, type Actor } from '../../core/actor.ts'
import { json, type Row } from '../../core/db.ts'
import { check, fail } from '../../core/errors.ts'
import { newId, newSecret, sameText, sha256 } from '../../core/ids.ts'
import { limit } from '../../core/limits.ts'
import { allows, isScope, SCOPES, type Memberships, type Need, type Role, type Scope } from '../../../shared/access.ts'
import { BRAND_IDS, isBrand, type BrandId } from '../../../shared/brands.ts'
import { DAY, HOUR, MINUTE } from '../../../shared/time.ts'
import { appName, findClient, sameRedirect, viaOf, type Via } from './clients.ts'
import { OAuthError } from './errors.ts'
import { brandsOf, endGrant, note, resourceOf, rightsOf, scopesOf } from './grants.ts'

/**
 * This dashboard is its own sign-in server for apps (OAuth 2.1). One person, signed in here as always, allows one app: with PKCE, for
 * exactly one address, with a code that works once and for a minute. Keys are only kept as digests.
 */
export const CODE_LIFE = MINUTE
export const ACCESS_LIFE = HOUR
export const REFRESH_LIFE = 90 * DAY
/** Two refreshes at the same moment, or an answer that got lost, must not sign anybody out. */
export const GRACE = 30_000
export const LENGTHS = [30, 90, 365]

/** What an app may ask for without being told. Profit is not in here: a person has to look for it. */
export const OPEN_SCOPES: Scope[] = SCOPES.filter((s) => s.id !== 'profit.read').map((s) => s.id)

export const resourceMetadata = (app: App) => ({
  resource: resourceOf(app),
  authorization_servers: [app.config.origin],
  scopes_supported: OPEN_SCOPES,
  bearer_methods_supported: ['header'],
  resource_name: 'Zero Foods Marketing',
})
export const resourceMetadataUrl = (app: App) => `${app.config.origin}/.well-known/oauth-protected-resource/mcp`

export const serverMetadata = (app: App) => ({
  issuer: app.config.origin,
  authorization_endpoint: `${app.config.origin}/oauth/authorize`,
  token_endpoint: `${app.config.origin}/oauth/token`,
  registration_endpoint: `${app.config.origin}/oauth/register`,
  revocation_endpoint: `${app.config.origin}/oauth/revoke`,
  scopes_supported: SCOPES.map((s) => s.id),
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
})

/* ---- The question ---- */

export type Ask = { clientId: string; name: string; via: Via; redirect: string; state: string; challenge: string; scopes: Scope[] }

/** `back` is where the browser may take the refusal. It is only set once the app and its return address are known to be right. */
export class AskError extends OAuthError {
  back: string | null
  constructor(code: string, message: string, back: string | null = null) {
    super(code, message)
    this.back = back
  }
}

/** Every answer to the app names this dashboard (`iss`), so an app that talks to several servers cannot be confused. */
function backTo(app: App, redirect: string, state: string, fields: Record<string, string>) {
  const url = new URL(redirect)
  for (const [name, value] of Object.entries({ ...fields, ...(state ? { state } : {}), iss: app.config.origin })) url.searchParams.set(name, value)
  return url.href
}

export async function readAsk(app: App, query: URLSearchParams): Promise<Ask> {
  const one = (name: string) => {
    const all = query.getAll(name)
    if (all.length > 1) throw new AskError('invalid_request', `The app sent ${name} twice.`)
    return all[0] ?? ''
  }
  const clientId = one('client_id')
  const redirect = one('redirect_uri')
  if (!clientId) throw new AskError('invalid_request', 'The app did not say who it is.')
  let client
  try {
    client = await findClient(app, clientId)
  } catch (error) {
    if (error instanceof OAuthError) throw new AskError(error.code, error.message)
    throw error
  }
  const via = viaOf(redirect)
  if (!via || !client.redirects.some((r) => sameRedirect(r, redirect))) throw new AskError('invalid_request', 'The return address of this app is not allowed.')

  // From here on the app may hear what is wrong.
  const state = one('state').slice(0, 2000)
  const refuse = (code: string, message: string) => new AskError(code, message, backTo(app, redirect, state, { error: code, error_description: message }))
  if (one('response_type') !== 'code') throw refuse('unsupported_response_type', 'Use response_type=code.')
  const challenge = one('code_challenge')
  if (one('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw refuse('invalid_request', 'PKCE with S256 is required.')
  const resource = one('resource')
  if (resource && resource !== resourceOf(app)) throw refuse('invalid_target', `This server only gives access to ${resourceOf(app)}.`)
  const asked = one('scope').split(/\s+/).filter(isScope)
  return { clientId, name: appName(via, client.name), via, redirect, state, challenge, scopes: asked.length ? asked : OPEN_SCOPES }
}

export type AskInfo = {
  app: { name: string; via: Via; host: string }
  person: string
  brands: { id: BrandId; role: Role; profit: boolean }[]
  scopes: { id: Scope; need: Need; asked: boolean; on: boolean }[]
  /** Connections of the same app and person that still work. A new sign-in usually takes their place. */
  earlier: { n: number; usedAt: number | null }
  lengths: number[]
}

/** What the page needs to ask the person. */
export async function askInfo(app: App, actor: Actor, query: URLSearchParams): Promise<AskInfo> {
  requirePerson(actor)
  const ask = await readForPerson(app, query)
  const mine = rightsOf(app, { id: actor.id, is_owner: actor.owner })
  const brands = BRAND_IDS.filter((id) => mine[id]).map((id) => ({ id, role: mine[id]!.role, profit: mine[id]!.profit }))
  const before = earlier(app, actor.id, ask)
  return {
    app: { name: ask.name, via: ask.via, host: new URL(ask.redirect).host },
    person: actor.name,
    brands,
    scopes: SCOPES.filter((s) => brands.some((b) => allows(mine[b.id], s.need))).map((s) => ({
      id: s.id,
      need: s.need,
      asked: ask.scopes.includes(s.id),
      on: s.id === 'read' || (s.id !== 'profit.read' && ask.scopes.includes(s.id)),
    })),
    earlier: { n: before.length, usedAt: before.length ? Math.max(...before.map((one) => one.used_at ?? one.connected_at)) : null },
    lengths: LENGTHS,
  }
}

const earlier = (app: App, userId: string, ask: Ask): Row[] =>
  app.db.all('SELECT id, connected_at, used_at FROM agent_grants WHERE user_id=? AND via=? AND name=? AND connected_at IS NOT NULL AND revoked_at IS NULL AND expires_at > ?', userId, ask.via, ask.name, app.now())

/** The same checks again for the page. What is wrong becomes a sentence for the person. */
async function readForPerson(app: App, query: URLSearchParams): Promise<Ask> {
  try {
    return await readAsk(app, query)
  } catch (error) {
    if (error instanceof OAuthError) return fail(400, 'This request does not work any more. Go back to the app and connect again.', {}, error.code)
    throw error
  }
}

/** The person said yes. The connection starts to count when the app picks up its key. */
export async function allow(app: App, actor: Actor, query: URLSearchParams, input: { brands: string[]; scopes: string[]; days: number; replace?: boolean }): Promise<{ to: string }> {
  requirePerson(actor)
  const ask = await readForPerson(app, query)
  const now = app.now()
  limit(app.db, now, 'agent-allow', actor.id, 30, 15 * MINUTE)
  const mine: Memberships = rightsOf(app, { id: actor.id, is_owner: actor.owner })
  const brands = BRAND_IDS.filter((id) => input.brands.includes(id))
  check(brands.length && input.brands.every((b) => isBrand(b) && mine[b]), 'Choose at least one brand.')
  const scopes = SCOPES.filter((s) => s.id === 'read' || (input.scopes.includes(s.id) && brands.some((b) => allows(mine[b], s.need)))).map((s) => s.id)
  check(LENGTHS.includes(input.days), 'Choose how long this may work.')
  const id = newId('gr')
  const code = newSecret()
  const replaces = input.replace ? earlier(app, actor.id, ask).map((one) => one.id) : []
  app.db.tx(() => {
    app.db.run(
      'INSERT INTO agent_grants (id, user_id, client_id, name, via, brands, scopes, replaces, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, actor.id, ask.clientId, ask.name, ask.via, JSON.stringify(brands), JSON.stringify(scopes), JSON.stringify(replaces), now, now + input.days * DAY,
    )
    app.db.run(
      'INSERT INTO oauth_codes (id, grant_id, client_id, redirect, challenge, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      sha256(code), id, ask.clientId, ask.redirect, ask.challenge, resourceOf(app), now + CODE_LIFE,
    )
    app.db.run('UPDATE oauth_clients SET used_at=? WHERE id=?', now, ask.clientId)
  })
  return { to: backTo(app, ask.redirect, ask.state, { code }) }
}

export async function deny(app: App, actor: Actor, query: URLSearchParams): Promise<{ to: string }> {
  requirePerson(actor)
  const ask = await readForPerson(app, query)
  return { to: backTo(app, ask.redirect, ask.state, { error: 'access_denied', error_description: 'The person did not allow it.' }) }
}

/* ---- The keys ---- */

export type Tokens = { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }

export function token(app: App, form: URLSearchParams): Tokens {
  for (const name of ['grant_type', 'code', 'redirect_uri', 'client_id', 'code_verifier', 'refresh_token', 'resource']) {
    if (form.getAll(name).length > 1) throw new OAuthError('invalid_request', `${name} was sent twice.`)
  }
  const resource = form.get('resource')
  if (resource && resource !== resourceOf(app)) throw new OAuthError('invalid_target', `This server only gives access to ${resourceOf(app)}.`)
  const kind = form.get('grant_type')
  if (kind === 'authorization_code') return fromCode(app, form)
  if (kind === 'refresh_token') return fromRefresh(app, form)
  throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
}

const GONE = 'This sign-in is no longer valid. Connect the app again.'
const dead = () => new OAuthError('invalid_grant', GONE)

/** The grant with its person, as long as both still count. */
const openGrant = (app: App, id: string): Row | undefined =>
  app.db.get(
    'SELECT g.*, u.name AS user_name, u.is_owner FROM agent_grants g JOIN users u ON u.id = g.user_id WHERE g.id=? AND g.revoked_at IS NULL AND g.expires_at > ? AND u.disabled_at IS NULL',
    id,
    app.now(),
  )
const personOf = (row: Row): Actor => ({ type: 'user', id: row.user_id, name: row.user_name, owner: !!row.is_owner, memberships: {}, sessionId: '' })
const STOPPED: Actor = { type: 'system', id: 'system', name: 'Marketing' }

function fromCode(app: App, form: URLSearchParams): Tokens {
  const now = app.now()
  const row = app.db.get('SELECT * FROM oauth_codes WHERE id=?', sha256(form.get('code') ?? ''))
  if (!row) throw dead()
  if (row.client_id !== form.get('client_id')) throw dead()
  if (row.used_at) {
    // A code that comes a second time was seen by somebody else. What it opened is closed again.
    const grant = openGrant(app, row.grant_id)
    if (grant) endGrant(app, grant, STOPPED, 'agent.stopped', 'code used twice')
    throw dead()
  }
  if (row.expires_at <= now) throw dead()
  if (row.redirect !== form.get('redirect_uri')) throw dead()
  const verifier = form.get('code_verifier') ?? ''
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !sameText(createHash('sha256').update(verifier).digest('base64url'), row.challenge)) throw dead()
  return app.db.tx(() => {
    if (!app.db.run('UPDATE oauth_codes SET used_at=? WHERE id=? AND used_at IS NULL', now, row.id)) throw dead()
    const grant = openGrant(app, row.grant_id)
    if (!grant) throw dead()
    app.db.run('UPDATE agent_grants SET connected_at=? WHERE id=?', now, grant.id)
    const person = personOf(grant)
    note(app, person, 'agent.connected', grant as any, brandsOf(grant), { scopes: scopesOf(grant), via: grant.via })
    // The old ones only end now, so a sign-in that breaks off on the way costs nothing.
    for (const id of json<string[]>(grant.replaces, [])) {
      const old = app.db.get('SELECT * FROM agent_grants WHERE id=? AND user_id=? AND revoked_at IS NULL', id, grant.user_id)
      if (old) endGrant(app, old, person, 'agent.replaced')
    }
    return issue(app, grant)
  })
}

function fromRefresh(app: App, form: URLSearchParams): Tokens {
  const now = app.now()
  const row = app.db.get("SELECT * FROM agent_tokens WHERE id=? AND kind='refresh'", sha256(form.get('refresh_token') ?? ''))
  if (!row || row.expires_at <= now) throw dead()
  const grant = openGrant(app, row.grant_id)
  if (!grant || grant.client_id !== form.get('client_id')) throw dead()
  if (row.used_at && now - row.used_at > GRACE) {
    endGrant(app, grant, STOPPED, 'agent.stopped', 'refresh token used twice')
    throw dead()
  }
  return app.db.tx(() => {
    if (!row.used_at) app.db.run('UPDATE agent_tokens SET used_at=? WHERE id=?', now, row.id)
    return issue(app, grant)
  })
}

function issue(app: App, grant: Row): Tokens {
  const now = app.now()
  const access = 'zfma_' + newSecret()
  const refresh = 'zfmr_' + newSecret()
  const ends = (life: number) => Math.min(now + life, grant.expires_at)
  const save = (value: string, kind: 'access' | 'refresh', until: number) =>
    app.db.run('INSERT INTO agent_tokens (id, grant_id, kind, resource, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', sha256(value), grant.id, kind, resourceOf(app), now, until)
  save(access, 'access', ends(ACCESS_LIFE))
  save(refresh, 'refresh', ends(REFRESH_LIFE))
  return { access_token: access, token_type: 'Bearer', expires_in: Math.max(1, Math.floor((ends(ACCESS_LIFE) - now) / 1000)), refresh_token: refresh, scope: json<string[]>(grant.scopes, []).join(' ') }
}

/** The app says goodbye. The whole connection ends, whichever of its keys it hands in. */
export function revoke(app: App, form: URLSearchParams) {
  const row = app.db.get('SELECT grant_id FROM agent_tokens WHERE id=?', sha256(form.get('token') ?? ''))
  const grant = row && openGrant(app, row.grant_id)
  const client = form.get('client_id')
  if (grant && (!client || client === grant.client_id)) endGrant(app, grant, personOf(grant), 'agent.ended', 'in the app')
}
