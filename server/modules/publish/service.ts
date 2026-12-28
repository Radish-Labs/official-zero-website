import { audit, guard, type Ctx } from '../../core/ctx.ts'
import { requirePerson, stampOf } from '../../core/actor.ts'
import { Problem, check } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { getPost, postRow, savePost } from '../posts/service.ts'
import { cleanLink } from '../posts/content.ts'
import type { PostFull } from '../../../shared/posts.ts'
import { MINUTE } from '../../../shared/time.ts'
import { again, enqueue, event, hurry, lastRow, openRow, pull, tidy, wake, whyNot } from './outbox.ts'
import { clearRest, lookAgain } from './line.ts'

/**
 * What a person can do with an approved post. No agent gets here, whatever its connection allows. Each of these is safe to press
 * twice: the second click finds the open delivery and changes nothing.
 */
type Versioned = { version: number }

function person(ctx: Ctx, id: string): Row {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  return postRow(ctx, id)
}
const same = (post: Row, version: number) => {
  if (post.version !== version) throw new Problem(409, 'Somebody changed this post in the meantime. Look at the new version first.', {}, 'stale')
}

/** How long a click waits for Buffer, so that most people see the real answer at once. The job goes on after that. */
const PATIENCE = 9000
async function settleAll(ctx: Ctx, ids: string[]): Promise<PostFull[]> {
  for (const connection of new Set(ids.map((id) => openRow(ctx.db, id)?.connection_id))) if (connection) clearRest(ctx.app, connection)
  wake(ctx.app)
  let timer: NodeJS.Timeout | undefined
  await Promise.race([ctx.app.jobs.run(), new Promise((done) => (timer = setTimeout(done, PATIENCE)))])
  clearTimeout(timer)
  const now = ctx.app.ctx(ctx.actor, ctx.brand)
  return ids.map((id) => getPost(now, id))
}
const settle = async (ctx: Ctx, id: string) => (await settleAll(ctx, [id]))[0]

function put(ctx: Ctx, post: Row, mode: 'time' | 'now', since: number | null = null) {
  const why = whyNot(ctx, post)
  check(!why, why, 409, {}, 'not-ready')
  ctx.db.tx(() => {
    enqueue(ctx, post, mode, stampOf(ctx.actor), since)
    savePost(ctx, post.id, { delivery: 'waiting' })
    audit(ctx, mode === 'now' ? 'post.publish-asked' : 'post.schedule-asked', { type: 'post', id: post.id, name: post.title }, '', { revision: post.revision, at: mode === 'now' ? null : post.scheduled_at })
  })
}

/** Puts an approved post in line for its time. False when it already is. */
async function queueUp(ctx: Ctx, id: string, input: Versioned): Promise<boolean> {
  const post = person(ctx, id)
  if (openRow(ctx.db, id)) return false
  same(post, input.version)
  check(post.scheduled_at, 'Choose a date and time first.', 422, {}, 'no-date')
  check(post.scheduled_at > ctx.now + MINUTE, 'This time has passed. Choose a later one, or publish the post now.', 422, {}, 'past')
  if (post.delivery === 'failed') await tidy(ctx.app, id)
  put(ctx, post, 'time')
  return true
}

/** Hands an approved post to Buffer, which sends it at its time. */
export async function schedulePost(ctx: Ctx, id: string, input: Versioned): Promise<PostFull> {
  await lookAgain(ctx.app, [person(ctx, id).account_id])
  return (await queueUp(ctx, id, input)) ? settle(ctx, id) : getPost(ctx, id)
}

/**
 * The same for several posts, as at the end of a review. Each goes its own way: one that cannot be scheduled says why, and the
 * others go in line all the same.
 */
export async function schedulePosts(ctx: Ctx, list: ({ id: string } & Versioned)[]): Promise<{ posts: PostFull[]; refused: Refused[] }> {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  const refused: Refused[] = []
  await lookAgain(ctx.app, ctx.db.all('SELECT DISTINCT account_id FROM posts WHERE brand_id=? AND id IN (SELECT value FROM json_each(?))', ctx.brand, JSON.stringify(list.map((one) => one.id))).map((one) => one.account_id))
  for (const { id, version } of list) {
    try {
      await queueUp(ctx, id, { version })
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      refused.push({ id, error: error.message, vars: error.vars })
    }
  }
  return { posts: await settleAll(ctx, list.map((one) => one.id).filter((id) => refused.every((one) => one.id !== id))), refused }
}
export type Refused = { id: string; /** An English sentence that is also the translation key. */ error: string; vars: Record<string, string | number> }

