import { createHash } from 'node:crypto'
import type { App } from '../../core/app.ts'
import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { requirePerson, type Actor } from '../../core/actor.ts'
import { Problem, check, fail } from '../../core/errors.ts'
import { json, type Db, type Row } from '../../core/db.ts'
import { newId, newSecret, sha256 } from '../../core/ids.ts'
import { seal, unseal } from '../../core/seal.ts'
import { isBrand, type BrandId } from '../../../shared/brands.ts'
import type { LiveConnection, LiveService } from '../../../shared/live.ts'
import { MINUTE } from '../../../shared/time.ts'
import { addAccount } from '../accounts/service.ts'
import { ADAPTERS, type Link } from './adapters/index.ts'
import { readGoogle } from './adapters/youtube.ts'
import { GRAPH, proofOf, readGraph } from './adapters/facebook.ts'
import { ask, placeOf, Refused, Unclear } from './net.ts'
import { troubleText } from './words.ts'

/**
 * The sign-in with Google and Facebook that live streaming needs. It is separate from the connection that publishes posts, because
 * only the platform itself can run a live. One channel or Page belongs to one brand.
 */
export type Provider = 'youtube' | 'facebook'
export const PROVIDERS: Provider[] = ['youtube', 'facebook']
export const isProvider = (value: unknown): value is Provider => PROVIDERS.includes(value as Provider)
const NAME: Record<Provider, string> = { youtube: 'YouTube', facebook: 'Facebook' }
const SETTINGS: Record<Provider, string[]> = { youtube: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'], facebook: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'] }

const YOUTUBE = 'https://www.googleapis.com/auth/youtube'
const GOOGLE_SCOPES = [YOUTUBE, 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly']
const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'publish_video', 'read_insights']

/** Sealed in connections.secret. `until` null: it has no end that we know. */
type Secret = { access: string; until: number | null; refresh?: string }
/** Safe to show. `use` keeps these rows apart from connections of other parts. */
type Info = { use: 'live'; channel: string; name: string; handle: string; url: string; accountId: string | null; choices?: { id: string; name: string; allowed: boolean }[] }

const purpose = (id: string) => 'connection:' + id
const keep = (app: App, id: string, secret: Secret) => seal(app.config.key, JSON.stringify(secret), purpose(id))
const redirectOf = (app: App, provider: Provider) => `${app.config.origin}/api/live/callback/${provider}`
const configured = (app: App, provider: Provider) => !!(app.config.apps[provider].id && app.config.apps[provider].secret)

const MINE = `FROM connections WHERE brand_id=? AND removed_at IS NULL AND json_extract(info, '$.use')='live'`

export function connectionRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  return ctx.db.get(`SELECT * ${MINE} AND id=?`, ctx.brand, id) ?? fail(404, 'This connection is not here any more.', {}, 'missing')
}
/** The channel or Page behind an account, when somebody connected one. */
export function connectionOf(db: Db, brand: BrandId, accountId: string): Row | undefined {
  return db.get(`SELECT * ${MINE} AND state<>'new' AND json_extract(info, '$.accountId')=? ORDER BY created_at DESC LIMIT 1`, brand, accountId)
}

/** Lives of an account that exist at the platform and that only its own connection can reach. */
const openLives = (ctx: Ctx, accountId: string | null) =>
  accountId ? ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM streams WHERE brand_id=? AND account_id=? AND state IN ('created','ready','live')", ctx.brand, accountId)!.n : 0

function toConnection(ctx: Ctx, row: Row): LiveConnection {
  const info = json<Info>(row.info, {} as Info)
  const account = info.accountId ? ctx.db.get('SELECT handle FROM accounts WHERE id=? AND brand_id=?', info.accountId, ctx.brand) : null
  const provider = row.provider as Provider
  return {
    id: row.id,
    provider,
    accountId: info.accountId,
    handle: account?.handle ?? '',
    name: info.name || row.label,
    url: info.url,
    state: row.state === 'new' ? 'new' : row.state === 'ok' ? 'ok' : 'trouble',
    problem: row.trouble ? { ...troubleText(row.trouble), vars: { platform: NAME[provider] } } : null,
    choices: row.state === 'new' ? (info.choices ?? []) : [],
    open: row.state === 'new' ? 0 : openLives(ctx, info.accountId),
    checkedAt: row.checked_at,
    by: json<{ name?: string }>(row.created_by, {}).name ?? '',
    createdAt: row.created_at,
  }
}

