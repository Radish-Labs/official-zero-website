import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { isAgent, mayDecide, requirePerson, stampOf, type Stamp } from '../../core/actor.ts'
import { Problem, check, missing } from '../../core/errors.ts'
import { json, type Db, type Row } from '../../core/db.ts'
import { newId, randomText } from '../../core/ids.ts'
import { fill, saysMore } from '../../../shared/text.ts'
import { DAY, HOUR, addDays, dayOf } from '../../../shared/time.ts'
import type { BrandId } from '../../../shared/brands.ts'
import {
  SITE_BRANDS,
  coverOf,
  assetsOf,
  emptyDoc,
  pageBoard,
  pagePath,
  siteOf,
  slugProblem,
  slugify,
  stops,
  withNames,
  type PageBoard,
  type PageCard,
  type PageChoices,
  type PageDoc,
  type PageFull,
  type PageInput,
  type PageKind,
  type PageLead,
} from '../../../shared/pages.ts'
import { templateBlocks } from '../../../shared/page-templates.ts'
import { campaignRow } from '../campaigns/facade.ts'
import { leads } from '../campaigns/leads.ts'
import { addressOf, digestPage, docAt, docOf, issuesFor, KNOWN, marks, mediaFor, mergeDoc, pageRow, revisionRow } from './content.ts'

type Versioned = { version: number }
const NOBODY: Stamp = { type: 'system', id: 'system', name: '' }
const STALE = 'Somebody changed this page in the meantime. Look at the new version first.'
const PREVIEW_DAYS = 14
/** Small saves by one person within an hour belong together, so typing does not fill the history. */
const TOGETHER = HOUR

function current(ctx: Ctx, id: string, version: number): Row {
  const page = pageRow(ctx, id)
  if (page.version !== version) throw new Problem(409, STALE, {}, 'stale')
  return page
}

function event(ctx: Ctx, page: Row | { id: string; revision: number }, kind: string, note = '', data?: unknown) {
  ctx.db.run(
    'INSERT INTO page_events (page_id, brand_id, kind, revision, actor, note, data, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    page.id,
    ctx.brand,
    kind,
    page.revision,
    JSON.stringify(stampOf(ctx.actor)),
    note,
    data === undefined ? null : JSON.stringify(data),
    ctx.now,
  )
}

/** Writes the named columns and moves the version on. Every write to a page goes through here. */
export function writePage(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, id: string, changes: Row) {
  const names = Object.keys(changes)
  ctx.db.run(`UPDATE pages SET ${names.map((n) => n + '=?').join(', ')}, updated_at=?, version=version+1 WHERE id=? AND brand_id=?`, ...names.map((n) => changes[n]), ctx.now, id, ctx.brand)
  touch(ctx, 'pages')
}

const saveRevision = (ctx: Ctx, id: string, revision: number, digest: string, doc: PageDoc, note = '') =>
  ctx.db.run(
    `INSERT INTO page_revisions (page_id, revision, brand_id, digest, content, actor, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (page_id, revision) DO UPDATE SET digest=excluded.digest, content=excluded.content, actor=excluded.actor, note=excluded.note, created_at=excluded.created_at`,
    id, revision, ctx.brand, digest, JSON.stringify(doc), JSON.stringify(stampOf(ctx.actor)), note, ctx.now,
  )

const words = (value: string | undefined, max = 2000) => {
  const clean = (value ?? '').normalize('NFC').trim()
  check([...clean].length <= max, 'This note is too long. {max} characters is the limit.', 400, { max })
  return clean
}
const newPreview = (now: number) => `${randomText(26)}.${Math.floor((now + PREVIEW_DAYS * DAY) / 1000).toString(36)}`
/** When a preview address stops working. */
export const previewUntil = (token: string) => parseInt(token.split('.')[1] ?? '0', 36) * 1000 || 0

function refuse(ctx: Ctx, kind: PageKind, doc: PageDoc) {
  const [first] = stops(issuesFor(ctx, kind, doc))
  if (first) throw new Problem(422, first.message, withNames(first.vars, fill), 'not-ready')
}

/* ---- Reading ---- */

