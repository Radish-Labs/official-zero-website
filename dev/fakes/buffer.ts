import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

/**
 * A small Buffer for the demo and the tests. It has a memory, does its work at the right time whether anybody looks or not, and
 * refuses what the real one refuses: unknown fields, missing ones, wrong values, files that are not ready, times in the past, a
 * full plan, too many requests. POST /_control makes it fail in every way that we have to survive.
 *
 * It listens on this computer only and never sends anything anywhere.
 */
export const KEYS = { zero: 'demo-buffer-key-zero-2027', 'jenang-gemi': 'demo-buffer-key-jenang-gemi-2027', zfit: 'demo-buffer-key-zfit-2027' }

export type Fault = {
  /** createPost, editPost, deletePost, publishPostNow, posts, post, channels, account, assets, upload. Empty: anything. */
  op?: string
  /** lost: never arrives. mute: arrives and is done, but the answer gets lost. answer: this answer and nothing is done. refuse: an error type in a 200 answer. slow: waits first. */
  how: 'lost' | 'mute' | 'answer' | 'refuse' | 'slow'
  status?: number
  headers?: Record<string, string>
  body?: unknown
  /** For refuse: UnexpectedError, LimitReachedError, … */
  type?: string
  message?: string
  /** For refuse: Buffer says no and does it all the same. */
  did?: boolean
  ms?: number
  times?: number
}
type Channel = { id: string; organizationId: string; service: string; type: string; name: string; displayName: string; isDisconnected: boolean; isLocked: boolean; isQueuePaused: boolean; hasActiveMemberDevice: boolean }
type Asset = { id: string; organizationId: string; type: 'image' | 'video' | 'document'; name: string; bytes: number; readyAt: number; failed?: boolean }
type Post = {
  id: string
  channelId: string
  organizationId: string
  status: string
  text: string
  dueAt: number | null
  sentAt: number | null
  createdAt: number
  updatedAt: number
  shareMode: string
  schedulingType: string
  notificationStatus: string | null
  link: string | null
  linkAt: number | null
  error: { message: string; rawError: null; supportUrl: null } | null
  assets: string[]
  metadata: unknown
  via: string
}
type Account = { id: string; name: string; key: string; scope: 'all' | 'no-files' | 'expired'; organizations: { id: string; name: string }[] }

const LINK = /https?:\/\/\S+/g
/** Each network counts in its own way: a line break is two on Instagram, Threads counts bytes, and links have one length on two of them. */
function size(service: string, text: string): number {
  if (service === 'instagram') return text.replaceAll('\n', '  ').length
  if (service === 'threads') return Buffer.byteLength(text)
  if (service === 'linkedin') return text.replace(LINK, 'l'.repeat(24)).length
  if (service !== 'twitter') return text.length
  const signs = [...new Intl.Segmenter().segment(text.replace(LINK, 'l'.repeat(23)))].map((one) => one.segment)
  return signs.reduce((sum, sign) => sum + (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(sign) ? 2 : sign.length), 0)
}

const FIRST = () => ({
  accounts: [
    { id: 'acc_zero', name: 'Tim ZERO', key: KEYS.zero, scope: 'all', organizations: [{ id: 'org_zero', name: 'ZERO Foods' }] },
    { id: 'acc_jg', name: 'Tim Jenang Gemi', key: KEYS['jenang-gemi'], scope: 'all', organizations: [{ id: 'org_jg', name: 'Jenang Gemi' }] },
    { id: 'acc_zfit', name: 'Tim ZFIT', key: KEYS.zfit, scope: 'all', organizations: [{ id: 'org_zfit', name: 'ZFIT' }] },
  ] as Account[],
  channels: [
    ['ch_zero_ig', 'org_zero', 'instagram', 'business', 'zerofoods.demo', 'ZERO'],
    ['ch_zero_tt', 'org_zero', 'tiktok', 'business', 'zerofoods.demo', 'ZERO'],
    ['ch_zero_fb', 'org_zero', 'facebook', 'page', 'ZERO Foods Demo', 'ZERO Foods'],
    ['ch_zero_yt', 'org_zero', 'youtube', 'account', 'zerofoods.demo', 'ZERO'],
    ['ch_zero_resep', 'org_zero', 'instagram', 'business', 'zeroresep.demo', 'ZERO Resep'],
    ['ch_jg_ig', 'org_jg', 'instagram', 'business', 'jenanggemi.demo', 'Jenang Gemi'],
    ['ch_jg_tt', 'org_jg', 'tiktok', 'business', 'jenanggemi.demo', 'Jenang Gemi'],
    ['ch_jg_fb', 'org_jg', 'facebook', 'page', 'Jenang Gemi Demo', 'Jenang Gemi'],
    ['ch_zfit_ig', 'org_zfit', 'instagram', 'profile', 'zfit.demo', 'ZFIT'],
    ['ch_zfit_tt', 'org_zfit', 'tiktok', 'business', 'zfit.demo', 'ZFIT'],
    ['ch_zfit_th', 'org_zfit', 'threads', 'profile', 'zfit.demo', 'ZFIT'],
  ].map(
    ([id, organizationId, service, type, name, displayName]): Channel => ({ id, organizationId, service, type, name, displayName, isDisconnected: false, isLocked: false, isQueuePaused: false, hasActiveMemberDevice: true }),
  ),
  posts: [] as Post[],
  assets: {} as Record<string, Asset>,
  parts: {} as Record<string, { organizationId: string; name: string; bytes: number; got: number }>,
  faults: [] as Fault[],
  /** Requests by name, for tests that hold the budget. */
  asked: [] as { op: string; at: number; account: string }[],
  /** What the network refuses at publishing time: posts with these words, and with `file` only as long as that file is in them. */
  refusals: [] as { contains: string; file?: string; message: string }[],
  room: 50,
  limits: { quarter: 450, day: 1800, month: 9000 },
  assetMs: 3000,
  sendMs: 3000,
  linkMs: 0,
  shift: 0,
  down: false,
})
export type State = ReturnType<typeof FIRST>
export type Fake = { url: string; state: State; control(body: Record<string, any>): unknown; close(): Promise<void> }

