import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { html, keepIn, obsPage, page, standIn, type Answer, type FakeCall, type Trouble } from '../stand-in.ts'

/**
 * Plays the part of the Graph API that lives on Pages need, with its odd sides: a published live reads LIVE before any picture
 * arrives, hidden previews are in no list, planned lives are refused, and a second question gives another stream address.
 */
export const env = { FACEBOOK_APP_ID: '100000000000001', FACEBOOK_APP_SECRET: 'demo-app-secret' }

type Page = { id: string; name: string; followers: number; days: number; tasks: string[] }
type Live = {
  id: string
  page: string
  title: string
  description: string
  status: 'UNPUBLISHED' | 'LIVE' | 'LIVE_STOPPED' | 'PROCESSING' | 'VOD'
  keys: string[]
  bitrate: number
  lostAt: number | null
  airedAt: number | null
  endedAt: number | null
  video: string
}
type State = { codes: Record<string, { redirect: string; less: boolean; one: string }>; users: Record<string, { long: boolean; less: boolean; one: string }>; pageKeys: Record<string, string>; lives: Record<string, Live>; next: number }

export const PAGES: Page[] = [
  { id: '200000000000001', name: 'ZERO Foods Demo', followers: 4120, days: 900, tasks: ['CREATE_CONTENT', 'MODERATE', 'ANALYZE', 'MANAGE'] },
  { id: '200000000000002', name: 'Jenang Gemi Demo', followers: 18_300, days: 1500, tasks: ['CREATE_CONTENT', 'MODERATE', 'ANALYZE', 'MANAGE'] },
  { id: '200000000000003', name: 'Small Page Demo', followers: 41, days: 400, tasks: ['CREATE_CONTENT'] },
  { id: '200000000000004', name: 'New Page Demo', followers: 900, days: 12, tasks: ['CREATE_CONTENT'] },
  { id: '200000000000005', name: 'Page to read only', followers: 5000, days: 700, tasks: ['ANALYZE'] },
]
const VERSION = '/v27.0'
const SERVER = 'rtmps://live-api-s.facebook.example:443/rtmp/'
const RIGHTS = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'publish_video', 'read_insights']
const FIELDS = new Set(['id', 'status', 'title', 'description', 'live_views', 'permalink_url', 'video', 'ingest_streams', 'errors', 'stream_url', 'secure_stream_url', 'creation_time', 'broadcast_start_time'])
const secret = (length = 18) => randomBytes(length).toString('base64url')
const no = (code: number, message: string, sub?: number, status = 400, more: object = {}): Answer => ({ status, json: { error: { message, type: 'OAuthException', code, ...(sub ? { error_subcode: sub } : {}), fbtrace_id: 'demo', ...more } } })

