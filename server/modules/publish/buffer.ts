import { open } from 'node:fs/promises'
import type { Config } from '../../core/config.ts'
import type { PostContent } from '../../../shared/posts.ts'
import type { Platform } from '../../../shared/platforms.ts'
import { remindsOnly, type Channel, type PublishOptions } from '../../../shared/publish.ts'
import { cut } from '../../../shared/text.ts'

/**
 * Buffer's API, and the only file that knows its names. Two kinds of failure, and everything else rests on keeping them apart:
 * a Refusal means that Buffer said no, so nothing happened. Silence means that nobody knows: what was asked may have happened.
 */
export type Why =
  /** The key is wrong or has expired. */
  | 'key'
  /** The key may not do this. */
  | 'rights'
  /** Too many requests. `wait` says how long. */
  | 'busy'
  /** The plan has no room. */
  | 'full'
  /** Buffer does not have this post or channel. */
  | 'gone'
  /** The post cannot be changed any more. */
  | 'late'
  /** Something about the post itself. */
  | 'post'
  /** Something about a file. */
  | 'file'
  /** Buffer did not understand us. */
  | 'bug'

export class Refusal extends Error {
  why: Why
  wait: number | null
  constructor(why: Why, said = '', wait: number | null = null) {
    super(said)
    this.name = 'Refusal'
    this.why = why
    this.wait = wait
  }
}
export class Silence extends Error {
  constructor(said = '') {
    super(said)
    this.name = 'Silence'
  }
}

/** What is left of Buffer's request limits, for each of its windows. */
export type Budget = { window: number; limit: number; left: number; resetAt: number }[]
/** A key that is ready to use. `heard` runs after every answer. */
export type Line = { config: Pick<Config, 'mode' | 'endpoints'>; key: string; now: () => number; heard?: (budget: Budget) => void }

const READ = 20_000
const WRITE = 30_000
const PIECE = 8 * 1024 * 1024
const PIECE_PATIENCE = 75_000
/** The longest that one request to create a post can take, with some room. Before that, “not there” means nothing. */
export const VERDICT = 130_000

function address(line: Line, what: 'graphql' | 'uploads') {
  const double = line.config.endpoints.buffer
  if (double) return what === 'graphql' ? double : new URL('/uploads', double).href
  // Tests and the demo never leave this computer.
  if (line.config.mode === 'test' || line.config.mode === 'demo') throw new Silence()
  return what === 'graphql' ? 'https://api.buffer.com/graphql' : 'https://uploads.buffer.com/uploads'
}