const CARD = `
SELECT p.*, r.content, r.actor AS changed_by, r.created_at AS changed_at
FROM pages p JOIN page_revisions r ON r.page_id = p.id AND r.revision = p.revision
WHERE p.brand_id = ? AND p.archived_at IS NULL`

type Counts = Map<string, { visits: number; checkouts: number }> | null
/** What the website counted in the last 30 days. null means that it has not reported anything yet, which is not the same as zero. */
function countsFor(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, ids: string[]): Counts {
  const brands = SITE_BRANDS[siteOf(ctx.brand)]
  if (!ctx.db.get(`SELECT 1 FROM site_counts WHERE brand_id IN (${marks(brands)}) LIMIT 1`, ...brands)) return null
  const out: Counts = new Map()
  if (!ids.length) return out
  for (const row of ctx.db.all(
    `SELECT page_id, sum(CASE event WHEN 'visit' THEN n ELSE 0 END) AS visits, sum(CASE event WHEN 'checkout' THEN n ELSE 0 END) AS checkouts
     FROM site_counts WHERE day >= ? AND page_id IN (${marks(ids)}) GROUP BY page_id`,
    addDays(dayOf(ctx.now), -29),
    ...ids,
  )) out.set(row.page_id, { visits: row.visits, checkouts: row.checkouts })
  return out
}

function toCard(ctx: Ctx, row: Row, counts: Counts): PageCard {
  const doc = docOf(row)
  const place = { kind: row.kind as PageKind, slug: row.slug, topic: doc.topic }
  const cover = coverOf(doc)
  const thumb = cover ? ctx.db.get('SELECT thumb FROM assets WHERE id=?', cover) : null
  const numbers = counts?.get(row.id)
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    topic: doc.topic,
    path: pagePath(ctx.brand, place),
    url: addressOf(ctx.app, ctx.brand, place),
    status: row.status,
    board: pageBoard({ status: row.status, revision: row.revision, liveRevision: row.live_revision }),
    online: row.live_revision != null,
    wasOnline: row.first_live_at != null,
    changed: row.seen_revision > 0 && row.revision > row.seen_revision && row.status !== 'approved',
    noted: !!row.note,
    revision: row.revision,
    liveRevision: row.live_revision,
    liveAt: row.live_at,
    check: row.live_check,
    checkedAt: row.live_checked_at,
    cover: thumb ? { assetId: cover, thumb: !!thumb.thumb } : null,
    visits: counts && row.first_live_at ? (numbers?.visits ?? 0) : null,
    checkouts: counts && row.first_live_at ? (numbers?.checkouts ?? 0) : null,
    updatedAt: row.updated_at,
    updatedBy: json(row.changed_by, NOBODY),
    version: row.version,
  }
}

export type PageFilter = { kind?: PageKind; board?: PageBoard; q?: string; limit?: number }

export function listPages(ctx: Ctx, input: PageFilter = {}) {
  guard(ctx, 'view', 'read')
  const rows = ctx.db.all(`${CARD} ORDER BY p.updated_at DESC, p.id LIMIT 500`, ctx.brand)
  const counts = countsFor(ctx, rows.map((r) => r.id))
  const q = input.q?.trim().toLowerCase()
  const all = rows.map((row) => toCard(ctx, row, counts))
  const boards: Record<PageBoard, number> = { review: 0, sent_back: 0, approved: 0, draft: 0, live: 0 }
  for (const page of all) boards[page.board]++
  const found = all.filter((p) => (!input.kind || p.kind === input.kind) && (!input.board || p.board === input.board) && (!q || `${p.title} ${p.path}`.toLowerCase().includes(q)))
  return { pages: found.slice(0, input.limit ?? 500), more: found.length > (input.limit ?? 500), counts: boards, counted: !!counts }
}

