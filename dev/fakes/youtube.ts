import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { html, keepIn, obsPage, page, standIn, type Answer, type FakeCall, type Trouble } from '../stand-in.ts'

/**
 * Plays Google's sign-in, the YouTube Data API, the Live Streaming API and a small piece of YouTube Analytics. It is strict on
 * purpose: it refuses what YouTube refuses, with the same reasons, so code that is wrong fails here and not on the day of a live.
 */
export const env = { YOUTUBE_CLIENT_ID: 'demo-client.apps.example', YOUTUBE_CLIENT_SECRET: 'demo-client-secret' }

type Channel = { id: string; title: string; handle: string; live: boolean }
type Token = { channel: string; scope: string; until: number }
type Stream = { id: string; channel: string; title: string; reusable: boolean; key: string; status: 'ready' | 'active' | 'inactive'; health: 'good' | 'ok' | 'bad' | 'noData'; issues: { type: string; severity: string; reason: string; description: string }[] }
type Broadcast = {
  id: string
  channel: string
  title: string
  description: string
  start: string
  privacy: string
  monitor: boolean
  auto: boolean
  bound: string | null
  life: 'created' | 'ready' | 'testing' | 'liveStarting' | 'live' | 'complete' | 'revoked'
  turnsLive: number
  startedAt: number | null
  endedAt: number | null
  thumb: boolean
}
type State = {
  codes: Record<string, { channel: string; redirect: string; challenge: string; scope: string; until: number }>
  access: Record<string, Token>
  refresh: Record<string, { channel: string; scope: string }>
  streams: Record<string, Stream>
  broadcasts: Record<string, Broadcast>
  units: number
}
export const CHANNELS: Channel[] = [
  { id: 'UCdemoZeroFoods000000000', title: 'ZERO', handle: 'zerofoods.demo', live: true },
  { id: 'UCdemoJenangGemi00000000', title: 'Jenang Gemi', handle: 'jenanggemi.demo', live: true },
  { id: 'UCdemoNewChannel00000000', title: 'New channel', handle: 'new-channel.demo', live: false },
]
const SCOPE = 'https://www.googleapis.com/auth/youtube'
const SERVER = 'rtmps://a.rtmps.youtube.example:443/live2'
const token = (length = 24) => randomBytes(length).toString('base64url')
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

const no = (code: number, reason: string, message: string): Answer => ({ status: code, json: { error: { code, message, errors: [{ message, domain: 'youtube.liveBroadcast', reason }] } } })

