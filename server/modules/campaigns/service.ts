import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { can, isAgent, mayDecide, stampOf, type Stamp } from '../../core/actor.ts'
import { Problem, check, missing } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId, newLinkCode } from '../../core/ids.ts'
import { readPeriod } from '../../core/period.ts'
import { listPosts } from '../posts/service.ts'
import * as metrics from '../metrics/facade.ts'
import * as profit from '../profit/facade.ts'
import { approvedUses } from './leads.ts'
import { TOPIC, destinationOf, pageAddress, shortUrl, trackingUrl } from './links.ts'
import { AD_NETWORKS, isAdNetwork, type AdNetwork } from '../../../shared/ads.ts'
import { BRANDS } from '../../../shared/brands.ts'
import { ACCOUNT_PLACEMENTS, GOALS, LONGEST, PLACEMENTS, type CampaignCard, type CampaignCost, type CampaignEvent, type CampaignFull, type CampaignPage, type CampaignPageData, type CampaignStatus, type Goal, type LinkKind, type Note, type Placement, type TrackLink } from '../../../shared/campaigns.ts'
import { cleanUtm, defaultLabel, isLinkCode, kindOf, ownAddress, placeName, shopAddress, utmFor, whatsAppAddress, type Checked } from '../../../shared/links.ts'
import { METRICS, isMetric, ratio, withRatios, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { isPlatform } from '../../../shared/platforms.ts'
import { addDays, dayOf, isDay, monthOf, type Day } from '../../../shared/time.ts'
import { cut } from '../../../shared/text.ts'

const NOBODY: Stamp = { type: 'system', id: 'system', name: '' }
const MANY = 60
const RICH = 100_000_000_000

/* ---- Rows ---- */

/** A campaign of this brand by its id or its code, or a refusal that does not tell whether it exists elsewhere. */
export function campaignRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  const row = ctx.db.get('SELECT * FROM campaigns WHERE brand_id=? AND (id=? OR code=?)', ctx.brand, id, id.toUpperCase())
  if (!row) throw missing('This campaign')
  return row
}
function current(ctx: Ctx, id: string, version: number): Row {
  const row = campaignRow(ctx, id)
  if (row.version !== version) throw new Problem(409, 'Somebody changed this campaign in the meantime. Look at it again first.', {}, 'stale')
  return row
}

/** What the public gets, or what a reviewer is asked about, also while it is on hold. */
const DECIDED = {
  page: "(v.revision=p.live_revision OR p.status IN ('review','approved'))",
  post: "(q.status IN ('review','approved') OR q.hold_from IN ('review','approved'))",
  stream: "r.state IN ('created','ready','live','ended')",
}

const LINK = `SELECT l.*, a.handle, c.code AS campaign_code,
  s.title AS asset_title, s.kind AS asset_kind, s.thumb AS asset_thumb,
  p.title AS page_title, p.kind AS page_kind, p.slug AS page_slug, ${TOPIC} AS page_topic, p.live_revision AS page_live, p.archived_at AS page_archived,
  (EXISTS (SELECT 1 FROM site_counts n WHERE n.brand_id=l.brand_id AND n.link_code=l.code)
    OR EXISTS (SELECT 1 FROM ex_orders o WHERE o.link_id=l.id OR o.link_code=l.code OR o.first_link=l.code)) AS opened,
  (EXISTS (SELECT 1 FROM posts q WHERE q.link_id=l.id AND q.deleted_at IS NULL AND ${DECIDED.post})
    OR EXISTS (SELECT 1 FROM streams r WHERE r.link_id=l.id AND ${DECIDED.stream})) AS approved,
  (EXISTS (SELECT 1 FROM posts q WHERE q.link_id=l.id)
    OR EXISTS (SELECT 1 FROM streams r WHERE r.link_id=l.id)) AS used
FROM links l JOIN campaigns c ON c.id=l.campaign_id
LEFT JOIN accounts a ON a.id=l.account_id LEFT JOIN assets s ON s.id=l.asset_id LEFT JOIN pages p ON p.id=l.page_id
WHERE l.brand_id=?`

/**
 * Links that stand in words: behind a button of a page, or as /go/<code> in a text. Pages of another brand on the same website count
 * once they are online. Before that they are nobody else's business.
 */
function mentioned(ctx: Pick<Ctx, 'db' | 'brand'>) {
  const found = { used: new Set<string>(), approved: new Set<string>() }
  const texts = ctx.db.all(
    `SELECT v.content AS words, ${DECIDED.page} AS approved
     FROM pages p JOIN page_revisions v ON v.page_id=p.id AND (v.revision=p.live_revision OR (p.brand_id=? AND v.revision=p.revision))
     WHERE p.archived_at IS NULL AND (instr(v.content, '"li_') OR instr(v.content, '/go/'))
     UNION ALL SELECT q.caption || ' ' || q.first_comment, ${DECIDED.post} FROM posts q WHERE q.brand_id=? AND q.deleted_at IS NULL AND (instr(q.caption, '/go/') OR instr(q.first_comment, '/go/'))
     UNION ALL SELECT r.description, ${DECIDED.stream} FROM streams r WHERE r.brand_id=? AND instr(r.description, '/go/')`,
    ctx.brand, ctx.brand, ctx.brand,
  )
  for (const text of texts)
    for (const [, id, code] of text.words.matchAll(/"(li_\w+)"|\/go\/(\w{6})\b/g)) {
      found.used.add(id ?? code)
      if (text.approved) found.approved.add(id ?? code)
    }
  return found
}

function linkRows(ctx: Pick<Ctx, 'db' | 'brand'>, where: string, ...params: (string | number)[]): Row[] {
  const rows = ctx.db.all(`${LINK} AND ${where}`, ctx.brand, ...params)
  const words = mentioned(ctx)
  for (const row of rows) {
    const inside = (set: Set<string>) => set.has(row.id) || set.has(row.code)
    row.approved ||= inside(words.approved)
    row.used ||= row.opened || inside(words.used)
  }
  return rows
}
function linkRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  const [row] = linkRows(ctx, '(l.id=? OR l.code=?)', id, id.toLowerCase())
  if (!row) throw missing('This link')
  return row
}