export function getPage(ctx: Ctx, id: string): PageFull {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get(`${CARD} AND p.id = ?`, ctx.brand, id)
  if (!row) throw missing('This page')
  const doc = docOf(row)
  const stamp = (value: string | null) => json<Stamp | null>(value, null)
  // Compare with what the last reviewer decided on, or else with what is online.
  const earlier = row.seen_revision && row.seen_revision < row.revision ? row.seen_revision : row.live_revision && row.live_revision !== row.revision ? row.live_revision : null
  const before = earlier ? revisionRow(ctx.db, id, earlier) : undefined
  const old = before ? docOf(before) : null
  const past = decisions(ctx.db, id)
  return {
    ...toCard(ctx, row, countsFor(ctx, [id])),
    doc,
    seenRevision: row.seen_revision,
    note: row.note || row.status === 'sent_back' ? { text: row.note, by: stamp(row.note_by), at: row.note_at } : null,
    reply: row.reply ? { text: row.reply, by: stamp(row.reply_by), at: row.reply_at } : null,
    approved: row.approved_revision ? { revision: row.approved_revision, by: stamp(row.approved_by)!, at: row.approved_at } : null,
    liveBy: stamp(row.live_by),
    createdBy: stamp(row.created_by)!,
    createdAt: row.created_at,
    campaignId: row.campaign_id,
    before: old ? { revision: before!.revision, doc: old } : null,
    revisions: ctx.db
      .all('SELECT revision, actor, created_at, note, digest FROM page_revisions WHERE page_id=? ORDER BY revision DESC LIMIT 100', id)
      .map((r) => {
        const { digest, online } = past.get(r.revision) ?? {}
        const live = r.revision === row.live_revision
        return { revision: r.revision, by: stamp(r.actor)!, at: r.created_at, note: r.note, approved: digest === r.digest, live, again: digest === r.digest && !!online && !live }
      }),
    events: ctx.db
      .all('SELECT * FROM page_events WHERE page_id=? ORDER BY id DESC LIMIT 200', id)
      .map((e) => ({ id: e.id, kind: e.kind, revision: e.revision, by: stamp(e.actor)!, note: e.note, data: json(e.data, null), at: e.at })),
    issues: issuesFor(ctx, row.kind, doc),
    media: mediaFor(ctx, [...assetsOf(doc), ...(old ? assetsOf(old) : [])]),
    previewUrl: previewAddress(ctx, row),
    previewUntil: previewUntil(row.preview),
    links: ctx.db.get('SELECT count(*) AS n FROM links WHERE page_id=? AND brand_id=?', id, ctx.brand)!.n,
  }
}
/**
 * What people decided about each version last, and which ones were online. A version that was sent back is not approved any more, and
 * nothing counts for a page that came back with another address.
 */
function decisions(db: Db, id: string): Map<number, { digest?: string; online: boolean }> {
  const out = new Map<number, { digest?: string; online: boolean }>()
  for (const e of db.all("SELECT kind, revision, data FROM page_events WHERE page_id=? AND kind IN ('approved','sent_back','published','rolled_back','restored') ORDER BY id", id)) {
    const one = out.get(e.revision) ?? { online: false }
    const data = json<{ digest?: string; to?: string }>(e.data, {})
    if (e.kind === 'restored') {
      if (data.to) out.clear()
      continue
    }
    if (e.kind === 'approved') one.digest = data.digest
    else if (e.kind === 'sent_back') one.digest = undefined
    else one.online = true
    out.set(e.revision, one)
  }
  return out
}
/** Approved, and this version was never online. Whoever approved it counts on it. */
const isAwaited = (db: Db, page: Row) => page.status === 'approved' && !decisions(db, page.id).get(page.approved_revision)?.online

/** What people follow to this page. It leads to nothing once the page is off the website, so whoever takes it off reads this first. */
export function leadsHere(ctx: Ctx, id: string): PageLead[] {
  guard(ctx, 'view', 'read')
  pageRow(ctx, id)
  return leads(ctx)
    .filter((one) => one.page === id && one.id !== id)
    .map(({ kind, id, title, online }) => ({ kind, id, title, online }))
}
const previewAddress = (ctx: Ctx, row: Row) => `${ctx.app.config.sites[ctx.brand]}/p/preview/?token=${row.preview}`

/** One earlier version, to look at, to compare or to bring back. */
export function getRevision(ctx: Ctx, id: string, revision: number) {
  guard(ctx, 'view', 'read')
  pageRow(ctx, id)
  const row = Number.isInteger(revision) ? revisionRow(ctx.db, id, revision) : undefined
  if (!row) throw missing('This version')
  const doc = docOf(row)
  return { revision, doc, by: json(row.actor, NOBODY), at: row.created_at, note: row.note, media: mediaFor(ctx, assetsOf(doc)) }
}