export async function start(port: number, options: { home?: string; now?: () => number; startsIn?: number } = {}) {
  const now = options.now ?? Date.now
  const startsIn = options.startsIn ?? 5000
  const troubles: Trouble[] = []
  const state: State = { codes: {}, access: {}, refresh: {}, streams: {}, broadcasts: {}, units: 0 }
  const disk = keepIn(options.home && join(options.home, 'fakes', 'youtube.json'), state)

  /** Time passes for a live that is starting, also when nobody asks. */
  function tick(one: Broadcast) {
    if (one.life === 'liveStarting' && now() >= one.turnsLive) {
      one.life = 'live'
      one.startedAt = one.turnsLive
    }
  }
  const viewers = (one: Broadcast) => {
    const minutes = (now() - (one.startedAt ?? now())) / 60_000
    return Math.max(0, Math.round(46 * (1 - Math.exp(-minutes / 7)) + 6 * Math.sin(minutes * 1.7) + 4))
  }
  const statistics = (one: Broadcast) => {
    const minutes = one.startedAt ? ((one.endedAt ?? now()) - one.startedAt) / 60_000 : 0
    return { viewCount: String(Math.round(18 * minutes)), likeCount: String(Math.round(1.4 * minutes)), commentCount: String(Math.round(2.1 * minutes)) }
  }
  const showBroadcast = (one: Broadcast) => {
    tick(one)
    return {
      kind: 'youtube#liveBroadcast',
      id: one.id,
      snippet: { channelId: one.channel, title: one.title, description: one.description, scheduledStartTime: one.start, ...(one.startedAt ? { actualStartTime: iso(one.startedAt) } : {}), ...(one.endedAt ? { actualEndTime: iso(one.endedAt) } : {}) },
      status: { lifeCycleStatus: one.life, privacyStatus: one.privacy, recordingStatus: one.life === 'live' ? 'recording' : one.life === 'complete' ? 'recorded' : 'notRecording' },
      contentDetails: { ...(one.bound ? { boundStreamId: one.bound } : {}), monitorStream: { enableMonitorStream: one.monitor }, enableAutoStart: one.auto },
      // This resource says "0" when nobody watches. The videos resource leaves the field out instead.
      statistics: { concurrentViewers: String(one.life === 'live' ? viewers(one) : 0) },
    }
  }
  const showStream = (one: Stream, all: boolean) => ({
    kind: 'youtube#liveStream',
    id: one.id,
    snippet: { channelId: one.channel, title: one.title },
    ...(all ? { cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable', ingestionInfo: { streamName: one.key, ingestionAddress: 'rtmp://a.rtmp.youtube.example/live2', backupIngestionAddress: 'rtmp://b.rtmp.youtube.example/live2?backup=1', rtmpsIngestionAddress: SERVER, rtmpsBackupIngestionAddress: 'rtmps://b.rtmps.youtube.example:443/live2?backup=1' } } } : {}),
    status: { streamStatus: one.status, healthStatus: { status: one.status === 'active' ? one.health : 'noData', ...(one.issues.length && one.status === 'active' ? { configurationIssues: one.issues } : {}) } },
    contentDetails: { isReusable: one.reusable },
  })

  /** What OBS does. The key decides which live gets the picture. */
  function encoder(key: string, on: boolean, picture: 'good' | 'low' = 'good'): boolean {
    const stream = Object.values(state.streams).find((one) => one.key === key)
    if (!stream) return false
    stream.status = on ? 'active' : 'inactive'
    stream.health = picture === 'low' ? 'bad' : 'good'
    stream.issues = picture === 'low' ? [{ type: 'bitrateLow', severity: 'error', reason: 'Bitrate too low', description: 'The stream bitrate (420.00 Kbps) is lower than the recommended bitrate.' }] : []
    disk.save()
    return true
  }

  function signIn(call: FakeCall): Answer {
    const q = call.query
    const wrong = (why: string): Answer => ({ status: 400, html: page('Stand-in for Google', `<h1>Stand-in for Google</h1><p>Error 400: ${html.safe(why)}</p>`) })
    if (q.get('client_id') !== env.YOUTUBE_CLIENT_ID) return wrong('invalid_client')
    if (!/\/api\/live\/callback\/youtube$/.test(q.get('redirect_uri') ?? '')) return wrong('redirect_uri_mismatch')
    if (q.get('response_type') !== 'code') return wrong('unsupported_response_type')
    if (q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(q.get('code_challenge') ?? '')) return wrong('invalid_request: PKCE')
    if ((q.get('state') ?? '').length < 20) return wrong('invalid_request: state')
    if (call.path === '/o/oauth2/v2/auth') {
      const go = (extra: Record<string, string>) => {
        const next = new URLSearchParams(q)
        for (const [name, value] of Object.entries(extra)) next.set(name, value)
        return '/fake/answer?' + next
      }
      return {
        html: page(
          'Stand-in for Google',
          `<h1>Stand-in for Google</h1><p>The real page of Google appears here later. Choose a channel to connect it.</p>
${CHANNELS.map((c) => `<a class="b" href="${html.safe(go({ channel: c.id }))}">${html.safe(c.title)}<small>@${html.safe(c.handle)}${c.live ? '' : ', live streaming is switched off'}</small></a>`).join('')}
<a class="b" href="${html.safe(go({ channel: CHANNELS[0].id, less: '1' }))}">${html.safe(CHANNELS[0].title)}<small>without permission to manage the channel</small></a>
<a class="b" href="${html.safe(go({ cancel: '1' }))}">Cancel</a>`,
        ),
      }
    }
    const back = new URL(q.get('redirect_uri')!)
    back.searchParams.set('state', q.get('state')!)
    if (q.get('cancel')) back.searchParams.set('error', 'access_denied')
    else {
      const code = token()
      const scope = q.get('less') ? 'https://www.googleapis.com/auth/youtube.readonly' : (q.get('scope') ?? '')
      state.codes[code] = { channel: q.get('channel') ?? CHANNELS[0].id, redirect: q.get('redirect_uri')!, challenge: q.get('code_challenge')!, scope, until: now() + 600_000 }
      back.searchParams.set('code', code)
    }
    return { to: back.href }
  }

  function tokens(call: FakeCall): Answer {
    const f = call.form
    const bad = (error: string, status = 400): Answer => ({ status, json: { error, error_description: 'Bad Request' } })
    if (f.get('client_id') !== env.YOUTUBE_CLIENT_ID || f.get('client_secret') !== env.YOUTUBE_CLIENT_SECRET) return bad('invalid_client', 401)
    const give = (channel: string, scope: string) => {
      const access = 'ya29.' + token()
      state.access[access] = { channel, scope, until: now() + 3599_000 }
      return { access_token: access, expires_in: 3599, scope, token_type: 'Bearer' }
    }
    if (f.get('grant_type') === 'authorization_code') {
      const code = state.codes[f.get('code') ?? '']
      delete state.codes[f.get('code') ?? '']
      if (!code || code.until < now() || code.redirect !== f.get('redirect_uri')) return bad('invalid_grant')
      if (createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') !== code.challenge) return bad('invalid_grant')
      const refresh = '1//' + token()
      state.refresh[refresh] = { channel: code.channel, scope: code.scope }
      return { json: { ...give(code.channel, code.scope), refresh_token: refresh } }
    }
    if (f.get('grant_type') === 'refresh_token') {
      const known = state.refresh[f.get('refresh_token') ?? '']
      return known ? { json: give(known.channel, known.scope) } : bad('invalid_grant')
    }
    return bad('unsupported_grant_type')
  }

  function thumbnail(call: FakeCall, channel: Channel): Answer {
    state.units += 50
    const one = state.broadcasts[call.query.get('videoId') ?? '']
    if (!one || one.channel !== channel.id) return no(404, 'videoNotFound', 'The video that you are trying to set a thumbnail for cannot be found.')
    if (!['image/jpeg', 'image/png'].includes(String(call.headers['content-type']))) return no(400, 'invalidImage', 'The provided image content is invalid.')
    if (!call.body.length || call.body.length > 2 * 1024 * 1024) return no(400, 'invalidImage', 'The provided image content is invalid.')
    one.thumb = true
    return { json: { kind: 'youtube#thumbnailSetResponse', items: [{}] } }
  }

  function api(call: FakeCall): Answer {
    const access = state.access[String(call.headers.authorization ?? '').replace(/^Bearer /, '')]
    if (!access || access.until <= now()) return { status: 401, json: { error: { code: 401, message: 'Request had invalid authentication credentials.', errors: [{ reason: 'authError' }], status: 'UNAUTHENTICATED' } } }
    const channel = CHANNELS.find((c) => c.id === access.channel)!
    const { method, path, query: q } = call
    if (path === '/v2/reports') {
      // Numbers per day or per video for Analytics. The demo has written its own numbers already, so there is nothing new here.
      if (q.get('ids') === 'channel==' + channel.id && ['day', 'video'].includes(q.get('dimensions') ?? '')) {
        const names = [q.get('dimensions')!, ...(q.get('metrics') ?? '').split(',')]
        return { json: { kind: 'youtubeAnalytics#resultTable', columnHeaders: names.map((name, i) => ({ name, columnType: i ? 'METRIC' : 'DIMENSION', dataType: i ? 'INTEGER' : 'STRING' })) } }
      }
      const id = q.get('filters')?.match(/^video==(.+)$/)?.[1]
      const one = id ? state.broadcasts[id] : undefined
      if (q.get('ids') !== 'channel==' + channel.id || !one) return no(400, 'badRequest', 'The query is not supported.')
      const known = one.endedAt && now() - one.endedAt > 2 * 86_400_000
      return { json: { kind: 'youtubeAnalytics#resultTable', columnHeaders: [{ name: 'peakConcurrentViewers', columnType: 'METRIC', dataType: 'INTEGER' }], ...(known ? { rows: [[58]] } : {}) } }
    }
    if (!q.get('part') && !path.startsWith('/upload/') && method !== 'DELETE') return no(400, 'missingRequiredParameter', 'No filter selected. Expected part.')
    if (path.startsWith('/upload/youtube/v3/thumbnails/set')) return thumbnail(call, channel)
    state.units += 1
    if (path === '/youtube/v3/channels') return { json: { items: [{ id: channel.id, snippet: { title: channel.title, customUrl: '@' + channel.handle } }] } }
    if (method !== 'GET' && !access.scope.split(' ').includes(SCOPE)) return no(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.')

    const own = state.broadcasts[q.get('id') ?? '']
    const mine = own?.channel === channel.id ? own : undefined
    if (mine) tick(mine)
    if (path === '/youtube/v3/videos') {
      if (!mine) return { json: { items: [] } }
      const live = mine.life === 'live' ? { concurrentViewers: String(viewers(mine)) } : {}
      return { json: { items: [{ id: mine.id, statistics: statistics(mine), liveStreamingDetails: { ...(mine.startedAt ? { actualStartTime: iso(mine.startedAt) } : {}), ...(mine.endedAt ? { actualEndTime: iso(mine.endedAt) } : {}), scheduledStartTime: mine.start, ...live } }] } }
    }

    if (path === '/youtube/v3/liveStreams') {
      if (method === 'GET') {
        const filters = ['id', 'mine'].filter((name) => q.has(name))
        if (filters.length !== 1) return no(400, 'incompatibleParameters', 'Incompatible parameters specified in the request.')
        const items = Object.values(state.streams).filter((one) => one.channel === channel.id && (!q.has('id') || q.get('id')!.split(',').includes(one.id)))
        return { json: { items: items.map((one) => showStream(one, q.get('part')!.includes('cdn'))) } }
      }
      if (method === 'DELETE') {
        const one = state.streams[q.get('id') ?? '']
        if (!one || one.channel !== channel.id) return no(404, 'liveStreamNotFound', 'The specified stream was not found.')
        if (Object.values(state.broadcasts).some((b) => b.bound === one.id && b.life !== 'complete')) return no(403, 'liveStreamDeletionNotAllowed', 'The specified live stream cannot be deleted because it is bound to a broadcast that has still not completed.')
        delete state.streams[one.id]
        return { empty: true }
      }
      if (!channel.live) return no(403, 'liveStreamingNotEnabled', 'The user is not enabled for live streaming.')
      const { snippet, cdn } = call.json ?? {}
      if (!snippet?.title || snippet.title.length > 128) return no(400, 'titleRequired', 'Title is required.')
      if (!cdn?.ingestionType || !cdn?.resolution || !cdn?.frameRate) return no(400, 'cdnRequired', 'CDN is required.')
      const one: Stream = { id: channel.id + token(9), channel: channel.id, title: snippet.title, reusable: call.json?.contentDetails?.isReusable ?? true, key: token(3) + '-' + token(12), status: 'ready', health: 'noData', issues: [] }
      state.streams[one.id] = one
      return { json: showStream(one, true) }
    }

    if (path === '/youtube/v3/liveBroadcasts') {
      if (!channel.live) return no(403, 'liveStreamingNotEnabled', 'The user is not enabled for live streaming.')
      if (method === 'GET') {
        const filters = ['id', 'mine', 'broadcastStatus'].filter((name) => q.has(name))
        if (filters.length !== 1) return no(400, 'incompatibleParameters', 'Incompatible parameters specified in the request.')
        let items = Object.values(state.broadcasts).filter((one) => one.channel === channel.id)
        items.forEach(tick)
        if (q.has('id')) items = items.filter((one) => q.get('id')!.split(',').includes(one.id))
        const wanted = q.get('broadcastStatus')
        if (wanted === 'upcoming') items = items.filter((one) => ['created', 'ready', 'testing'].includes(one.life))
        else if (wanted === 'active') items = items.filter((one) => one.life === 'live')
        else if (wanted === 'completed') items = items.filter((one) => one.life === 'complete')
        return { json: { items: items.map(showBroadcast) } }
      }
      if (method === 'DELETE') {
        if (!mine) return no(404, 'liveBroadcastNotFound', 'Broadcast not found.')
        if (mine.life === 'live' || mine.life === 'liveStarting') return no(403, 'liveBroadcastDeletionNotAllowed', 'The broadcast cannot be deleted.')
        delete state.broadcasts[mine.id]
        return { empty: true }
      }
      const { id, snippet, status, contentDetails } = call.json ?? {}
      if (!snippet?.title) return no(400, 'titleRequired', 'Title is required.')
      if ([...snippet.title].length > 100 || /[<>]/.test(snippet.title)) return no(400, 'invalidTitle', 'Title is invalid.')
      if (/[<>]/.test(snippet.description ?? '')) return no(400, 'invalidDescription', 'Description is invalid.')
      if (!snippet.scheduledStartTime) return no(400, 'scheduledStartTimeRequired', 'Scheduled start time is required.')
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(snippet.scheduledStartTime)) return no(400, 'invalidScheduledStartTime', 'Scheduled start time is invalid.')
      if (method === 'PUT') {
        const one = state.broadcasts[id ?? '']
        if (!one || one.channel !== channel.id) return no(404, 'liveBroadcastNotFound', 'Broadcast not found.')
        if (one.life === 'live' && snippet.scheduledStartTime !== one.start) return no(403, 'modificationNotAllowed', 'This broadcast cannot be modified.')
        Object.assign(one, { title: snippet.title, description: snippet.description ?? '', start: iso(Date.parse(snippet.scheduledStartTime)), privacy: status?.privacyStatus ?? one.privacy })
        return { json: showBroadcast(one) }
      }
      if (!['public', 'unlisted', 'private'].includes(status?.privacyStatus)) return no(400, 'invalidPrivacyStatus', 'Privacy status is invalid.')
      if (Date.parse(snippet.scheduledStartTime) < now() - 3600_000) return no(400, 'invalidScheduledStartTime', 'Scheduled start time must be in the future.')
      const one: Broadcast = {
        id: token(8), channel: channel.id, title: snippet.title, description: snippet.description ?? '', start: iso(Date.parse(snippet.scheduledStartTime)), privacy: status.privacyStatus,
        monitor: contentDetails?.monitorStream?.enableMonitorStream ?? true, auto: contentDetails?.enableAutoStart ?? false,
        bound: null, life: 'created', turnsLive: 0, startedAt: null, endedAt: null, thumb: false,
      }
      state.broadcasts[one.id] = one
      return { json: showBroadcast(one) }
    }

    if (path === '/youtube/v3/liveBroadcasts/bind' && method === 'POST') {
      if (!mine) return no(404, 'liveBroadcastNotFound', 'Broadcast not found.')
      if (!['created', 'ready'].includes(mine.life)) return no(403, 'liveBroadcastBindingNotAllowed', 'The current status of the live broadcast does not allow it to be bound to a stream.')
      const stream = state.streams[q.get('streamId') ?? '']
      if (q.has('streamId') && stream?.channel !== channel.id) return no(404, 'liveStreamNotFound', 'Stream not found.')
      mine.bound = stream?.id ?? null
      mine.life = stream ? 'ready' : 'created'
      return { json: showBroadcast(mine) }
    }

    if (path === '/youtube/v3/liveBroadcasts/transition' && method === 'POST') {
      if (!mine) return no(404, 'liveBroadcastNotFound', 'Broadcast not found.')
      const to = q.get('broadcastStatus')
      const active = !!mine.bound && state.streams[mine.bound]?.status === 'active'
      if (to === 'testing') {
        if (!mine.monitor || mine.life !== 'ready') return no(403, 'invalidTransition', 'Invalid transition.')
        if (!active) return no(403, 'errorStreamInactive', 'Stream is inactive.')
        mine.life = 'testing'
      } else if (to === 'live') {
        if (mine.life === 'live' || mine.life === 'liveStarting') return no(403, 'redundantTransition', 'Redundant transition.')
        if (mine.life === 'complete') return no(403, 'invalidTransition', 'Invalid transition.')
        if (!active) return no(403, 'errorStreamInactive', 'Stream is inactive.')
        if (mine.monitor && mine.life !== 'testing') return no(403, 'invalidTransition', 'Invalid transition.')
        mine.life = 'liveStarting'
        mine.turnsLive = now() + startsIn
      } else if (to === 'complete') {
        if (mine.life === 'complete') return no(403, 'redundantTransition', 'Redundant transition.')
        if (mine.life !== 'live') return no(403, 'invalidTransition', 'Invalid transition.')
        mine.life = 'complete'
        mine.endedAt = now()
      } else return no(400, 'statusRequired', 'Status is required.')
      return { json: showBroadcast(mine) }
    }
    return no(404, 'notFound', 'There is nothing at this address.')
  }

  const server = await standIn(
    port,
    (call) => {
      let answer: Answer
      if (call.path === '/obs') {
        const { server = '', key = '', picture = 'good', on } = Object.fromEntries(call.form) as Record<string, string>
        const works = call.method === 'POST' && server === SERVER && encoder(key, on === '1', picture === 'low' ? 'low' : 'good')
        return { html: obsPage(call.method !== 'POST' ? '' : works ? (on === '1' ? 'Streaming. Go back to the dashboard.' : 'Stopped.') : 'Failed to connect to the server. Check the server and the key.', server, key) }
      }
      if (call.path === '/o/oauth2/v2/auth' || call.path === '/fake/answer') answer = signIn(call)
      else if (call.path === '/token' && call.method === 'POST') answer = tokens(call)
      else if (call.path === '/revoke' && call.method === 'POST') {
        const refresh = call.form.get('token') ?? ''
        const known = !!state.refresh[refresh]
        const channel = state.refresh[refresh]?.channel
        delete state.refresh[refresh]
        for (const [key, one] of Object.entries(state.access)) if (one.channel === channel) delete state.access[key]
        answer = known ? { json: {} } : { status: 400, json: { error: 'invalid_token' } }
      } else answer = api(call)
      disk.save()
      return answer
    },
    troubles,
  )
  return { ...server, state, troubles, encoder }
}