/** `now` lets a test share its own clock. `file` keeps the posts over a restart of the demo. */
export async function start(port: number, options: { now?: () => number; home?: string; file?: string } = {}): Promise<Fake> {
  const file = options.file ?? (port ? join(options.home ?? (process.env.APP_HOME || '.demo'), 'fake-buffer.json') : '')
  let state = FIRST()
  if (file && existsSync(file)) state = { ...state, ...JSON.parse(readFileSync(file, 'utf8')), faults: [], down: false }
  const now = () => (options.now ?? Date.now)() + state.shift
  const keep = () => {
    if (file && existsSync(dirname(file))) writeFileSync(file, JSON.stringify(state))
  }
  const newId = () => randomBytes(12).toString('hex')

  /** What Buffer does by itself. */
  function work() {
    const t = now()
    for (const p of state.posts) {
      const channel = state.channels.find((c) => c.id === p.channelId)!
      if (p.status === 'scheduled' && p.dueAt !== null && p.dueAt <= t && !channel.isQueuePaused) p.status = 'sending'
      if (p.status !== 'sending' || t < Math.max(p.dueAt ?? 0, p.createdAt) + state.sendMs) continue
      const no = channel.isDisconnected ? 'The connection to this account was lost.' : state.refusals.find((r) => p.text.includes(r.contains) && (!r.file || p.assets.some((id) => state.assets[id]?.name.startsWith(r.file!))))?.message
      if (no) Object.assign(p, { status: 'error', error: { message: no, rawError: null, supportUrl: null } })
      else if (p.schedulingType === 'notification') Object.assign(p, { status: 'sent', sentAt: t, notificationStatus: 'notified' })
      else Object.assign(p, { status: 'sent', sentAt: Math.max(p.dueAt ?? 0, p.createdAt) + state.sendMs, linkAt: t + state.linkMs, link: `https://example.com/${channel.service}/${channel.name.replace(/\W+/g, '')}/${p.id.slice(0, 8)}` })
      p.updatedAt = t
    }
  }

  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())
  const assetOut = (id: string) => {
    const a = state.assets[id]
    const status = !a || a.failed ? 'failed' : now() >= a.readyAt ? 'ready' : 'processing'
    const type = a?.type ?? 'image'
    return { __typename: { image: 'ImageAsset', video: 'VideoAsset', document: 'DocumentAsset' }[type], id, type, status, mimeType: `${type}/x`, source: `https://example.com/${id}`, thumbnail: null, image: { width: 1080, height: 1080 }, video: { width: 1080, height: 1920, durationMs: 15000 }, document: { numPages: 1 } }
  }
  const postOut = (p: Post) => {
    const channel = state.channels.find((c) => c.id === p.channelId)!
    const early = ['scheduled', 'draft', 'needs_approval', 'error'].includes(p.status)
    return {
      __typename: 'Post',
      ...p,
      dueAt: iso(p.dueAt),
      sentAt: iso(p.sentAt),
      createdAt: iso(p.createdAt),
      updatedAt: iso(p.updatedAt),
      channelService: channel.service,
      externalLink: p.link && now() >= (p.linkAt ?? 0) ? p.link : null,
      allowedActions: early ? ['updatePost', 'deletePost', 'publishPostNow'] : [],
      assets: p.assets.map(assetOut),
      tags: [],
      // Nothing before a post is sent, and nothing new afterwards: the numbers of the demo come from its seed.
      metrics: p.status === 'sent' ? [] : null,
    }
  }
  const channelOut = (c: Channel) => ({ __typename: 'Channel', ...c, avatar: 'https://example.com/a.png', timezone: 'Asia/Jakarta', serviceId: 's' + c.id, externalLink: `https://example.com/${c.service}/${c.name.replace(/\W+/g, '')}`, allowedActions: [], postingSchedule: [], metadata: null, createdAt: iso(0), updatedAt: iso(0) })

  /** The checks of createPost and editPost. The words are ours, because the real ones are not known. */
  function wrong(input: any, channel: Channel, old?: Post): string {
    const { service } = channel
    const reminder = (service === 'instagram' && channel.type === 'profile') || (service === 'facebook' && channel.type === 'group')
    const either = ['instagram', 'tiktok', 'youtube'].includes(service) && !reminder
    if (channel.isLocked) return 'This channel is locked.'
    if (channel.isDisconnected) return 'This channel needs to be reconnected.'
    if (input.schedulingType === 'automatic' && reminder) return 'This channel only supports notification publishing.'
    if (input.schedulingType === 'notification' && !reminder && !either) return 'This channel does not support notification publishing.'
    if (input.mode === 'customScheduled' && !input.dueAt) return 'dueAt is required for customScheduled.'
    if (input.mode && input.mode !== 'customScheduled' && input.dueAt) return 'dueAt is only valid with customScheduled.'
    if (input.dueAt && !(Date.parse(input.dueAt) > now())) return 'The scheduled time must be in the future.'
    if (old && !['scheduled', 'draft', 'error', 'needs_approval'].includes(old.status)) return 'This post can no longer be edited.'
    if (old && input.assets === undefined && input.metadata === undefined && input.text === undefined) return ''
    const assets: any[] = input.assets ?? []
    const kinds: string[] = []
    for (const one of assets) {
      const keys = Object.keys(one).filter((k) => one[k] != null)
      if (keys.length !== 1) return 'Each asset needs exactly one of image, video or document.'
      const body = one[keys[0]]
      if (body.url) return 'Attaching by url is no longer supported. Upload the file and attach it by id.'
      if (keys[0] === 'video' && body.thumbnailUrl) return 'Custom video thumbnails are not supported.'
      if (body.metadata?.thumbnailOffset != null && !['instagram', 'tiktok', 'pinterest'].includes(service)) return 'thumbnailOffset is not supported for this channel.'
      const asset = body.id && state.assets[body.id]
      if (!asset || asset.organizationId !== channel.organizationId) return 'Asset not found.'
      if (asset.failed || now() < asset.readyAt) return 'Asset is not ready.'
      if (asset.type !== keys[0]) return `Asset ${body.id} is not of type ${keys[0]}.`
      kinds.push(keys[0])
    }
    const metadata = input.metadata ?? {}
    const extra = Object.keys(metadata).filter((k) => metadata[k] != null && k !== service)
    if (extra.length) return `Metadata for ${extra[0]} does not match the channel.`
    const mine = metadata[service]
    const text = input.text ?? ''
    const videos = kinds.filter((k) => k === 'video').length
    const longest: Record<string, number> = { instagram: 2196, facebook: 5000, tiktok: 2200, youtube: 5000, threads: 500, twitter: 280, linkedin: 3000 }
    if (size(service, text) > (longest[service] ?? 500)) return 'The text is too long for this channel.'
    if (size(service, mine?.firstComment ?? '') > ({ instagram: 2200, facebook: 5000, linkedin: 1248 }[service] ?? 0)) return 'The first comment is too long for this channel.'
    if (mine?.linkAttachment && assets.length) return 'A link attachment cannot be combined with media.'
    if (!text && !assets.length) return 'Post is empty.'
    if (service === 'instagram') {
      const problems = [...(assets.length ? [] : ['Instagram posts require at least one image or video.']), ...(mine ? [] : ['Instagram posts require a type (post, story, or reel).'])]
      if (problems.length) return `Invalid post: ${problems.join(', ')}`
      if (!['post', 'reel', 'story'].includes(mine.type)) return 'Instagram posts require a type (post, story, or reel).'
      if (mine.type === 'reel' && (assets.length !== 1 || !videos)) return 'A reel needs exactly one video.'
      if (mine.type === 'story' && assets.length !== 1) return 'A story needs exactly one image or video.'
      if (mine.type === 'story' && mine.firstComment) return 'Stories do not support a first comment.'
      if (assets.length > 10) return 'Instagram allows up to 10 images.'
    }
    if (service === 'facebook') {
      if (!mine) return 'Facebook posts require a type.'
      if (mine.type !== 'post' && mine.firstComment) return 'firstComment is not supported for reels and stories.'
      if (mine.type === 'reel' && (assets.length !== 1 || !videos)) return 'A reel needs exactly one video.'
      if (mine.type === 'story' && assets.length !== 1) return 'A story needs exactly one image or video.'
    }
    if (service === 'tiktok' && (!assets.length || (videos && assets.length > 1))) return 'TikTok posts need images or one video.'
    if (service === 'tiktok' && assets.length > 10) return 'TikTok allows up to 10 images.'
    if (service === 'youtube' && input.schedulingType === 'automatic') {
      if (videos !== 1 || assets.length !== 1) return 'YouTube posts need one video.'
      if (!mine?.title || !mine.categoryId) return 'YouTube posts require a title and a category.'
      if (mine.title.length > 100 || /[<>]/.test(mine.title + text)) return 'The title or description is not valid.'
    }
    if (service === 'linkedin' && kinds.includes('document') && kinds.length > 1) return 'A document must be the only attachment.'
    return ''
  }

  const no = (__typename: string, message: string, more = {}) => ({ __typename, message, ...more })
  const roots: Record<string, (args: any, who: Account) => unknown> = {
    account: (_, who) => ({ ...who, email: 'demo@example.com', timezone: 'Asia/Jakarta', organizations: who.organizations.map((o) => ({ ...o, channelCount: state.channels.filter((c) => c.organizationId === o.id).length, ownerEmail: 'demo@example.com', limits: { channels: 10, members: 5, scheduledPosts: state.room, scheduledStoriesPerChannel: 100, scheduledThreadsPerChannel: 100, tags: 100 } })) }),
    channels: ({ input }, who) => (mineOrg(who, input.organizationId), state.channels.filter((c) => c.organizationId === input.organizationId && (input.filter?.isLocked == null || c.isLocked === input.filter.isLocked)).map(channelOut)),
    channel: ({ input }, who) => channelOut(ownChannel(who, input.id) ?? missing()),
    post: ({ input }, who) => postOut(ownPost(who, input.id) ?? missing()),
    posts: ({ first, after, input }, who) => {
      mineOrg(who, input.organizationId)
      const f = input.filter ?? {}
      const inside = (value: number | null, range?: { start?: string; end?: string }) => !range || (value !== null && (!range.start || value >= Date.parse(range.start)) && (!range.end || value <= Date.parse(range.end)))
      const list = state.posts.filter(
        (p) => p.organizationId === input.organizationId && (!f.channelIds || f.channelIds.includes(p.channelId)) && (!f.status || f.status.includes(p.status)) && inside(p.dueAt, f.dueAt) && inside(p.createdAt, f.createdAt),
      )
      for (const { field, direction } of [...(input.sort ?? [])].reverse()) list.sort((a: any, b: any) => ((a[field] ?? 0) - (b[field] ?? 0)) * (direction === 'asc' ? 1 : -1))
      // Without `first` the real one was seen to return a single post.
      const size = Math.min(100, first ?? 1)
      const from = after ? Number(Buffer.from(after, 'base64').toString()) : 0
      const page = list.slice(from, from + size)
      const cursor = (i: number) => Buffer.from(String(i)).toString('base64')
      return { edges: page.map((p, i) => ({ cursor: cursor(from + i + 1), node: postOut(p) })), pageInfo: { startCursor: cursor(from), endCursor: page.length ? cursor(from + page.length) : null, hasNextPage: from + size < list.length, hasPreviousPage: from > 0 } }
    },
    assets: ({ input }, who) => {
      mineOrg(who, input.organizationId)
      return { edges: input.ids.filter((id: string) => state.assets[id]?.organizationId === input.organizationId).map((id: string) => ({ node: assetOut(id) })), pageInfo: { startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false } }
    },
    dailyPostingLimits: ({ input }) => input.channelIds.map((channelId: string) => ({ channelId, sent: 0, scheduled: 0, limit: 50, isAtLimit: false })),
    createPost: ({ input }, who) => {
      const channel = ownChannel(who, input.channelId)
      if (!channel) return no('NotFoundError', 'Channel not found.')
      const bad = wrong(input, channel)
      if (bad) return no('InvalidInputError', bad)
      const waiting = state.posts.filter((p) => p.channelId === channel.id && p.status === 'scheduled').length
      if (input.mode === 'customScheduled' && waiting >= state.room) return no('LimitReachedError', `You have reached the limit of ${state.room} scheduled posts for this channel.`, { usageLimit: null })
      const t = now()
      const post: Post = {
        id: newId(), channelId: channel.id, organizationId: channel.organizationId, status: input.saveToDraft ? 'draft' : input.mode === 'shareNow' ? 'sending' : 'scheduled',
        text: input.text ?? '', dueAt: input.dueAt ? Date.parse(input.dueAt) : t, sentAt: null, createdAt: t, updatedAt: t, shareMode: input.mode, schedulingType: input.schedulingType,
        notificationStatus: null, link: null, linkAt: null, error: null, assets: (input.assets ?? []).map((a: any) => (a.image ?? a.video ?? a.document).id), metadata: input.metadata ?? null, via: 'api',
      }
      state.posts.push(post)
      return { __typename: 'PostActionSuccess', post: postOut(post) }
    },
    editPost: ({ input }, who) => {
      const post = ownPost(who, input.id)
      if (!post) return no('NotFoundError', 'Post not found.')
      const bad = wrong(input, state.channels.find((c) => c.id === post.channelId)!, post)
      if (bad) return no('InvalidInputError', bad)
      if (input.dueAt) Object.assign(post, { dueAt: Date.parse(input.dueAt), status: 'scheduled', error: null })
      if (input.text !== undefined) post.text = input.text ?? ''
      if (input.assets) post.assets = input.assets.map((a: any) => (a.image ?? a.video ?? a.document).id)
      post.updatedAt = now()
      return { __typename: 'PostActionSuccess', post: postOut(post) }
    },
    deletePost: ({ input }, who) => {
      const post = ownPost(who, input.id)
      if (!post) return no('VoidMutationError', 'Post not found.')
      if (['sending', 'sent'].includes(post.status)) return no('VoidMutationError', 'This post was already published.')
      state.posts = state.posts.filter((p) => p !== post)
      return { __typename: 'DeletePostSuccess', id: post.id }
    },
    publishPostNow: ({ input }, who) => {
      const post = ownPost(who, input.id)
      if (!post) return no('NotFoundError', 'Post not found.')
      if (['sending', 'sent'].includes(post.status)) return no('UnauthorizedError', 'This post cannot be published now.')
      Object.assign(post, { status: 'sending', dueAt: now(), updatedAt: now(), error: null })
      return { __typename: 'PostActionSuccess', post: postOut(post) }
    },
  }
  const mineOrg = (who: Account, id: string) => who.organizations.some((o) => o.id === id) || stop('FORBIDDEN', 'Not authorized')
  const ownChannel = (who: Account, id: string) => state.channels.find((c) => c.id === id && who.organizations.some((o) => o.id === c.organizationId))
  const ownPost = (who: Account, id: string) => state.posts.find((p) => p.id === id && who.organizations.some((o) => o.id === p.organizationId))
  const missing = (): never => stop('NOT_FOUND', 'Not found')

  /** Three windows at once, as at Buffer. Requests that are refused for this reason do not count. */
  function budget(who: Account) {
    const t = now()
    const windows = [
      ['15m', 900, state.limits.quarter],
      ['24h', 86_400, state.limits.day],
      ['30d', 2_592_000, state.limits.month],
    ] as const
    let over = 0
    const used = windows.map(([name, w, q]) => {
      const inside = state.asked.filter((a) => a.account === who.id && a.op !== 'upload' && a.at > t - w * 1000)
      const reset = inside.length ? Math.ceil((inside[0].at + w * 1000 - t) / 1000) : w
      if (inside.length >= q) over = Math.max(over, reset)
      return { name, w, q, r: Math.max(0, q - inside.length - 1), t: reset }
    })
    return {
      over,
      headers: {
        'RateLimit-Policy': used.map((u) => `"${u.name}"; q=${u.q}; w=${u.w}`).join(', '),
        RateLimit: used.map((u) => `"${u.name}"; r=${u.r}; t=${u.t}`).join(', '),
      },
    }
  }

  async function answer(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    const body = await bytes(req)
    const says = (status: number, value: unknown, headers: Record<string, string> = {}) => void res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(status === 204 ? undefined : JSON.stringify(value))
    if (path === '/_control') {
      if (req.method === 'GET') return work(), says(200, { ...state, now: now() })
      return says(200, control(JSON.parse(body.toString() || '{}')) ?? { ok: true })
    }
    work()
    const upload = path.startsWith('/uploads')
    let request: Request | null = null
    let op = 'upload'
    if (!upload) {
      if (path !== '/graphql' || req.method !== 'POST') return says(404, { message: 'Not found' })
      try {
        const sent = JSON.parse(body.toString())
        request = read(sent.query, sent.variables ?? {})
        op = request.fields[0].name
      } catch (error) {
        // A wrong key is noticed before the document is read.
        if (keyOf(req)) return says(400, { errors: [{ message: (error as Error).message, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] })
      }
    }
    const at = state.faults.findIndex((f) => !f.op || f.op === op)
    const fault = at < 0 ? null : state.faults[at]
    if (fault && --fault.times! <= 0) state.faults.splice(at, 1)
    if (state.down || fault?.how === 'lost') return void req.socket.destroy()
    const who = keyOf(req)
    state.asked.push({ op, at: now(), account: who?.id ?? '' })
    if (state.asked.length > 5000) state.asked.splice(0, 1000)
    if (fault?.how === 'answer') return says(fault.status ?? 200, fault.body ?? {}, fault.headers)
    if (fault?.how === 'slow') await new Promise((done) => setTimeout(done, fault.ms ?? 1000))
    if (!who || who.scope === 'expired') return says(401, { message: 'Unauthorized' })
    if (upload) {
      if (who.scope === 'no-files') return says(403, { error: 'insufficient_scope' }, { 'WWW-Authenticate': 'Bearer error="insufficient_scope", scope="assets:write"' })
      return tus(req, res, path, body, who, says, fault?.how === 'mute')
    }
    const { over, headers } = budget(who)
    if (over) {
      state.asked.pop()
      return says(429, { errors: [{ message: 'Too many requests from this client. Please try again later.', extensions: { code: 'RATE_LIMIT_EXCEEDED', window: '15m' } }] }, { ...headers, 'Retry-After': String(over) })
    }
    if (!request) return says(400, { errors: [{ message: 'Bad request', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] })
    let data: Record<string, unknown> | null = {}
    let errors: unknown[] | undefined
    try {
      for (const field of request.fields) {
        const refused = fault?.how === 'refuse' && field.name === op
        if (!refused || fault!.did) data[field.alias] = pick(roots[field.name](field.args, who), field, KINDS)
        if (refused) data[field.alias] = pick(no(fault!.type ?? 'UnexpectedError', fault!.message ?? 'Something went wrong.', { usageLimit: null }), field, KINDS)
      }
    } catch (error) {
      if (!(error instanceof Stop)) throw error
      data = null
      errors = [{ message: error.message, extensions: { code: error.code } }]
    }
    work()
    keep()
    if (fault?.how === 'mute') return void req.socket.destroy()
    says(200, { data, ...(errors ? { errors } : {}) }, headers)
  }

  const keyOf = (req: IncomingMessage) => state.accounts.find((a) => req.headers.authorization === `Bearer ${a.key}`)

  /** Resumable uploads in pieces (tus 1.0.0). The last piece answers with the asset. */
  function tus(req: IncomingMessage, res: ServerResponse, path: string, body: Buffer, who: Account, says: (status: number, value: unknown, headers?: Record<string, string>) => void, mute: boolean) {
    if (req.headers['tus-resumable'] !== '1.0.0') return says(412, { message: 'Tus-Resumable is missing' })
    if (state.asked.filter((a) => a.op === 'upload' && a.at > now() - 60_000 && a.account === who.id).length > 300) return says(429, {}, { 'Retry-After': '30' })
    if (req.headers['content-type'] !== 'application/offset+octet-stream') return says(415, { message: 'Wrong content type' })
    let id = path.split('/')[2] ?? ''
    if (req.method === 'POST' && !id) {
      const facts = Object.fromEntries(String(req.headers['upload-metadata'] ?? '').split(',').map((p) => p.trim().split(' ')).map(([k, v]) => [k, Buffer.from(v ?? '', 'base64').toString()]))
      const size = Number(req.headers['upload-length'])
      if (!facts.filename || !who.organizations.some((o) => o.id === facts.organizationId) || !(size > 0)) return says(400, { message: 'Upload-Metadata needs filename and organizationId' })
      const type = kindOf(facts.filename)
      if (!type) return says(415, { message: 'Unsupported file type' })
      if (size > { image: 10, video: 1024, document: 100 }[type] * 1024 * 1024) return says(413, { message: 'File is too large' })
      id = newId()
      state.parts[id] = { organizationId: facts.organizationId, name: facts.filename, bytes: size, got: 0 }
    } else if (req.method !== 'PATCH' || !state.parts[id]) return says(404, { message: 'Not found' })
    else if (Number(req.headers['upload-offset']) !== state.parts[id].got) return says(409, { message: 'Offset does not match' })
    const part = state.parts[id]
    part.got += body.length
    if (part.got > part.bytes) return says(400, { message: 'Too many bytes' })
    if (mute) return void req.socket.destroy()
    if (part.got < part.bytes) return says(req.method === 'POST' ? 201 : 204, {}, { Location: `/uploads/${id}`, 'Upload-Offset': String(part.got), 'Tus-Resumable': '1.0.0' })
    delete state.parts[id]
    const type = kindOf(part.name)!
    const asset: Asset = { id: 'as' + newId(), organizationId: part.organizationId, type, name: part.name, bytes: part.bytes, readyAt: now() + (type === 'video' ? state.assetMs : 0) }
    state.assets[asset.id] = asset
    says(req.method === 'POST' ? 201 : 200, assetOut(asset.id), { 'Upload-Offset': String(part.bytes), 'Tus-Resumable': '1.0.0' })
  }

  /** What POST /_control understands. Tests call it directly. */
  function control(body: Record<string, any>) {
    if (body.reset) state = Object.assign(state, FIRST())
    for (const fault of [body.fail ?? []].flat() as Fault[]) state.faults.push({ times: 1, ...fault })
    for (const name of ['room', 'assetMs', 'sendMs', 'linkMs', 'down', 'refusals', 'limits'] as const) if (body[name] !== undefined) Object.assign(state, { [name]: body[name] })
    if (body.advance) state.shift += Number(body.advance)
    if (body.key) Object.assign(state.accounts.find((a) => a.id === body.key.account || a.key === body.key.key) ?? {}, { ...(body.key.scope ? { scope: body.key.scope } : {}), ...(body.key.becomes ? { key: body.key.becomes } : {}) })
    if (body.channel) Object.assign(state.channels.find((c) => c.id === body.channel.id) ?? {}, body.channel)
    if (body.post) Object.assign(state.posts.find((p) => p.id === body.post.id) ?? {}, body.post)
    if (body.remove) state.posts = state.posts.filter((p) => p.id !== body.remove)
    if (body.loseAssets) state.assets = {}
    work()
    keep()
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((error) => {
      console.error('fake Buffer:', error)
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end('{}')
    })
  })
  await new Promise<void>((done, failed) => server.once('error', failed).listen(port, '127.0.0.1', done))
  server.unref()
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/graphql`,
    get state() {
      return state
    },
    control,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(() => done()))),
  }
}

const kindOf = (name: string): Asset['type'] | null => (/\.(jpe?g|png|webp|heic|gif)$/i.test(name) ? 'image' : /\.(mov|mp4|m4v|avi|webm)$/i.test(name) ? 'video' : /\.pdf$/i.test(name) ? 'document' : null)
async function bytes(req: IncomingMessage) {
  const parts: Buffer[] = []
  for await (const part of req) parts.push(part as Buffer)
  return Buffer.concat(parts)
}
class Stop extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
const stop = (code: string, message: string): never => {
  throw new Stop(code, message)
}

/* ---- As much GraphQL as Buffer's checks need ---- */

type Field = { name: string; alias: string; args: any; fields: Field[]; on: string | null; type: string }
type Request = { fields: Field[] }

/** The part of Buffer's schema that a dashboard touches. `!` is required, `[]` a list. */
const POST_FIELDS =
  'id:ID! allowedActions:[String!]! channelId:ID! channelService:String! dueAt:DateTime externalLink:String isCustomScheduled:Boolean metrics:[PostMetric!] metricsUpdatedAt:DateTime notificationStatus:String schedulingType:String sentAt:DateTime sharedNow:Boolean shareMode:String! status:String! text:String! via:String! createdAt:DateTime! updatedAt:DateTime! assets:[Asset!]! error:PostError tags:[Tag!]!'
const TYPES: Record<string, Record<string, string>> = Object.fromEntries(
  Object.entries({
    Query: 'account:Account! channels:[Channel!]! channel:Channel! post:Post! posts:PostsPage! assets:AssetsPage! dailyPostingLimits:[DailyLimit!]!',
    Mutation: 'createPost:PostActionPayload! editPost:PostActionPayload! deletePost:DeletePostPayload! publishPostNow:PublishPostNowPayload!',
    Account: 'id:ID! name:String email:String! timezone:String organizations:[Organization!]!',
    Organization: 'id:ID! name:String! channelCount:Int! ownerEmail:String! limits:Limits!',
    Limits: 'channels:Int! members:Int! scheduledPosts:Int! scheduledStoriesPerChannel:Int! scheduledThreadsPerChannel:Int! tags:Int!',
    Channel:
      'id:ID! name:String! displayName:String service:String! type:String! avatar:String! timezone:String! organizationId:ID! serviceId:String! externalLink:String isDisconnected:Boolean! isLocked:Boolean! isQueuePaused:Boolean! hasActiveMemberDevice:Boolean! allowedActions:[String!]! postingSchedule:[Slots!]! createdAt:DateTime! updatedAt:DateTime!',
    Slots: 'day:String! times:[String!]! paused:Boolean!',
    Post: POST_FIELDS,
    PostError: 'message:String! rawError:String supportUrl:String',
    PostMetric: 'type:String! name:String! value:Float! unit:String',
    Tag: 'id:ID! name:String! color:String!',
    PostsPage: 'edges:[PostEdge!]! pageInfo:PageInfo!',
    PostEdge: 'cursor:String! node:Post!',
    PageInfo: 'startCursor:String endCursor:String hasNextPage:Boolean! hasPreviousPage:Boolean!',
    AssetsPage: 'edges:[AssetEdge!]! pageInfo:PageInfo!',
    AssetEdge: 'cursor:String! node:Asset!',
    Asset: 'id:ID type:String! status:String! mimeType:String! source:String! thumbnail:String',
    ImageAsset: 'id:ID type:String! status:String! mimeType:String! source:String! thumbnail:String image:Size!',
    VideoAsset: 'id:ID type:String! status:String! mimeType:String! source:String! thumbnail:String video:Movie!',
    DocumentAsset: 'id:ID type:String! status:String! mimeType:String! source:String! thumbnail:String document:Pages!',
    Size: 'width:Int! height:Int!',
    Movie: 'width:Int! height:Int! durationMs:Int',
    Pages: 'numPages:Int!',
    DailyLimit: 'channelId:ID! sent:Int! scheduled:Int! limit:Int isAtLimit:Boolean!',
    PostActionPayload: '',
    DeletePostPayload: '',
    PublishPostNowPayload: '',
    PostActionSuccess: 'post:Post!',
    DeletePostSuccess: 'id:ID!',
    MutationError: 'message:String!',
    InvalidInputError: 'message:String!',
    NotFoundError: 'message:String!',
    UnauthorizedError: 'message:String!',
    UnexpectedError: 'message:String!',
    VoidMutationError: 'message:String!',
    RestProxyError: 'message:String! code:String link:String',
    LimitReachedError: 'message:String! usageLimit:UsageLimit',
    UsageLimit: 'name:String! limit:Int! used:Int! scope:String! resetsAt:DateTime',
  }).map(([name, fields]) => [name, Object.fromEntries(fields.split(' ').filter(Boolean).map((f) => f.split(/:(.*)/).slice(0, 2)))]),
)
const ERRORS = ['InvalidInputError', 'LimitReachedError', 'NotFoundError', 'UnauthorizedError', 'UnexpectedError', 'RestProxyError']
/** Which real types a union or an interface can be. */
const KINDS: Record<string, string[]> = {
  PostActionPayload: ['PostActionSuccess', ...ERRORS],
  PublishPostNowPayload: ['PostActionSuccess', 'NotFoundError', 'UnauthorizedError', 'UnexpectedError', 'RestProxyError'],
  DeletePostPayload: ['DeletePostSuccess', 'VoidMutationError'],
  MutationError: [...ERRORS, 'VoidMutationError'],
  Asset: ['ImageAsset', 'VideoAsset', 'DocumentAsset'],
}
const ARGS: Record<string, Record<string, string>> = {
  channels: { input: 'ChannelsInput!' },
  channel: { input: 'ChannelInput!' },
  post: { input: 'PostInput!' },
  posts: { first: 'Int', after: 'String', input: 'PostsInput!' },
  assets: { first: 'Int', after: 'String', input: 'AssetsInput!' },
  dailyPostingLimits: { input: 'DailyPostingLimitsInput!' },
  createPost: { input: 'CreatePostInput!' },
  editPost: { input: 'EditPostInput!' },
  deletePost: { input: 'DeletePostInput!' },
  publishPostNow: { input: 'PublishPostNowInput!' },
}
const POST_KIND = 'carousel|event|ghost_post|offer|post|reel|regularVideo|short|story|thread|whats_new'
const MODE = 'addToQueue|customScheduled|shareNext|shareNow'
const INPUTS: Record<string, Record<string, string>> = {
  ChannelsInput: { organizationId: 'ID!', filter: 'ChannelsFilter' },
  ChannelsFilter: { isLocked: 'Boolean', product: 'analyze|buffer|comments|engage|publish|startPage' },
  ChannelInput: { id: 'ID!' },
  PostInput: { id: 'ID!' },
  DeletePostInput: { id: 'ID!' },
  PublishPostNowInput: { id: 'ID!' },
  AssetsInput: { ids: '[ID!]!', organizationId: 'ID!' },
  DailyPostingLimitsInput: { channelIds: '[ID!]!', date: 'DateTime' },
  PostsInput: { organizationId: 'ID!', filter: 'PostsFilter', sort: '[PostSort!]' },
  PostSort: { field: 'dueAt|createdAt!', direction: 'asc|desc!' },
  PostsFilter: { channelIds: '[ID!]', status: '[draft|error|needs_approval|scheduled|sending|sent!]', dueAt: 'DateRange', createdAt: 'DateRange', startDate: 'DateTime', endDate: 'DateTime', dueAtPresence: 'absent|present', tagIds: '[ID!]' },
  DateRange: { start: 'DateTime', end: 'DateTime' },
  CreatePostInput: { channelId: 'ID!', schedulingType: 'automatic|notification!', mode: MODE + '!', dueAt: 'DateTime', text: 'String', assets: '[AssetInput!]', metadata: 'PostInputMetaData', tagIds: '[ID!]', saveToDraft: 'Boolean', needsApproval: 'Boolean', ideaId: 'ID', draftId: 'ID', aiAssisted: 'Boolean', source: 'String' },
  EditPostInput: { id: 'ID!', schedulingType: 'automatic|notification', mode: MODE, dueAt: 'DateTime', text: 'String', assets: '[AssetInput!]', metadata: 'PostInputMetaData', tagIds: '[ID!]', saveToDraft: 'Boolean', approvalChange: 'request|revert', ideaId: 'ID', draftId: 'ID', aiAssisted: 'Boolean', source: 'String' },
  AssetInput: { image: 'ImageInput', video: 'VideoInput', document: 'DocumentInput' },
  ImageInput: { id: 'ID', url: 'String', thumbnailUrl: 'String', metadata: 'ImageMeta' },
  ImageMeta: { altText: 'String!', animatedThumbnail: 'String' },
  VideoInput: { id: 'ID', url: 'String', thumbnailUrl: 'String', metadata: 'VideoMeta' },
  VideoMeta: { thumbnailOffset: 'Int', title: 'String' },
  DocumentInput: { id: 'ID', url: 'String', thumbnailUrl: 'String', title: 'String!' },
  LinkInput: { url: 'String!', title: 'String', description: 'String', thumbnail: 'LinkThumb' },
  LinkThumb: { id: 'ID', url: 'String' },
  PostInputMetaData: { instagram: 'InstagramMeta', facebook: 'FacebookMeta', tiktok: 'TiktokMeta', youtube: 'YoutubeMeta', threads: 'ThreadsMeta', twitter: 'TwitterMeta', linkedin: 'LinkedinMeta' },
  InstagramMeta: { type: POST_KIND + '!', shouldShareToFeed: 'Boolean!', firstComment: 'String', link: 'String', collaborators: '[String!]', isAiGenerated: 'Boolean' },
  FacebookMeta: { type: 'post|reel|story!', firstComment: 'String', linkAttachment: 'LinkInput' },
  TiktokMeta: { title: 'String', isAiGenerated: 'Boolean', isBrandedContent: 'Boolean', isBrandOrganic: 'Boolean' },
  YoutubeMeta: { title: 'String', categoryId: 'String', type: POST_KIND, privacy: 'private|public|unlisted', license: 'creativeCommon|youtube', madeForKids: 'Boolean', embeddable: 'Boolean', notifySubscribers: 'Boolean', isAiGenerated: 'Boolean' },
  ThreadsMeta: { type: POST_KIND, topic: 'String', locationId: 'String', locationName: 'String', linkAttachment: 'LinkInput' },
  TwitterMeta: { isAiGenerated: 'Boolean' },
  LinkedinMeta: { firstComment: 'String', linkAttachment: 'LinkInput' },
}

/** Checks a value against an input type. Unknown fields, missing ones and wrong values are errors, as at Buffer. */
function checkInput(type: string, value: unknown, path: string) {
  const required = type.endsWith('!')
  const inner = required ? type.slice(0, -1) : type
  if (value === undefined || value === null) {
    if (required) throw new Error(`Field "${path}" of required type "${type}" was not provided.`)
    return
  }
  if (inner.startsWith('[')) {
    if (!Array.isArray(value)) throw new Error(`"${path}" must be a list.`)
    value.forEach((v, i) => checkInput(inner.slice(1, -1), v, `${path}.${i}`))
    return
  }
  const fields = INPUTS[inner]
  if (fields) {
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected type "${inner}" at "${path}" to be an object.`)
    for (const key of Object.keys(value)) if (!Object.hasOwn(fields, key)) throw new Error(`Field "${key}" is not defined by type "${inner}".`)
    for (const [key, kind] of Object.entries(fields)) checkInput(kind, (value as any)[key], `${path}.${key}`)
    return
  }
  const ok = { ID: typeof value === 'string' && value !== '', String: typeof value === 'string', Int: Number.isInteger(value), Boolean: typeof value === 'boolean', DateTime: typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)) }[inner]
  if (ok === undefined ? !inner.split('|').includes(value as string) : !ok) throw new Error(`Value ${JSON.stringify(value)} does not exist in or fit "${inner}" at "${path}".`)
}

