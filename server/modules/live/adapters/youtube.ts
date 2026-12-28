import { LIVE_RULES, type Health, type LivePrivacy, type Shown } from '../../../../shared/live.ts'
import { dayOf, addDays, DAY } from '../../../../shared/time.ts'
import { ask, Refused, Unclear, type Ask } from '../net.ts'
import type { Adapter, Broadcast, Link, Made, Plan, Reading } from './types.ts'

/**
 * YouTube Live Streaming API v3. The way of a live: liveStreams.insert (address and key) → liveBroadcasts.insert → bind → a person
 * starts OBS → streamStatus active → transition(live) by a person → transition(complete).
 * enableAutoStart stays off, so a sound check never goes public by itself. enableMonitorStream is off, because YouTube otherwise
 * demands a test phase before it accepts `live`.
 */
const REASONS: Record<string, string> = {
  liveStreamingNotEnabled: 'live-off',
  livePermissionBlocked: 'blocked',
  insufficientLivePermissions: 'rights',
  insufficientPermissions: 'rights',
  forbidden: 'rights',
  youtubeSignupRequired: 'rights',
  authError: 'auth',
  errorStreamInactive: 'no-signal',
  redundantTransition: 'again',
  invalidTransition: 'wrong-state',
  liveBroadcastNotFound: 'gone',
  liveStreamNotFound: 'gone',
  notFound: 'gone',
  videoNotFound: 'gone',
  concurrentBroadcastsExceedLimit: 'too-many',
  sharedIngestionBroadcastsExceedLimit: 'too-many',
  userRequestsExceedRateLimit: 'busy',
  rateLimitExceeded: 'busy',
  userRateLimitExceeded: 'busy',
  quotaExceeded: 'quota',
  dailyLimitExceeded: 'quota',
  invalidTitle: 'title',
  titleRequired: 'title',
  invalidScheduledStartTime: 'time',
  scheduledStartTimeRequired: 'time',
  modificationNotAllowed: 'wrong-state',
  liveBroadcastBindingNotAllowed: 'wrong-state',
}
export function readGoogle(status: number, body: any): Refused | Unclear {
  const reason = String(body?.error?.errors?.[0]?.reason ?? (typeof body?.error === 'string' ? body.error : (body?.error?.status ?? '')))
  if (reason === 'errorExecutingTransition' || reason === 'backendError' || status >= 500) return new Unclear(`HTTP ${status} ${reason}`)
  if (status === 401) return new Refused('auth', reason, status)
  if (status === 429) return new Refused('busy', reason, status)
  return new Refused(REASONS[reason] ?? (status === 404 ? 'gone' : 'other'), reason, status)
}

/** A 401 means that nothing happened, so asking again with a new token is safe. */
async function call(link: Link, input: Omit<Ask, 'place' | 'token'> & { place?: Ask['place'] }) {
  const go = async (fresh: boolean) => ask(link.app, { place: 'youtube', ...input, token: await link.token(fresh) }, readGoogle)
  try {
    return await go(false)
  } catch (error) {
    if (error instanceof Refused && error.code === 'auth' && error.status === 401) return go(true)
    throw error
  }
}

