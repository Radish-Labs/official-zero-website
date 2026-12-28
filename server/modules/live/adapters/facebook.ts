import { createHmac } from 'node:crypto'
import type { App } from '../../../core/app.ts'
import { LIVE_RULES, type Health } from '../../../../shared/live.ts'
import { HOUR } from '../../../../shared/time.ts'
import { ask, Refused, Unclear, type Ask } from '../net.ts'
import type { Adapter, Broadcast, Link, Reading } from './types.ts'

/**
 * Facebook Live Video API for Pages. Every live starts UNPUBLISHED, which only the team can see, so OBS can be checked in peace.
 * A person then publishes it with LIVE_NOW. Facebook reports LIVE as soon as it is allowed to be public, also without any picture,
 * so on air means LIVE and a picture that arrives. Planned lives (SCHEDULED_…, planned_start_time) were switched off by Facebook
 * and are never sent.
 */
export const GRAPH = '/v27.0'
const BUSY = new Set([4, 17, 32, 341, 613])

export function readGraph(status: number, body: any): Refused | Unclear {
  const error = body?.error ?? {}
  const code = Number(error.code)
  const sub = Number(error.error_subcode)
  const reason = `${code || 'HTTP ' + status}${sub ? '/' + sub : ''}`
  if (code === 190 || code === 102) return new Refused('auth', reason, status)
  if (sub === 1363120) return new Refused('young', reason, status)
  if (sub === 1363144) return new Refused('followers', reason, status)
  if (BUSY.has(code) || (code >= 80_000 && code <= 80_014) || status === 429) return new Refused('busy', reason, status)
  if (code === 10 || code === 200 || code === 3) return new Refused('rights', reason, status)
  if (code === 100 && sub === 33) return new Refused('gone', reason, status)
  if (code === 1 || code === 2 || error.is_transient === true || status >= 500) return new Unclear('Facebook ' + reason)
  return new Refused('other', reason, status)
}

/** Meta's proof that a call comes from our server and not from somebody who only has the token. */
export const proofOf = (app: App, token: string) => createHmac('sha256', app.config.apps.facebook.secret).update(token).digest('hex')

async function call(link: Link, input: Omit<Ask, 'place' | 'token'>) {
  const token = await link.token()
  return ask(link.app, { place: 'facebook', ...input, path: GRAPH + input.path, token, query: { ...input.query, appsecret_proof: proofOf(link.app, token) } }, readGraph)
}

// PROCESSING means that the live is over and Facebook works on the recording.
const STATUS: Record<string, Broadcast> = { UNPUBLISHED: 'waiting', LIVE: 'live', LIVE_STOPPED: 'ending', PROCESSING: 'ended', VOD: 'ended', SCHEDULED_EXPIRED: 'gone', SCHEDULED_CANCELED: 'gone' }
const FIELDS = 'id,status,title,description,live_views,permalink_url,video{id},ingest_streams{stream_id,is_master,stream_health}'

/** OBS wants the address and the key in two boxes: everything up to /rtmp/, and the rest with its question mark. */
export function splitAddress(address: string): { server: string; key: string } | null {
  const cut = address.lastIndexOf('/rtmp/')
  if (!/^rtmps?:\/\//.test(address) || cut < 0) return null
  const [server, key] = [address.slice(0, cut + 6), address.slice(cut + 6)]
  return key ? { server, key } : null
}
const full = (path: unknown) => (typeof path !== 'string' || !path ? undefined : path.startsWith('/') ? 'https://www.facebook.com' + path : /^https:\/\/([a-z-]+\.)?facebook\.com\//.test(path) ? path : undefined)
const number = (value: unknown) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value))

function healthOf(streams: any[]): { signal: boolean; health: Health | null } {
  const best = streams.map((s) => s?.stream_health).filter((h) => (number(h?.video_bitrate) ?? 0) > 0)[0]
  if (!best) return { signal: false, health: null }
  const issues: Health['issues'] = []
  if (number(best.audio_bitrate) === 0) issues.push({ text: 'No sound arrives. Check the microphone in OBS.' })
  const fps = number(best.video_framerate)
  if (fps !== null && fps > 0 && fps < 15) issues.push({ text: 'The picture stutters. Lower the bitrate in OBS or use a cable instead of Wi-Fi.' })
  // Facebook sends numbers and no judgement, so “ok” is the most that we say.
  return { signal: true, health: { level: issues.length ? 'bad' : 'ok', issues, width: number(best.video_width), height: number(best.video_height), fps: fps === null ? null : Math.round(fps) } }
}