function toLink(ctx: Pick<Ctx, 'app'>, row: Row): TrackLink {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    code: row.code,
    label: row.label,
    placement: row.placement,
    platform: row.platform,
    accountId: row.account_id,
    handle: row.handle ?? '',
    assetId: row.asset_id,
    creative: row.asset_id ? { id: row.asset_id, title: row.asset_title, kind: row.asset_kind, thumb: !!row.asset_thumb } : null,
    kind: row.dest_kind,
    destUrl: destinationOf(ctx.app, row),
    pageId: row.page_id,
    page: row.page_id ? { id: row.page_id, title: row.page_title, kind: row.page_kind, online: !!row.page_live && !row.page_archived } : null,
    utm: { source: row.utm_source, medium: row.utm_medium, campaign: row.utm_campaign, content: row.utm_content, term: row.utm_term },
    url: trackingUrl(ctx.app, row),
    shortUrl: shortUrl(ctx.app, row),
    budget: row.budget,
    active: row.status === 'active',
    opened: !!row.opened,
    approved: !!row.approved,
    used: !!row.used,
    by: json(row.created_by, NOBODY),
    createdAt: row.created_at,
    version: row.version,
  }
}

const CARD = `SELECT c.*,
  (SELECT count(*) FROM links l WHERE l.campaign_id=c.id AND l.status='active') AS links,
  (SELECT count(*) FROM posts p WHERE p.campaign_id=c.id AND p.deleted_at IS NULL) AS posts
FROM campaigns c WHERE c.brand_id=?`

const toCard = (row: Row): CampaignCard => ({
  id: row.id,
  code: row.code,
  name: row.name,
  goal: row.goal,
  status: row.status,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  budget: row.budget,
  targetRoas: row.target_roas,
  links: row.links,
  posts: row.posts,
  updatedAt: row.updated_at,
  version: row.version,
  archived: !!row.archived_at,
  spent: null,
})

/* ---- Results ---- */

export type Span = { from: Day; to: Day }
const today = (ctx: Pick<Ctx, 'now'>) => dayOf(ctx.now)

/** Margins and product costs only for people who may see them. The profit part checks this too; a second lock costs nothing. */
function visible(ctx: Ctx, values: Values): Values {
  const may = can(ctx.actor, ctx.brand, 'profit') && (!isAgent(ctx.actor) || ctx.actor.scopes.includes('profit.read'))
  return may ? values : Object.fromEntries(Object.entries(values).filter(([key]) => isMetric(key) && !METRICS[key].profit))
}

const NO_SPEND: Note = { text: 'No ad spend is assigned to this campaign in Executive yet.' }

/** What somebody assigned in Executive, by campaign id. Without any charge the ad spend of a campaign is unknown, and not zero. */
function assignedKinds(ctx: Ctx): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const { id, kind } of ctx.db.all<{ id: string; kind: string }>(
    `SELECT DISTINCT a.campaign_id AS id, s.kind FROM ex_allocations a JOIN ex_spend s ON s.id=a.spend_id
     WHERE a.brand_id=? AND a.campaign_id IS NOT NULL AND s.gone_at IS NULL AND s.state <> 'void'`,
    ctx.brand,
  )) out.set(id, (out.get(id) ?? new Set()).add(kind))
  return out
}
/** The numbers of the profit part, without the zeros that only mean that nobody assigned anything yet. */
export function known(values: Values, kinds: ReadonlySet<string> | undefined): Values {
  const out = { ...values }
  if (!out.ad_spend && !kinds?.has('ads') && !kinds?.has('tax')) out.ad_spend = out.roas = null
  if (!out.campaign_costs && !kinds?.has('campaign_cost')) out.campaign_costs = null
  if (out.ad_spend == null && out.campaign_costs == null) {
    out.cost_per_order = out.cac = null
    // Nothing was sold and nothing was assigned: there is no result yet, which is not the same as a result of zero.
    if (out.contribution === 0 && !out.orders) out.contribution = null
  }
  return out
}

/** Which visits are missing. Without this sentence, the visits of two weeks look like those of the whole period. */
function visitNotes(ctx: Ctx, span: Span): Note[] {
  const since = metrics.countedSince(ctx)
  if (!since) return [{ text: 'The website has not reported any visits yet.' }]
  return since > span.from ? [{ text: 'Visits are only known from {day} on.', vars: { day: since } }] : []
}

/**
 * Puts the counts of the website and the money of Executive together. Both say themselves which days they know, so nothing is filled in
 * here: a number that nobody reported stays away, and only something that was counted can be 0.
 */
function resultsFor(ctx: Ctx, span: Span) {
  const read = (days: Span) => ({ site: metrics.siteValues(ctx, days).byLink, money: profit.moneyByCampaign(ctx, days), byLink: profit.moneyByLink(ctx, days) })
  type Read = ReturnType<typeof read>
  const all = read(span)
  const days = metrics.wayDays(ctx, span)
  const same = !days || (days.from === span.from && days.to === span.to) ? all : read(days)
  const kinds = assignedKinds(ctx)
  const visits = visitNotes(ctx, span)
  const linkIn = (from: Read, link: Row): Values => ({ ...from.site.get(link.id), ...from.byLink.get(link.id) })
  const campaignIn = (from: Read, id: string, links: Row[]): Values => {
    const values: Values = {}
    for (const link of links) for (const [key, n] of Object.entries(from.site.get(link.id) ?? {}) as [MetricKey, number][]) values[key] = (values[key] ?? 0) + n
    return { ...values, ...known(from.money.get(id)!.values, kinds.get(id)) }
  }
  // Paid orders per visit only make sense over the days on which both are known.
  const finish = (values: Values, on: Values): Values => visible(ctx, { ...withRatios(values), order_rate: ratio('order_rate', on) })
  return {
    /** What is missing for every campaign alike. */
    notes: [...profit.dayNotes(ctx, span), ...visits],
    link: (link: Row): Values => finish(linkIn(all, link), linkIn(same, link)),
    campaign: (id: string, links: Row[]): Required<Pick<CampaignCard, 'values' | 'complete' | 'notes' | 'advice'>> => {
      const values = finish(campaignIn(all, id, links), campaignIn(same, id, links))
      const money = all.money.get(id)!
      const gaps = [...money.notes, ...(links.length ? visits : [])]
      return { values, complete: !gaps.length, notes: money.known && values.ad_spend == null ? [...gaps, NO_SPEND] : gaps, advice: money.advice ?? null }
    },
    others: (id: string): CampaignPageData['others'] => all.money.get(id)!.others ?? null,
    way: (id: string, links: Row[]): CampaignPageData['way'] => {
      const { visits = null, carts = null, checkouts = null, orders = null } = campaignIn(same, id, links)
      return { days, values: { visits, carts, checkouts, orders } }
    },
  }
}