const LIFE: Record<string, Broadcast> = { created: 'waiting', ready: 'waiting', testStarting: 'waiting', testing: 'waiting', liveStarting: 'starting', live: 'live', complete: 'ended', revoked: 'revoked' }
/** Google sends times like 2027-01-08T12:00:00Z. */
const moment = (text: unknown): number | null => {
  const ms = typeof text === 'string' ? Date.parse(text) : NaN
  return Number.isFinite(ms) ? ms : null
}
/** Counts travel as text. A missing one stays missing. */
const count = (value: unknown): number | null => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value))
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')
const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`

/** The complaints that people can do something about. Everything else shows in YouTube's own words. */
const ISSUES: Record<string, string> = {
  bitrateLow: 'The picture gets too little data. Raise the bitrate in OBS, or check the internet.',
  bitrateHigh: 'The bitrate in OBS is higher than YouTube needs. Lower it.',
  videoIngestionStarved: 'The picture arrives too slowly, so people see it stop. Lower the bitrate or use a cable instead of Wi-Fi.',
  videoIngestionFasterThanRealtime: 'The picture arrives too fast. Restart the stream in OBS.',
  gopSizeLong: 'Set the keyframe interval in OBS to 2 seconds.',
  gopSizeShort: 'Set the keyframe interval in OBS to 2 seconds.',
  gopSizeOver: 'Set the keyframe interval in OBS to 2 seconds.',
  gopMismatch: 'Set the keyframe interval in OBS to 2 seconds.',
  noAudioStream: 'No sound arrives. Check the microphone in OBS.',
  noVideoStream: 'Only sound arrives. Check the camera in OBS.',
  audioBitrateLow: 'The sound has a low quality. Set the audio bitrate in OBS to 128 kbps.',
  audioBitrateHigh: 'The audio bitrate in OBS is too high. Set it to 128 kbps.',
  audioSampleRate: 'Set the sample rate in OBS to 44.1 or 48 kHz.',
  frameRateHigh: 'Set OBS to 30 pictures a second.',
  videoResolutionUnsupported: 'YouTube does not support this picture size. Use 1920 × 1080 or 1280 × 720.',
  videoCodec: 'Choose H.264 as the video encoder in OBS.',
  audioCodec: 'Choose AAC as the audio encoder in OBS.',
}

function healthOf(status: any): Health | null {
  const health = status?.healthStatus
  if (!health) return null
  const level = health.status === 'good' ? 'good' : health.status === 'ok' ? 'ok' : health.status === 'bad' ? 'bad' : 'none'
  const issues: Health['issues'] = []
  for (const issue of Array.isArray(health.configurationIssues) ? health.configurationIssues : []) {
    if (issue?.severity === 'info') continue
    const text = ISSUES[issue?.type]
    const found = text ? { text } : { text: 'YouTube says: {text}', vars: { text: String(issue?.description ?? issue?.reason ?? issue?.type ?? '').slice(0, 200) } }
    if (!issues.some((one) => one.text === found.text)) issues.push(found)
  }
  return { level, issues: issues.slice(0, 4), width: null, height: null, fps: null }
}

const PARTS = 'id,snippet,status,contentDetails,statistics'
const bodyOf = (to: Shown) => ({ title: to.title, description: to.description, scheduledStartTime: iso(to.startsAt) })
/** What a broadcast of YouTube shows. A part that is missing in the answer is left out. */
function shownOf(one: any): Partial<Shown> {
  const { title, description, scheduledStartTime } = one?.snippet ?? {}
  const startsAt = moment(scheduledStartTime)
  const privacy = one?.status?.privacyStatus as LivePrivacy
  return {
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof description === 'string' ? { description } : {}),
    ...(startsAt !== null ? { startsAt } : {}),
    ...(LIVE_RULES.youtube.privacy.includes(privacy) ? { privacy } : {}),
  }
}

export const youtube: Adapter = {
  rule: LIVE_RULES.youtube,

  async allowed(link) {
    try {
      // The cheapest question that YouTube refuses when live streaming is off. It costs 1 unit.
      await call(link, { path: '/youtube/v3/liveBroadcasts', query: { part: 'id', broadcastStatus: 'upcoming', maxResults: 1 } })
      return ''
    } catch (error) {
      if (error instanceof Refused && ['live-off', 'blocked', 'rights'].includes(error.code)) return error.code
      throw error
    }
  },

  async make(link, plan, before, save) {
    let made = { ...before }
    const keep = (more: Made) => save((made = { ...made, ...more }))
    if (!made.streamId) {
      // One key for one live. Nobody who still has an old key can send a picture into a later one.
      const stream = await call(link, {
        method: 'POST',
        path: '/youtube/v3/liveStreams',
        query: { part: 'id,snippet,cdn,contentDetails,status' },
        json: { snippet: { title: `Marketing ${plan.id}` }, cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' }, contentDetails: { isReusable: false } },
      }).catch((error) => {
        // An address without a live is invisible and harmless, so an unclear answer here is simply a failure.
        throw error instanceof Unclear ? new Refused('busy', error.message) : error
      })
      const info = stream?.cdn?.ingestionInfo ?? {}
      const server = info.rtmpsIngestionAddress || info.ingestionAddress
      if (!stream?.id || !server || !info.streamName) throw new Refused('other', 'liveStreams.insert without an address')
      keep({ streamId: stream.id, server, key: info.streamName })
    }
    if (!made.externalId) {
      const { title, description, startsAt, privacy } = plan
      keep({ shown: { title, description, startsAt, privacy } })
      const broadcast = await call(link, {
        method: 'POST',
        path: '/youtube/v3/liveBroadcasts',
        query: { part: 'id,snippet,status,contentDetails' },
        json: {
          snippet: bodyOf(plan),
          status: { privacyStatus: plan.privacy, selfDeclaredMadeForKids: false },
          contentDetails: { enableAutoStart: false, enableAutoStop: false, enableDvr: true, latencyPreference: 'normal', monitorStream: { enableMonitorStream: false, broadcastStreamDelayMs: 0 } },
        },
      })
      if (!broadcast?.id) throw new Unclear('liveBroadcasts.insert without an id')
      keep({ externalId: broadcast.id, watchUrl: watchUrl(broadcast.id) })
    }
    if (!made.bound) {
      // Binding the same two again changes nothing, so this step may simply be repeated.
      const bind = () => call(link, { method: 'POST', path: '/youtube/v3/liveBroadcasts/bind', query: { id: made.externalId, streamId: made.streamId, part: 'id,contentDetails' } })
      const bound = await bind().catch((error) => {
        if (error instanceof Unclear) return bind()
        throw error
      })
      if (bound?.contentDetails?.boundStreamId !== made.streamId) throw new Unclear('bind was not confirmed')
      keep({ bound: true })
    }
    if (plan.cover && !made.cover) keep({ cover: await sendCover(link, made, plan) })
  },

  async find(link, made) {
    const { shown } = made
    // Nothing was sent, so there is nothing to find.
    if (!shown) return 'none'
    let page: string | undefined
    for (let i = 0; i < 4; i++) {
      const list = await call(link, { path: '/youtube/v3/liveBroadcasts', query: { part: 'id,snippet', broadcastStatus: 'upcoming', maxResults: 50, pageToken: page } })
      const found = (list?.items ?? []).find((one: any) => one?.snippet?.title === shown.title && moment(one?.snippet?.scheduledStartTime) === Math.floor((shown.startsAt ?? 0) / 1000) * 1000)
      if (found) return { ...made, externalId: found.id, watchUrl: watchUrl(found.id) }
      page = list?.nextPageToken
      if (!page) break
    }
    return 'none'
  },

  async change(link, plan, made, what) {
    const next = { ...made }
    if (what.title || what.description || what.time || what.privacy) {
      const list = await call(link, { path: '/youtube/v3/liveBroadcasts', query: { part: 'id,snippet,status', id: made.externalId } })
      const now = list?.items?.[0]
      if (!now) throw new Refused('gone', 'liveBroadcasts.list is empty')
      // An update replaces whole parts. What a person changed here goes in, and the rest goes back as YouTube has it now.
      const to: Shown = { title: plan.title, description: plan.description, startsAt: plan.startsAt, privacy: plan.privacy, ...shownOf(now) }
      if (what.title) to.title = plan.title
      if (what.description) to.description = plan.description
      if (what.time) to.startsAt = plan.startsAt
      if (what.privacy) to.privacy = plan.privacy
      await call(link, {
        method: 'PUT',
        path: '/youtube/v3/liveBroadcasts',
        query: { part: 'id,snippet,status' },
        json: { id: made.externalId, snippet: bodyOf(to), status: { privacyStatus: to.privacy } },
      })
      next.shown = to
    }
    // There is a way to replace a cover, but none to take one away.
    if (what.cover && plan.cover) next.cover = await sendCover(link, made, plan)
    return next
  },

  async read(link, made) {
    const list = await call(link, { path: '/youtube/v3/liveBroadcasts', query: { part: PARTS, id: made.externalId } })
    const one = list?.items?.[0]
    const nothing = { signal: null, health: null, viewers: null, startedAt: null, endedAt: null }
    if (!one) return { ...nothing, broadcast: 'gone', word: 'missing' }
    const word = String(one.status?.lifeCycleStatus ?? '')
    const broadcast = LIFE[word] ?? 'unknown'
    const reading: Reading = { ...nothing, broadcast, word, shown: shownOf(one), startedAt: moment(one.snippet?.actualStartTime), endedAt: moment(one.snippet?.actualEndTime), watchUrl: watchUrl(String(one.id)) }
    if (broadcast === 'ended') reading.aired = reading.startedAt !== null
    if (broadcast === 'live') reading.viewers = count(one.statistics?.concurrentViewers)
    if (broadcast !== 'ended' && broadcast !== 'revoked' && made.streamId) {
      const streams = await call(link, { path: '/youtube/v3/liveStreams', query: { part: 'id,status', id: made.streamId } })
      const status = streams?.items?.[0]?.status
      if (status?.streamStatus) reading.signal = status.streamStatus === 'active'
      if (reading.signal) reading.health = healthOf(status)
    }
    return reading
  },

  async start(link, made) {
    await call(link, { method: 'POST', path: '/youtube/v3/liveBroadcasts/transition', query: { id: made.externalId, broadcastStatus: 'live', part: 'id,status' } })
  },
  async end(link, made) {
    await call(link, { method: 'POST', path: '/youtube/v3/liveBroadcasts/transition', query: { id: made.externalId, broadcastStatus: 'complete', part: 'id,status' } })
  },
  async remove(link, made) {
    await call(link, { method: 'DELETE', path: '/youtube/v3/liveBroadcasts', query: { id: made.externalId } })
    // The address has no use without the live. When this fails, it stays behind and nobody sees it.
    if (made.streamId) await call(link, { method: 'DELETE', path: '/youtube/v3/liveStreams', query: { id: made.streamId } }).catch(() => {})
  },

  async results(link, made, live) {
    const out: Awaited<ReturnType<Adapter['results']>> = {}
    const videos = await call(link, { path: '/youtube/v3/videos', query: { part: 'statistics', id: made.externalId } })
    const numbers = videos?.items?.[0]?.statistics
    for (const [ours, theirs] of [['views', 'viewCount'], ['likes', 'likeCount'], ['comments', 'commentCount']] as const) {
      const value = count(numbers?.[theirs])
      if (value !== null) out[ours] = value
    }
    if (live.now - live.endedAt > 2 * DAY) {
      const report = await call(link, {
        place: 'youtube_analytics',
        path: '/v2/reports',
        query: {
          ids: 'channel==' + link.external,
          startDate: addDays(dayOf(live.startedAt), -1),
          endDate: addDays(dayOf(live.endedAt), 1),
          metrics: 'peakConcurrentViewers',
          filters: 'video==' + made.externalId,
        },
      }).catch(() => null)
      const at = (report?.columnHeaders ?? []).findIndex((c: any) => c?.name === 'peakConcurrentViewers')
      const peak = at >= 0 ? count(report?.rows?.[0]?.[at]) : null
      if (peak !== null) out.live_peak = peak
    }
    return out
  },
}

async function sendCover(link: Link, made: Made, plan: Plan): Promise<'sent' | 'failed'> {
  try {
    await call(link, { method: 'POST', path: '/upload/youtube/v3/thumbnails/set', query: { videoId: made.externalId, uploadType: 'media' }, bytes: plan.cover!, timeout: 25_000 })
    return 'sent'
  } catch {
    // The channel may not be allowed to set covers. The live works without one.
    return 'failed'
  }
}