export async function start(port: number, options: { home?: string; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const troubles: Trouble[] = []
  const state: State = { codes: {}, users: {}, pageKeys: {}, lives: {}, next: 1 }
  const disk = keepIn(options.home && join(options.home, 'fakes', 'facebook.json'), state)

  function tick(one: Live) {
    // Facebook ends a live by itself when no picture arrives for a while.
    if (one.status === 'LIVE' && one.airedAt && !one.bitrate && one.lostAt && now() - one.lostAt > 120_000) Object.assign(one, { status: 'LIVE_STOPPED', endedAt: now() })
    if (one.status === 'LIVE_STOPPED' && one.endedAt && now() - one.endedAt > 10_000) one.status = 'PROCESSING'
    if (one.status === 'PROCESSING' && one.endedAt && now() - one.endedAt > 60_000) one.status = 'VOD'
    if (one.status === 'LIVE' && one.bitrate && !one.airedAt) one.airedAt = now()
  }
  const address = (one: Live, key: string) => `${SERVER}FB-${one.id}-0-${key}?s_bl=1&s_oil=2&s_psm=1`
  function encoder(key: string, on: boolean): boolean {
    const one = Object.values(state.lives).find((live) => live.keys.some((k) => key === address(live, k).slice(SERVER.length)))
    if (!one || !['UNPUBLISHED', 'LIVE'].includes(one.status)) return false
    one.bitrate = on ? 3_950_000 : 0
    one.lostAt = on ? null : now()
    tick(one)
    disk.save()
    return true
  }
  const viewers = (one: Live) => {
    const minutes = (now() - (one.airedAt ?? now())) / 60_000
    return Math.max(0, Math.round(80 * (1 - Math.exp(-minutes / 9)) + 9 * Math.sin(minutes) + 5))
  }

  function signIn(call: FakeCall): Answer {
    const q = call.query
    const wrong = (why: string): Answer => ({ status: 400, html: page('Stand-in for Facebook', `<h1>Stand-in for Facebook</h1><p>${html.safe(why)}</p>`) })
    if (q.get('client_id') !== env.FACEBOOK_APP_ID) return wrong('Invalid App ID')
    if (!/\/api\/live\/callback\/facebook$/.test(q.get('redirect_uri') ?? '')) return wrong('URL blocked: the redirect URI is not whitelisted')
    if ((q.get('state') ?? '').length < 20) return wrong('No state')
    for (const right of (q.get('scope') ?? '').split(',')) if (!RIGHTS.includes(right)) return wrong('Invalid Scopes: ' + right)
    if (call.path.endsWith('/dialog/oauth')) {
      const go = (extra: Record<string, string>) => {
        const next = new URLSearchParams(q)
        for (const [name, value] of Object.entries(extra)) next.set(name, value)
        return html.safe('/fake/answer?' + next)
      }
      return {
        html: page(
          'Stand-in for Facebook',
          `<h1>Stand-in for Facebook</h1><p>The real page of Facebook appears here later. Choose what to connect.</p>
<a class="b" href="${go({})}">All five Pages<small>The dashboard then asks which one it is</small></a>
${PAGES.slice(0, 4).map((p) => `<a class="b" href="${go({ one: p.id })}">${html.safe(p.name)}<small>${p.followers} followers, ${p.days} days old</small></a>`).join('')}
<a class="b" href="${go({ less: '1' })}">Without the permission to post</a><a class="b" href="${go({ cancel: '1' })}">Cancel</a>`,
        ),
      }
    }
    const back = new URL(q.get('redirect_uri')!)
    back.searchParams.set('state', q.get('state')!)
    if (q.get('cancel')) back.searchParams.set('error', 'access_denied')
    else {
      const code = secret()
      state.codes[code] = { redirect: q.get('redirect_uri')!, less: !!q.get('less'), one: q.get('one') ?? '' }
      back.searchParams.set('code', code)
    }
    return { to: back.href }
  }

  function tokens(call: FakeCall): Answer {
    const q = call.query
    if (q.get('client_id') !== env.FACEBOOK_APP_ID || q.get('client_secret') !== env.FACEBOOK_APP_SECRET) return no(101, 'Error validating client secret.')
    if (q.get('grant_type') === 'fb_exchange_token') {
      const user = state.users[q.get('fb_exchange_token') ?? '']
      if (!user) return no(190, 'Invalid OAuth access token.', undefined, 401)
      const key = 'EAAlong' + secret()
      state.users[key] = { ...user, long: true }
      return { json: { access_token: key, token_type: 'bearer', expires_in: 5_184_000 } }
    }
    const code = state.codes[q.get('code') ?? '']
    delete state.codes[q.get('code') ?? '']
    if (!code || code.redirect !== q.get('redirect_uri')) return no(100, 'This authorization code has been used.')
    const key = 'EAAshort' + secret()
    state.users[key] = { long: false, less: code.less, one: code.one }
    return { json: { access_token: key, token_type: 'bearer', expires_in: 3600 } }
  }

  function api(call: FakeCall): Answer {
    const { method, query: q } = call
    const path = call.path.slice(VERSION.length)
    const key = String(call.headers.authorization ?? '').replace(/^Bearer /, '')
    const user = state.users[key]
    const pageId = state.pageKeys[key]
    if (!user && !pageId) return no(190, 'Error validating access token: The session has been invalidated.', 460, 401)
    if (q.get('appsecret_proof') !== createHmac('sha256', env.FACEBOOK_APP_SECRET).update(key).digest('hex')) return no(100, 'Invalid appsecret_proof provided in the API argument')
    if (path === '/me/permissions') return user ? { json: { data: RIGHTS.map((permission) => ({ permission, status: user.less && permission === 'pages_manage_posts' ? 'declined' : 'granted' })) } } : no(100, 'Unsupported get request.')
    if (path === '/me/accounts') {
      if (!user) return no(100, 'Unsupported get request.')
      const data = PAGES.filter((p) => !user.one || p.id === user.one).map((p) => {
        const known = Object.entries(state.pageKeys).find(([, id]) => id === p.id)?.[0] ?? 'EAApage' + secret()
        state.pageKeys[known] = p.id
        return { id: p.id, name: p.name, access_token: known, tasks: p.tasks, link: `https://www.facebook.com/${p.id}` }
      })
      return { json: { data } }
    }
    if (path === '/me') return pageId ? { json: { id: pageId } } : { json: { id: '300000000000001' } }
    if (!pageId) return no(200, '(#200) A Page access token is required for this call')
    const own = PAGES.find((p) => p.id === pageId)!
    const [, id, edge] = path.split('/')

    if (id === own.id && !edge && method === 'GET') return { json: { id: own.id, name: own.name, followers_count: own.followers } }
    // For Analytics. The demo has written its own numbers already, so there is nothing new here.
    if (id === own.id && (edge === 'insights' || edge === 'published_posts') && method === 'GET') return { json: { data: [] } }
    if (id === own.id && edge === 'live_videos') {
      // A list never holds hidden previews.
      if (method === 'GET') return { json: { data: Object.values(state.lives).filter((one) => one.page === own.id && one.status !== 'UNPUBLISHED').map((one) => ({ id: one.id, status: one.status })) } }
      const f = call.form
      const status = f.get('status') ?? 'LIVE_NOW'
      if (status.startsWith('SCHEDULED_') || f.has('planned_start_time') || f.has('event_params')) return no(100, '(#100) Invalid broadcast status, Scheduled Live has been deprecated')
      if (!['UNPUBLISHED', 'LIVE_NOW'].includes(status)) return no(100, '(#100) Param status must be one of {UNPUBLISHED, LIVE_NOW}')
      if (!own.tasks.includes('CREATE_CONTENT')) return no(200, '(#200) Requires pages_manage_posts permission')
      if (own.days < 60) return no(200, 'Your account needs to be at least 60 days old to go live.', 1363120)
      if (own.followers < 100) return no(200, 'You need at least 100 followers to go live.', 1363144)
      const number = state.next++
      const one: Live = { id: `40000000000${String(number).padStart(4, '0')}`, page: own.id, title: f.get('title') ?? '', description: f.get('description') ?? '', status: status === 'LIVE_NOW' ? 'LIVE' : 'UNPUBLISHED', keys: [secret(9)], bitrate: 0, lostAt: null, airedAt: null, endedAt: null, video: `50000000000${String(number).padStart(4, '0')}` }
      state.lives[one.id] = one
      return { json: { id: one.id, stream_url: address(one, one.keys[0]).replace('rtmps', 'rtmp').replace(':443', ':80'), secure_stream_url: address(one, one.keys[0]), secure_stream_secondary_urls: [], stream_secondary_urls: [] } }
    }
    const insights = Object.values(state.lives).find((one) => one.video === id && one.page === own.id)
    if (insights && edge === 'video_insights') {
      const minutes = insights.airedAt ? ((insights.endedAt ?? now()) - insights.airedAt) / 60_000 : 0
      return { json: { data: minutes > 2 ? [{ name: 'total_video_views_live', period: 'lifetime', values: [{ value: Math.round(31 * minutes) }] }] : [] } }
    }
    const one = state.lives[id]
    if (!one || one.page !== own.id || edge) return no(100, `Unsupported ${method.toLowerCase()} request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, 33)
    tick(one)
    if (method === 'DELETE') {
      delete state.lives[one.id]
      return { json: { success: true } }
    }
    if (method === 'POST') {
      const f = call.form
      if (f.has('end_live_video')) {
        if (one.status !== 'LIVE') return no(100, '(#100) The live video is not live')
        Object.assign(one, { status: 'PROCESSING', endedAt: now(), bitrate: 0 })
      } else if (f.has('status')) {
        if (f.get('status') !== 'LIVE_NOW') return no(100, '(#100) Invalid broadcast status, Scheduled Live has been deprecated')
        if (one.status !== 'UNPUBLISHED' && one.status !== 'LIVE') return no(100, '(#100) The live video has ended')
        one.status = 'LIVE'
        tick(one)
      } else {
        one.title = f.get('title') ?? one.title
        one.description = f.get('description') ?? one.description
      }
      return { json: { success: true, id: one.id } }
    }
    const names = (q.get('fields') ?? 'id,status').replace(/\{[^}]*\}/g, '').split(',')
    const odd = names.find((name) => !FIELDS.has(name))
    if (odd) return no(100, `(#100) Tried accessing nonexisting field (${odd}) on node type (LiveVideo)`)
    if (names.includes('secure_stream_url')) one.keys.push(secret(9))
    const all: Record<string, unknown> = {
      id: one.id,
      status: one.status,
      title: one.title,
      description: one.description,
      live_views: one.status === 'LIVE' ? viewers(one) : 0,
      // Relative, as the real API sometimes sends it.
      permalink_url: `/${own.id}/videos/${one.video}/`,
      video: { id: one.video },
      creation_time: new Date(now()).toISOString(),
      secure_stream_url: address(one, one.keys[one.keys.length - 1]),
      ingest_streams: one.bitrate ? [{ stream_id: '0', is_master: true, stream_health: { video_bitrate: one.bitrate, video_framerate: 30, video_gop_size: 2000, video_height: 1080, video_width: 1920, audio_bitrate: 128_000 } }] : [{ stream_id: '0', is_master: true, stream_health: { video_bitrate: 0, video_framerate: 0, audio_bitrate: 0 } }],
      errors: [],
    }
    return { json: Object.fromEntries(['id', ...names].map((name) => [name, all[name]])) }
  }

  const server = await standIn(
    port,
    (call) => {
      let answer: Answer
      if (call.path === '/obs') {
        const { server = '', key = '', on } = Object.fromEntries(call.form) as Record<string, string>
        const works = call.method === 'POST' && server === SERVER && encoder(key, on === '1')
        return { html: obsPage(call.method !== 'POST' ? '' : works ? (on === '1' ? 'Streaming. Go back to the dashboard.' : 'Stopped.') : 'Failed to connect to the server. Check the server and the key.', server, key) }
      }
      if (call.path === VERSION + '/dialog/oauth' || call.path === '/fake/answer') answer = signIn(call)
      else if (call.path === VERSION + '/oauth/access_token') answer = tokens(call)
      else if (call.path.startsWith(VERSION + '/')) answer = api(call)
      else answer = no(2500, 'Unknown path components')
      disk.save()
      return answer
    },
    troubles,
  )
  return { ...server, state, troubles, encoder }
}