export const facebook: Adapter = {
  rule: LIVE_RULES.facebook,

  async allowed(link) {
    const page = await call(link, { path: `/${link.external}`, query: { fields: 'id,followers_count' } })
    const followers = number(page?.followers_count)
    return followers !== null && followers < 100 ? 'followers' : ''
  },

  async make(link, plan, before, save) {
    let made = { ...before }
    if (!made.externalId) {
      const now = link.app.now()
      const live = await call(link, { method: 'POST', path: `/${link.external}/live_videos`, form: { status: 'UNPUBLISHED', title: plan.title, description: plan.description, stop_on_delete_stream: 'false' } })
      if (!live?.id) throw new Unclear('live_videos without an id')
      // The address of this answer counts. A later question can give another one.
      const address = splitAddress(String(live.secure_stream_url ?? live.stream_url ?? ''))
      save((made = { ...made, externalId: String(live.id), until: now + 24 * HOUR, shown: { title: plan.title, description: plan.description }, ...(address ?? {}) }))
      if (!address) throw new Refused('other', 'live_videos without an address')
    }
    if (!made.watchUrl) {
      const one = await call(link, { path: `/${made.externalId}`, query: { fields: 'permalink_url,video{id}' } }).catch(() => null)
      const url = full(one?.permalink_url)
      if (url) save((made = { ...made, watchUrl: url, videoId: one?.video?.id ? String(one.video.id) : made.videoId }))
    }
  },

  // Hidden previews are in no list. A lost one stays invisible and Facebook removes it after some hours.
  find: async () => 'unknown',

  async change(link, plan, made, what) {
    // A hidden preview has no time, and a Page is always public, so only the words go there.
    const words = { ...(what.title ? { title: plan.title } : {}), ...(what.description ? { description: plan.description } : {}) }
    if (!Object.keys(words).length) return made
    await call(link, { method: 'POST', path: `/${made.externalId}`, form: words })
    return { ...made, shown: { ...made.shown, ...words } }
  },

  async read(link, made) {
    const nothing: Reading = { broadcast: 'gone', word: 'missing', signal: null, health: null, viewers: null, startedAt: null, endedAt: null }
    let one: any
    try {
      one = await call(link, { path: `/${made.externalId}`, query: { fields: FIELDS } })
    } catch (error) {
      if (!(error instanceof Refused) || error.code !== 'gone') throw error
      // Facebook says “not found” as well when the token belongs to another Page, so this is checked before we believe it.
      const me = await call(link, { path: '/me', query: { fields: 'id' } })
      if (String(me?.id) !== link.external) throw new Refused('auth', 'token of another Page')
      return nothing
    }
    const word = String(one?.status ?? '')
    const known = STATUS[word] ?? 'unknown'
    const { signal, health } = healthOf(Array.isArray(one?.ingest_streams) ? one.ingest_streams : (one?.ingest_streams?.data ?? []))
    const broadcast = known === 'live' && !signal ? 'armed' : known
    return {
      broadcast,
      word,
      shown: { ...(typeof one?.title === 'string' ? { title: one.title } : {}), ...(typeof one?.description === 'string' ? { description: one.description } : {}) },
      signal: known === 'waiting' || known === 'live' ? signal : null,
      health,
      viewers: broadcast === 'live' ? number(one.live_views) : null,
      // broadcast_start_time is set when the live is made, so it proves nothing. Our own first sight counts.
      startedAt: null,
      endedAt: null,
      ...(broadcast === 'ended' ? { aired: true } : {}),
      watchUrl: full(one?.permalink_url),
      videoId: one?.video?.id ? String(one.video.id) : undefined,
    }
  },

  async start(link, made) {
    await call(link, { method: 'POST', path: `/${made.externalId}`, form: { status: 'LIVE_NOW' } })
  },
  async end(link, made) {
    await call(link, { method: 'POST', path: `/${made.externalId}`, form: { end_live_video: 'true' } })
  },
  async remove(link, made) {
    await call(link, { method: 'DELETE', path: `/${made.externalId}` })
  },

  async results(link, made) {
    if (!made.videoId) return {}
    const report = await call(link, { path: `/${made.videoId}/video_insights`, query: { metric: 'total_video_views_live' } }).catch(() => null)
    const views = number(report?.data?.find((one: any) => one?.name === 'total_video_views_live')?.values?.[0]?.value)
    return views === null ? {} : { views }
  },
}