export function listServices(ctx: Ctx): { services: LiveService[]; can: boolean } {
  guard(ctx, 'view', 'read')
  const rows = ctx.db.all(`SELECT * ${MINE} ORDER BY created_at`, ctx.brand)
  const services = PROVIDERS.map((provider): LiveService => ({
    provider,
    configured: configured(ctx.app, provider),
    redirect: redirectOf(ctx.app, provider),
    settings: SETTINGS[provider],
    accounts: ctx.db.all<{ id: string; handle: string }>('SELECT id, handle FROM accounts WHERE brand_id=? AND platform=? AND archived_at IS NULL ORDER BY sort, id', ctx.brand, provider),
    connections: rows.filter((row) => row.provider === provider).map((row) => toConnection(ctx, row)),
  }))
  return { services, can: ctx.actor.type === 'user' }
}

/* ---- Connecting ---- */

/** Gives the address of the platform's own sign-in. Nothing is connected until the person comes back from there. */
export function beginConnect(ctx: Ctx, input: { provider: Provider; accountId?: string | null; back?: string }): { url: string } {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const { app, db } = ctx
  const { provider } = input
  check(configured(app, provider), 'Our own app at {platform} is not entered on this server yet. The page explains what the owner has to do.', 409, { platform: NAME[provider] }, 'not-set-up')
  if (input.accountId) {
    check(db.get('SELECT 1 FROM accounts WHERE id=? AND brand_id=? AND platform=? AND archived_at IS NULL', input.accountId, ctx.brand, provider), 'This account does not belong to this brand.', 404, {}, 'missing')
  }
  const back = input.back && new RegExp(`^/${ctx.brand}(/[A-Za-z0-9_-]+)*$`).test(input.back) ? input.back : `/${ctx.brand}/live`
  const state = newSecret()
  const verifier = newSecret()
  const id = sha256(state)
  db.run('DELETE FROM connect_visits WHERE expires_at < ?', ctx.now)
  db.run(
    'INSERT INTO connect_visits (id, brand_id, provider, account_id, user_id, session_id, verifier, back, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, ctx.brand, provider, input.accountId ?? null, ctx.actor.id, ctx.actor.sessionId, seal(app.config.key, verifier, 'visit:' + id), back, ctx.now, ctx.now + 15 * MINUTE,
  )
  const url = new URL(provider === 'youtube' ? placeOf(app, 'google_sign_in') + '/o/oauth2/v2/auth' : placeOf(app, 'facebook_sign_in') + GRAPH + '/dialog/oauth')
  const query: Record<string, string> = { client_id: app.config.apps[provider].id, redirect_uri: redirectOf(app, provider), response_type: 'code', state }
  if (provider === 'youtube') {
    // offline and consent together make Google hand out a lasting permission every time, not only the first time.
    Object.assign(query, { scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
  } else {
    // Facebook has no PKCE for this way of signing in. The state and our app secret protect the code.
    Object.assign(query, { scope: FACEBOOK_SCOPES.join(',') })
  }
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
  return { url: url.href }
}

/** The person is back. The answer is the page to show next, with a word about how it went. */
export async function finishConnect(app: App, actor: Actor | null, provider: Provider, query: URLSearchParams): Promise<string> {
  const id = sha256(query.get('state') ?? '')
  const visit = app.db.tx(() => {
    const row = app.db.get('SELECT * FROM connect_visits WHERE id=? AND provider=?', id, provider)
    if (row) app.db.run('DELETE FROM connect_visits WHERE id=?', id)
    return row
  })
  // Somebody else's visit, a second use or a visit that took too long. Nothing is connected then.
  if (!visit || !isBrand(visit.brand_id) || visit.expires_at < app.now() || actor?.type !== 'user' || actor.id !== visit.user_id || actor.sessionId !== visit.session_id) {
    const brand = visit && isBrand(visit.brand_id) ? visit.brand_id : actor?.type === 'user' ? Object.keys(actor.memberships)[0] : ''
    return brand ? `/${brand}/live?connect=old` : '/'
  }
  const back = (word: string, connection = '') => `${visit.back}?connect=${word}&with=${provider}${connection ? '&id=' + connection : ''}`
  if (query.get('error') || !query.get('code')) return back('denied')
  const ctx = app.ctx(actor, visit.brand_id)
  try {
    guard(ctx, 'manage')
    const code = query.get('code')!
    const connection = provider === 'youtube' ? await finishGoogle(ctx, visit, code) : await finishFacebook(ctx, visit, code)
    return back(connection.state === 'new' ? 'choose' : connection.state === 'ok' ? 'ok' : 'trouble', connection.id)
  } catch (error) {
    if (error instanceof Problem) return back(error.code || 'failed')
    if (error instanceof Refused || error instanceof Unclear) {
      app.log('error', `connecting ${provider}: ${error.message}`)
      return back(error instanceof Refused && error.code === 'rights' ? 'rights' : 'failed')
    }
    throw error
  }
}

async function finishGoogle(ctx: Ctx, visit: Row, code: string): Promise<Row> {
  const { app } = ctx
  const own = app.config.apps.youtube
  const answer = await ask(
    app,
    {
      place: 'google',
      path: '/token',
      method: 'POST',
      form: { code, client_id: own.id, client_secret: own.secret, redirect_uri: redirectOf(app, 'youtube'), grant_type: 'authorization_code', code_verifier: unseal(app.config.key, visit.verifier, 'visit:' + visit.id) },
    },
    readGoogle,
  )
  // Google lets people untick single permissions, so what we got is checked and not assumed.
  if (!String(answer?.scope ?? '').split(' ').includes(YOUTUBE)) throw new Refused('rights', 'scope')
  if (!answer?.access_token || !answer?.refresh_token) throw new Refused('other', 'no refresh token')
  const secret: Secret = { access: answer.access_token, refresh: answer.refresh_token, until: app.now() + (Number(answer.expires_in) || 3000) * 1000 }
  const channels = await ask(app, { place: 'youtube', path: '/youtube/v3/channels', query: { part: 'snippet', mine: 'true' }, token: secret.access }, readGoogle)
  const channel = channels?.items?.[0]
  if (!channel?.id) throw new Problem(409, 'This Google account has no YouTube channel.', {}, 'no-channel')
  const handle = String(channel.snippet?.customUrl ?? '').replace(/^@/, '')
  return save(ctx, 'youtube', visit.account_id, { channel: channel.id, name: String(channel.snippet?.title ?? handle), handle, url: `https://www.youtube.com/channel/${channel.id}` }, secret)
}

type GraphPage = { id: string; name: string; access_token: string; tasks?: string[]; link?: string }
const mayPost = (page: GraphPage) => !page.tasks || page.tasks.includes('CREATE_CONTENT')

async function pagesOf(app: App, user: string): Promise<GraphPage[]> {
  const list = await ask(app, { place: 'facebook', path: GRAPH + '/me/accounts', query: { fields: 'id,name,access_token,tasks,link', limit: 100, appsecret_proof: proofOf(app, user) }, token: user }, readGraph)
  return (list?.data ?? []).filter((page: any) => page?.id && page?.access_token)
}

async function finishFacebook(ctx: Ctx, visit: Row, code: string): Promise<Row> {
  const { app } = ctx
  const own = app.config.apps.facebook
  const swap = (query: Record<string, string>) => ask(app, { place: 'facebook', path: GRAPH + '/oauth/access_token', query: { client_id: own.id, client_secret: own.secret, ...query } }, readGraph)
  const short = await swap({ redirect_uri: redirectOf(app, 'facebook'), code })
  // Page keys that come from a long-lived sign-in have no end date.
  const long = await swap({ grant_type: 'fb_exchange_token', fb_exchange_token: String(short?.access_token ?? '') })
  const user = String(long?.access_token ?? '')
  if (!user) throw new Refused('other', 'no access token')
  const rights = await ask(app, { place: 'facebook', path: GRAPH + '/me/permissions', query: { appsecret_proof: proofOf(app, user) }, token: user }, readGraph)
  const granted = new Set((rights?.data ?? []).filter((one: any) => one?.status === 'granted').map((one: any) => one.permission))
  if (!['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'].every((one) => granted.has(one))) throw new Refused('rights', 'permissions')
  const pages = await pagesOf(app, user)
  if (!pages.length) throw new Problem(409, 'No Page came along.', {}, 'no-page')
  if (pages.length === 1) return savePage(ctx, visit.account_id, pages[0])
  // Several Pages: the person chooses. Until then the row holds the sign-in, sealed, and nothing can use it.
  const id = newId('cn')
  const info: Info = { use: 'live', channel: '', name: '', handle: '', url: '', accountId: visit.account_id, choices: pages.map((page) => ({ id: page.id, name: page.name, allowed: mayPost(page) })) }
  ctx.db.tx(() => {
    ctx.db.run(`UPDATE connections SET removed_at=?, secret=NULL WHERE brand_id=? AND provider='facebook' AND state='new' AND removed_at IS NULL AND json_extract(info, '$.use')='live'`, ctx.now, ctx.brand)
    ctx.db.run(
      "INSERT INTO connections (id, brand_id, provider, label, secret, info, state, created_by, created_at) VALUES (?, ?, 'facebook', 'Facebook', ?, ?, 'new', ?, ?)",
      id, ctx.brand, keep(app, id, { access: user, until: ctx.now + 60 * MINUTE }), JSON.stringify(info), stamp(ctx), ctx.now,
    )
    touch(ctx, 'accounts', 'live')
  })
  return connectionRow(ctx, id)
}

/** One of several Pages. */
export async function choosePage(ctx: Ctx, id: string, input: { page: string }): Promise<LiveConnection> {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const row = connectionRow(ctx, id)
  check(row.state === 'new' && row.secret, 'This connection is complete already.', 409)
  const secret: Secret = JSON.parse(unseal(ctx.app.config.key, row.secret, purpose(id)))
  check(secret.until === null || secret.until > ctx.now, 'This took too long. Connect Facebook again.', 409, {}, 'old')
  const pages = await words('facebook', () => pagesOf(ctx.app, secret.access))
  const page = pages.find((one) => one.id === input.page) ?? fail(404, 'This Page did not come along. Connect Facebook again and choose it there.')
  const saved = await words('facebook', () => savePage(ctx, json<Info>(row.info, {} as Info).accountId, page))
  ctx.db.run('DELETE FROM connections WHERE id=?', id)
  return toConnection(ctx, saved)
}

const savePage = (ctx: Ctx, accountId: string | null, page: GraphPage) => {
  if (!mayPost(page)) throw new Refused('rights', 'tasks')
  return save(ctx, 'facebook', accountId, { channel: page.id, name: page.name, handle: page.name, url: page.link && /^https:\/\/(www\.)?facebook\.com\//.test(page.link) ? page.link : `https://www.facebook.com/${page.id}` }, { access: page.access_token, until: null })
}

const stamp = (ctx: Ctx) => JSON.stringify({ type: ctx.actor.type, id: ctx.actor.id, name: ctx.actor.name })
const plain = (text: string) => text.replace(/^@/, '').trim().toLowerCase()

async function save(ctx: Ctx, provider: Provider, accountId: string | null, channel: { channel: string; name: string; handle: string; url: string }, secret: Secret): Promise<Row> {
  const { db, app } = ctx
  const id = db.tx(() => {
    const other = db.get(`SELECT brand_id FROM connections WHERE provider=? AND removed_at IS NULL AND state<>'new' AND json_extract(info, '$.use')='live' AND json_extract(info, '$.channel')=? AND brand_id<>?`, provider, channel.channel, ctx.brand)
    check(!other, 'This channel is already connected to another brand.', 409, {}, 'other-brand')
    const known = db.get(`SELECT * ${MINE} AND provider=? AND state<>'new' AND json_extract(info, '$.channel')=?`, ctx.brand, provider, channel.channel)
    const account = accountId ?? json<Info | null>(known?.info, null)?.accountId ?? accountFor(ctx, provider, channel)
    const info: Info = { use: 'live', ...channel, accountId: account }
    // An account has one channel. Connecting another one replaces the old connection.
    for (const old of db.all(`SELECT id FROM connections WHERE brand_id=? AND provider=? AND removed_at IS NULL AND json_extract(info, '$.use')='live' AND json_extract(info, '$.accountId')=? AND id<>?`, ctx.brand, provider, account, known?.id ?? '')) {
      if (db.get("SELECT 1 FROM connections WHERE id=? AND state='new'", old.id)) continue
      // Its lives cannot be reached with the key of another channel, so nobody replaces it by accident.
      check(!openLives(ctx, account), 'This is another channel than before, and lives still exist on the old one. Nothing was changed.', 409, {}, 'other-channel')
      db.run("UPDATE connections SET removed_at=?, secret=NULL, state='off' WHERE id=?", ctx.now, old.id)
    }
    const id = known?.id ?? newId('cn')
    if (known) db.run("UPDATE connections SET label=?, secret=?, info=?, state='ok', trouble='', checked_at=?, created_by=? WHERE id=?", channel.name, keep(app, id, secret), JSON.stringify(info), ctx.now, stamp(ctx), id)
    else
      db.run(
        "INSERT INTO connections (id, brand_id, provider, label, secret, info, state, checked_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?)",
        id, ctx.brand, provider, channel.name, keep(app, id, secret), JSON.stringify(info), ctx.now, stamp(ctx), ctx.now,
      )
    audit(ctx, known ? 'connection.renewed' : 'connection.added', { type: 'connection', id, name: `${NAME[provider]}: ${channel.name}` })
    touch(ctx, 'accounts', 'live')
    return id
  })
  await checkConnection(app, id).catch(() => {})
  return connectionRow(ctx, id)
}

/** The account that this channel belongs to. A channel that nobody entered yet becomes a new account. */
function accountFor(ctx: Ctx, provider: Provider, channel: { name: string; handle: string; url: string }): string {
  const accounts = ctx.db.all<{ id: string; handle: string }>('SELECT id, handle FROM accounts WHERE brand_id=? AND platform=? AND archived_at IS NULL ORDER BY sort, id', ctx.brand, provider)
  const same = accounts.find((one) => plain(one.handle) === plain(channel.handle)) ?? accounts.find((one) => plain(one.handle) === plain(channel.name))
  if (same) return same.id
  const free = accounts.filter((one) => !connectionOf(ctx.db, ctx.brand, one.id))
  if (free.length === 1 && accounts.length === 1) return free[0].id
  return addAccount(ctx, { platform: provider, handle: channel.handle || channel.name, name: channel.name, url: channel.url }).id
}

export async function disconnect(ctx: Ctx, id: string) {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const row = connectionRow(ctx, id)
  const info = json<Info>(row.info, {} as Info)
  const provider = row.provider as Provider
  check(row.state !== 'ok' || !openLives(ctx, info.accountId), 'A live still exists at {platform}. Cancel or end it first.', 409, { platform: NAME[provider] }, 'open-lives')
  const secret = row.secret ? json<Secret | null>(safely(() => unseal(ctx.app.config.key, row.secret, purpose(id))), null) : null
  ctx.db.tx(() => {
    ctx.db.run("UPDATE connections SET removed_at=?, secret=NULL, state='off' WHERE id=?", ctx.now, id)
    audit(ctx, 'connection.removed', { type: 'connection', id, name: `${NAME[provider]}: ${row.label}` })
    touch(ctx, 'accounts', 'live')
  })
  // The key is gone from here in any case. Telling Google as well is a courtesy that may fail.
  if (provider === 'youtube' && secret) await ask(ctx.app, { place: 'google', path: '/revoke', method: 'POST', form: { token: secret.refresh ?? secret.access }, timeout: 6000 }, readGoogle).catch(() => {})
}
const safely = (work: () => string) => {
  try {
    return work()
  } catch {
    return null
  }
}

/* ---- Using a connection ---- */

const renewing = new Map<string, Promise<string>>()

/** A connected channel, ready for an adapter. Its key stays in here and is renewed when it runs out. */
export function linkFor(app: App, row: Row): Link {
  const { id } = row
  const provider = row.provider as Provider
  const read = (): Secret => {
    const now = app.db.get<{ secret: string | null }>('SELECT secret FROM connections WHERE id=? AND removed_at IS NULL', id)
    if (!now?.secret) throw new Refused('auth', 'removed')
    try {
      return JSON.parse(unseal(app.config.key, now.secret, purpose(id)))
    } catch {
      throw new Refused('auth', 'sealed with another key')
    }
  }
  return {
    app,
    external: json<Info>(row.info, {} as Info).channel,
    async token(fresh = false) {
      const secret = read()
      if (provider === 'facebook') return secret.access
      if (!fresh && secret.until && secret.until > app.now() + MINUTE) return secret.access
      // Two requests at the same moment share one renewal.
      let run = renewing.get(id)
      if (!run) {
        run = renew(app, id, secret).finally(() => renewing.delete(id))
        renewing.set(id, run)
      }
      return run
    },
  }
}

async function renew(app: App, id: string, secret: Secret): Promise<string> {
  const own = app.config.apps.youtube
  if (!secret.refresh) throw new Refused('auth', 'no refresh token')
  const answer = await ask(app, { place: 'google', path: '/token', method: 'POST', form: { client_id: own.id, client_secret: own.secret, refresh_token: secret.refresh, grant_type: 'refresh_token' } }, (status, body) => {
    const problem = readGoogle(status, body)
    // Google answers with 400 or 401 and a word when a permission has ended or our own app is not right.
    return ['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(body?.error) ? new Refused('auth', body.error, status) : problem
  })
  if (!answer?.access_token) throw new Unclear('token without a key')
  const next: Secret = { access: answer.access_token, refresh: answer.refresh_token ?? secret.refresh, until: app.now() + (Number(answer.expires_in) || 3000) * 1000 }
  app.db.run('UPDATE connections SET secret=? WHERE id=? AND removed_at IS NULL', keep(app, id, next), id)
  return next.access
}

/** Remembers how the last visit to the platform went. `trouble` is a code from words.ts, or '' when all is well. */
export function markConnection(app: App, id: string, trouble: string) {
  const row = app.db.get('SELECT * FROM connections WHERE id=? AND removed_at IS NULL', id)
  if (!row || row.state === 'new') return
  const state = trouble ? 'trouble' : 'ok'
  app.db.tx(() => {
    app.db.run('UPDATE connections SET state=?, trouble=?, checked_at=? WHERE id=?', state, trouble, app.now(), id)
    if (row.trouble === trouble && row.state === state) return
    const ctx = app.ctx({ type: 'system', id: 'system', name: 'Marketing' }, row.brand_id)
    if (trouble) audit(ctx, 'connection.trouble', { type: 'connection', id, name: `${NAME[row.provider as Provider]}: ${row.label}` }, trouble)
    touch(ctx, 'accounts', 'live')
  })
}

/** Asks the platform whether this channel may go live. One small question. */
export async function checkConnection(app: App, id: string): Promise<string> {
  const row = app.db.get('SELECT * FROM connections WHERE id=? AND removed_at IS NULL', id)
  if (!row || row.state === 'new') return ''
  try {
    const trouble = await ADAPTERS[row.provider as Provider].allowed(linkFor(app, row))
    markConnection(app, id, trouble)
    return trouble
  } catch (error) {
    if (error instanceof Refused && error.code === 'auth') {
      markConnection(app, id, 'key')
      return 'key'
    }
    throw error
  }
}

export async function checkNow(ctx: Ctx, id: string): Promise<LiveConnection> {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const row = connectionRow(ctx, id)
  await words(row.provider, () => checkConnection(ctx.app, id))
  return toConnection(ctx, connectionRow(ctx, id))
}

/** Turns what a platform said into a sentence for the person who is waiting. */
export async function words<T>(provider: Provider, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Refused) {
      const trouble = troubleText(error.code === 'auth' ? 'key' : error.code)
      throw new Problem(409, trouble.text, { platform: NAME[provider] }, error.code)
    }
    if (error instanceof Unclear) throw new Problem(502, '{platform} did not answer. Try again in a moment.', { platform: NAME[provider] }, 'unclear')
    throw error
  }
}