const spentIn = (values: Values | undefined): number | null => (values?.ad_spend == null && values?.campaign_costs == null ? null : (values.ad_spend ?? 0) + (values.campaign_costs ?? 0))

/** Everything that was assigned since the first campaign of this brand began, by campaign id. A budget is never about one month only. */
function spentAll(ctx: Ctx): Map<string, number | null> {
  const first = ctx.db.get<{ day: string | null; at: number | null }>('SELECT min(starts_on) AS day, min(created_at) AS at FROM campaigns WHERE brand_id=?', ctx.brand)
  if (!first?.at) return new Map()
  const made = addDays(dayOf(first.at), -31)
  const money = profit.moneyByCampaign(ctx, { from: first.day && first.day < made ? first.day : made, to: today(ctx) })
  const kinds = assignedKinds(ctx)
  return new Map([...money].map(([id, m]) => [id, spentIn(known(m.values, kinds.get(id)))]))
}

/* ---- Reading ---- */

export type CampaignFilter = { from?: string; to?: string; archived?: boolean; status?: CampaignStatus; q?: string }

/** Every campaign of the brand with its results in one period. Without a period: the last 90 days. */
export function listCampaigns(ctx: Ctx, input: CampaignFilter = {}) {
  guard(ctx, 'view', 'read')
  const span = readPeriod(input, ctx.now, LONGEST, 90)
  const q = (input.q ?? '').trim().toLowerCase()
  const rows = ctx.db
    .all(`${CARD} AND (c.archived_at IS NOT NULL) = ? ORDER BY c.status='ended', coalesce(c.starts_on, '9999') DESC, c.seq DESC`, ctx.brand, input.archived ? 1 : 0)
    .filter((row) => (!input.status || row.status === input.status) && (!q || `${row.name} ${row.code}`.toLowerCase().includes(q)))
  const links = new Map<string, Row[]>()
  for (const link of ctx.db.all('SELECT id, code, campaign_id, dest_kind FROM links WHERE brand_id=?', ctx.brand)) links.set(link.campaign_id, [...(links.get(link.campaign_id) ?? []), link])
  const results = resultsFor(ctx, span)
  const spent = spentAll(ctx)
  const items: CampaignCard[] = rows.map((row) => ({ ...toCard(row), spent: spent.get(row.id) ?? null, ...results.campaign(row.id, links.get(row.id) ?? []) }))
  const archived = ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM campaigns WHERE brand_id=? AND archived_at IS NOT NULL', ctx.brand)!.n
  return { items, archived, span, notes: results.notes, fresh: profit.freshness(ctx) }
}

function landingOf(ctx: Ctx, row: Row): CampaignFull['landing'] {
  if (row.page_id) {
    const page = ctx.db.get(`SELECT p.kind, p.slug, p.title, p.live_revision, p.archived_at, ${TOPIC} AS topic FROM pages p WHERE p.id=? AND p.brand_id=?`, row.page_id, ctx.brand)
    return page ? { kind: 'page', url: pageAddress(ctx.app, ctx.brand, page as any), title: page.title, online: !!page.live_revision && !page.archived_at } : null
  }
  if (!row.landing_url) return null
  return { kind: kindOf(row.landing_url), url: row.landing_url, title: placeName(row.landing_url), online: true }
}

/** Everything about one campaign. Without a period: from its first day until today. */
export function getCampaign(ctx: Ctx, id: string, input: { from?: string; to?: string } = {}): CampaignPageData {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get(`${CARD} AND (c.id=? OR c.code=?)`, ctx.brand, id, id.toUpperCase())
  if (!row) throw missing('This campaign')
  const made = dayOf(row.created_at)
  const start = [row.starts_on && row.starts_on < made ? row.starts_on : made, input.to || today(ctx)].sort()[0]
  const oldest = addDays(today(ctx), 1 - LONGEST)
  const span = readPeriod({ from: input.from || (start < oldest ? oldest : start), to: input.to }, ctx.now, LONGEST)
  const links = linkRows(ctx, 'l.campaign_id=? ORDER BY l.status, l.created_at, l.rowid', row.id)
  const results = resultsFor(ctx, span)
  // The page lists the posts closest to now. What the networks say is about all of them.
  const all = ctx.db.all<{ id: string }>('SELECT id FROM posts WHERE campaign_id=? AND brand_id=? AND deleted_at IS NULL', row.id, ctx.brand).map((p) => p.id)
  return {
    campaign: {
      ...toCard(row),
      spent: spentAll(ctx).get(row.id) ?? null,
      brief: row.brief,
      pageId: row.page_id,
      landingUrl: row.landing_url,
      landing: landingOf(ctx, row),
      createdBy: json(row.created_by, NOBODY),
      createdAt: row.created_at,
    },
    links: links.map((link) => ({ ...toLink(ctx, link), values: results.link(link) })),
    posts: listPosts(ctx, { campaign: row.id, limit: 60, order: 'near' }).items,
    postCount: all.length,
    pages: pagesOf(ctx, row.id),
    ...results.campaign(row.id, links),
    others: results.others(row.id),
    way: results.way(row.id, links),
    estimates: estimatesOf(ctx, row.id, all, span),
    costs: costsOf(ctx, row, span),
    activity: activityOf(ctx, row.id),
    span,
    fresh: profit.freshness(ctx),
  }
}

