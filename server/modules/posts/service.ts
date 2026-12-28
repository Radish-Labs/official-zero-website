import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { isAgent, mayDecide, requirePerson, stampOf, type Stamp } from '../../core/actor.ts'
import { Problem, check, fail, missing } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { accountRow, contentOf, digestContent, issuesFor, mergeContent, readContent, type PostInput } from './content.ts'
import { DECISIONS, blocks, boardStatus, isChanged, stands, type BoardStatus, type PostCard, type PostFull } from '../../../shared/posts.ts'
import { asTyped, autoName } from '../../../shared/compose.ts'
import { saysMore, tidyNote } from '../../../shared/text.ts'
import { isDay, at, addDays, MINUTE, DAY } from '../../../shared/time.ts'
import * as delivery from '../publish/facade.ts'
import { campaignRow, linkOf } from '../campaigns/facade.ts'
import { trackingUrl } from '../campaigns/links.ts'

type Versioned = { version: number }
const NOBODY: Stamp = { type: 'system', id: 'system', name: '' }

/** The post of this brand, or a refusal that does not tell whether it exists elsewhere. */
export function postRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  return ctx.db.get('SELECT * FROM posts WHERE id=? AND brand_id=? AND deleted_at IS NULL', id, ctx.brand) ?? fail(404, 'This post is not here any more.', {}, 'missing')
}

function current(ctx: Ctx, id: string, version: number): Row {
  const post = postRow(ctx, id)
  if (post.version !== version) throw new Problem(409, 'Somebody changed this post in the meantime. Look at the new version first.', {}, 'stale')
  return post
}

const lines = new Map<string, Promise<unknown>>()
/**
 * Changes that may have to ask Buffer first take turns, one post at a time. Each one reads the post when its turn comes, so the second of
 * two people is told about the first instead of writing over it while Buffer was still answering.
 */
export function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const before = lines.get(id)
  const mine = before ? before.then(work) : work()
  const done: Promise<unknown> = mine.catch(() => {}).then(() => lines.get(id) === done && lines.delete(id))
  lines.set(id, done)
  return mine
}

/** After waiting for Buffer: refuses to go on when somebody else changed the post. The delivery itself may have moved on. */
function untouched(ctx: Ctx, before: Row) {
  const now = postRow(ctx, before.id)
  const same = ['status', 'revision', 'digest', 'title', 'campaign_id', 'link_id'].every((name) => now[name] === before[name])
  check(same, 'Somebody changed this post in the meantime. Look at the new version first.', 409, {}, 'stale')
}

function event(ctx: Ctx, post: { id: string; revision: number }, kind: string, note = '', data?: unknown) {
  ctx.db.run(
    'INSERT INTO post_events (post_id, brand_id, kind, revision, actor, note, data, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    post.id,
    ctx.brand,
    kind,
    post.revision,
    JSON.stringify(stampOf(ctx.actor)),
    note,
    data === undefined ? null : JSON.stringify(data),
    ctx.now,
  )
}

/** Writes the named columns and moves the version on. Every write to a post goes through here. */
export function savePost(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, id: string, changes: Row) {
  const names = Object.keys(changes)
  ctx.db.run(
    `UPDATE posts SET ${names.map((n) => n + '=?').join(', ')}, updated_at=?, version=version+1 WHERE id=? AND brand_id=?`,
    ...names.map((n) => changes[n]),
    ctx.now,
    id,
    ctx.brand,
  )
  touch(ctx, 'posts')
}

const note = (value: string | undefined, max = 2000) => {
  const clean = (value ?? '').normalize('NFC').trim()
  check([...clean].length <= max, 'This note is too long. {max} characters is the limit.', 400, { max })
  return clean
}

/* ---- Reading ---- */

const POSTS = 'FROM posts p JOIN accounts a ON a.id = p.account_id LEFT JOIN campaigns k ON k.id = p.campaign_id'
const HERE = 'WHERE p.brand_id = ? AND p.deleted_at IS NULL'
export const CARD = `
SELECT p.*, a.platform, a.handle,
  (SELECT count(*) FROM post_media m WHERE m.post_id = p.id) AS media_count,
  c.id AS cover_id, c.kind AS cover_kind, c.thumb AS cover_thumb, c.duration_ms AS cover_duration,
  k.code AS campaign_code, k.name AS campaign_name
${POSTS}
LEFT JOIN post_media f ON f.post_id = p.id AND f.position = 0
LEFT JOIN assets c ON c.id = f.asset_id
${HERE}`

export function toCard(row: Row): PostCard {
  const status = { status: row.status, delivery: row.delivery } as Pick<PostCard, 'status' | 'delivery'>
  return {
    id: row.id,
    setId: row.set_id,
    accountId: row.account_id,
    platform: row.platform,
    handle: row.handle,
    format: row.format,
    title: row.title,
    excerpt: [...row.caption.replace(/\s+/g, ' ')].slice(0, 120).join(''),
    scheduledAt: row.scheduled_at,
    liveAt: row.live_at,
    ...status,
    heldFrom: row.status === 'hold' ? row.hold_from : null,
    deliveryCode: row.delivery_code,
    board: boardStatus(status),
    changed: isChanged({ revision: row.revision, seenRevision: row.seen_revision, status: row.status }),
    revision: row.revision,
    cover: row.cover_id ? { assetId: row.cover_id, kind: row.cover_kind, thumb: !!row.cover_thumb, durationMs: row.cover_duration } : null,
    mediaCount: row.media_count,
    campaign: row.campaign_code ? { id: row.campaign_id, code: row.campaign_code, name: row.campaign_name } : null,
    proposal: row.proposed_at ? { at: row.proposed_at, by: json(row.proposed_by, NOBODY), note: row.proposed_note } : null,
    liveUrl: row.live_url,
    noted: !!row.note,
    remark: [...(row.delivery === 'failed' ? row.delivery_note : ['sent_back', 'hold'].includes(row.status) ? row.note : '').replace(/\s+/g, ' ')].slice(0, 200).join(''),
    updatedAt: row.updated_at,
    version: row.version,
  }
}