type Answer = { status: number; headers: Headers; text: string }
async function call(line: Line, url: string, method: string, headers: Record<string, string>, body: BodyInit | null, patience: number): Promise<Answer> {
  let answer: Answer
  try {
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${line.key}`, ...headers }, body, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(patience) })
    answer = { status: res.status, headers: res.headers, text: await res.text() }
  } catch {
    throw new Silence()
  }
  const { status } = answer
  if (status === 401) throw new Refusal('key')
  if (status === 403) throw new Refusal('rights')
  if (status === 429) throw new Refusal('busy', '', retryAfter(answer.headers.get('retry-after'), line.now()))
  if (status >= 500) throw new Silence()
  return answer
}

/** Seconds or a date, never more than a day. */
export function retryAfter(value: string | null, now: number): number {
  const seconds = Number(value)
  const wait = value && Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - now : NaN
  return Number.isFinite(wait) ? Math.min(86_400_000, Math.max(1000, wait)) : 60_000
}

/** `RateLimit-Policy: "15m"; q=150; w=900` and `RateLimit: "15m"; r=98; t=897`, one entry for each window. */
export function budgetOf(headers: Headers, now: number): Budget {
  const read = (name: string) =>
    (headers.get(name) ?? '').split(',').map((part) => {
      const [first, ...rest] = part.split(';').map((s) => s.trim())
      return { name: first.replace(/"/g, ''), ...Object.fromEntries(rest.map((r) => r.split('=')).map(([k, v]) => [k, Number(v)])) } as { name: string; q?: number; w?: number; r?: number; t?: number }
    })
  const policy = read('ratelimit-policy')
  const out: Budget = []
  for (const one of read('ratelimit')) {
    const rule = policy.find((p) => p.name === one.name)
    if (rule?.q && rule.w && Number.isFinite(one.r) && Number.isFinite(one.t)) out.push({ window: rule.w, limit: rule.q, left: one.r!, resetAt: now + one.t! * 1000 })
  }
  if (!out.length && headers.has('x-ratelimit-limit')) {
    const [limit, left, reset] = ['limit', 'remaining', 'reset'].map((n) => Number(headers.get('x-ratelimit-' + n)))
    if (limit > 0 && Number.isFinite(left) && reset > 0) out.push({ window: 0, limit, left, resetAt: reset * 1000 })
  }
  return out
}

async function ask(line: Line, query: string, variables: Record<string, unknown> = {}, patience = READ): Promise<any> {
  const answer = await call(line, address(line, 'graphql'), 'POST', { 'Content-Type': 'application/json' }, JSON.stringify({ query, variables }), patience)
  let body: any
  try {
    body = JSON.parse(answer.text)
  } catch {
    throw new Silence()
  }
  line.heard?.(budgetOf(answer.headers, line.now()))
  const { data, errors } = body ?? {}
  const error = Array.isArray(errors) ? errors[0] : null
  const code = error?.extensions?.code
  const said = typeof error?.message === 'string' ? error.message.slice(0, 500) : ''
  // Warnings can come along with an answer. A real error leaves out the answer itself.
  if (answer.status === 200 && data && Object.values(data).every((v) => v !== null)) return data
  if (code === 'GRAPHQL_VALIDATION_FAILED' || code === 'BAD_USER_INPUT' || answer.status === 400) throw new Refusal('bug', said)
  if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') throw new Refusal('rights', said)
  if (code === 'RATE_LIMIT_EXCEEDED') throw new Refusal('busy', '', retryAfter(answer.headers.get('retry-after'), line.now()))
  if (code === 'NOT_FOUND' || (answer.status === 200 && data && !error)) throw new Refusal('gone', said)
  throw new Silence(said)
}

/** The answer to a change comes in `data`, also when Buffer refuses. Only the type that says success is one. */
function settled(out: any, success: string): any {
  if (out?.__typename === success) return out
  const said = typeof out?.message === 'string' ? out.message.slice(0, 500) : ''
  switch (out?.__typename) {
    case 'InvalidInputError':
      throw new Refusal('post', said)
    case 'LimitReachedError':
      throw new Refusal('full', said, Date.parse(out.usageLimit?.resetsAt ?? '') || null)
    case 'NotFoundError':
      throw new Refusal('gone', said)
    case 'UnauthorizedError':
      throw new Refusal('rights', said)
    case 'VoidMutationError':
      throw new Refusal('late', said)
    default:
      // UnexpectedError, RestProxyError, and types that did not exist when this was written: it may have happened anyway.
      throw new Silence(said)
  }
}

/* ---- Accounts and channels ---- */

export type Place = { id: string; name: string; organizations: { id: string; name: string; room: number | null }[] }

export async function readPlace(line: Line): Promise<Place> {
  const { account } = await ask(line, 'query GetOrganizations { account { id name organizations { id name limits { scheduledPosts } } } }')
  return {
    id: String(account.id),
    name: String(account.name ?? ''),
    organizations: (account.organizations ?? []).map((o: any) => ({ id: String(o.id), name: String(o.name ?? ''), room: Number(o.limits?.scheduledPosts) || null })),
  }
}

const CHANNEL = 'id name displayName service type organizationId externalLink isDisconnected isLocked isQueuePaused hasActiveMemberDevice'
const toChannel = (c: any): Channel => ({
  id: String(c.id),
  organizationId: String(c.organizationId),
  service: String(c.service ?? ''),
  type: String(c.type ?? ''),
  name: String(c.name ?? ''),
  title: String(c.displayName || c.name || ''),
  link: /^https:\/\//.test(c.externalLink ?? '') ? c.externalLink : '',
  disconnected: !!c.isDisconnected,
  locked: !!c.isLocked,
  paused: !!c.isQueuePaused,
  phone: !!c.hasActiveMemberDevice,
})

export async function readChannels(line: Line, organizationId: string): Promise<Channel[]> {
  const { channels } = await ask(line, `query GetChannels($input: ChannelsInput!) { channels(input: $input) { ${CHANNEL} } }`, { input: { organizationId } })
  return channels.map(toChannel)
}

/* ---- What Buffer has ---- */

export type Seen = {
  id: string
  status: string
  text: string
  dueAt: number | null
  sentAt: number | null
  createdAt: number | null
  channelId: string
  /** 'automatic', or 'notification' when a person gets a reminder. */
  way: string
  reminder: string
  link: string
  /** 'api' for posts that an app made, 'buffer' for posts from Buffer's own pages. */
  via: string
  error: string
  files: string[]
}
const POST = 'id status text dueAt sentAt createdAt channelId schedulingType notificationStatus externalLink via error { message } assets { id }'
const when = (value: unknown) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null)
const toSeen = (p: any): Seen => ({
  id: String(p.id),
  status: String(p.status ?? ''),
  text: String(p.text ?? ''),
  dueAt: when(p.dueAt),
  sentAt: when(p.sentAt),
  createdAt: when(p.createdAt),
  channelId: String(p.channelId ?? ''),
  way: String(p.schedulingType ?? ''),
  reminder: String(p.notificationStatus ?? ''),
  link: /^https:\/\//.test(p.externalLink ?? '') ? p.externalLink : '',
  via: String(p.via ?? ''),
  error: p.error ? String(p.error.message ?? '').slice(0, 500) || '-' : '',
  files: (p.assets ?? []).map((a: any) => String(a?.id ?? '')).filter(Boolean),
})

export type Window = { organizationId: string; channelIds: string[]; due?: [number, number]; created?: number }
/** Every post of these channels in the window, with the state of all channels, in as few requests as possible. */
export async function look(line: Line, window: Window): Promise<{ posts: Seen[]; channels: Channel[]; whole: boolean }> {
  const iso = (ms: number) => new Date(ms).toISOString()
  const input = {
    organizationId: window.organizationId,
    sort: window.due ? [{ field: 'dueAt', direction: 'asc' }] : [{ field: 'createdAt', direction: 'desc' }],
    filter: {
      channelIds: window.channelIds,
      ...(window.due ? { dueAt: { start: iso(window.due[0]), end: iso(window.due[1]) } } : {}),
      ...(window.created ? { createdAt: { start: iso(window.created) } } : {}),
    },
  }
  const list = `posts(first: 100, after: $after, input: $input) { edges { node { ${POST} } } pageInfo { endCursor hasNextPage } }`
  const posts: Seen[] = []
  let channels: Channel[] = []
  let after: string | null = null
  for (let page = 0; page < 10; page++) {
    const data: any = await ask(
      line,
      page
        ? `query MorePosts($input: PostsInput!, $after: String) { ${list} }`
        : `query Look($input: PostsInput!, $after: String, $channels: ChannelsInput!) { ${list} channels(input: $channels) { ${CHANNEL} } }`,
      page ? { input, after } : { input, after, channels: { organizationId: window.organizationId } },
    )
    posts.push(...data.posts.edges.map((e: any) => toSeen(e.node)))
    if (!page) channels = data.channels.map(toChannel)
    const info: any = data.posts.pageInfo
    if (!info?.hasNextPage || !info.endCursor || info.endCursor === after) return { posts, channels, whole: true }
    after = info.endCursor
  }
  return { posts, channels, whole: false }
}

/** One post, or null when Buffer says that it does not exist. */
export async function readPost(line: Line, id: string): Promise<Seen | null> {
  try {
    const { post } = await ask(line, `query GetPost($input: PostInput!) { post(input: $input) { ${POST} } }`, { input: { id } })
    return toSeen(post)
  } catch (error) {
    if (error instanceof Refusal && error.why === 'gone') return null
    throw error
  }
}

/**
 * What Buffer's state means for us. “Sent” alone is not proof: Buffer also says it after a reminder on somebody's phone.
 */
export type Outcome = 'waiting' | 'leaving' | 'live' | 'no-link' | 'reminded' | 'failed' | 'drafted' | 'unknown'
export function outcomeOf(seen: Pick<Seen, 'status' | 'way' | 'reminder' | 'link'>): Outcome {
  switch (seen.status) {
    case 'scheduled':
      return 'waiting'
    case 'sending':
      return 'leaving'
    case 'sent':
      if (seen.link || seen.reminder === 'markedAsPublished') return 'live'
      return seen.way === 'notification' ? 'reminded' : 'no-link'
    case 'error':
      return 'failed'
    case 'draft':
    case 'needs_approval':
      return 'drafted'
    default:
      return 'unknown'
  }
}

/* ---- Files ---- */

export type Sending = { url: string; offset: number }
/**
 * Hands a file to Buffer in pieces of 8 MB. It stops when `until` is reached and continues at the same place the next time, also
 * after a restart. Nothing public happens here: Buffer throws away a file that no post uses.
 */
export async function sendFile(
  line: Line,
  organizationId: string,
  file: { path: string; name: string; bytes: number },
  from: Sending | null,
  keep: (state: Sending | null) => void,
  until: number,
): Promise<{ id: string; status: string } | null> {
  const uploads = address(line, 'uploads')
  const tus = { 'Tus-Resumable': '1.0.0' }
  const type = { 'Content-Type': 'application/offset+octet-stream' }
  const b64 = (text: string) => Buffer.from(text).toString('base64')
  const handle = await open(file.path)
  try {
    let state = from
    for (;;) {
      const offset = state?.offset ?? 0
      const piece = Buffer.alloc(Math.min(PIECE, file.bytes - offset))
      const { bytesRead } = await handle.read(piece, 0, piece.length, offset)
      if (bytesRead !== piece.length) throw new Refusal('file')
      const answer = state
        ? await call(line, state.url, 'PATCH', { ...tus, ...type, 'Upload-Offset': String(offset) }, piece as unknown as BodyInit, PIECE_PATIENCE)
        : await call(
            line,
            uploads,
            'POST',
            { ...tus, ...type, 'Upload-Length': String(file.bytes), 'Upload-Metadata': `filename ${b64(file.name)},organizationId ${b64(organizationId)}` },
            piece as unknown as BodyInit,
            PIECE_PATIENCE,
          )
      if ([404, 409, 410, 423].includes(answer.status) && state) {
        // Buffer forgot this upload or counts differently. Starting again costs time, and nothing else.
        keep((state = null))
        throw new Silence()
      }
      if (answer.status >= 400) throw new Refusal('file', reasonIn(answer.text))
      if (answer.status >= 300) throw new Silence()
      const done = offset + piece.length >= file.bytes
      if (done) {
        const asset = parse(answer.text)
        keep(null)
        if (!asset?.id) throw new Silence()
        return { id: String(asset.id), status: String(asset.status ?? 'processing') }
      }
      const next = Number(answer.headers.get('upload-offset'))
      state = { url: state?.url ?? partAddress(uploads, answer.headers.get('location')), offset: next > offset ? next : offset + piece.length }
      keep(state)
      if (Date.now() >= until) return null
    }
  } finally {
    await handle.close()
  }
}

/** The key goes along with every piece, so the address must stay at Buffer. */
function partAddress(uploads: string, location: string | null): string {
  if (!location) throw new Silence()
  const url = new URL(location, uploads)
  if (url.origin !== new URL(uploads).origin && !(url.protocol === 'https:' && url.hostname.endsWith('.buffer.com'))) throw new Silence()
  return url.href
}
const parse = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const reasonIn = (text: string) => {
  const body = parse(text)
  return String(body?.message ?? body?.error ?? '').slice(0, 300)
}

/** 'processing', 'ready', 'failed', or nothing when Buffer has thrown the file away. */
export async function readFiles(line: Line, organizationId: string, ids: string[]): Promise<Record<string, string>> {
  const { assets } = await ask(line, 'query GetAssets($first: Int, $input: AssetsInput!) { assets(first: $first, input: $input) { edges { node { id status } } } }', {
    first: ids.length,
    input: { ids, organizationId },
  })
  return Object.fromEntries(assets.edges.map((e: any) => [String(e.node.id), String(e.node.status)]))
}

/* ---- Changing something ---- */

/** Exactly the approved post, in the fields that its network needs. */
export function postInput(content: PostContent & { platform: Platform }, channel: Pick<Channel, 'id' | 'service' | 'type'>, files: string[], at: number | null): Record<string, unknown> {
  const { format } = content
  // Anybody can write anything into these, so each one is checked where it is used.
  const options = content.options as PublishOptions
  const reminder = remindsOnly(channel.service, channel.type)
  const story = format === 'story'
  const comment = content.firstComment.trim() ? { firstComment: content.firstComment } : {}
  const card = content.link && !content.media.length ? { linkAttachment: { url: content.link } } : {}
  const ai = options.aiGenerated === true ? { isAiGenerated: true } : {}
  const metadata = ((): Record<string, unknown> | null => {
    switch (channel.service) {
      case 'instagram':
        if (channel.type.toLowerCase() === 'profile') return { instagram: { type: 'post', shouldShareToFeed: true } }
        return { instagram: { type: story ? 'story' : format === 'reel' ? 'reel' : 'post', shouldShareToFeed: !story && options.shareToFeed !== false, ...(story ? {} : comment), ...ai } }
      case 'facebook':
        if (format === 'reel' || story) return { facebook: { type: format } }
        return { facebook: { type: 'post', ...(reminder ? {} : { ...comment, ...card }) } }
      case 'tiktok': {
        const tiktok = { ...ai, ...(options.paidPartnership === true ? { isBrandedContent: true } : options.ownBusiness === true ? { isBrandOrganic: true } : {}) }
        return Object.keys(tiktok).length ? { tiktok } : null
      }
      case 'youtube':
        return {
          youtube: {
            type: format === 'video' ? 'regularVideo' : 'short',
            title: content.title,
            categoryId: /^\d{1,2}$/.test(String(options.category ?? '')) ? String(options.category) : '26',
            privacy: ['public', 'unlisted', 'private'].includes(String(options.privacy)) ? options.privacy : 'public',
            madeForKids: options.madeForKids === true,
            notifySubscribers: options.notifySubscribers !== false,
            ...ai,
          },
        }
      case 'threads':
        return Object.keys(card).length || options.topic ? { threads: { ...card, ...(options.topic ? { topic: cut(String(options.topic), 50) } : {}) } } : null
      case 'linkedin':
        return Object.keys({ ...comment, ...card }).length ? { linkedin: { ...comment, ...card } } : null
      case 'twitter':
        return Object.keys(ai).length ? { twitter: ai } : null
      default:
        return null
    }
  })()
  const cover = ['instagram', 'tiktok'].includes(channel.service) && Number.isFinite(options.coverMs) ? { metadata: { thumbnailOffset: Math.max(0, Math.round(Number(options.coverMs))) } } : {}
  return {
    channelId: channel.id,
    schedulingType: reminder ? 'notification' : 'automatic',
    ...(at === null ? { mode: 'shareNow' } : { mode: 'customScheduled', dueAt: new Date(at).toISOString() }),
    // Nobody sees the words of a story, and Buffer has no place for them.
    ...(content.caption && !(story && !reminder) ? { text: content.caption } : {}),
    assets: content.media.map((m, i) => {
      const id = files[i]
      if (m.kind === 'video') return { video: { id, ...cover } }
      if (m.kind === 'document') return { document: { id, title: content.title } }
      return { image: { id, ...(m.alt.trim() ? { metadata: { altText: m.alt } } : {}) } }
    }),
    ...(metadata ? { metadata } : {}),
  }
}

/** Buffer has no way to say “only once”. After Silence, look for the post before you ever call this again. */
export async function create(line: Line, input: Record<string, unknown>): Promise<{ id: string }> {
  const { createPost } = await ask(
    line,
    `mutation CreatePost($input: CreatePostInput!) { createPost(input: $input) { __typename
      ... on PostActionSuccess { post { id status dueAt } }
      ... on LimitReachedError { usageLimit { resetsAt } }
      ... on MutationError { message } } }`,
    { input },
    WRITE,
  )
  const { post } = settled(createPost, 'PostActionSuccess')
  if (!post?.id) throw new Silence()
  return { id: String(post.id) }
}

export async function move(line: Line, id: string, at: number): Promise<void> {
  const { editPost } = await ask(
    line,
    `mutation EditPost($input: EditPostInput!) { editPost(input: $input) { __typename ... on PostActionSuccess { post { id status dueAt } } ... on MutationError { message } } }`,
    { input: { id, mode: 'customScheduled', dueAt: new Date(at).toISOString() } },
    WRITE,
  )
  settled(editPost, 'PostActionSuccess')
}

export async function remove(line: Line, id: string): Promise<void> {
  const { deletePost } = await ask(
    line,
    `mutation DeletePost($input: DeletePostInput!) { deletePost(input: $input) { __typename ... on DeletePostSuccess { id } ... on MutationError { message } } }`,
    { input: { id } },
    WRITE,
  )
  settled(deletePost, 'DeletePostSuccess')
}

/** Sends a post that Buffer already has. Asking twice is safe: the second time Buffer says that it is on its way. */
export async function publishNow(line: Line, id: string): Promise<void> {
  const { publishPostNow } = await ask(
    line,
    `mutation PublishPostNow($input: PublishPostNowInput!) { publishPostNow(input: $input) { __typename ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`,
    { input: { id } },
    WRITE,
  )
  if (publishPostNow?.__typename === 'UnauthorizedError') throw new Refusal('late', String(publishPostNow.message ?? ''))
  settled(publishPostNow, 'PostActionSuccess')
}