export async function publishNow(ctx: Ctx, id: string, input: Versioned): Promise<PostFull> {
  await lookAgain(ctx.app, [person(ctx, id).account_id])
  const post = person(ctx, id)
  const open = openRow(ctx.db, id)
  if (open?.mode === 'now') return getPost(ctx, id)
  same(post, input.version)
  if (open) {
    audit(ctx, 'post.publish-asked', { type: 'post', id, name: post.title }, '', { revision: post.revision, at: null })
    await hurry(ctx, id)
    savePost(ctx, id, { delivery_code: 'sending' })
    return settle(ctx, id)
  }
  const last = post.delivery === 'failed' ? lastRow(ctx.db, id) : undefined
  if (last && (await sendAgain(ctx, post, last))) return settle(ctx, id)
  put(ctx, postRow(ctx, id), 'now', last?.since ?? null)
  return settle(ctx, id)
}

/** The network refused it, but Buffer still has it: then Buffer sends the same post once more, and there is no second one. */
async function sendAgain(ctx: Ctx, post: Row, last: Row): Promise<boolean> {
  const account = ctx.db.get('SELECT connection_id, external_id FROM accounts WHERE id=?', post.account_id)
  const kept = last.code === 'network' && last.external_id && last.digest === post.approved_digest && last.connection_id === account?.connection_id
  const why = whyNot(ctx, post)
  check(!why, why, 409, {}, 'not-ready')
  if (!kept) {
    await tidy(ctx.app, post.id)
    return false
  }
  if (!(await again(ctx, last))) return false
  savePost(ctx, post.id, { delivery: 'scheduled' })
  audit(ctx, 'post.publish-asked', { type: 'post', id: post.id, name: post.title }, '', { again: true })
  return true
}

/**
 * Tries a failed post again, at its time when that is still ahead and otherwise now. When an earlier attempt had no clear answer,
 * the outbox looks at Buffer first. For a post that is on its way, this only stops the waiting.
 */
export async function retryPost(ctx: Ctx, id: string, input: Versioned): Promise<PostFull> {
  const post = person(ctx, id)
  const open = openRow(ctx.db, id)
  if (open) {
    ctx.db.run('UPDATE deliveries SET next_at=? WHERE id=?', ctx.now, open.id)
    return settle(ctx, id)
  }
  check(post.delivery === 'failed', 'There is nothing to try again.', 409)
  same(post, input.version)
  const ahead = post.scheduled_at && post.scheduled_at > ctx.now + MINUTE
  const last = lastRow(ctx.db, id)
  if (!ahead) return publishNow(ctx, id, input)
  await lookAgain(ctx.app, [post.account_id])
  await tidy(ctx.app, id)
  put(ctx, postRow(ctx, id), 'time', last?.since ?? null)
  return settle(ctx, id)
}

/** The post stays approved, and does not go out until a person schedules it again. Auto-publish leaves it alone too. */
export async function takeBackPost(ctx: Ctx, id: string, input: Versioned): Promise<PostFull> {
  const post = person(ctx, id)
  check(post.delivery !== 'live', 'This post is live.', 409, {}, 'live')
  if (post.delivery === 'none') return getPost(ctx, id)
  same(post, input.version)
  await pull(ctx, id, 'taken back')
  ctx.db.tx(() => {
    savePost(ctx, id, { delivery: 'none', delivery_code: '', delivery_note: '', taken_back_at: ctx.now })
    audit(ctx, 'post.taken-back', { type: 'post', id, name: post.title })
  })
  return getPost(ctx.app.ctx(ctx.actor, ctx.brand), id)
}

/** What the post and its delivery said before a person marked it as posted, so that a mistake can be taken back exactly. */
type Mark = { delivery?: string; was?: { post: Row; row: Row | null } }
const markOf = (ctx: Ctx, id: string) => json<Mark>(ctx.db.get("SELECT data FROM post_events WHERE post_id=? AND kind='live' ORDER BY id DESC LIMIT 1", id)?.data, {})
const pick = (row: Row, ...names: string[]): Row => Object.fromEntries(names.map((name) => [name, row[name]]))

/**
 * A person says that the post is online. For accounts that nothing is connected to, for reminders on a phone, and when Buffer sent
 * a post and never gave a link. The history keeps who said so. Marking it again corrects the link and the time.
 */
