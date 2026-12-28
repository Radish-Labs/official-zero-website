import { existsSync } from 'node:fs'
import type { App } from '../../core/app.ts'
import { audit, touch, type Ctx } from '../../core/ctx.ts'
import { stampOf, type Actor, type Stamp } from '../../core/actor.ts'
import { Problem, check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { contentOf, digestContent } from '../posts/content.ts'
import { assetFile } from '../media/service.ts'
import type { BrandId } from '../../../shared/brands.ts'
import type { Platform } from '../../../shared/platforms.ts'
import type { PostContent } from '../../../shared/posts.ts'
import { BUFFER_SERVICE, deliveryWords, remindsOnly, type Channel, type DeliveryCode } from '../../../shared/publish.ts'
import { DAY, HOUR, MINUTE } from '../../../shared/time.ts'
import * as buffer from './buffer.ts'
import { Refusal, Silence, VERDICT, type Seen, type Sending } from './buffer.ts'
import { blockOf, calm, learn, lineFor, restOf, stumble } from './line.ts'

/**
 * The outbox: from an approval to a post that is really online, without ever sending it twice.
 *
 * 1. One open row per post, written before Buffer hears about it. The database refuses a second one.
 * 2. At the moment of sending everything is checked again: still approved, still the approved content, still the same account.
 * 3. An attempt is marked before it starts. Without a clear answer the row becomes “unsure”, and the next step is to look at what
 *    Buffer has. Nothing is sent again before Buffer's own list shows that it is not there.
 * 4. “Live” is what Buffer confirms with a link, or a person. Nothing here assumes it.
 */
const TRIES = 3
/** How late a post may still go out by itself. Later than this, a person decides. */
const GRACE = 10 * MINUTE
/** One run of the job. Then other work gets its turn. */
const RUN = 40_000
/** Buffer keeps files for a while. After this time we ask whether they are still there. */
const FILE_AGE = 30 * MINUTE
const OPEN = ['waiting', 'sending', 'unsure', 'handed']
const BUFFER: Actor = { type: 'system', id: 'system', name: 'Buffer' }
/** Who asked for a post that went in line by itself. */
const AUTO: Stamp = { type: 'system', id: 'auto', name: 'Auto-publish' }

type File = { sha256: string; ext: string; bytes: number; assetId: string }
/** Exactly what was approved, and where it goes. Kept with the delivery, so a later change of the account cannot redirect it. */
type Package = { content: PostContent & { platform: Platform }; channel: Pick<Channel, 'id' | 'organizationId' | 'service' | 'type' | 'name'>; files: File[] }
type Upload = { id?: string; status?: string; at?: number; since?: number; looks?: number; sending?: Sending | null }

const packOf = (d: Row): Package => json<Package>(d.content, null as unknown as Package)
export const openRow = (db: Ctx['db'], postId: string) => db.get(`SELECT * FROM deliveries WHERE post_id=? AND state IN ('waiting','sending','unsure','handed')`, postId)
export const lastRow = (db: Ctx['db'], postId: string) => db.get('SELECT * FROM deliveries WHERE post_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', postId)
const freshRow = (app: App, id: string) => app.db.get('SELECT * FROM deliveries WHERE id=?', id)!

/* ---- One thing at a time for each post ---- */

const turns = new Map<string, Promise<unknown>>()
/** Everything that changes something at Buffer waits here, so an edit never overtakes the hand-over of the same post. */
export function turn<T>(postId: string, work: () => Promise<T>): Promise<T> {
  const mine = (turns.get(postId) ?? Promise.resolve()).then(work)
  const tail = mine.catch(() => {})
  turns.set(postId, tail)
  void tail.then(() => turns.get(postId) === tail && turns.delete(postId))
  return mine
}

/* ---- Writing down what happened ---- */

/** Compare and set: false means that somebody else was faster, and nothing was written. */
function change(app: App, d: Row, from: string[], values: Row, really = true): boolean {
  const names = Object.keys(values)
  const now = app.now()
  return (
    app.db.run(
      `UPDATE deliveries SET ${names.map((n) => n + '=?').join(', ')}${really ? ', updated_at=?' : ''} WHERE id=? AND state IN (${from.map(() => '?').join(', ')})`,
      ...names.map((n) => values[n]),
      ...(really ? [now] : []),
      d.id,
      ...from,
    ) === 1
  )
}

/** What the calendar and the review screen show. It does not count as somebody's change, so an open page never gets a conflict from it. */
function show(app: App, d: Row, delivery: string, code: DeliveryCode, said = '', more: Row = {}) {
  const values: Row = { delivery, delivery_code: code, delivery_note: said || deliveryWords(code), ...more }
  const names = Object.keys(values)
  const changed = app.db.run(
    `UPDATE posts SET ${names.map((n) => n + '=?').join(', ')}, updated_at=? WHERE id=? AND (${names.map((n) => n + ' IS NOT ?').join(' OR ')})`,
    ...names.map((n) => values[n]),
    app.now(),
    d.post_id,
    ...names.map((n) => values[n]),
  )
  if (changed) touch({ db: app.db, brand: d.brand_id }, 'posts')
}

const ctxOf = (app: App, d: Row) => app.ctx(BUFFER, d.brand_id as BrandId)
export function event(ctx: Ctx, post: { id: string; revision: number }, kind: string, note = '', data?: unknown) {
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
const note = (app: App, d: Row, kind: string, text = '', data: Record<string, unknown> = {}) =>
  event(ctxOf(app, d), { id: d.post_id, revision: d.revision }, kind, text, { delivery: d.id, ...data })
const titleOf = (app: App, d: Row) => app.db.get<{ title: string }>('SELECT title FROM posts WHERE id=?', d.post_id)?.title ?? ''

/** It does not go out. A person sees why, and decides. */
function giveUp(app: App, d: Row, code: DeliveryCode, said = '', keep: Row = {}) {
  app.db.tx(() => {
    if (!change(app, d, OPEN, { state: 'failed', code, note: said, next_at: null, ...keep })) return
    show(app, d, 'failed', code, said)
    note(app, d, 'failed', said || deliveryWords(code), { code })
    audit(ctxOf(app, d), 'post.not-published', { type: 'post', id: d.post_id, name: titleOf(app, d) }, said || deliveryWords(code), { code })
  })
  app.log('info', `delivery ${d.id} stopped: ${code}`)
}

/** Still in line, for a reason that people can read. */
function wait(app: App, d: Row, code: DeliveryCode, until: number, said = '') {
  app.db.tx(() => {
    if (change(app, d, ['waiting', 'sending'], { state: 'waiting', since: d.state === 'waiting' ? d.since : null, code, note: said, next_at: until }, d.code !== code)) show(app, d, 'waiting', code, said)
  })
}

/* ---- Into the outbox ---- */

/** Why this post cannot be sent right now, or nothing. Never asks Buffer. */
export function whyNot(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, post: Row, passing = true): string {
  if (post.delivery === 'live') return 'This post is live.'
  if (post.status !== 'approved') return 'Approve this post first.'
  if (post.approved_digest !== post.digest || post.approved_revision !== post.revision) return 'This post changed after it was approved. Approve it again.'
  const account = ctx.db.get('SELECT a.*, c.state AS c_state, c.trouble AS c_trouble FROM accounts a LEFT JOIN connections c ON c.id=a.connection_id AND c.removed_at IS NULL WHERE a.id=? AND a.brand_id=?', post.account_id, ctx.brand)
  if (!account || account.archived_at) return 'The account of this post has been removed.'
  if (!BUFFER_SERVICE[account.platform as Platform]) return 'Buffer cannot post to this network. Post it by hand, then mark it as posted.'
  if (!account.external_id || !account.c_state) return 'This account is only for planning. Connect it under Connections to publish from here.'
  if (passing) {
    // Problems that somebody can solve. A post that is already in line waits for that.
    if (account.c_trouble === 'key' || account.c_trouble === 'rights') return 'Buffer needs a new key. The brand manager can add it under Connections.'
    const block = blockOf(json<Partial<Channel>>(account.external, {}))
    if (block) return deliveryWords(block)
  }
  if (!['none', 'failed'].includes(post.delivery)) return post.delivery === 'scheduled' ? 'Buffer already has this post.' : 'This post is on its way to Buffer.'
  return ''
}

/** Writes the open row. Runs inside the caller's transaction, before anything is sent. */
export function enqueue(ctx: Ctx, post: Row, mode: 'time' | 'now', by: Stamp, since: number | null = null): string {
  const account = ctx.db.get('SELECT * FROM accounts WHERE id=? AND brand_id=?', post.account_id, ctx.brand)!
  const channel = json<Channel>(account.external, null as unknown as Channel)
  const content = contentOf(ctx, post)
  const pack: Package = {
    content,
    channel: { id: account.external_id, organizationId: channel.organizationId, service: channel.service, type: channel.type, name: channel.name },
    files: content.media.map((m) => ({ assetId: m.assetId, ...ctx.db.get<{ sha256: string; ext: string; bytes: number }>('SELECT sha256, ext, bytes FROM assets WHERE id=?', m.assetId)! })),
  }
  const id = newId('de')
  ctx.db.run(
    `INSERT INTO deliveries (id, post_id, brand_id, account_id, connection_id, revision, digest, mode, due_at, state, content, since, next_at, asked_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?)`,
    id, post.id, ctx.brand, account.id, account.connection_id, post.approved_revision, post.approved_digest, mode, mode === 'now' ? ctx.now : post.scheduled_at,
    JSON.stringify(pack), since, ctx.now, JSON.stringify(by), ctx.now, ctx.now,
  )
  ctx.db.run("UPDATE posts SET delivery='waiting', delivery_code='', delivery_note='', external_id=NULL, taken_back_at=NULL WHERE id=?", post.id)
  event(ctx, post as any, 'queued', '', { delivery: id, mode, ...(by.type === 'system' ? { auto: true } : {}) })
  touch(ctx, 'posts')
  return id
}

/**
 * For accounts that publish by themselves. True when the post is in line now. What a person took back, here or at Buffer, and what did not
 * go out waits for a person, who can schedule it or `moved` it to another time.
 */
export function autoQueue(ctx: Ctx, post: Row, moved = false): boolean {
  const account = ctx.db.get('SELECT auto_publish FROM accounts WHERE id=? AND brand_id=?', post.account_id, ctx.brand)
  if (!account?.auto_publish || post.taken_back_at || (post.delivery !== 'none' && !moved) || !post.scheduled_at || post.scheduled_at <= ctx.now || openRow(ctx.db, post.id) || whyNot(ctx, post, false)) return false
  enqueue(ctx, post, 'time', AUTO)
  audit(ctx, 'post.auto-scheduled', { type: 'post', id: post.id, name: post.title }, '', { at: post.scheduled_at })
  return true
}

/** For an Undo: `before` is the delivery that the post had. What was in line goes in line again, as if nothing had happened. */
export function requeue(ctx: Ctx, post: Row, before = 'none') {
  if (autoQueue(ctx, post) || !['waiting', 'scheduled'].includes(before)) return
  if (post.scheduled_at > ctx.now && !whyNot(ctx, post, false)) enqueue(ctx, post, 'time', stampOf(ctx.actor))
}

export const wake = (app: App, at = app.now()) => app.jobs.add('publish', 'publish', at)

/* ---- The job ---- */

/** Everything that is due, one after the other. Returns when to come back, or nothing when no post is on its way. */
export async function run(app: App): Promise<number | undefined> {
  const end = Date.now() + RUN
  let last = ''
  for (let i = 0; i < 500; i++) {
    expire(app)
    const d = nextDue(app)
    if (!d) return nextTime(app)
    // The same row in the same condition twice in a row would go round in circles.
    const mark = [d.id, d.state, d.next_at, d.uploads, d.since].join()
    if (mark === last) app.db.run('UPDATE deliveries SET next_at=? WHERE id=?', app.now() + MINUTE, d.id)
    else await step(app, d, end)
    last = mark
    if (Date.now() >= end || app.jobs.stopping) return app.now()
  }
  return app.now()
}

const REST = "coalesce(json_extract(c.info, '$.rest'), 0)"
function nextDue(app: App) {
  const now = app.now()
  return app.db.get(
    `SELECT d.* FROM deliveries d JOIN connections c ON c.id = d.connection_id
     WHERE d.state IN ('waiting','sending','unsure','handed') AND c.removed_at IS NULL AND d.next_at <= ? AND ${REST} <= ?
     ORDER BY CASE d.state WHEN 'sending' THEN 0 WHEN 'unsure' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, d.mode = 'time', d.due_at, d.id LIMIT 1`,
    now,
    now,
  )
}

/** A post waits for Buffer until this moment. After that it is not a delay any more, but a decision. */
const deadline = (d: Row) => Math.max(d.created_at, d.due_at) + (d.mode === 'now' && ['files', 'preparing'].includes(d.code) ? HOUR : GRACE)

function nextTime(app: App): number | undefined {
  let first = Infinity
  for (const d of app.db.all(`SELECT d.*, ${REST} AS rest FROM deliveries d JOIN connections c ON c.id = d.connection_id WHERE d.state IN ('waiting','sending','unsure','handed') AND c.removed_at IS NULL AND d.next_at IS NOT NULL`)) {
    const next = Math.max(d.next_at, d.rest)
    first = Math.min(first, d.state === 'waiting' ? Math.min(next, deadline(d) + 1000) : next)
  }
  return Number.isFinite(first) ? first : undefined
}

function expire(app: App) {
  const now = app.now()
  for (const d of app.db.all("SELECT * FROM deliveries WHERE state='waiting' AND due_at < ? AND created_at < ?", now - GRACE, now - GRACE)) {
    if (deadline(d) >= now) continue
    const said = ['full', 'page', 'plan', 'key', 'rights', 'silent', 'busy'].includes(d.code) ? deliveryWords(d.code) : ''
    giveUp(app, d, 'missed', said)
  }
}

async function step(app: App, d: Row, end: number) {
  try {
    const line = lineFor(app, d.connection_id)
    if (d.state === 'handed') await poll(app, line, d)
    else await turn(d.post_id, () => (d.state === 'waiting' ? send(app, line, d, end) : find(app, line, d)))
    // Only an answer from Buffer says that the connection works. A post that we stopped ourselves says nothing about it.
    if (line.answered) calm(app, d.connection_id)
  } catch (error) {
    const row = freshRow(app, d.id)
    if (error instanceof Refusal || error instanceof Silence) {
      const code = stumble(app, d.connection_id, error)
      if (row.state === 'waiting') wait(app, row, code, app.now() + 1000)
      else change(app, row, OPEN, { next_at: app.now() + 1000 }, false)
      // Everything else on this key waits for the same thing, so it should say so.
      if (code === 'key' || code === 'rights') for (const other of app.db.all("SELECT * FROM deliveries WHERE state='waiting' AND connection_id=?", d.connection_id)) wait(app, other, code, other.next_at)
      return
    }
    // One post with a problem that we did not foresee must not hold up the others.
    app.log('error', `delivery ${d.id}`, error)
    change(app, row, OPEN, { next_at: app.now() + 10 * MINUTE }, false)
  }
}

/** What must still be true at the moment of sending. */
function objection(app: App, d: Row): DeliveryCode {
  const ctx = ctxOf(app, d)
  const post = app.db.get('SELECT * FROM posts WHERE id=?', d.post_id)
  if (!post || post.deleted_at || post.brand_id !== d.brand_id || post.status !== 'approved') return 'unapproved'
  if (post.approved_revision !== d.revision || post.approved_digest !== d.digest || post.digest !== d.digest) return 'unapproved'
  const content = contentOf(ctx, post)
  if (digestContent(ctx, content) !== d.digest) return 'unapproved'
  const { channel } = packOf(d)
  const account = app.db.get('SELECT * FROM accounts WHERE id=?', d.account_id)
  const connection = app.db.get('SELECT * FROM connections WHERE id=? AND removed_at IS NULL', d.connection_id)
  if (!account || !connection || account.id !== post.account_id || account.brand_id !== d.brand_id || account.archived_at) return 'account'
  if (account.connection_id !== d.connection_id || account.external_id !== channel.id || BUFFER_SERVICE[content.platform] !== channel.service) return 'account'
  if (connection.brand_id && connection.brand_id !== d.brand_id) return 'account'
  if (json<Stamp | null>(d.asked_by, null)?.id === AUTO.id && !account.auto_publish) return 'auto-off'
  return ''
}

function stopFor(app: App, d: Row, code: DeliveryCode) {
  const post = app.db.get('SELECT status FROM posts WHERE id=?', d.post_id)
  // Nobody waits for it any more, so there is nothing to complain about.
  if (code === 'auto-off' || (code === 'unapproved' && post?.status !== 'approved')) recall(ctxOf(app, d), d, code)
  else giveUp(app, d, code)
}

/** Out of the line, and certain not to be at Buffer any more. The post keeps its approval. */
function recall(ctx: Ctx, d: Row, why: string): boolean {
  const { app } = ctx
  return app.db.tx(() => {
    if (!change(app, d, ['waiting', 'handed'], { state: 'recalled', code: '', note: why, next_at: null })) return false
    show(app, d, 'none', '', '', { external_id: null })
    event({ ...ctx, now: app.now() }, { id: d.post_id, revision: d.revision }, 'taken_back', '', { delivery: d.id, why })
    return true
  })
}

/** Auto-publish was switched off. What it put in line and Buffer does not have yet stays here. Returns how many posts that are. */
export function stopAuto(ctx: Ctx, accountId: string): number {
  const waiting = ctx.db.all("SELECT * FROM deliveries WHERE account_id=? AND brand_id=? AND state='waiting'", accountId, ctx.brand)
  return waiting.filter((d) => objection(ctx.app, d) === 'auto-off' && recall(ctx, d, 'auto-off')).length
}

async function send(app: App, line: buffer.Line, row: Row, end: number) {
  let d = freshRow(app, row.id)
  if (d.state !== 'waiting') return
  const wrong = objection(app, d)
  if (wrong) return stopFor(app, d, wrong)
  const pack = packOf(d)

  const stored = () => json<Channel>(app.db.get('SELECT external FROM accounts WHERE id=?', d.account_id)!.external, null as unknown as Channel)
  /** What Buffer says about the account now, and the post waits when that is bad news. */
  const held = async () => {
    learn(app, d.connection_id, pack.channel.organizationId, await buffer.readChannels(line, pack.channel.organizationId))
    const block = blockOf(stored())
    if (block) wait(app, d, block, Math.min(app.now() + 2 * HOUR, Math.max(app.now() + 5 * MINUTE, d.due_at - 10 * MINUTE)))
    return !!block
  }
  if (blockOf(stored()) && (await held())) return
  const channel = stored()

  try {
    if (!(await filesReady(app, line, d, pack, end))) return
  } catch (error) {
    if (error instanceof Refusal && !['key', 'rights', 'busy'].includes(error.why)) return giveUp(app, d, 'file', error.message)
    throw error
  }

  const since = d.since ?? forgotten(app, d)
  if (since !== null) {
    // An earlier attempt had no clear answer. Look before sending, also when a person asked to try again.
    const { posts } = await buffer.look(line, { organizationId: pack.channel.organizationId, channelIds: [pack.channel.id], created: since - 2 * MINUTE })
    const { same } = match(app, d, pack, posts)
    if (same) return adopt(app, d, same)
  }

  const uploads = json<Record<string, Upload>>(freshRow(app, d.id).uploads, {})
  const now = app.now()
  // Too close for a date at Buffer, but not too late: it goes out right away.
  const at = d.mode === 'time' && d.due_at > now + 30_000 ? d.due_at : null
  const input = buffer.postInput(pack.content, { id: pack.channel.id, service: pack.channel.service, type: channel.type || pack.channel.type }, pack.files.map((f) => uploads[f.sha256].id!), at)
  const stop = app.db.tx((): DeliveryCode | 'taken' => {
    const objects = objection(app, d)
    if (objects) return objects
    if (!change(app, d, ['waiting'], { state: 'sending', since: now, tries: d.tries + 1, mode: at === null ? 'now' : 'time', next_at: now + 20_000, code: '', note: '' })) return 'taken'
    show(app, d, 'sending', '')
    return ''
  })
  if (stop === 'taken') return
  if (stop) return stopFor(app, d, stop)

  d = freshRow(app, d.id)
  try {
    const { id } = await buffer.create(line, input)
    handed(app, d, id)
  } catch (error) {
    if (error instanceof Silence) {
      app.db.tx(() => {
        if (change(app, d, ['sending'], { state: 'unsure', note: error.message, code: 'unsure', next_at: app.now() + 5000 })) show(app, d, 'unsure', 'unsure')
      })
      return
    }
    if (!(error instanceof Refusal)) throw error
    switch (error.why) {
      case 'key':
      case 'rights':
      case 'busy':
        // Nothing arrived, so this was not an attempt.
        app.db.tx(() => {
          change(app, d, ['sending'], { state: 'waiting', since: null, tries: d.tries - 1 })
          show(app, d, 'waiting', '')
        })
        throw error
      case 'full': {
        if (d.mode === 'now') return giveUp(app, d, 'limit', error.message, { since: null })
        const until = error.wait && error.wait > app.now() ? error.wait : app.now() + HOUR
        app.db.tx(() => {
          wait(app, d, 'full', until, error.message)
          // The others for this account would only hear the same.
          for (const other of app.db.all("SELECT * FROM deliveries WHERE state='waiting' AND mode='time' AND account_id=? AND id<>?", d.account_id, d.id)) wait(app, other, 'full', until)
        })
        return
      }
      case 'gone':
        app.db.run("UPDATE accounts SET external=json_set(external, '$.disconnected', json('true')) WHERE id=?", d.account_id)
        touch({ db: app.db, brand: d.brand_id }, 'accounts')
        return wait(app, d, 'page', app.now() + 5 * MINUTE)
      default:
        // Buffer names no reason that a program could read. When it is the account and not the post, the account has to say so everywhere,
        // and the post waits until somebody has solved it.
        try {
          if (error.why !== 'bug' && (await held())) return
        } catch (silent) {
          if (!(silent instanceof Refusal || silent instanceof Silence)) throw silent
        }
        // Buffer said no, so there is nothing to look for when somebody tries again.
        return giveUp(app, d, error.why === 'bug' ? 'bug' : 'post', error.message, { since: null })
    }
  }
}

/**
 * The database was put back from a copy (see putBack), so what happened after that copy is unknown here. A post that was approved before
 * may be at Buffer or online by now. From when on to look for it, or nothing.
 */
function forgotten(app: App, d: Row): number | null {
  const back = app.db.get("SELECT json_extract(value, '$.from') AS from_at, updated_at AS at FROM settings WHERE brand_id='' AND name='put-back'")
  const approved = back && app.db.get('SELECT approved_at AS at FROM posts WHERE id=?', d.post_id)?.at
  return back && approved < back.at ? back.from_at : null
}

/** Uploads what Buffer does not have yet, and waits until it can use the files. False: come back later. */
async function filesReady(app: App, line: buffer.Line, d: Row, pack: Package, end: number): Promise<boolean> {
  const read = () => json<Record<string, Upload>>(freshRow(app, d.id).uploads, {})
  const save = (sha: string, value: Partial<Upload> | null) => {
    const uploads = read()
    if (value) uploads[sha] = { ...uploads[sha], ...value }
    else delete uploads[sha]
    app.db.run('UPDATE deliveries SET uploads=? WHERE id=?', JSON.stringify(uploads), d.id)
  }
  const later = (code: DeliveryCode, at: number) => (wait(app, freshRow(app, d.id), code, at), false)
  const { organizationId } = pack.channel
  for (const file of pack.files) {
    const have = read()[file.sha256]
    if (have?.id) continue
    const path = assetFile(app, { brand_id: d.brand_id, sha256: file.sha256, ext: file.ext })
    if (!existsSync(path)) return giveUp(app, d, 'missing'), false
    if (d.code !== 'files' && file.bytes > 4_000_000) wait(app, freshRow(app, d.id), 'files', app.now())
    const done = await buffer.sendFile(line, organizationId, { path, name: `${file.assetId}.${file.ext}`, bytes: file.bytes }, have?.sending ?? null, (sending) => save(file.sha256, { sending }), end)
    if (freshRow(app, d.id).state !== 'waiting') return false
    if (!done) return later('files', app.now())
    save(file.sha256, { id: done.id, status: done.status, at: app.now(), since: app.now(), sending: null })
  }
  const uploads = read()
  const now = app.now()
  const open = [...new Set(pack.files.map((f) => f.sha256))].filter((sha) => uploads[sha].status !== 'ready' || now - uploads[sha].at! > FILE_AGE)
  if (!open.length) return true
  const states = await buffer.readFiles(line, organizationId, open.map((sha) => uploads[sha].id!))
  let looks = 0
  for (const sha of open) {
    const state = states[uploads[sha].id!]
    if (state === 'failed') throw new Refusal('file')
    if (!state) {
      save(sha, null)
      return later('files', now)
    }
    if (state !== 'ready') {
      if (now - uploads[sha].since! > 45 * MINUTE) throw new Refusal('file')
      looks = Math.max(looks, (uploads[sha].looks ?? 0) + 1)
      save(sha, { status: state, looks, at: now })
    } else save(sha, { status: 'ready', at: now })
  }
  return looks ? later('preparing', now + Math.min(60_000, 2500 * 2 ** looks)) : true
}

/** Buffer has the post. From here on Buffer sends it at its time, whether we run or not. */
function handed(app: App, d: Row, externalId: string) {
  app.db.tx(() => {
    const now = app.now()
    const soon = d.mode === 'now' ? now + 10_000 : Math.min(now + MINUTE, Math.max(now + 15_000, d.due_at + 30_000))
    if (!change(app, d, ['sending', 'unsure', 'waiting'], { state: 'handed', external_id: externalId, since: null, code: '', note: '', next_at: soon })) return
    show(app, d, 'scheduled', d.mode === 'now' ? 'sending' : '', '', { external_id: externalId })
    note(app, d, 'scheduled')
  })
}
function adopt(app: App, d: Row, seen: Seen) {
  handed(app, d, seen.id)
  apply(app, freshRow(app, d.id), seen, app.now())
}

/** Buffer may shorten links and tidy up spaces, so only letters and digits count. */
const plain = (text: string, max = 300) => text.normalize('NFKC').replace(/https?:\/\/\S+/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase().slice(0, max)
/** The words that Buffer got. Stories have none. */
const wordsOf = (pack: Package, max?: number) => (pack.content.format === 'story' && !remindsOnly(pack.channel.service, pack.channel.type) ? '' : plain(pack.content.caption, max))

/**
 * Looks for our post among those that Buffer has. `same` is certain: the same files, or the same words at the same time. `alike`
 * is another post that an app made at that moment, which only a person can tell apart.
 */
function match(app: App, d: Row, pack: Package, posts: Seen[]): { same?: Seen; alike?: Seen } {
  const free = posts.filter((p) => p.channelId === pack.channel.id && !app.db.get('SELECT 1 FROM deliveries WHERE connection_id=? AND external_id=? AND id<>?', d.connection_id, p.id, d.id))
  const uploads = json<Record<string, Upload>>(d.uploads, {})
  const files = pack.files.map((f) => uploads[f.sha256]?.id ?? '')
  const words = wordsOf(pack)
  const onTime = (p: Seen) => d.mode === 'now' || (p.dueAt !== null && Math.abs(p.dueAt - d.due_at) < MINUTE)
  const same =
    free.find((p) => files.length > 0 && p.files.length === files.length && files.every((f) => f && p.files.includes(f))) ?? free.find((p) => words !== '' && plain(p.text) === words && onTime(p))
  return { same, alike: same ? undefined : free.find((p) => p.via !== 'buffer' && onTime(p)) }
}

/** An attempt without a clear answer. Buffer's own list decides what happened. */
async function find(app: App, line: buffer.Line, row: Row) {
  const d = freshRow(app, row.id)
  if (d.state !== 'sending' && d.state !== 'unsure') return
  if (d.state === 'sending') {
    // The process stopped in the middle of an attempt.
    app.db.tx(() => {
      if (change(app, d, ['sending'], { state: 'unsure', code: 'unsure' })) show(app, d, 'unsure', 'unsure')
    })
    d.state = 'unsure'
  }
  const pack = packOf(d)
  const since = d.since ?? d.updated_at
  const { posts, channels, whole } = await buffer.look(line, { organizationId: pack.channel.organizationId, channelIds: [pack.channel.id], created: since - 2 * MINUTE })
  learn(app, d.connection_id, pack.channel.organizationId, channels)
  const { same, alike } = match(app, d, pack, posts)
  if (same) return adopt(app, d, same)
  const now = app.now()
  if (now < since + VERDICT) return void change(app, d, ['unsure'], { next_at: since + VERDICT }, false)
  if (alike || !whole) return giveUp(app, d, 'check')
  // It is certain now that nothing arrived.
  if (d.note) return giveUp(app, d, 'post', d.note)
  if (d.tries >= TRIES) return giveUp(app, d, 'late')
  app.db.tx(() => {
    if (change(app, d, ['unsure'], { state: 'waiting', since: null, code: '', next_at: now })) show(app, d, 'waiting', '')
  })
}

/* ---- After the hand-over ---- */

/** One request for all posts of an organisation, and only when there is likely to be news. */
async function poll(app: App, line: buffer.Line, first: Row) {
  const now = app.now()
  const { organizationId } = packOf(first).channel
  const rows = app.db.all(
    `SELECT * FROM deliveries WHERE state='handed' AND connection_id=? AND json_extract(content, '$.channel.organizationId')=? AND next_at <= ? ORDER BY due_at LIMIT 200`,
    first.connection_id,
    organizationId,
    now + 90_000,
  )
  const due = rows.map((d) => d.due_at as number)
  const { posts, channels } = await buffer.look(line, {
    organizationId,
    channelIds: [...new Set(rows.map((d) => packOf(d).channel.id))],
    due: [Math.min(...due) - 2 * HOUR, Math.max(...due) + 2 * HOUR],
  })
  learn(app, first.connection_id, organizationId, channels)
  let alone = 0
  for (const d of rows) {
    let seen: Seen | null | undefined = posts.find((p) => p.id === d.external_id)
    if (!seen) {
      // Moved out of the window, sent earlier, or gone. A few at a time, the rest in the next round.
      if (alone++ >= 5) continue
      seen = await buffer.readPost(line, d.external_id)
    }
    // Buffer may keep a post under another id than the one it first gave. Look for it before calling it gone.
    seen ??= match(app, { ...d, external_id: null }, packOf(d), posts).same ?? null
    if (seen) apply(app, d, seen, now)
    else vanished(app, d, now)
  }
}

/** Our own changes need a moment at Buffer. An older picture must not undo them. */
const settledSince = (d: Row, asked: number) => asked - d.updated_at > 50_000

export function apply(app: App, before: Row, seen: Seen, asked: number) {
  app.db.tx(() => {
    const d = freshRow(app, before.id)
    if (d.state !== 'handed' || d.updated_at !== before.updated_at) return
    const now = app.now()
    if (seen.id !== d.external_id) app.db.run('UPDATE deliveries SET external_id=? WHERE id=?', seen.id, d.id)
    const outcome = buffer.outcomeOf(seen)
    const past = Math.max(0, now - d.due_at)
    const later = (code: DeliveryCode, next: number | null, said = '') => {
      change(app, d, ['handed'], { code, note: said, next_at: next }, false)
      show(app, d, 'scheduled', code, said, { external_id: seen.id })
    }
    const slowly = (least: number) => now + Math.min(6 * HOUR, Math.max(least, Math.round(past / 2)))
    // People can rewrite a post inside Buffer, up to the last minute. The history keeps what stood there.
    const edited = plain(seen.text, 60_000) !== wordsOf(packOf(d), 60_000)
    if (edited) {
      const last = app.db.get("SELECT note FROM post_events WHERE post_id=? AND kind='rewritten' AND json_extract(data, '$.delivery')=? ORDER BY id DESC LIMIT 1", d.post_id, d.id)
      if (last?.note !== seen.text) note(app, d, 'rewritten', seen.text)
    }
    switch (outcome) {
      case 'live': {
        const liveAt = seen.sentAt ?? now
        // With other words than the approved ones, somebody has to look at it. It is live all the same.
        const code = edited ? 'edited' : ''
        change(app, d, ['handed'], { state: 'sent', code, note: '', live_at: liveAt, live_url: seen.link, next_at: null })
        show(app, d, 'live', code, '', { live_at: liveAt, live_url: seen.link, external_id: seen.id })
        note(app, d, 'live', '', { url: seen.link })
        audit(ctxOf(app, d), 'post.published', { type: 'post', id: d.post_id, name: titleOf(app, d) }, '', { url: seen.link })
        // There is room again for the next one.
        app.db.run("UPDATE deliveries SET next_at=? WHERE state='waiting' AND code='full' AND account_id=?", now, d.account_id)
        return
      }
      case 'failed':
        return giveUp(app, d, 'network', seen.error === '-' ? '' : seen.error)
      case 'drafted':
        return giveUp(app, d, 'drafted')
      case 'reminded':
        if (d.code !== 'reminded') note(app, d, 'reminded')
        return later('reminded', past > 7 * DAY ? null : slowly(10 * MINUTE))
      case 'no-link':
        return later('no-link', past > 3 * DAY ? null : slowly(MINUTE))
      case 'leaving':
        return later('sending', slowly(d.mode === 'now' ? 10_000 : 30_000))
      case 'unknown':
        return later('unknown', slowly(5 * MINUTE))
    }
    // Still scheduled. People can move posts inside Buffer too.
    let stuck = d.code === 'not-now'
    if (seen.dueAt !== null && Math.abs(seen.dueAt - d.due_at) >= MINUTE && settledSince(d, asked) && (d.mode === 'time' || seen.dueAt > now + MINUTE)) {
      // Somebody pressed “Post now”, and Buffer still keeps it for later. So it did not work, and the person has to know.
      if (d.mode === 'now') stuck = true
      const planned = app.db.get<{ at: number | null }>('SELECT scheduled_at AS at FROM posts WHERE id=?', d.post_id)?.at ?? null
      app.db.run("UPDATE deliveries SET due_at=?, mode='time' WHERE id=?", seen.dueAt, d.id)
      if (planned === null || Math.abs(seen.dueAt - planned) >= MINUTE) {
        app.db.run('UPDATE posts SET scheduled_at=?, updated_at=?, version=version+1 WHERE id=?', seen.dueAt, now, d.post_id)
        note(app, d, 'moved', '', { from: planned, to: seen.dueAt, where: 'buffer' })
        touch({ db: app.db, brand: d.brand_id }, 'posts')
      }
      Object.assign(d, { due_at: seen.dueAt, mode: 'time' })
    }
    const channel = json<Partial<Channel>>(app.db.get('SELECT external FROM accounts WHERE id=?', d.account_id)?.external, {})
    const code: DeliveryCode = blockOf(channel) || (channel.paused ? 'paused' : edited ? 'edited' : stuck ? 'not-now' : d.mode === 'now' ? 'sending' : '')
    later(code, d.due_at > now ? Math.min(d.due_at + MINUTE, now + 12 * HOUR) : slowly(d.mode === 'now' ? 10_000 : MINUTE))
  })
}

/** Buffer does not have it any more. */
function vanished(app: App, before: Row, asked: number) {
  const d = freshRow(app, before.id)
  if (d.state !== 'handed' || d.updated_at !== before.updated_at) return
  if (!settledSince(d, asked)) return void change(app, d, ['handed'], { next_at: d.updated_at + MINUTE }, false)
  if (d.code === 'recall') {
    // We asked Buffer to remove it, never heard back, and told the person that nothing changed. So it goes back in line.
    app.db.tx(() => {
      if (change(app, d, ['handed'], { state: 'waiting', external_id: null, since: null, code: '', next_at: app.now() })) show(app, d, 'waiting', '', '', { external_id: null })
    })
    return
  }
  giveUp(app, d, 'gone')
}

/* ---- What people do with a post that is on its way ---- */

const QUIET = 'Buffer did not answer, so nothing changed. Try again in a minute.'

/** A key for something that a person asked for. Buffer's own “wait” counts for people too. */
function personLine(app: App, d: Row): buffer.Line {
  const connection = app.db.get('SELECT * FROM connections WHERE id=?', d.connection_id)
  check(connection && !connection.removed_at, 'Buffer has this post, but Buffer is not connected any more. Remove the post in Buffer, then tell us under Connections.', 409, {}, 'off')
  check(connection.trouble !== 'key' && connection.trouble !== 'rights', 'Buffer has this post and does not accept the key any more, so nothing changed. Add a new key under Connections first.', 409, {}, 'key')
  const { until, why } = restOf(connection)
  if (why === 'busy' && until > app.now()) fail(503, 'Buffer asked us to wait {minutes} min, so nothing changed. Try again after that.', { minutes: Math.ceil((until - app.now()) / MINUTE) }, 'busy')
  return lineFor(app, d.connection_id)
}
/** Turns what Buffer did into something that a person can act on. */
function explain(app: App, d: Row, error: unknown): never {
  if (error instanceof Silence) {
    stumble(app, d.connection_id, error)
    throw new Problem(503, QUIET, {}, 'silent')
  }
  if (error instanceof Refusal) {
    if (['key', 'rights', 'busy'].includes(error.why)) stumble(app, d.connection_id, error)
    if (error.why === 'busy') throw new Problem(503, 'Buffer asked us to wait {minutes} min, so nothing changed. Try again after that.', { minutes: Math.ceil((error.wait ?? MINUTE) / MINUTE) }, 'busy')
    if (error.why === 'key' || error.why === 'rights') throw new Problem(409, 'Buffer has this post and does not accept the key any more, so nothing changed. Add a new key under Connections first.', {}, 'key')
    throw new Problem(409, 'Buffer refused this: {said}', { said: error.message || '–' }, 'refused')
  }
  throw error
}

/** Brings an open row to a state in which it can be changed: waiting here, or known at Buffer. */
async function clear(app: App, postId: string): Promise<Row | undefined> {
  let d = openRow(app.db, postId)
  if (d && (d.state === 'sending' || d.state === 'unsure')) {
    // In this process the hand-over is finished, because we have the turn. Another process may still be at it.
    check(d.state === 'unsure' || app.now() - d.since > 45_000, 'Buffer is taking this post right now. Try again in a minute.', 409, {}, 'sending')
    try {
      await find(app, personLine(app, d), d)
    } catch (error) {
      explain(app, d, error)
    }
    d = openRow(app.db, postId)
    check(d?.state !== 'unsure', 'We do not know yet whether Buffer has this post. Try again in two minutes.', 409, {}, 'unsure')
  }
  return d
}

/** Certain that it does not go out any more, or a Problem and nothing has changed. */
export function pull(ctx: Ctx, postId: string, why: string): Promise<void> {
  const { app } = ctx
  return turn(postId, async () => {
    const d = await clear(app, postId)
    if (!d) return void (await forget(app, postId))
    // A reminder on a phone is not a publication: nothing goes out by itself.
    if (d.code === 'reminded' && recall(ctx, d, why)) return
    if (d.state === 'waiting') {
      check(recall(ctx, d, why), 'Buffer is taking this post right now. Try again in a minute.', 409, {}, 'sending')
      return
    }
    const line = personLine(app, d)
    // If the answer gets lost, a later look must know that we asked for this.
    change(app, d, ['handed'], { code: 'recall', next_at: app.now() + 2 * MINUTE })
    const undo = () => change(app, d, ['handed'], { code: d.code, next_at: Math.min(d.next_at ?? Infinity, app.now() + MINUTE) })
    let seen: Seen | null = null
    try {
      await buffer.remove(line, d.external_id)
    } catch (error) {
      if (error instanceof Refusal && !['late', 'gone'].includes(error.why)) {
        undo()
        explain(app, d, error)
      }
      // “No” can mean that it is gone already or that it is on its way, and no answer can mean anything. So look.
      try {
        seen = await buffer.readPost(line, d.external_id)
      } catch (second) {
        explain(app, d, second)
      }
      if (seen) {
        undo()
        if (buffer.outcomeOf(seen) !== 'waiting') {
          const row = freshRow(app, d.id)
          apply(app, row, seen, app.now())
          if (buffer.outcomeOf(seen) !== 'failed' && buffer.outcomeOf(seen) !== 'drafted') fail(409, 'This post is going out already, so it cannot be taken back.', {}, 'live')
          return
        }
        if (error instanceof Silence) throw new Problem(503, QUIET, {}, 'silent')
        explain(app, d, error)
      }
    }
    check(recall(ctx, freshRow(app, d.id), why), 'Somebody changed this post in the meantime. Look at the new version first.', 409, {}, 'stale')
    calm(app, d.connection_id)
  })
}

/** A failed post can still lie at Buffer. It is removed there when possible, so nobody sends it from there later. */
async function forget(app: App, postId: string) {
  const d = lastRow(app.db, postId)
  if (d?.state !== 'failed' || !d.external_id || !['network', 'drafted'].includes(d.code)) return
  try {
    await buffer.remove(personLine(app, d), d.external_id)
    app.db.run('UPDATE deliveries SET external_id=NULL WHERE id=?', d.id)
  } catch {
    // It does not go out by itself, so this is only tidying up.
  }
}

/** Another time for a post that is on its way. */
export function retime(ctx: Ctx, postId: string, at: number): Promise<void> {
  const { app } = ctx
  return turn(postId, async () => {
    const d = await clear(app, postId)
    if (!d) return
    if (d.state === 'waiting') {
      app.db.run("UPDATE deliveries SET due_at=?, mode='time', next_at=?, updated_at=? WHERE id=? AND state='waiting'", at, app.now(), app.now(), d.id)
      return
    }
    check(at > app.now() + 2 * MINUTE, 'Buffer needs a time that is at least two minutes from now.', 422, {}, 'past')
    const line = personLine(app, d)
    let moved = true
    try {
      await buffer.move(line, d.external_id, at)
    } catch (error) {
      if (error instanceof Refusal && ['key', 'rights', 'busy'].includes(error.why)) explain(app, d, error)
      let seen: Seen | null = null
      try {
        seen = await buffer.readPost(line, d.external_id)
      } catch (second) {
        explain(app, d, second)
      }
      if (!seen) {
        giveUp(app, d, 'gone')
        fail(409, 'Somebody removed this post in Buffer. Schedule it again.', {}, 'gone')
      }
      moved = buffer.outcomeOf(seen) === 'waiting' && seen.dueAt !== null && Math.abs(seen.dueAt - at) < MINUTE
      if (!moved) {
        if (buffer.outcomeOf(seen) !== 'waiting') {
          apply(app, d, seen, app.now())
          fail(409, 'This post is going out already, so its time cannot change.', {}, 'live')
        }
        explain(app, d, error)
      }
    }
    app.db.tx(() => {
      const ok = change(app, d, ['handed'], { due_at: at, mode: 'time', next_at: Math.min(at + MINUTE, app.now() + 12 * HOUR), code: d.code === 'not-now' ? '' : d.code })
      check(ok, 'Somebody changed this post in the meantime. Look at the new version first.', 409, {}, 'stale')
      if (d.code === 'not-now') show(app, d, 'scheduled', '')
    })
    calm(app, d.connection_id)
  })
}

/** Sends what Buffer already has, or what still waits here, at once. */
export function hurry(ctx: Ctx, postId: string): Promise<void> {
  const { app } = ctx
  return turn(postId, async () => {
    const d = await clear(app, postId)
    if (!d) return
    if (d.state === 'waiting') {
      app.db.tx(() => {
        const now = app.now()
        if (change(app, d, ['waiting'], { mode: 'now', due_at: now, next_at: now, asked_by: JSON.stringify(stampOf(ctx.actor)) })) askedNow(ctx, d)
      })
      return
    }
    await pushAtBuffer(ctx, d)
  })
}

/** The history says who wanted it out right away, and when. */
const askedNow = (ctx: Ctx, d: Row) => event({ ...ctx, now: ctx.app.now() }, { id: d.post_id, revision: d.revision }, 'queued', '', { delivery: d.id, mode: 'now' })

async function pushAtBuffer(ctx: Ctx, d: Row) {
  const { app } = ctx
  const line = personLine(app, d)
  try {
    await buffer.publishNow(line, d.external_id)
  } catch (error) {
    // “Too late” means that it is on its way already. Without an answer, Buffer's own list says whether it heard us.
    const heard = error instanceof Silence ? await isLeaving(app, line, d) : error instanceof Refusal && error.why === 'late'
    if (!heard) explain(app, d, error)
  }
  app.db.tx(() => {
    const now = app.now()
    if (!change(app, d, ['handed', 'failed'], { state: 'handed', mode: 'now', due_at: now, next_at: now + 10_000, code: 'sending', note: '', asked_by: JSON.stringify(stampOf(ctx.actor)) })) return
    show(app, d, 'scheduled', 'sending')
    askedNow(ctx, d)
    note(app, d, 'scheduled')
  })
  calm(app, d.connection_id)
}

/** After “Post now” without an answer. When Buffer still waits for the old time, nothing happened, and the person can press again. */
async function isLeaving(app: App, line: buffer.Line, d: Row): Promise<boolean> {
  // The request may still arrive late. So we look again soon instead of at the old time.
  change(app, d, ['handed'], { next_at: app.now() + MINUTE }, false)
  const seen = await buffer.readPost(line, d.external_id).catch((second) => explain(app, d, second))
  return !!seen && !['waiting', 'failed', 'drafted'].includes(buffer.outcomeOf(seen))
}

/** Tries a refused post again without making a second one at Buffer. False: Buffer does not have it, so it needs a new start. */
export function again(ctx: Ctx, d: Row): Promise<boolean> {
  return turn(d.post_id, async () => {
    try {
      await pushAtBuffer(ctx, d)
      return true
    } catch (error) {
      if (error instanceof Problem && error.code === 'refused') {
        const seen = await buffer.readPost(personLine(ctx.app, d), d.external_id).catch((second) => explain(ctx.app, d, second))
        if (!seen) return false
      }
      throw error
    }
  })
}

export { forget as tidy }