/** Everything that a button or a link on a page can lead to. */
export function choices(ctx: Ctx): PageChoices {
  guard(ctx, 'view', 'read')
  const pages = ctx.db.all(
    `SELECT p.id, p.brand_id, p.kind, p.slug, p.title, p.live_revision, r.content FROM pages p JOIN page_revisions r ON ${KNOWN}
     WHERE p.site=? AND p.archived_at IS NULL ORDER BY p.live_revision IS NULL, p.updated_at DESC LIMIT 300`,
    ctx.brand,
    siteOf(ctx.brand),
  )
  return {
    pages: pages.map((p) => {
      const { title, topic } = docOf(p)
      return { id: p.id, kind: p.kind, title: title || p.title, path: pagePath(p.brand_id as BrandId, { kind: p.kind, slug: p.slug, topic }), online: p.live_revision != null, mine: p.brand_id === ctx.brand }
    }),
    links: ctx.db
      .all('SELECT l.id, l.code, l.label, l.dest_kind, l.dest_url, l.status, c.name AS campaign FROM links l JOIN campaigns c ON c.id=l.campaign_id WHERE l.brand_id=? ORDER BY l.status, l.created_at DESC LIMIT 300', ctx.brand)
      .map((l) => ({ id: l.id, code: l.code, label: l.label, kind: l.dest_kind, url: l.dest_url, active: l.status === 'active', campaign: l.campaign })),
    campaigns: ctx.db.all("SELECT id, code, name FROM campaigns WHERE brand_id=? AND archived_at IS NULL AND status <> 'ended' ORDER BY seq DESC LIMIT 200", ctx.brand) as PageChoices['campaigns'],
  }
}

/** Says before somebody presses Create whether an address is still free. */
export function checkAddress(ctx: Ctx, input: { kind: PageKind; slug: string; page?: string }) {
  guard(ctx, 'create', 'pages.write')
  const slug = input.slug.trim().toLowerCase()
  const problem = slugProblem(slug) ?? (taken(ctx, input.kind, slug, input.page) ? 'This address is already used on this website. Choose another one.' : null)
  return { slug, free: !problem, problem, next: problem && !slugProblem(slug) ? freeSlug(ctx, input.kind, slug) : null }
}

/* ---- Writing ---- */

const taken = (ctx: Pick<Ctx, 'db' | 'brand'>, kind: PageKind, slug: string, except = '') =>
  !!ctx.db.get('SELECT 1 FROM pages WHERE site=? AND kind=? AND slug=? AND archived_at IS NULL AND id<>?', siteOf(ctx.brand), kind, slug, except)
/** An address that was online once stays with its page, because people still have the link. */
const retired = (ctx: Pick<Ctx, 'db' | 'brand'>, kind: PageKind, slug: string) =>
  !!ctx.db.get('SELECT 1 FROM pages WHERE site=? AND kind=? AND slug=? AND first_live_at IS NOT NULL AND brand_id<>?', siteOf(ctx.brand), kind, slug, ctx.brand)

function freeSlug(ctx: Pick<Ctx, 'db' | 'brand'>, kind: PageKind, wanted: string): string {
  let base = wanted
  if (slugProblem(base)) base = `${kind === 'landing' ? 'halaman' : 'artikel'}-${base || 'baru'}`.slice(0, 80).replace(/-+$/, '')
  let slug = base
  for (let n = 2; taken(ctx, kind, slug) || retired(ctx, kind, slug); n++) slug = `${base.slice(0, 74).replace(/-+$/, '')}-${n}`
  return slug
}

function ownSlug(ctx: Ctx, kind: PageKind, slug: string, id = '') {
  const problem = slugProblem(slug)
  if (problem) throw new Problem(422, problem, {}, 'address')
  if (taken(ctx, kind, slug, id) || retired(ctx, kind, slug)) throw new Problem(409, 'This address is already used on this website. Choose another one.', {}, 'address-taken')
}

const campaignFor = (ctx: Ctx, id: string | null | undefined): string | null => (id ? campaignRow(ctx, id).id : null)