/** Which posts somebody wants to see. `account` is one account or a whole network, `campaign` an id or a code. */
export type Narrow = { board?: BoardStatus; account?: string; campaign?: string; q?: string }

const WORDS = "lower(p.title || ' ' || p.caption || ' ' || a.handle || ' ' || a.platform || ' ' || coalesce(k.code || ' ' || k.name, ''))"
/**
 * The one rule for what a filter lets through. The calendar, its numbers, the review and the apps all search with it. Every word has to be
 * there. The id of a post counts only as a whole: each one starts with “po_”, and PO is what shops call an order in advance.
 */
function narrow(ctx: Pick<Ctx, 'db' | 'brand'>, { board, account, campaign, q }: Narrow): { sql: string; values: string[] } {
  const where: string[] = []
  const values: string[] = []
  const add = (sql: string, ...v: string[]) => {
    where.push(' AND ' + sql)
    values.push(...v)
  }
  if (board === 'live') add("p.delivery = 'live'")
  else if (board === 'scheduled') add("p.status = 'approved' AND p.delivery IN ('waiting','sending','unsure','scheduled')")
  else if (board === 'failed') add("p.status = 'approved' AND p.delivery = 'failed'")
  else if (board === 'approved') add("p.status = 'approved' AND p.delivery = 'none'")
  else if (board) add("p.status = ? AND p.delivery <> 'live'", board)
  if (account) add('(p.account_id = ? OR a.platform = ?)', account, account)
  if (campaign) add('p.campaign_id = ?', campaignRow(ctx, campaign).id)
  for (const word of (q ?? '').slice(0, 200).normalize('NFC').split(/\s+/).filter(Boolean)) add(`(instr(${WORDS}, lower(?)) > 0 OR p.id = ?)`, word, word)
  return { sql: where.join(''), values }
}

/**
 * The calendar: every post in the window, everything without a date, and the counts in all weeks. `waiting` holds what stops until
 * somebody does something but is planned outside the window, so that no list on the page forgets it.
 */
export function board(ctx: Ctx, { from: first, to: last, ...filter }: { from: string; to: string } & Narrow) {
  guard(ctx, 'view', 'read')
  check(isDay(first) && isDay(last) && first <= last && at(last) - at(first) <= 400 * DAY, 'Choose a shorter period.')
  const from = at(first)
  const to = at(addDays(last, 1))
  const { sql, values } = narrow(ctx, filter)
  const order = 'ORDER BY coalesce(p.live_at, p.scheduled_at), p.id'
  const posts = ctx.db
    .all(`${CARD}${sql} AND (p.scheduled_at IS NULL AND p.delivery <> 'live' OR coalesce(p.live_at, p.scheduled_at) >= ? AND coalesce(p.live_at, p.scheduled_at) < ?) ${order}`, ctx.brand, ...values, from, to)
    .map(toCard)
  const waiting = ctx.db
    .all(
      `${CARD}${sql} AND p.delivery <> 'live' AND (p.scheduled_at < ? OR p.scheduled_at >= ?)
         AND (p.status IN ('review','sent_back','hold') OR p.proposed_at IS NOT NULL OR p.status = 'approved' AND (p.delivery = 'failed' OR p.delivery = 'none' AND p.scheduled_at < ?)) ${order} LIMIT 200`,
      ctx.brand,
      ...values,
      from,
      to,
      ctx.now,
    )
    .map(toCard)
  return { posts, waiting, counts: counts(ctx, filter), groups: groups(ctx), now: ctx.now }
}

/** The same counts split by account and campaign. */
function groups(ctx: Ctx): { account: string; campaign: { id: string; code: string; name: string } | null; board: BoardStatus; n: number }[] {
  return ctx.db
    .all(`SELECT p.account_id, p.campaign_id, k.code, k.name, p.status, p.delivery, count(*) AS n ${POSTS} ${HERE} GROUP BY p.account_id, p.campaign_id, p.status, p.delivery`, ctx.brand)
    .map((row) => ({ account: row.account_id, campaign: row.code ? { id: row.campaign_id, code: row.code, name: row.name } : null, board: boardStatus(row as any), n: row.n }))
}

/** How many posts there are of each status. The status of the filter does not count here, because this is what somebody chooses from. */
export function counts(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, filter: Narrow = {}) {
  const out: Record<BoardStatus, number> & { changed: number; missed: number } = { draft: 0, review: 0, sent_back: 0, hold: 0, approved: 0, scheduled: 0, live: 0, failed: 0, changed: 0, missed: 0 }
  const { sql, values } = narrow(ctx, { ...filter, board: undefined })
  for (const row of ctx.db.all(
    `SELECT p.status, p.delivery, count(*) AS n, sum(p.seen_revision > 0 AND p.revision > p.seen_revision AND p.status <> 'approved') AS changed,
       sum(p.status = 'approved' AND p.delivery = 'none' AND p.scheduled_at < ?) AS missed
     ${POSTS} ${HERE}${sql} GROUP BY p.status, p.delivery`,
    ctx.now,
    ctx.brand,
    ...values,
  )) {
    out[boardStatus(row as any)] += row.n
    out.changed += row.changed ?? 0
    out.missed += row.missed ?? 0
  }
  return out
}

/** `near` starts with the posts closest to now, so that a list which has to end somewhere leaves out what is long over. */
export type PostFilter = Narrow & { from?: string; to?: string; before?: number; limit?: number; order?: 'time' | 'new' | 'near' }