function pagesOf(ctx: Ctx, campaignId?: string): CampaignPage[] {
  return ctx.db
    .all(
      `SELECT p.id, p.kind, p.title, p.slug, p.live_revision, ${TOPIC} AS topic, (SELECT count(*) FROM links l WHERE l.page_id=p.id AND l.status='active' AND (? = '' OR l.campaign_id=?)) AS links
       FROM pages p WHERE p.brand_id=? AND p.archived_at IS NULL
         AND (? = '' OR p.campaign_id=? OR p.id IN (SELECT page_id FROM links WHERE campaign_id=? AND page_id IS NOT NULL UNION SELECT page_id FROM campaigns WHERE id=? AND page_id IS NOT NULL))
       ORDER BY p.live_revision IS NULL, p.kind DESC, coalesce(p.live_at, p.updated_at) DESC, p.id LIMIT 200`,
      ...([campaignId ?? '', campaignId ?? '', ctx.brand, campaignId ?? '', campaignId ?? '', campaignId ?? '', campaignId ?? ''] as const),
    )
    .map((p) => ({ id: p.id, kind: p.kind, title: p.title, slug: p.slug, url: pageAddress(ctx.app, ctx.brand, p as any), online: !!p.live_revision, links: p.links }))
}

/** What ad accounts and networks say about a campaign. It stays apart from confirmed orders everywhere. */
function estimatesOf(ctx: Ctx, campaignId: string, postIds: string[], span: Span): CampaignPageData['estimates'] {
  const ads: Values = {}
  const totals: Partial<Record<MetricKey, string>> = {}
  const sources = new Set<string>()
  const networks = new Set<AdNetwork>()
  const typed = new Set<MetricKey>()
  const days: Day[] = []
  let readAt: number | null = null
  for (const point of ctx.db.all(
    `SELECT metric, kind, day, value, source, read_at FROM metric_points
     WHERE brand_id=? AND day BETWEEN ? AND ? AND (subject='campaign' AND subject_id=? OR subject='link' AND subject_id IN (SELECT id FROM links WHERE campaign_id=?)) ORDER BY day`,
    ctx.brand, span.from, span.to, campaignId, campaignId,
  )) {
    // A number of ads carries the network that says so. Ads on two networks are two different things, so theirs are added up.
    const [key, network] = point.metric.split(':')
    if (!isMetric(key) || METRICS[key].from !== 'platform' || METRICS[key].sum === 'ratio') continue
    if (METRICS[key].sum === 'add' && point.kind === 'day') ads[key] = (ads[key] ?? 0) + point.value
    else if (!totals[key] || point.day >= totals[key]!) (ads[key] = point.value), (totals[key] = point.day)
    if (isAdNetwork(network)) networks.add(network)
    if (['person', 'assistant'].includes(point.source)) typed.add(key)
    sources.add(point.source)
    days.push(point.day)
    readAt = Math.max(readAt ?? 0, point.read_at)
  }
  const typedAds = [...typed]
  const posts: Values = {}
  for (const result of metrics.postResults(ctx, postIds).values())
    for (const key of ['views', 'interactions', 'clicks'] as const) {
      if (result.values[key] == null) continue
      posts[key] = (posts[key] ?? 0) + result.values[key]!
      if (result.typed[key]) typed.add(key)
    }
  return { ads: withRatios(ads), posts, typed: [...typed], typedAds, networks: AD_NETWORKS.filter((n) => networks.has(n)), days: days.length ? { from: days[0], to: days.at(-1)! } : null, sources: [...sources], readAt }
}

/** Costs come from Executive and are assigned there. This only shows what is assigned, what waits and what is missing. */
function costsOf(ctx: Ctx, row: Row, span: Span): CampaignPageData['costs'] {
  const bills = profit.unpaidBills(ctx).filter((b) => b.code === row.code)
  const charges: CampaignCost[] = ctx.db
    .all(
      `SELECT s.id, s.day, s.kind, s.channel, s.label, s.counted, s.why, s.state, a.amount FROM ex_allocations a JOIN ex_spend s ON s.id=a.spend_id
       WHERE a.brand_id=? AND a.campaign_code=? AND s.gone_at IS NULL AND s.state <> 'void' ORDER BY s.day DESC, s.id LIMIT 200`,
      ctx.brand, row.code,
    )
    .map((s) => ({ id: s.id, day: s.day, kind: s.kind, channel: s.channel, label: s.label, amount: s.amount, counted: !!s.counted && s.state === 'posted', pending: s.state === 'pending', why: s.why }))
  const items = [...bills.map((b): CampaignCost => ({ id: b.id, day: b.due, kind: 'bill', channel: '', label: b.label, amount: b.amount, counted: false, pending: true, why: '' })), ...charges]
  const from = row.starts_on ?? dayOf(row.created_at)
  const to = [row.ends_on ?? today(ctx), today(ctx)].sort()[0]
  return {
    items,
    pending: items.filter((i) => i.pending).reduce((sum, i) => sum + i.amount, 0),
    // Before the first day of a campaign there is no time in which anything could be missing.
    unassigned: from > to ? 0 : profit.openCosts(ctx, { from, to }),
    gaps: ctx.db.all<{ month: string; source: string; note: string }>("SELECT month, source, note FROM ex_gaps WHERE brand_id IN ('', ?) AND month BETWEEN ? AND ? ORDER BY month DESC LIMIT 12", ctx.brand, monthOf([from, span.from].sort()[0]), monthOf(to)),
  }
}