export type NewPage = { kind: PageKind; template?: string; from?: string; revision?: number; campaignId?: string | null; submit?: boolean; note?: string } & PageInput

export function createPage(ctx: Ctx, input: NewPage): PageFull {
  guard(ctx, 'create', 'pages.write')
  const { kind, template, from, revision, campaignId, submit, note, ...content } = input
  let start = emptyDoc(kind)
  if (from) {
    const source = pageRow(ctx, from)
    check(source.kind === kind, 'A copy stays what it is: a landing page or an article.')
    start = docAt(ctx.db, from, revision ?? source.revision)
  } else if (template) {
    const blocks = templateBlocks(template, kind, ctx.brand)
    check(blocks, 'This template is not here any more.', 404)
    start.blocks = blocks
  }
  const doc = mergeDoc(ctx, content, start, kind)
  if (!doc.title) doc.title = kind === 'landing' ? 'Halaman baru' : 'Artikel baru'
  // A person who typed an address wants exactly that one. An address made from the title may get a number.
  if (input.slug) ownSlug(ctx, kind, doc.slug)
  else doc.slug = freeSlug(ctx, kind, slugify(input.title || doc.title))
  if (submit) refuse(ctx, kind, doc)
  const campaign = campaignFor(ctx, campaignId)
  const id = newId('pg')
  const digest = digestPage(doc)
  const reply = words(note)
  const by = JSON.stringify(stampOf(ctx.actor))
  ctx.db.tx(() => {
    ctx.db.run(
      `INSERT INTO pages (id, brand_id, site, kind, slug, title, status, digest, campaign_id, reply, reply_by, reply_at, preview, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.brand, siteOf(ctx.brand), kind, doc.slug, doc.title, submit ? 'review' : 'draft', digest, campaign, reply, reply ? by : null, reply ? ctx.now : null, newPreview(ctx.now), by, ctx.now, ctx.now,
    )
    saveRevision(ctx, id, 1, digest, doc, reply)
    event(ctx, { id, revision: 1 }, 'created', submit ? '' : reply, from ? { from } : undefined)
    if (submit) event(ctx, { id, revision: 1 }, 'submitted', reply)
    audit(ctx, submit ? 'page.submitted' : 'page.created', { type: 'page', id, name: doc.title }, reply, { new: true })
    touch(ctx, 'pages')
  })
  return getPage(ctx, id)
}

/**
 * Whether this save starts a new version. It does when somebody has already been asked to look at the current one, or somebody else wrote
 * it, and `apart` for somebody who chose one of two versions, so that the other one stays in the history.
 */
function startsRevision(ctx: Ctx, page: Row, apart = false): boolean {
  if (apart || page.revision <= page.seen_revision) return true
  const last = ctx.db.get('SELECT actor, created_at FROM page_revisions WHERE page_id=? AND revision=?', page.id, page.revision)
  const by = json<Stamp>(last?.actor, NOBODY)
  const me = stampOf(ctx.actor)
  if (!last || by.type !== me.type || by.id !== me.id || ctx.now - last.created_at > TOGETHER) return true
  return !!ctx.db.get("SELECT 1 FROM page_events WHERE page_id=? AND revision=? AND kind IN ('submitted','approved','sent_back','published','rolled_back') LIMIT 1", page.id, page.revision)
}

/**
 * Saves what somebody typed. The editor calls this about every second, so it is cheap to repeat: nothing happens when nothing changed,
 * and small saves by one person stay in one version. A change to something approved takes the approval away. What is online stays online.
 */
export function savePage(ctx: Ctx, id: string, input: Versioned & PageInput & { campaignId?: string | null; note?: string; submit?: boolean; giveUpApproval?: boolean; apart?: boolean }): PageFull {
  guard(ctx, 'create', 'pages.write')
  const { version, campaignId, note, submit, giveUpApproval, apart, ...content } = input
  const page = current(ctx, id, version)
  const before = docAt(ctx.db, id, page.revision)
  const doc = mergeDoc(ctx, content, before, page.kind)
  // Lists and links go on calling it by its last name while the title is empty. The checks ask for a new one.
  const title = doc.title || page.title
  if (page.first_live_at) check(doc.slug === before.slug && doc.topic === before.topic, 'This page has been online, so its address stays. Make a copy for another address.', 409, {}, 'address-fixed')
  else if (doc.slug !== before.slug) ownSlug(ctx, page.kind, doc.slug, id)
  const campaign = campaignId === undefined ? page.campaign_id : campaignFor(ctx, campaignId)
  const digest = digestPage(doc)
  const material = digest !== page.digest
  const reply = words(note)
  if (submit) refuse(ctx, page.kind, doc)
  if (!material && campaign === page.campaign_id && !reply && !submit) return getPage(ctx, id)

  const next = { id, revision: material && startsRevision(ctx, page, apart) ? page.revision + 1 : page.revision }
  const fresh = next.revision > page.revision
  const lost = material && page.status === 'approved'
  const awaited = lost && isAwaited(ctx.db, page)
  check(
    !awaited || !isAgent(ctx.actor) || giveUpApproval,
    'This page is approved, and this change would take the approval away before it was published. Nothing was saved. Ask the person first. If they want it, repeat this with give_up_approval: true.',
    409,
    {},
    'approved',
  )
  const asks = !!submit && (page.status !== 'approved' || lost)
  ctx.db.tx(() => {
    const changes: Row = { slug: doc.slug, title, digest, revision: next.revision, campaign_id: campaign }
    if (lost) Object.assign(changes, { status: 'draft', ...unapproved })
    if (asks && page.status !== 'review') changes.status = 'review'
    if (reply || fresh) Object.assign(changes, { reply, reply_by: reply ? JSON.stringify(stampOf(ctx.actor)) : null, reply_at: reply ? ctx.now : null })
    writePage(ctx, id, changes)
    if (material) saveRevision(ctx, id, next.revision, digest, doc, reply)
    if (lost) event(ctx, next, 'approval_lost', '', awaited ? { awaited: page.approved_revision } : undefined)
    if (fresh) {
      event(ctx, next, 'revised', submit ? '' : reply)
      audit(ctx, 'page.revised', { type: 'page', id, name: title }, reply, { revision: next.revision })
    }
    if (asks && (page.status !== 'review' || fresh)) {
      event(ctx, next, 'submitted', reply)
      audit(ctx, 'page.submitted', { type: 'page', id, name: title }, reply, { revision: next.revision })
    }
  })
  return getPage(ctx, id)
}
const unapproved = { approved_revision: null, approved_digest: null, approved_by: null, approved_at: null }

/** Ready for a reviewer. */
export function submitPage(ctx: Ctx, id: string, input: Versioned & { note?: string }): PageFull {
  guard(ctx, 'create', 'pages.write')
  const page = current(ctx, id, input.version)
  check(page.status !== 'review', 'This page is already with a reviewer.', 409)
  check(page.status !== 'approved', 'This page is already approved.', 409)
  refuse(ctx, page.kind, docAt(ctx.db, id, page.revision))
  const reply = words(input.note)
  ctx.db.tx(() => {
    writePage(ctx, id, { status: 'review', reply, reply_by: reply ? JSON.stringify(stampOf(ctx.actor)) : null, reply_at: reply ? ctx.now : null })
    event(ctx, page, 'submitted', reply)
    audit(ctx, 'page.submitted', { type: 'page', id, name: page.title }, reply, { revision: page.revision })
  })
  return getPage(ctx, id)
}

/** A new secret address for the preview. The old one stops working at once. */
export function renewPreview(ctx: Ctx, id: string): PageFull {
  guard(ctx, 'create', 'pages.write')
  const page = pageRow(ctx, id)
  ctx.db.tx(() => {
    writePage(ctx, id, { preview: newPreview(ctx.now) })
    audit(ctx, 'page.preview-renewed', { type: 'page', id, name: page.title })
  })
  return getPage(ctx, id)
}

/* ---- Deciding. People only. ---- */

function decide(ctx: Ctx, id: string, version: number): Row {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  return current(ctx, id, version)
}

/** Approves exactly the version that the reviewer saw. Nothing goes online yet. */
export function approvePage(ctx: Ctx, id: string, input: Versioned & { revision: number }): PageFull {
  const page = decide(ctx, id, input.version)
  check(page.status !== 'approved', 'This page is already approved.', 409)
  check(input.revision === page.revision, STALE, 409, {}, 'stale')
  const doc = docAt(ctx.db, id, page.revision)
  check(digestPage(doc) === page.digest, 'Something in this page changed. Look at it again before approving.', 409, {}, 'stale')
  refuse(ctx, page.kind, doc)
  ctx.db.tx(() => {
    writePage(ctx, id, {
      status: 'approved',
      seen_revision: page.revision,
      approved_revision: page.revision,
      approved_digest: page.digest,
      approved_by: JSON.stringify(stampOf(ctx.actor)),
      approved_at: ctx.now,
      note: '',
      note_by: null,
      note_at: null,
    })
    event(ctx, page, 'approved', '', { digest: page.digest })
    audit(ctx, 'page.approved', { type: 'page', id, name: page.title }, '', { revision: page.revision, digest: page.digest })
  })
  return getPage(ctx, id)
}

/** Returns a page to its writer with a note. What is online stays online. */
export function sendBackPage(ctx: Ctx, id: string, input: Versioned & { note: string }): PageFull {
  const page = decide(ctx, id, input.version)
  const note = words(input.note)
  check(saysMore(note), 'Write what should change.')
  ctx.db.tx(() => {
    writePage(ctx, id, { ...unapproved, status: 'sent_back', seen_revision: page.revision, note, note_by: JSON.stringify(stampOf(ctx.actor)), note_at: ctx.now, reply: '', reply_by: null, reply_at: null })
    event(ctx, page, 'sent_back', note)
    audit(ctx, 'page.sent-back', { type: 'page', id, name: page.title }, note, { revision: page.revision })
  })
  return getPage(ctx, id)
}

/** The website keeps an answer for a minute, so there is nothing to see before that. */
const FIRST_LOOK = 70_000
export const checkKey = (id: string) => `page-check:${id}`

function goLive(ctx: Ctx, page: Row, revision: number, digest: string, kind: 'published' | 'rolled_back') {
  const row = revisionRow(ctx.db, page.id, revision)
  const doc = row ? docOf(row) : null
  check(row && doc && row.digest === digest && digestPage(doc) === digest, 'This is not the version that was approved. Approve it again first.', 409, {}, 'stale')
  check(doc.slug === page.slug && (!page.first_live_at || doc.topic === docAt(ctx.db, page.id, page.live_revision ?? page.revision).topic), 'That version has another address. Make a copy of it instead.', 409, {}, 'address-fixed')
  refuse(ctx, page.kind, doc)
  ctx.db.tx(() => {
    writePage(ctx, page.id, { live_revision: revision, live_at: ctx.now, live_by: JSON.stringify(stampOf(ctx.actor)), first_live_at: page.first_live_at ?? ctx.now, live_check: '', live_checked_at: null, preview: newPreview(ctx.now) })
    event(ctx, { id: page.id, revision }, kind, '', { from: page.live_revision })
    audit(ctx, kind === 'published' ? 'page.published' : 'page.rolled-back', { type: 'page', id: page.id, name: page.title }, '', { revision, from: page.live_revision, digest })
    ctx.app.jobs.remove(checkKey(page.id))
    ctx.app.jobs.add('page-check', checkKey(page.id), ctx.now + FIRST_LOOK, { id: page.id, want: revision, tries: 0 })
  })
}

/** Puts exactly the approved version on the brand's website. */
export function publishPage(ctx: Ctx, id: string, input: Versioned & { revision: number }): PageFull {
  const page = decide(ctx, id, input.version)
  check(page.status === 'approved' && page.approved_revision === page.revision, 'This page needs an approval first.', 409, {}, 'not-approved')
  check(input.revision === page.approved_revision, STALE, 409, {}, 'stale')
  check(page.live_revision !== page.revision, 'This version is already online.', 409)
  goLive(ctx, page, page.approved_revision, page.approved_digest, 'published')
  return getPage(ctx, id)
}

/** Puts a version online again that was there before. What somebody is writing right now is not touched. */
export function rollBackPage(ctx: Ctx, id: string, input: Versioned & { revision: number }): PageFull {
  const page = decide(ctx, id, input.version)
  check(page.live_revision !== input.revision, 'This version is already online.', 409)
  const { digest, online } = decisions(ctx.db, id).get(input.revision) ?? {}
  check(digest && online, 'That version was not online before, or it was sent back since. Somebody has to approve it first.', 409, {}, 'not-approved')
  goLive(ctx, page, input.revision, digest, 'rolled_back')
  return getPage(ctx, id)
}

/** Takes a page off the website. Visitors then read that it is no longer available. */
export function takeOffline(ctx: Ctx, id: string, input: Versioned): PageFull {
  const page = decide(ctx, id, input.version)
  check(page.live_revision != null, 'This page is not online.', 409)
  ctx.db.tx(() => {
    writePage(ctx, id, { live_revision: null, live_at: null, live_by: null, live_check: '', live_checked_at: null })
    event(ctx, { id, revision: page.live_revision }, 'unpublished')
    audit(ctx, 'page.unpublished', { type: 'page', id, name: page.title }, '', { revision: page.live_revision })
    ctx.app.jobs.remove(checkKey(id))
    ctx.app.jobs.add('page-check', checkKey(id), ctx.now + FIRST_LOOK, { id, want: null, tries: 0 })
  })
  return getPage(ctx, id)
}

/* ---- Putting away ---- */

/** Answers with what still leads people here, because one press brings the page back. */
export function archivePage(ctx: Ctx, id: string, input: Versioned): { leads: PageLead[] } {
  guard(ctx, 'create', 'pages.write')
  const page = current(ctx, id, input.version)
  check(page.live_revision == null, 'This page is online. Take it offline first.', 409, {}, 'online')
  if (isAwaited(ctx.db, page)) check(mayDecide(ctx), 'This page is approved. Only an approver can delete it.', 403)
  if (isAgent(ctx.actor)) {
    check(json<Stamp>(page.created_by, NOBODY).userId === ctx.actor.userId, 'You can only put away pages that this connection wrote.', 403)
    check(['draft', 'sent_back'].includes(page.status), 'Only drafts and pages that were sent back can be deleted here. A person can delete this one in the dashboard.', 409)
  }
  const link = ctx.db.get("SELECT label FROM links WHERE page_id=? AND brand_id=? AND status='active' LIMIT 1", id, ctx.brand)
  check(!link, 'The campaign link “{label}” leads to this page. Switch it off first.', 409, { label: link?.label ?? '' }, 'linked')
  const still = leadsHere(ctx, id)
  ctx.db.tx(() => {
    writePage(ctx, id, { archived_at: ctx.now })
    event(ctx, page, 'archived')
    audit(ctx, 'page.archived', { type: 'page', id, name: page.title })
  })
  return { leads: still }
}

/**
 * Undo for putting away: the page comes back as it was. When another page took its address in the meantime, it gets the next free
 * one. Its approval only comes back through somebody who may approve, and never for another address. When somebody else was faster, it
 * is here already.
 */
export function restorePage(ctx: Ctx, id: string): PageFull {
  guard(ctx, 'create', 'pages.write')
  const page = ctx.db.get('SELECT * FROM pages WHERE id=? AND brand_id=?', id, ctx.brand)
  if (!page) throw missing('This page')
  if (!page.archived_at) return getPage(ctx, id)
  const slug = taken(ctx, page.kind, page.slug, id) ? freeSlug(ctx, page.kind, page.slug) : page.slug
  const moved = slug !== page.slug
  const lost = page.status === 'approved' && (moved || !mayDecide(ctx))
  const doc = { ...docAt(ctx.db, id, page.revision), slug }
  const digest = digestPage(doc)
  const next = { id, revision: page.revision + (moved ? 1 : 0) }
  ctx.db.tx(() => {
    writePage(ctx, id, {
      archived_at: null,
      ...(lost ? { ...unapproved, status: 'review' } : {}),
      ...(moved ? { slug, digest, revision: next.revision, first_live_at: null } : {}),
    })
    event(ctx, page, 'restored', '', moved ? { from: page.slug, to: slug } : undefined)
    if (moved) {
      saveRevision(ctx, id, next.revision, digest, doc)
      event(ctx, next, 'revised')
    }
    audit(ctx, 'page.restored', { type: 'page', id, name: page.title })
  })
  return getPage(ctx, id)
}