export function listPosts(ctx: Ctx, input: PostFilter = {}) {
  guard(ctx, 'view', 'read')
  const limit = Math.min(200, input.limit ?? 50)
  const { sql, values } = narrow(ctx, input)
  const where: string[] = []
  const when: number[] = []
  const add = (sql: string, moment: number) => {
    where.push(' AND ' + sql)
    when.push(moment)
  }
  if (input.from) add('coalesce(p.live_at, p.scheduled_at) >= ?', at(input.from))
  if (input.to) add('coalesce(p.live_at, p.scheduled_at) < ?', at(addDays(input.to, 1)))
  if (input.before) add('p.created_at < ?', input.before)
  const near = input.order === 'near'
  const time = 'coalesce(p.live_at, p.scheduled_at)'
  const order = input.order === 'new' ? 'p.created_at DESC, p.id' : near ? `${time} IS NULL, abs(${time} - ?), p.id` : `p.scheduled_at IS NULL, ${time}, p.id`
  const rows = ctx.db.all(`${CARD}${sql}${where.join('')} ORDER BY ${order} LIMIT ?`, ctx.brand, ...values, ...when, ...(near ? [ctx.now] : []), limit + 1)
  return { items: rows.slice(0, limit).map(toCard), more: rows.length > limit }
}

/**
 * What the calendar shows for a filter: the posts, also from weeks that are far away, and the numbers of every status. A page only has the
 * start of each caption, so with words it also hears which of all the posts hold them.
 */
export function findPosts(ctx: Ctx, input: PostFilter) {
  const { sql, values } = narrow(ctx, { ...input, board: undefined })
  return {
    ...listPosts(ctx, input),
    counts: counts(ctx, input),
    ...(input.q?.trim() ? { ids: ctx.db.all(`SELECT p.id ${POSTS} ${HERE}${sql}`, ctx.brand, ...values).map((row) => row.id as string) } : {}),
  }
}

export function getPost(ctx: Ctx, id: string): PostFull {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get(`${CARD} AND p.id = ?`, ctx.brand, id)
  if (!row) {
    const away = ctx.db.get<{ title: string }>('SELECT title FROM posts WHERE id=? AND brand_id=? AND deleted_at IS NOT NULL', id, ctx.brand)
    // Its page offers to bring it back.
    const next = away && nextOf(ctx, id)
    throw away ? new Problem(404, '“{title}” is deleted.', { title: away.title || '…', ...(next && { next }) }, 'deleted') : missing('This post')
  }
  const full = contentOf(ctx, row)
  const { platform: _p, accountId: _a, format: _f, title: _t, ...content } = full
  const seen = row.seen_revision && row.seen_revision < row.revision ? ctx.db.get('SELECT content, revision FROM post_revisions WHERE post_id=? AND revision=?', id, row.seen_revision) : null
  const stamp = (value: string | null) => json<Stamp | null>(value, null)
  const issues = issuesFor(ctx, full)
  const link = row.link_id ? ctx.db.get('SELECT * FROM links WHERE id=? AND brand_id=?', row.link_id, ctx.brand) : null
  return {
    ...toCard(row),
    ...content,
    linkId: row.link_id,
    trackingUrl: link ? trackingUrl(ctx.app, link) : null,
    seenRevision: row.seen_revision,
    note: row.note || row.status === 'sent_back' || row.status === 'hold' ? { text: row.note, by: stamp(row.note_by), at: row.note_at } : null,
    reply: row.reply ? { text: row.reply, by: stamp(row.reply_by), at: row.reply_at } : null,
    approved: row.approved_revision ? { revision: row.approved_revision, by: stamp(row.approved_by)!, at: row.approved_at } : null,
    createdBy: stamp(row.created_by)!,
    createdAt: row.created_at,
    deliveryNote: row.delivery_note,
    before: seen ? { ...readContent(seen.content), revision: seen.revision } : null,
    revisions: ctx.db
      .all('SELECT revision, actor, created_at, note FROM post_revisions WHERE post_id=? ORDER BY revision DESC LIMIT 50', id)
      .map((r) => ({ revision: r.revision, by: stamp(r.actor)!, at: r.created_at, note: r.note })),
    events: ctx.db
      .all('SELECT * FROM post_events WHERE post_id=? ORDER BY id DESC LIMIT 100', id)
      .map((e) => ({ id: e.id, kind: e.kind, revision: e.revision, by: stamp(e.actor)!, note: e.note, data: shown(e.data), at: e.at })),
    siblings: ctx.db
      .all('SELECT p.id, p.format, p.status, p.delivery, p.scheduled_at, a.platform, a.handle FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.set_id=? AND p.brand_id=? AND p.id<>? AND p.deleted_at IS NULL ORDER BY p.scheduled_at, p.id', row.set_id, ctx.brand, id)
      .map((s) => ({ id: s.id, platform: s.platform, handle: s.handle, format: s.format, board: boardStatus(s as any), scheduledAt: s.scheduled_at })),
    issues,
    canPublish: delivery.readiness(ctx, row),
    takenBack: !!row.taken_back_at,
  }
}

/** What was there before a decision is only for its Undo. */
function shown(data: string | null): Record<string, unknown> | null {
  const { was: _, ...rest } = json<Record<string, unknown>>(data, {}) ?? {}
  return Object.keys(rest).length ? rest : null
}

/** One earlier version, to look at or to bring back. */
export function getRevision(ctx: Ctx, id: string, revision: number) {
  guard(ctx, 'view', 'read')
  postRow(ctx, id)
  const row = ctx.db.get('SELECT * FROM post_revisions WHERE post_id=? AND revision=?', id, revision)
  if (!row) throw missing('This version')
  return { revision, content: readContent(row.content), by: json(row.actor, NOBODY), at: row.created_at, note: row.note }
}

/* ---- Writing ---- */