const activityOf = (ctx: Ctx, id: string): CampaignEvent[] =>
  ctx.db
    .all(
      `SELECT * FROM audit_log WHERE brand_id=? AND (target_type='campaign' AND target_id=? OR target_type='link' AND target_id IN (SELECT id FROM links WHERE campaign_id=?)
         OR target_type='link' AND json_extract(detail, '$.campaign')=?) ORDER BY id DESC LIMIT 40`,
      ctx.brand, id, id, id,
    )
    .map((e) => ({
      id: e.id,
      at: e.at,
      by: { type: e.actor_type, id: e.actor_id, name: e.actor_name, ...(e.actor_type === 'agent' ? { userId: e.user_id, userName: ctx.db.get('SELECT name FROM users WHERE id=?', e.user_id)?.name ?? '' } : {}) },
      action: e.action,
      name: e.target_name,
      note: e.note,
      detail: json(e.detail, null),
    }))

/** The places that the builder offers, and what this brand used before. */
export function destinations(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  const recent = (kind: string) => ctx.db.all<{ url: string }>('SELECT dest_url AS url FROM links WHERE brand_id=? AND dest_kind=? GROUP BY dest_url ORDER BY max(created_at) DESC LIMIT 4', ctx.brand, kind).map((r) => r.url)
  return { site: ctx.app.config.sites[ctx.brand], hosts: BRANDS[ctx.brand].hosts, pages: pagesOf(ctx), recent: { url: recent('url'), marketplace: recent('marketplace'), whatsapp: recent('whatsapp') } }
}

/** Links to choose from, for example in the composer. */
export function listLinks(ctx: Ctx, input: { campaignId?: string; accountId?: string; q?: string; off?: boolean } = {}) {
  guard(ctx, 'view', 'read')
  const q = (input.q ?? '').trim().toLowerCase()
  const rows = linkRows(
    ctx,
    `c.archived_at IS NULL AND (? OR l.status='active') AND (?='' OR c.id=? OR c.code=?) AND (?='' OR l.account_id=?) AND (?='' OR instr(lower(l.label || ' ' || l.code || ' ' || c.name || ' ' || c.code), ?) > 0)
     ORDER BY c.status='ended', l.created_at DESC, l.rowid DESC LIMIT 200`,
    input.off ? 1 : 0, input.campaignId ?? '', input.campaignId ?? '', (input.campaignId ?? '').toUpperCase(), input.accountId ?? '', input.accountId ?? '', q, q,
  )
  return { items: rows.map((row) => toLink(ctx, row)) }
}

/* ---- Writing campaigns ---- */

export type Destination = { kind: LinkKind; pageId?: string | null; url?: string; phone?: string; message?: string }
export type CampaignInput = {
  name?: string
  goal?: string
  startsOn?: string | null
  endsOn?: string | null
  budget?: number | null
  targetRoas?: number | null
  brief?: string
  landing?: Destination | null
}
/** Only for the demo and the tests, which need the same ids and codes every time. No route and no tool passes this on. */
export type Fixed = { id?: string; code?: string }

const oneLine = (text: string) => text.normalize('NFC').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()
function cleanName(text: string) {
  const name = oneLine(text)
  check(name.length >= 2, 'Give the campaign a name.')
  check([...name].length <= 80, 'The name can have {max} characters at most.', 400, { max: 80 })
  return name
}
function cleanDays(startsOn: string | null, endsOn: string | null) {
  check(startsOn === null || isDay(startsOn), 'Choose the first day.')
  check(endsOn === null || isDay(endsOn), 'Choose the last day.')
  check(!startsOn || !endsOn || startsOn <= endsOn, 'The last day is before the first day.')
}
function cleanAmount(value: number | null) {
  check(value === null || (Number.isInteger(value) && value >= 0 && value <= RICH), 'Write an amount, for example 1.250.000 or 1,5 jt.')
  return value
}

/** The columns that somebody sent, checked. Nothing here writes. */
function readCampaign(ctx: Ctx, input: CampaignInput, before?: Row): Row {
  const out: Row = {}
  if (input.name !== undefined || !before) out.name = cleanName(input.name ?? '')
  if (input.goal !== undefined) {
    check(GOALS.includes(input.goal as Goal), 'Choose a goal.')
    out.goal = input.goal
  }
  if (input.startsOn !== undefined) out.starts_on = input.startsOn || null
  if (input.endsOn !== undefined) out.ends_on = input.endsOn || null
  cleanDays(out.starts_on === undefined ? (before?.starts_on ?? null) : out.starts_on, out.ends_on === undefined ? (before?.ends_on ?? null) : out.ends_on)
  if (input.budget !== undefined) out.budget = cleanAmount(input.budget)
  if (input.targetRoas !== undefined) {
    check(input.targetRoas === null || (input.targetRoas >= 0.1 && input.targetRoas <= 100), 'Write the target as a number between 0,1 and 100.')
    out.target_roas = input.targetRoas
  }
  if (input.brief !== undefined) {
    const brief = input.brief.normalize('NFC').trim()
    check([...brief].length <= 4000, 'This note is too long. {max} characters is the limit.', 400, { max: 4000 })
    out.brief = brief
  }
  if (input.landing !== undefined) {
    const place = input.landing && readDestination(ctx, input.landing)
    out.page_id = place?.page_id ?? null
    out.landing_url = !place || place.page_id ? '' : place.dest_url
  }
  return out
}

/** Writes the named columns, moves the version on and tells Executive's list about it. Every write to a campaign goes through here. */
function saveCampaign(ctx: Ctx, row: Row, changes: Row) {
  const names = Object.keys(changes)
  ctx.db.run(`UPDATE campaigns SET ${names.map((n) => n + '=?, ').join('')}updated_at=?, version=version+1 WHERE id=? AND brand_id=?`, ...names.map((n) => changes[n]), ctx.now, row.id, ctx.brand)
  touch(ctx, 'campaigns')
  ctx.app.jobs.add('campaigns.share', 'campaigns.share', ctx.now)
}