export function markPosted(ctx: Ctx, id: string, input: Versioned & { url?: string; at?: number }): PostFull {
  const post = person(ctx, id)
  const marked = post.delivery === 'live' && post.delivery_code === 'marked'
  // What the network confirmed is not for anybody to correct.
  if (post.delivery === 'live' && !marked) return getPost(ctx, id)
  const url = cleanLink(input.url ?? '')
  const when = input.at ?? (marked ? post.live_at : ctx.now)
  if (marked && post.live_url === url && post.live_at === when) return getPost(ctx, id)
  same(post, input.version)
  check(post.status === 'approved', 'Approve this post first.', 409, {}, 'not-ready')
  check(when <= ctx.now + MINUTE && when > ctx.now - 400 * 86_400_000, 'Choose a time in the past.', 422)
  const open = openRow(ctx.db, id)
  check(!open || ['reminded', 'no-link', 'unknown', 'off'].includes(open.code), 'This post is still on its way. Take it back first.', 409, {}, 'open')
  // Also the delivery that failed: the post is online, so nothing is left to try again.
  const row = open ?? (post.delivery === 'failed' ? lastRow(ctx.db, id) : undefined)
  const delivery = marked ? markOf(ctx, id).delivery : row?.id
  ctx.db.tx(() => {
    if (delivery) ctx.db.run("UPDATE deliveries SET state='sent', code='', note='', live_at=?, live_url=?, next_at=NULL, updated_at=? WHERE id=?", when, url, ctx.now, delivery)
    savePost(ctx, id, { delivery: 'live', delivery_code: 'marked', delivery_note: '', live_at: when, live_url: url })
    if (marked) event(ctx, post as any, 'corrected', url)
    else event(ctx, post as any, 'live', '', { by: 'hand', url, delivery, was: { post: pick(post, 'delivery', 'delivery_code', 'delivery_note'), row: row ? pick(row, 'state', 'code', 'note') : null } })
    audit(ctx, 'post.marked-posted', { type: 'post', id, name: post.title }, '', { url })
  })
  return getPost(ctx, id)
}

/** The mark was a mistake. The post stands again where it stood before, also when it waits at Buffer for somebody to look. */
export function unmarkPosted(ctx: Ctx, id: string, input: Versioned): PostFull {
  const post = person(ctx, id)
  if (post.delivery !== 'live') return getPost(ctx, id)
  check(post.delivery_code === 'marked', 'The network confirmed that this post is online.', 409, {}, 'live')
  same(post, input.version)
  const { delivery, was } = markOf(ctx, id)
  ctx.db.tx(() => {
    if (delivery && was?.row)
      ctx.db.run("UPDATE deliveries SET state=?, code=?, note=?, live_at=NULL, live_url='', next_at=?, updated_at=? WHERE id=?", was.row.state, was.row.code, was.row.note, was.row.state === 'failed' ? null : ctx.now, ctx.now, delivery)
    savePost(ctx, id, { delivery: 'none', delivery_code: '', delivery_note: '', ...was?.post, live_at: null, live_url: '' })
    event(ctx, post as any, 'unmarked')
    audit(ctx, 'post.mark-removed', { type: 'post', id, name: post.title })
  })
  if (delivery) wake(ctx.app)
  return getPost(ctx, id)
}

/** Other words went out than the approved ones, and now somebody knows. The history keeps what went out. */
export function sawWords(ctx: Ctx, id: string, input: Versioned): PostFull {
  const post = person(ctx, id)
  if (post.delivery !== 'live' || post.delivery_code !== 'edited') return getPost(ctx, id)
  same(post, input.version)
  ctx.db.tx(() => {
    ctx.db.run("UPDATE deliveries SET code='', updated_at=? WHERE post_id=? AND state='sent' AND code='edited'", ctx.now, id)
    savePost(ctx, id, { delivery_code: '', delivery_note: '' })
    audit(ctx, 'post.words-seen', { type: 'post', id, name: post.title })
  })
  return getPost(ctx, id)
}

/** For a post that lies at a Buffer which is not connected any more: a person removed it there. */
export function letGo(ctx: Ctx, id: string, input: Versioned): PostFull {
  const post = person(ctx, id)
  same(post, input.version)
  const open = openRow(ctx.db, id)
  check(open?.code === 'off', 'Take this post back instead.', 409)
  ctx.db.tx(() => {
    ctx.db.run("UPDATE deliveries SET state='recalled', note='removed by hand', next_at=NULL, updated_at=? WHERE id=?", ctx.now, open.id)
    savePost(ctx, id, { delivery: 'none', delivery_code: '', delivery_note: '', external_id: null, taken_back_at: ctx.now })
    event(ctx, post as any, 'taken_back', '', { delivery: open.id, by: 'hand' })
    audit(ctx, 'post.taken-back', { type: 'post', id, name: post.title }, '', { byHand: true })
  })
  return getPost(ctx, id)
}