export type NewPost = PostInput & { accountId: string; scheduledAt?: number | null }

/**
 * One piece of content for one or more accounts. Each account gets its own post, because each needs its own look and approval. `draft` names
 * what somebody writes in the form until the answer arrives there, and `pressed` is when they sent it, by the clock of their browser.
 */
export function createPosts(ctx: Ctx, input: { posts: NewPost[]; campaignId?: string | null; submit?: boolean; note?: string; setId?: string; draft?: string; pressed?: number }) {
  guard(ctx, 'create', 'content.write')
  check(input.posts.length >= 1 && input.posts.length <= 20, 'Choose at least one account.')
  const campaign = campaignFor(ctx, input.campaignId)
  const reply = note(input.note)
  return ctx.db.tx(() => {
    const before = input.draft ? lastTry(ctx, input.draft, input.pressed) : []
    if (input.setId) check(ctx.db.get('SELECT 1 FROM posts WHERE set_id=? AND brand_id=?', input.setId, ctx.brand), 'This group of posts is not here any more.', 404)
    const setId = input.setId ?? newId('se')
    const ids = input.posts.map((item) => {
      const content = mergeContent(ctx, item)
      const issues = blocks(issuesFor(ctx, content))
      if (input.submit && issues.length) throw new Problem(422, issues[0].message, issues[0].vars, 'not-ready')
      const id = newId('po')
      const when = readTime(ctx, item.scheduledAt)
      const title = content.title || autoName(content.caption) || 'Untitled'
      const digest = digestContent(ctx, { ...content, title })
      const by = JSON.stringify(stampOf(ctx.actor))
      ctx.db.run(
        `INSERT INTO posts (id, brand_id, set_id, account_id, format, title, caption, first_comment, link, link_id, options, campaign_id, scheduled_at, status, digest, reply, reply_by, reply_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, ctx.brand, setId, content.accountId, content.format, title, content.caption, content.firstComment, content.link, linkOf(ctx, content.link), JSON.stringify(content.options), campaign,
        when, input.submit ? 'review' : 'draft', digest, reply, reply ? by : null, reply ? ctx.now : null, by, ctx.now, ctx.now,
      )
      saveMedia(ctx, id, content.media)
      saveRevision(ctx, id, 1, digest, { ...content, title }, reply)
      event(ctx, { id, revision: 1 }, input.submit ? 'submitted' : 'created', reply)
      audit(ctx, input.submit ? 'post.submitted' : 'post.created', { type: 'post', id, name: title }, '', { new: true, ...(input.draft && { draft: input.draft, pressed: input.pressed }) })
      return id
    })
    for (const post of before) markDeleted(ctx, post, ids[0])
    touch(ctx, 'posts')
    return { setId, ids }
  })
}

/** A draft waits in the browser for so long. */
const DRAFT_STAYS = 60 * DAY
/**
 * What this person sent from the same draft before, without ever hearing that it arrived. A corrected word or the other button makes no
 * second post then: the new ones take the place of these. Only what somebody did something with stays, and the form says that it is there.
 * A try that was on its way for so long that a corrected one overtook it changes nothing.
 */
function lastTry(ctx: Ctx, draft: string, pressed = 0): Row[] {
  const lines = ctx.db.all("SELECT target_id, json_extract(detail, '$.pressed') AS pressed FROM audit_log WHERE brand_id=? AND at>? AND actor_id=? AND json_extract(detail, '$.draft')=? ORDER BY id DESC", ctx.brand, ctx.now - DRAFT_STAYS, stampOf(ctx.actor).id, draft)
  const made: string[] = lines.map((line) => line.target_id)
  if (!made.length) return []
  check(!pressed || pressed >= (lines[0].pressed ?? 0), 'A newer version of this post was sent already.', 409)
  // An earlier try gave way to the one after it, so only the last one counts.
  const all = ctx.db.all('SELECT * FROM posts WHERE set_id=(SELECT set_id FROM posts WHERE id=?) ORDER BY rowid', made[0])
  const mine = all.filter((post) => made.includes(post.id))
  const touched = mine.filter((post) => post.version > 1 || post.deleted_at)
  if (!touched.length && mine.length === all.length) return mine
  const post = [...touched, ...mine].find((one) => !one.deleted_at) ?? mine[0]
  throw new Problem(409, 'The first version arrived after all.', { post: post.id }, 'arrived')
}

const saveMedia = (ctx: Ctx, id: string, media: { assetId: string; alt: string }[]) => {
  ctx.db.run('DELETE FROM post_media WHERE post_id=?', id)
  media.forEach((m, i) => ctx.db.run('INSERT INTO post_media (post_id, position, asset_id, alt) VALUES (?, ?, ?, ?)', id, i, m.assetId, m.alt))
}

const saveRevision = (ctx: Ctx, id: string, revision: number, digest: string, content: unknown, text: string) =>
  ctx.db.run(
    `INSERT INTO post_revisions (post_id, revision, brand_id, digest, content, actor, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (post_id, revision) DO UPDATE SET digest=excluded.digest, content=excluded.content, actor=excluded.actor, note=excluded.note, created_at=excluded.created_at`,
    id, revision, ctx.brand, digest, JSON.stringify(content), JSON.stringify(stampOf(ctx.actor)), text, ctx.now,
  )

const campaignFor = (ctx: Ctx, id: string | null | undefined): string | null => (id ? campaignRow(ctx, id).id : null)

function readTime(ctx: Ctx, value: number | null | undefined): number | null {
  if (value == null) return null
  check(Number.isFinite(value), 'Choose a date and time.')
  const when = Math.floor(value / MINUTE) * MINUTE
  check(when > ctx.now - MINUTE, 'This time has passed. Choose a later one.', 422, {}, 'past')
  check(when < ctx.now + 400 * DAY, 'This is more than a year away. Choose an earlier date.', 422)
  return when
}

/** What an approver decided stands until somebody changes the content. Everybody else can only suggest another time. */
const isDecided = (post: Row) => stands({ status: post.status, heldFrom: post.hold_from })

/**
 * Changes what the public would see, or the working details around it. A material change of something approved takes the approval
 * away, and a post that Buffer already has is taken back there first. When Buffer does not answer, nothing changes.
 */
export async function revisePost(ctx: Ctx, id: string, input: Revision) {
  guard(ctx, 'create', 'content.write')
  return inTurn(id, () => revise(ctx, id, input))
}

type Revision = Versioned & PostInput & { campaignId?: string | null; scheduledAt?: number | null; note?: string; submit?: boolean }
async function revise(ctx: Ctx, id: string, input: Revision) {
  const post = current(ctx, id, input.version)
  check(post.delivery !== 'live', 'This post is live and cannot change any more. Make a copy instead.', 409, {}, 'live')
  const before = contentOf(ctx, post)
  const content = mergeContent(ctx, input, before)
  // A post always has a name. The fingerprint has to match what is stored, or nobody could approve it.
  content.title ||= post.title
  const digest = digestContent(ctx, content)
  const material = digest !== post.digest
  const reply = note(input.note)
  const campaign = input.campaignId === undefined ? post.campaign_id : campaignFor(ctx, input.campaignId)
  const issues = blocks(issuesFor(ctx, content))
  const asks = input.submit || (material && ['review', 'approved'].includes(post.status))
  if (asks && issues.length) throw new Problem(422, issues[0].message, issues[0].vars, 'not-ready')
  const when = input.scheduledAt === undefined || input.scheduledAt === post.scheduled_at ? post.scheduled_at : readTime(ctx, input.scheduledAt)
  const moved = when !== post.scheduled_at
  if (moved && isDecided(post) && !material) check(mayDecide(ctx), 'This post is approved, so suggest the new time instead.', 403, {}, 'propose')

  if (material && post.delivery !== 'none') await delivery.takeBack(ctx, post, 'changed')
  else if (moved && post.delivery !== 'none') await delivery.changeTime(ctx, post, when)

  ctx.db.tx(() => {
    untouched(ctx, post)
    // Nobody has been asked to look at this version yet, so it is still being written.
    const open = ['draft', 'sent_back'].includes(post.status) && post.revision > post.seen_revision
    const revision = material && !open ? post.revision + 1 : post.revision
    const lost = material && isDecided(post)
    const title = content.title
    const changes: Row = {
      account_id: content.accountId,
      format: content.format,
      title,
      caption: content.caption,
      first_comment: content.firstComment,
      link: content.link,
      link_id: content.link === before.link ? post.link_id : linkOf(ctx, content.link),
      options: JSON.stringify(content.options),
      campaign_id: campaign,
      scheduled_at: when,
      digest,
      revision,
    }
    if (moved) Object.assign(changes, { proposed_at: null, proposed_by: null, proposed_note: '' })
    if (lost) Object.assign(changes, { approved_revision: null, approved_digest: null, approved_by: null, approved_at: null, hold_from: post.status === 'hold' ? 'review' : null })
    if (post.status === 'approved' && material) changes.status = 'review'
    if (input.submit && post.status !== 'approved') Object.assign(changes, { ...unapproved, status: 'review' })
    if (material) Object.assign(changes, { delivery: 'none', delivery_code: '', delivery_note: '' })
    if (reply || (material && !open)) Object.assign(changes, { reply, reply_by: JSON.stringify(stampOf(ctx.actor)), reply_at: ctx.now })
    savePost(ctx, id, changes)
    if (material) {
      saveMedia(ctx, id, content.media)
      saveRevision(ctx, id, revision, digest, { ...content, title }, reply)
    } else if (title !== post.title) {
      // Only the working name. Whoever wrote this version stays its writer.
      ctx.db.run("UPDATE post_revisions SET content=json_set(content, '$.title', ?) WHERE post_id=? AND revision=?", title, id, revision)
    }
    const next = { id, revision }
    if (lost) event(ctx, next, 'approval_lost')
    if (material) event(ctx, next, 'revised', reply)
    if (moved) event(ctx, next, 'moved', '', { from: post.scheduled_at, to: when })
    // Nobody outside sees these two, but they can be exactly what a note asked for.
    const [filed, named] = [campaign !== post.campaign_id, !material && title !== post.title]
    if (filed) event(ctx, next, 'filed', '', { from: post.campaign_id, to: campaign, name: campaign && campaignRow(ctx, campaign).name })
    if (named) event(ctx, next, 'named', '', { from: post.title, to: title })
    if (changes.status === 'review' && post.status !== 'review') event(ctx, next, 'submitted', reply)
    if (material || moved || filed || named || changes.status) audit(ctx, changes.status === 'review' && post.status !== 'review' ? 'post.submitted' : 'post.revised', { type: 'post', id, name: title }, reply, { revision })
    delivery.autoQueue(ctx, postRow(ctx, id), moved)
  })
  delivery.nudge(ctx)
  return getPost(ctx, id)
}

/** Ready for a reviewer. */
export function submitPost(ctx: Ctx, id: string, input: Versioned & { note?: string }) {
  guard(ctx, 'create', 'content.write')
  const post = current(ctx, id, input.version)
  check(['draft', 'sent_back', 'hold'].includes(post.status), 'This post is already with a reviewer.', 409)
  const content = contentOf(ctx, post)
  const issues = blocks(issuesFor(ctx, content))
  if (issues.length) throw new Problem(422, issues[0].message, issues[0].vars, 'not-ready')
  const reply = note(input.note)
  ctx.db.tx(() => {
    savePost(ctx, id, { ...unapproved, status: 'review', ...(reply ? { reply, reply_by: JSON.stringify(stampOf(ctx.actor)), reply_at: ctx.now } : {}) })
    event(ctx, post as any, 'submitted', reply)
    audit(ctx, 'post.submitted', { type: 'post', id, name: post.title }, reply)
  })
  return getPost(ctx, id)
}

/* ---- Deciding. People only. ---- */

function decide(ctx: Ctx, id: string, version: number): Row {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  return current(ctx, id, version)
}

/** Approves exactly the version that the reviewer saw. It does not publish anything, unless this account publishes by itself. */
export function approvePost(ctx: Ctx, id: string, input: Versioned & { revision: number }) {
  const post = decide(ctx, id, input.version)
  check(post.status !== 'approved', 'This post is already approved.', 409)
  check(post.delivery !== 'live', 'This post is already live.', 409)
  check(input.revision === post.revision, 'Somebody changed this post in the meantime. Look at the new version first.', 409, {}, 'stale')
  const content = contentOf(ctx, post)
  const digest = digestContent(ctx, content)
  check(digest === post.digest, 'A file in this post changed. Look at it again before approving.', 409, {}, 'stale')
  const issues = blocks(issuesFor(ctx, content))
  if (issues.length) throw new Problem(422, issues[0].message, issues[0].vars, 'not-ready')
  ctx.db.tx(() => {
    savePost(ctx, id, {
      status: 'approved',
      hold_from: null,
      seen_revision: post.revision,
      approved_revision: post.revision,
      approved_digest: digest,
      approved_by: JSON.stringify(stampOf(ctx.actor)),
      approved_at: ctx.now,
      note: '',
      note_by: null,
      note_at: null,
      proposed_at: null,
      proposed_by: null,
      proposed_note: '',
      delivery: 'none',
      delivery_code: '',
      delivery_note: '',
      taken_back_at: null,
    })
    event(ctx, post as any, 'approved', '', was(post))
    audit(ctx, 'post.approved', { type: 'post', id, name: post.title }, '', { revision: post.revision, digest })
    delivery.autoQueue(ctx, postRow(ctx, id))
  })
  delivery.nudge(ctx)
  return getPost(ctx, id)
}

/** Returns a post to its writer with a note. Works for approved posts too, also when Buffer has them. */
export async function sendBackPost(ctx: Ctx, id: string, input: Versioned & { note: string }) {
  return inTurn(id, async () => {
    const post = decide(ctx, id, input.version)
    check(post.delivery !== 'live', 'This post is already live.', 409)
    const words = note(input.note)
    check(saysMore(words), 'Write what should change.')
    if (post.delivery !== 'none') await delivery.takeBack(ctx, post, 'sent back')
    ctx.db.tx(() => {
      untouched(ctx, post)
      savePost(ctx, id, { ...unapproved, status: 'sent_back', seen_revision: post.revision, note: words, note_by: JSON.stringify(stampOf(ctx.actor)), note_at: ctx.now, reply: '', reply_by: null, reply_at: null })
      event(ctx, post as any, 'sent_back', words, was(post))
      audit(ctx, 'post.sent-back', { type: 'post', id, name: post.title }, words)
    })
    return getPost(ctx, id)
  })
}

const unapproved = { hold_from: null, approved_revision: null, approved_digest: null, approved_by: null, approved_at: null, delivery: 'none', delivery_code: '', delivery_note: '' }

/** Parks a post without judging it. An approval stays, and counts again when the post comes back unchanged. */
export async function holdPost(ctx: Ctx, id: string, input: Versioned & { note?: string }) {
  return inTurn(id, async () => {
    const post = decide(ctx, id, input.version)
    check(post.delivery !== 'live', 'This post is already live.', 409)
    check(post.status !== 'hold', 'This post is already on hold.', 409)
    const words = tidyNote(note(input.note))
    if (post.delivery !== 'none') await delivery.takeBack(ctx, post, 'on hold')
    ctx.db.tx(() => {
      untouched(ctx, post)
      savePost(ctx, id, { status: 'hold', hold_from: post.status, delivery: 'none', delivery_code: '', delivery_note: '', note: words, note_by: JSON.stringify(stampOf(ctx.actor)), note_at: ctx.now })
      event(ctx, post as any, 'held', words, was(post))
      audit(ctx, 'post.held', { type: 'post', id, name: post.title }, words)
    })
    return getPost(ctx, id)
  })
}

export function releasePost(ctx: Ctx, id: string, input: Versioned) {
  const post = decide(ctx, id, input.version)
  check(post.status === 'hold', 'This post is not on hold.', 409)
  const back = post.hold_from === 'approved' && post.approved_digest !== post.digest ? 'review' : post.hold_from || 'review'
  // The writer still needs the words that it was sent back with. The note of the hold took their place, and its event kept them.
  const before = back === 'sent_back' ? json<{ was?: Row } | null>(ctx.db.get("SELECT data FROM post_events WHERE post_id=? AND kind='held' ORDER BY id DESC LIMIT 1", id)?.data, null)?.was : undefined
  ctx.db.tx(() => {
    savePost(ctx, id, { status: back, hold_from: null, note: before?.note ?? '', note_by: before?.note_by ?? null, note_at: before?.note_at ?? null })
    event(ctx, post as any, 'released', '', was(post))
    audit(ctx, 'post.released', { type: 'post', id, name: post.title })
    if (back === 'approved') delivery.autoQueue(ctx, postRow(ctx, id))
  })
  delivery.nudge(ctx)
  return getPost(ctx, id)
}

const DECIDED = ['status', 'hold_from', 'seen_revision', 'approved_revision', 'approved_digest', 'approved_by', 'approved_at', 'note', 'note_by', 'note_at', 'reply', 'reply_by', 'reply_at', 'proposed_at', 'proposed_by', 'proposed_note']
/** Kept with every decision and with a deletion, so that Undo puts back exactly what was there. */
const was = (post: Row) => ({ was: Object.fromEntries([...DECIDED, 'delivery'].map((name) => [name, post[name]])) })
/** What happens at Buffer is not on this list, because it does not change what people decided. */
const STEPS = [...DECISIONS, 'created', 'submitted', 'revised', 'approval_lost', 'moved', 'proposed', 'proposal_dismissed', 'deleted', 'restored', 'undone']
export const UNDO_FOR = 10 * MINUTE

/** Takes back your own last decision, for as long as nothing else has happened to the post. */
export async function undoDecision(ctx: Ctx, id: string, input: Versioned) {
  return inTurn(id, async () => {
    const post = decide(ctx, id, input.version)
    check(post.delivery !== 'live', 'This post is already live.', 409)
    const last = ctx.db.get(`SELECT kind, actor, revision, data, at FROM post_events WHERE post_id=? AND kind IN (${STEPS.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`, id, ...STEPS)
    const before = json<{ was?: Row } | null>(last?.data, null)?.was
    const mine = last && before && DECISIONS.includes(last.kind) && json<Stamp>(last.actor, NOBODY).id === ctx.actor.id
    check(mine && last.revision === post.revision && ctx.now - last.at <= UNDO_FOR, 'This can no longer be undone.', 409, {}, 'too-late')
    if (post.delivery !== 'none') await delivery.takeBack(ctx, post, 'undone')
    // An approval only comes back for exactly the content that it was given for.
    const lost = (before.status === 'approved' || before.hold_from === 'approved') && before.approved_digest !== post.digest
    ctx.db.tx(() => {
      untouched(ctx, post)
      savePost(ctx, id, { ...unapproved, ...Object.fromEntries(DECIDED.map((name) => [name, before[name] ?? null])), ...(lost ? { ...unapproved, status: 'review' } : {}) })
      event(ctx, post as any, 'undone', '', { kind: last.kind })
      audit(ctx, 'post.decision-undone', { type: 'post', id, name: post.title }, '', { decision: last.kind })
      if (before.status === 'approved' && !lost) delivery.requeue(ctx, postRow(ctx, id), before.delivery)
    })
    delivery.nudge(ctx)
    return getPost(ctx, id)
  })
}

/* ---- Time ---- */

/** Everything that speaks against a new time and can be known without asking Buffer. Returns the time to the minute. */
function newTime(ctx: Ctx, post: Row, at: number | null): number | null {
  check(post.delivery !== 'live', 'This post is already live.', 409)
  if (isDecided(post)) check(mayDecide(ctx), 'This post is approved, so suggest the new time instead.', 403, {}, 'propose')
  return readTime(ctx, at)
}

/** The delivery that a post had before its last step, when that step moved it away from `at`. */
function beforeMove(ctx: Ctx, id: string, at: number | null): string | undefined {
  const last = ctx.db.get(`SELECT kind, data FROM post_events WHERE post_id=? AND kind IN (${STEPS.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`, id, ...STEPS)
  const step = last?.kind === 'moved' ? json<{ from?: number | null; delivery?: string } | null>(last.data, null) : null
  return step && step.from === at ? step.delivery : undefined
}

/**
 * Moves a post to another day or time, or takes its date away. Approved posts keep their approval when an approver moves them. `undo`
 * takes back the last move: a post whose date was taken off goes in line again, and one that waited for a person waits again.
 */
export async function movePost(ctx: Ctx, id: string, input: Versioned & { scheduledAt: number | null; undo?: boolean }) {
  guard(ctx, 'create', 'content.write')
  return inTurn(id, async () => {
    const post = current(ctx, id, input.version)
    const when = newTime(ctx, post, input.scheduledAt)
    if (when === post.scheduled_at) return getPost(ctx, id)
    const before = input.undo ? beforeMove(ctx, id, when) : undefined
    if (post.delivery !== 'none' && post.delivery !== 'failed') {
      if (when === null || before === 'failed') await delivery.takeBack(ctx, post, when === null ? 'no date' : 'undone')
      else await delivery.changeTime(ctx, post, when)
    }
    ctx.db.tx(() => {
      untouched(ctx, post)
      savePost(ctx, id, { scheduled_at: when, proposed_at: null, proposed_by: null, proposed_note: '', ...(before === 'failed' ? { taken_back_at: ctx.now } : {}) })
      event(ctx, post as any, 'moved', '', { from: post.scheduled_at, to: when, delivery: post.delivery })
      audit(ctx, 'post.moved', { type: 'post', id, name: post.title }, '', { from: post.scheduled_at, to: when })
      if (before) delivery.requeue(ctx, postRow(ctx, id), before)
      else delivery.autoQueue(ctx, postRow(ctx, id), true)
    })
    delivery.nudge(ctx)
    return getPost(ctx, id)
  })
}

/** Two posts trade their times. Used when somebody drops one on the other. */
export async function swapPosts(ctx: Ctx, input: { a: Versioned & { id: string }; b: Versioned & { id: string } }) {
  guard(ctx, 'create', 'content.write')
  const a = current(ctx, input.a.id, input.a.version)
  const b = current(ctx, input.b.id, input.b.version)
  check(a.scheduled_at && b.scheduled_at, 'Both posts need a date first.')
  // Both or neither, so both are asked before the first one moves.
  newTime(ctx, a, b.scheduled_at)
  newTime(ctx, b, a.scheduled_at)
  const first = await movePost(ctx, a.id, { version: a.version, scheduledAt: b.scheduled_at })
  try {
    const second = await movePost(ctx, b.id, { version: b.version, scheduledAt: a.scheduled_at })
    return { posts: [first, second] }
  } catch (error) {
    // Half a trade helps nobody.
    await movePost(ctx, a.id, { version: postRow(ctx, a.id).version, scheduledAt: a.scheduled_at }).catch(() => {})
    throw error
  }
}

/** A suggestion for a post that is already approved. It changes nothing until an approver accepts it. */
export function proposeTime(ctx: Ctx, id: string, input: Versioned & { scheduledAt: number; note?: string }) {
  guard(ctx, 'create', 'content.write')
  const post = current(ctx, id, input.version)
  check(post.delivery !== 'live', 'This post is already live.', 409)
  check(isDecided(post), 'This post is not approved yet, so move it directly.', 409, {}, 'move')
  const when = readTime(ctx, input.scheduledAt)
  const words = note(input.note, 500)
  ctx.db.tx(() => {
    savePost(ctx, id, { proposed_at: when, proposed_by: JSON.stringify(stampOf(ctx.actor)), proposed_note: words })
    event(ctx, post as any, 'proposed', words, { to: when })
    audit(ctx, 'post.time-proposed', { type: 'post', id, name: post.title }, words, { to: when })
  })
  return getPost(ctx, id)
}

export async function answerProposal(ctx: Ctx, id: string, input: Versioned & { accept: boolean }) {
  const post = decide(ctx, id, input.version)
  check(post.proposed_at, 'There is no suggested time any more.', 409)
  if (input.accept) return movePost(ctx, id, { version: post.version, scheduledAt: post.proposed_at })
  ctx.db.tx(() => {
    savePost(ctx, id, { proposed_at: null, proposed_by: null, proposed_note: '' })
    event(ctx, post as any, 'proposal_dismissed')
  })
  return getPost(ctx, id)
}

/* ---- Removing and copying ---- */

export async function removePost(ctx: Ctx, id: string, input: Versioned) {
  guard(ctx, 'create', 'content.write')
  return inTurn(id, async () => {
    const post = current(ctx, id, input.version)
    check(post.delivery !== 'live', 'This post is live, so it stays in the history.', 409)
    if (isDecided(post)) check(mayDecide(ctx), 'This post is approved. Only an approver can delete it.', 403)
    if (isAgent(ctx.actor)) check(json<Stamp>(post.created_by, NOBODY).userId === ctx.actor.userId, 'You can only delete posts that this connection wrote.', 403)
    if (post.delivery !== 'none' && post.delivery !== 'failed') await delivery.takeBack(ctx, post, 'deleted')
    ctx.db.tx(() => {
      untouched(ctx, post)
      markDeleted(ctx, post)
    })
  })
}

/** The post that took the place of a deleted one, or of the one that took its place. */
function nextOf(ctx: Ctx, id: string): string | undefined {
  const post = ctx.db.get(
    "SELECT n.id, n.deleted_at FROM posts n WHERE n.id = (SELECT json_extract(data, '$.next') FROM post_events WHERE post_id=? AND kind='deleted' ORDER BY id DESC LIMIT 1)",
    id,
  )
  return post?.deleted_at ? nextOf(ctx, post.id) : post?.id
}

/** What every deletion writes. `next` is the post that took its place. */
function markDeleted(ctx: Ctx, post: Row, next?: string) {
  savePost(ctx, post.id, { deleted_at: ctx.now, delivery: 'none', delivery_code: '', delivery_note: '' })
  event(ctx, post as any, 'deleted', '', { ...was(post), next })
  audit(ctx, 'post.deleted', { type: 'post', id: post.id, name: post.title }, '', next ? { next } : undefined)
}

/** Undo for a deletion: the post comes back as it was. Its approval only comes back through somebody who may approve. When somebody else was faster, it is here already. */
export function restorePost(ctx: Ctx, id: string) {
  guard(ctx, 'create', 'content.write')
  const post = ctx.db.get('SELECT * FROM posts WHERE id=? AND brand_id=?', id, ctx.brand)
  if (!post) throw missing('This post')
  if (!post.deleted_at) return getPost(ctx, id)
  accountRow(ctx, post.account_id)
  const last = ctx.db.get("SELECT data FROM post_events WHERE post_id=? AND kind='deleted' ORDER BY id DESC LIMIT 1", id)
  const before = json<{ was?: Row } | null>(last?.data, null)?.was
  const lost = isDecided(post) && (!mayDecide(ctx) || post.approved_digest !== post.digest)
  ctx.db.tx(() => {
    savePost(ctx, id, { deleted_at: null, ...(lost ? { ...unapproved, ...(post.status === 'hold' ? { hold_from: 'review' } : { status: 'review' }) } : {}) })
    event(ctx, post as any, 'restored')
    audit(ctx, 'post.restored', { type: 'post', id, name: post.title })
    if (post.status === 'approved' && !lost) delivery.requeue(ctx, postRow(ctx, id), before?.delivery)
  })
  delivery.nudge(ctx)
  return getPost(ctx, id)
}

/** The same content for more accounts, or as a fresh start for a new date. Copies always need their own approval. */
export function copyPost(ctx: Ctx, id: string, input: { accountIds: string[]; scheduledAt?: number | null; sameSet?: boolean }) {
  guard(ctx, 'create', 'content.write')
  const post = postRow(ctx, id)
  const content = contentOf(ctx, post)
  return createPosts(ctx, {
    setId: input.sameSet ? post.set_id : undefined,
    campaignId: post.campaign_id,
    posts: input.accountIds.map((accountId) => ({
      accountId,
      format: accountId === post.account_id ? content.format : undefined,
      title: post.title,
      caption: asTyped(content),
      firstComment: content.firstComment,
      link: content.link,
      options: content.options,
      media: content.media.map((m) => ({ assetId: m.assetId, alt: m.alt })),
      scheduledAt: input.scheduledAt ?? null,
    })),
  })
}