function read(source: string, variables: Record<string, unknown>): Request {
  const tokens = source.match(/\.\.\.|[{}()[\]:!$=,]|"[^"]*"|-?\d+|\w+/g) ?? []
  let i = 0
  const next = () => tokens[i++]
  const take = (what: string) => {
    if (tokens[i] !== what) throw new Error(`Syntax Error: Expected "${what}", found "${tokens[i] ?? 'end'}".`)
    i++
  }
  const kind = tokens[i] === '{' ? 'query' : next()
  if (!['query', 'mutation'].includes(kind)) throw new Error(`Syntax Error: Unexpected "${kind}".`)
  if (tokens[i] !== '{' && tokens[i] !== '(') i++
  const declared: Record<string, string> = {}
  if (tokens[i] === '(') {
    i++
    while (tokens[i] !== ')') {
      if (tokens[i] === ',') {
        i++
        continue
      }
      take('$')
      const name = next()
      take(':')
      let type = ''
      while (/^[\w[\]!]+$/.test(tokens[i]) && tokens[i] !== '$') type += next()
      declared[name] = type
    }
    i++
  }
  for (const name of Object.keys(variables)) if (!declared[name]) throw new Error(`Variable "$${name}" is not defined.`)
  const used = new Set<string>()
  const selection = (parent: string): Field[] => {
    take('{')
    const out: Field[] = []
    while (tokens[i] !== '}') {
      if (tokens[i] === undefined) throw new Error('Syntax Error: Expected Name, found <EOF>.')
      if (tokens[i] === ',') {
        i++
        continue
      }
      if (tokens[i] === '...') {
        i++
        take('on')
        const on = next()
        if (!TYPES[on]) throw new Error(`Unknown type "${on}".`)
        const mine = KINDS[parent] ?? [parent]
        if (!(KINDS[on] ?? [on]).some((k) => mine.includes(k))) throw new Error(`Fragment cannot be spread here as objects of type "${parent}" can never be of type "${on}".`)
        out.push(...selection(on).map((f) => ({ ...f, on: f.on ?? on })))
        continue
      }
      let name = next()
      let alias = name
      if (tokens[i] === ':') {
        i++
        name = next()
      }
      const type = name === '__typename' ? 'String!' : TYPES[parent][name]
      if (!type) throw new Error(`Cannot query field "${name}" on type "${parent}".`)
      const args: Record<string, unknown> = {}
      const known = parent === 'Query' || parent === 'Mutation' ? (ARGS[name] ?? {}) : {}
      if (tokens[i] === '(') {
        i++
        while (tokens[i] !== ')') {
          if (tokens[i] === ',') {
            i++
            continue
          }
          const arg = next()
          if (!known[arg]) throw new Error(`Unknown argument "${arg}" on field "${name}".`)
          take(':')
          if (tokens[i] === '$') {
            i++
            const variable = next()
            if (!declared[variable]) throw new Error(`Variable "$${variable}" is not defined.`)
            if (declared[variable].replace(/!$/, '') !== known[arg].replace(/!$/, '') || (known[arg].endsWith('!') && !declared[variable].endsWith('!'))) throw new Error(`Variable "$${variable}" of type "${declared[variable]}" used in position expecting type "${known[arg]}".`)
            used.add(variable)
            args[arg] = variables[variable]
          } else args[arg] = JSON.parse(next())
        }
        i++
      }
      for (const [arg, kindOfArg] of Object.entries(known)) checkInput(kindOfArg, args[arg], arg)
      const inner = type.replace(/[[\]!]/g, '')
      const object = Object.hasOwn(TYPES, inner)
      if (object !== (tokens[i] === '{')) throw new Error(object ? `Field "${name}" of type "${type}" must have a selection of subfields.` : `Field "${name}" must not have a selection since type "${type}" has no subfields.`)
      out.push({ name, alias, args, fields: object ? selection(inner) : [], on: null, type: inner })
    }
    i++
    return out
  }
  const fields = selection(kind === 'query' ? 'Query' : 'Mutation')
  if (i < tokens.length) throw new Error(`Syntax Error: Unexpected "${tokens[i]}".`)
  for (const name of Object.keys(declared)) if (!used.has(name)) throw new Error(`Variable "$${name}" is never used.`)
  return { fields }
}

/** Only what was asked for goes out. */
function pick(value: any, field: Field, kinds: Record<string, string[]>): unknown {
  if (Array.isArray(value)) return value.map((v) => pick(v, field, kinds))
  if (value === null || value === undefined || !field.fields.length) return value ?? null
  const out: Record<string, unknown> = {}
  for (const f of field.fields) {
    const type = value.__typename
    if (f.on && type && f.on !== type && !kinds[f.on]?.includes(type)) continue
    out[f.alias] = f.name === '__typename' ? (type ?? field.type) : pick(value[f.name], f, kinds)
  }
  return out
}