/** A new campaign with the next code of its brand, and its links in the same step. */
export function createCampaign(ctx: Ctx, input: CampaignInput & { start?: boolean; links?: NewLink[] }, fixed: Fixed & { links?: Fixed[] } = {}): CampaignPageData {
  guard(ctx, 'create', 'campaigns.write')
  const fields = readCampaign(ctx, input)
  if (input.start) {
    fields.starts_on ??= today(ctx)
    check(!fields.ends_on || fields.ends_on >= today(ctx), 'The last day of this campaign has passed. Choose a later one first.', 422, {}, 'dates')
  }
  const id = fixed.id ?? newId('ca')
  ctx.db.tx(() => {
    // Campaigns are never deleted, so the highest number so far is always the last one that was given out.
    const seq = ctx.db.get<{ n: number }>('SELECT coalesce(max(seq), 0) + 1 AS n FROM campaigns WHERE brand_id=?', ctx.brand)!.n
    const code = `${BRANDS[ctx.brand].campaignPrefix}-${String(seq).padStart(4, '0')}`
    const row: Row = { goal: 'sales', starts_on: null, ends_on: null, budget: null, target_roas: null, brief: '', page_id: null, landing_url: '', ...fields }
    ctx.db.run(
      `INSERT INTO campaigns (id, brand_id, seq, code, name, goal, status, starts_on, ends_on, budget, target_roas, brief, page_id, landing_url, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.brand, seq, code, row.name, row.goal, input.start ? 'active' : 'draft', row.starts_on, row.ends_on, row.budget, row.target_roas, row.brief, row.page_id, row.landing_url, JSON.stringify(stampOf(ctx.actor)), ctx.now, ctx.now,
    )
    touch(ctx, 'campaigns')
    ctx.app.jobs.add('campaigns.share', 'campaigns.share', ctx.now)
    audit(ctx, 'campaign.created', { type: 'campaign', id, name: row.name }, '', { code, status: input.start ? 'active' : 'draft' })
    if (input.links?.length) insertLinks(ctx, campaignRow(ctx, id), input.links, fixed.links)
  })
  return getCampaign(ctx, id)
}

export function changeCampaign(ctx: Ctx, id: string, input: CampaignInput & { version: number }): CampaignPageData {
  guard(ctx, 'create', 'campaigns.write')
  const row = current(ctx, id, input.version)
  const fields = readCampaign(ctx, input, row)
  const changed = Object.keys(fields).filter((name) => fields[name] !== row[name])
  if (changed.length)
    ctx.db.tx(() => {
      saveCampaign(ctx, row, Object.fromEntries(changed.map((name) => [name, fields[name]])))
      const seen = changed.filter((name) => name !== 'brief')
      audit(ctx, 'campaign.changed', { type: 'campaign', id: row.id, name: fields.name ?? row.name }, '', {
        fields: changed,
        before: Object.fromEntries(seen.map((name) => [name, row[name]])),
        after: Object.fromEntries(seen.map((name) => [name, fields[name]])),
      })
    })
  return getCampaign(ctx, row.id)
}

/** Start, pause or end. This is a plan for the team: it never starts, stops or pays an ad. */
export function setStatus(ctx: Ctx, id: string, input: { version: number; status: 'active' | 'paused' | 'ended' }): CampaignPageData {
  guard(ctx, 'create', 'campaigns.write')
  const row = current(ctx, id, input.version)
  const now = today(ctx)
  check(!row.archived_at, 'This campaign is archived. Bring it back first.', 409)
  check(row.status !== input.status, 'This has already been done.', 409, {}, 'stale')
  const changes: Row = { status: input.status }
  if (input.status === 'active') {
    check(!row.ends_on || row.ends_on >= now, 'The last day of this campaign has passed. Choose a later one first.', 422, {}, 'dates')
    if (!row.starts_on) changes.starts_on = now
  } else if (input.status === 'paused') {
    check(row.status === 'active', 'Only a running campaign can be paused.', 409)
  } else if (row.status !== 'draft') {
    // The dates say what really happened. A campaign that ends early ends today.
    if (!row.ends_on || row.ends_on > now) changes.ends_on = row.starts_on && row.starts_on > now ? row.starts_on : now
  }
  ctx.db.tx(() => {
    saveCampaign(ctx, row, changes)
    const action = { active: row.status === 'draft' ? 'campaign.started' : 'campaign.resumed', paused: 'campaign.paused', ended: 'campaign.ended' }[input.status]
    audit(ctx, action, { type: 'campaign', id: row.id, name: row.name }, '', { from: row.status, ...(changes.ends_on ? { planned_end: row.ends_on } : {}) })
  })
  return getCampaign(ctx, row.id)
}

/** Takes a campaign off the list. Its code, links and results stay, and it can come back. */
export function archiveCampaign(ctx: Ctx, id: string, input: { version: number; archived: boolean }): CampaignPageData {
  guard(ctx, 'create', 'campaigns.write')
  const row = current(ctx, id, input.version)
  check(!input.archived || row.status !== 'active', 'This campaign is still running. End it first.', 409)
  if (!!row.archived_at !== input.archived)
    ctx.db.tx(() => {
      saveCampaign(ctx, row, { archived_at: input.archived ? ctx.now : null })
      audit(ctx, input.archived ? 'campaign.archived' : 'campaign.restored', { type: 'campaign', id: row.id, name: row.name })
    })
  return getCampaign(ctx, row.id)
}

/* ---- Writing links ---- */

export type NewLink = {
  label?: string
  placement: string
  platform?: string
  accountId?: string | null
  assetId?: string | null
  /** Left out: where the campaign usually leads. */
  to?: Destination | null
  utm?: { source?: string; medium?: string; content?: string; term?: string }
  budget?: number | null
}

const pass = (checked: Checked): string => {
  if (!checked.ok) throw new Problem(422, checked.message, checked.vars, 'destination')
  return checked.url
}

/** Checks a destination and turns it into columns. Nothing else decides where a link of ours may lead. */
function readDestination(ctx: Ctx, to: Destination): { dest_kind: LinkKind; dest_url: string; page_id: string | null } {
  if (to.kind === 'page') {
    const page = to.pageId ? ctx.db.get(`SELECT p.id, p.kind, p.slug, ${TOPIC} AS topic FROM pages p WHERE p.id=? AND p.brand_id=? AND p.archived_at IS NULL`, to.pageId, ctx.brand) : null
    if (!page) throw missing('This page')
    return { dest_kind: 'page', dest_url: pageAddress(ctx.app, ctx.brand, page as any), page_id: page.id }
  }
  if (to.kind === 'url') return { dest_kind: 'url', dest_url: pass(ownAddress(to.url ?? '', ctx.app.config.sites[ctx.brand], BRANDS[ctx.brand].hosts)), page_id: null }
  if (to.kind === 'marketplace') return { dest_kind: 'marketplace', dest_url: pass(shopAddress(to.url ?? '')), page_id: null }
  check(to.kind === 'whatsapp', 'Choose where people land.')
  return { dest_kind: 'whatsapp', dest_url: pass(whatsAppAddress(to.phone ?? '', to.message ?? '')), page_id: null }
}
const usual = (ctx: Ctx, campaign: Row) => {
  check(campaign.page_id || campaign.landing_url, 'Choose where people land.', 422, {}, 'destination')
  if (campaign.page_id) return readDestination(ctx, { kind: 'page', pageId: campaign.page_id })
  return { dest_kind: kindOf(campaign.landing_url), dest_url: campaign.landing_url as string, page_id: null }
}

function cleanLabel(text: string) {
  const label = oneLine(text)
  check([...label].length <= 80, 'The name can have {max} characters at most.', 400, { max: 80 })
  return label
}
const cleanSource = (text: string) => {
  const clean = cleanUtm(text)
  check(clean, 'Use letters and numbers for the tracking fields.')
  return clean
}

/** Account, creative and names of one link, checked against this brand. */
function readPlacement(ctx: Ctx, input: Pick<NewLink, 'placement' | 'platform' | 'accountId' | 'assetId'>) {
  check(PLACEMENTS.includes(input.placement as Placement), 'Choose where this link is shared.')
  const account = input.accountId ? ctx.db.get('SELECT id, platform, handle FROM accounts WHERE id=? AND brand_id=?', input.accountId, ctx.brand) : null
  if (input.accountId && !account) throw missing('This account')
  const asset = input.assetId ? ctx.db.get('SELECT id, title FROM assets WHERE id=? AND brand_id=?', input.assetId, ctx.brand) : null
  if (input.assetId && !asset) throw missing('This file')
  const platform = account?.platform ?? input.platform ?? ''
  check(!platform || isPlatform(platform), 'Choose a platform.')
  check(account || platform || !ACCOUNT_PLACEMENTS.includes(input.placement as Placement), 'Choose the account for this link.')
  return { placement: input.placement as Placement, platform, account, asset }
}

function insertLinks(ctx: Ctx, campaign: Row, list: NewLink[], fixed: Fixed[] = []): string[] {
  check(list.length >= 1, 'Choose at least one place to share this.')
  check(list.length <= MANY, 'Make {max} links at most in one go.', 400, { max: MANY })
  const taken = new Set(ctx.db.all<{ label: string }>('SELECT label FROM links WHERE campaign_id=?', campaign.id).map((r) => r.label.toLowerCase()))
  const made = list.map((item, i) => {
    const { placement, platform, account, asset } = readPlacement(ctx, item)
    const to = item.to ? readDestination(ctx, item.to) : usual(ctx, campaign)
    const wanted = cleanLabel(item.label ?? '') || defaultLabel({ placement, platform, creative: asset?.title })
    // Two links with one name cannot be told apart in a table.
    let label = wanted
    for (let n = 2; taken.has(label.toLowerCase()); n++) label = `${cut(wanted, 76)} ${n}`
    taken.add(label.toLowerCase())
    const utm = utmFor({ placement, platform, campaignCode: campaign.code, creative: asset?.title, account: account?.handle, label })
    if (item.utm?.source) utm.source = cleanSource(item.utm.source)
    if (item.utm?.medium) utm.medium = cleanSource(item.utm.medium)
    if (item.utm?.content !== undefined) utm.content = cleanUtm(item.utm.content)
    if (item.utm?.term !== undefined) utm.term = cleanUtm(item.utm.term)
    const id = fixed[i]?.id ?? newId('li')
    let code = fixed[i]?.code ?? newLinkCode()
    if (fixed[i]?.code) check(isLinkCode(code), 'This code cannot be used.')
    else while (ctx.db.get('SELECT 1 FROM links WHERE code=?', code)) code = newLinkCode()
    ctx.db.run(
      `INSERT INTO links (id, brand_id, campaign_id, code, label, placement, platform, account_id, asset_id, dest_kind, dest_url, page_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, budget, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.brand, campaign.id, code, label, placement, platform, account?.id ?? null, asset?.id ?? null, to.dest_kind, to.dest_url, to.page_id,
      utm.source, utm.medium, utm.campaign, utm.content, utm.term, cleanAmount(item.budget ?? null), JSON.stringify(stampOf(ctx.actor)), ctx.now, ctx.now,
    )
    return { id, code, label }
  })
  touch(ctx, 'campaigns')
  audit(ctx, 'link.created', { type: 'campaign', id: campaign.id, name: campaign.name }, '', { links: made })
  return made.map((m) => m.id)
}

/** One link per chosen place, all or none. */
export function createLinks(ctx: Ctx, campaignId: string, input: { links: NewLink[] }, fixed: Fixed[] = []): { links: TrackLink[] } {
  guard(ctx, 'create', 'campaigns.write')
  const ids = ctx.db.tx(() => {
    const campaign = campaignRow(ctx, campaignId)
    check(!campaign.archived_at, 'This campaign is archived. Bring it back first.', 409)
    return insertLinks(ctx, campaign, input.links, fixed)
  })
  return { links: linkRows(ctx, 'l.id IN (SELECT value FROM json_each(?)) ORDER BY l.rowid', JSON.stringify(ids)).map((row) => toLink(ctx, row)) }
}

export type LinkChange = { version: number; label?: string; placement?: string; platform?: string; accountId?: string | null; assetId?: string | null; to?: Destination; utm?: NewLink['utm']; budget?: number | null; active?: boolean }

/** What decides where people end up. */
const LEADS = ['dest_kind', 'dest_url', 'page_id', 'status']

/**
 * Everything but the code and the campaign can change. The code is what orders are matched with, so it stays for good. Where a link
 * leads is part of what the public gets: once people use it, or something with it was approved, that is an approver's decision.
 */
export function changeLink(ctx: Ctx, id: string, input: LinkChange): TrackLink {
  guard(ctx, 'create', 'campaigns.write')
  const row = linkRow(ctx, id)
  if (row.version !== input.version) throw new Problem(409, 'Somebody changed this link in the meantime. Look at it again first.', {}, 'stale')
  const changes: Row = {}
  if (input.label !== undefined) {
    changes.label = cleanLabel(input.label)
    check(changes.label, 'Give the link a name.')
    check(!ctx.db.get('SELECT 1 FROM links WHERE campaign_id=? AND id<>? AND lower(label)=lower(?)', row.campaign_id, row.id, changes.label), 'Another link of this campaign has this name.', 409)
  }
  if (input.placement !== undefined || input.accountId !== undefined || input.assetId !== undefined || input.platform !== undefined) {
    const place = readPlacement(ctx, {
      placement: input.placement ?? row.placement,
      accountId: input.accountId === undefined ? row.account_id : input.accountId,
      assetId: input.assetId === undefined ? row.asset_id : input.assetId,
      platform: input.platform ?? (input.accountId === null ? '' : row.platform),
    })
    // Fields that still follow the rule follow it further. Those that somebody wrote by hand stay.
    const before = utmFor({ placement: row.placement, platform: row.platform, campaignCode: row.campaign_code, creative: row.asset_title ?? undefined, account: row.handle ?? undefined, label: row.label })
    const after = utmFor({ placement: place.placement, platform: place.platform, campaignCode: row.campaign_code, creative: place.asset?.title, account: place.account?.handle, label: changes.label ?? row.label })
    Object.assign(changes, { placement: place.placement, platform: place.platform, account_id: place.account?.id ?? null, asset_id: place.asset?.id ?? null })
    for (const name of ['source', 'medium', 'content'] as const) if (row[`utm_${name}`] === before[name]) changes[`utm_${name}`] = after[name]
  }
  if (input.to) Object.assign(changes, readDestination(ctx, input.to))
  if (input.utm?.source !== undefined) changes.utm_source = cleanSource(input.utm.source)
  if (input.utm?.medium !== undefined) changes.utm_medium = cleanSource(input.utm.medium)
  if (input.utm?.content !== undefined) changes.utm_content = cleanUtm(input.utm.content)
  if (input.utm?.term !== undefined) changes.utm_term = cleanUtm(input.utm.term)
  if (input.budget !== undefined) changes.budget = cleanAmount(input.budget)
  if (input.active !== undefined) changes.status = input.active ? 'active' : 'off'
  const changed = Object.keys(changes).filter((name) => changes[name] !== row[name])
  const uses = changed.some((name) => LEADS.includes(name)) ? approvedUses(ctx, row) : 0
  if (!mayDecide(ctx)) {
    const moves = changed.some((name) => name !== 'status' && LEADS.includes(name))
    check(!moves || !(row.opened || row.approved || uses), 'This link is already in use, so only an approver can change where it leads. You can make a new link instead.', 403, {}, 'approver-only')
    check(!changed.includes('status') || !(row.approved || uses), 'This link is part of something that was approved or waits for approval. Only an approver can switch it off or on.', 403, {}, 'approver-only')
  }
  if (changed.length)
    ctx.db.tx(() => {
      ctx.db.run(`UPDATE links SET ${changed.map((n) => n + '=?, ').join('')}updated_at=?, version=version+1 WHERE id=? AND brand_id=?`, ...changed.map((n) => changes[n]), ctx.now, row.id, ctx.brand)
      touch(ctx, 'campaigns')
      const only = changed.length === 1 && changed[0] === 'status'
      audit(ctx, only ? (changes.status === 'off' ? 'link.off' : 'link.on') : 'link.changed', { type: 'link', id: row.id, name: changes.label ?? row.label }, '', {
        campaign: row.campaign_id,
        code: row.code,
        fields: changed,
        before: Object.fromEntries(changed.map((name) => [name, row[name]])),
        after: Object.fromEntries(changed.map((name) => [name, changes[name]])),
      })
    })
  return { ...toLink(ctx, linkRow(ctx, row.id)), uses }
}

/** For a mistake that nobody has used yet. Any other link can only be switched off, so its results keep their name and buttons their target. */
export function removeLink(ctx: Ctx, id: string, input: { version: number }): void {
  guard(ctx, 'create', 'campaigns.write')
  check(!isAgent(ctx.actor), 'Only a person can delete a link. Switch it off instead.', 403, {}, 'person-only')
  const row = linkRow(ctx, id)
  if (row.version !== input.version) throw new Problem(409, 'Somebody changed this link in the meantime. Look at it again first.', {}, 'stale')
  check(!row.used && !approvedUses(ctx, row), 'This link was already used, so it stays with its results. Switch it off instead.', 409, {}, 'used')
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM links WHERE id=? AND brand_id=?', row.id, ctx.brand)
    touch(ctx, 'campaigns')
    audit(ctx, 'link.deleted', { type: 'link', id: row.id, name: row.label }, '', { campaign: row.campaign_id, code: row.code })
  })
}
