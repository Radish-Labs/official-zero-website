import type { Ctx } from '../../core/ctx.ts'
import type { MetricKey, Values } from '../../../shared/metrics.ts'
import { SITE_KEYS, type Period } from '../../../shared/analytics.ts'
import { dayOf, type Day } from '../../../shared/time.ts'

/** What our own websites counted: visits, carts, checkouts and clicks that left for a marketplace. */
export const EVENTS: Record<string, MetricKey> = { visit: 'visits', cart: 'carts', checkout: 'checkouts', handoff: 'handoffs' }

/** By link id. Asking with the short code of a link works too. */
class ByLink extends Map<string, Values> {
  codes = new Map<string, string>()
  override get(key: string) {
    return super.get(key) ?? super.get(this.codes.get(key) ?? '')
  }
}

/** The first day on which this brand's website counted anything. Before that day the numbers are unknown, not zero. */
export const countedSince = (ctx: Pick<Ctx, 'db' | 'brand'>): Day | null => ctx.db.get<{ day: Day | null }>('SELECT min(day) AS day FROM site_counts WHERE brand_id=?', ctx.brand)?.day ?? null

/** What the website reported and we did not count, because it was more than people send. */
export const refusedOn = (ctx: Pick<Ctx, 'db' | 'brand'>, span: Period): number =>
  ctx.db.get<{ n: number }>("SELECT coalesce(sum(n), 0) AS n FROM site_counts WHERE brand_id=? AND event='refused' AND day>=? AND day<=?", ctx.brand, span.from, span.to)!.n

/**
 * Visits, carts, checkouts and handoffs that our websites counted. A link to a marketplace or WhatsApp has clicks and nothing else: nobody
 * arrives on our website through it, and what happens over there is unknown.
 */
export function siteValues(ctx: Pick<Ctx, 'db' | 'brand'>, span: Period): { brand: Values; byLink: Map<string, Values>; byPage: Map<string, Values> } {
  const byLink = new ByLink()
  const byPage = new Map<string, Values>()
  const since = countedSince(ctx)
  if (!since || since > span.to) return { brand: {}, byLink, byPage }
  const away = new Set<string>()
  const none = (link = ''): Values => (away.has(link) ? { handoffs: 0 } : Object.fromEntries(SITE_KEYS.map((k) => [k, 0])))
  const brand = none()
  for (const link of ctx.db.all<{ id: string; code: string; created_at: number; dest_kind: string }>('SELECT id, code, created_at, dest_kind FROM links WHERE brand_id=?', ctx.brand)) {
    byLink.codes.set(link.code, link.id)
    if (link.dest_kind === 'marketplace' || link.dest_kind === 'whatsapp') away.add(link.id)
    // The website was counting and this link existed, so nothing really means zero.
    if (dayOf(link.created_at) <= span.to) byLink.set(link.id, none(link.id))
  }
  for (const row of ctx.db.all<{ link_code: string; event: string; page_id: string; n: number }>(
    'SELECT link_code, event, page_id, sum(n) AS n FROM site_counts WHERE brand_id=? AND day>=? AND day<=? GROUP BY link_code, event, page_id',
    ctx.brand, span.from, span.to,
  )) {
    const key = EVENTS[row.event]
    if (!key) continue
    brand[key] = brand[key]! + row.n
    const linkId = byLink.codes.get(row.link_code)
    if (linkId) {
      if (!byLink.has(linkId)) byLink.set(linkId, none(linkId))
      const values = byLink.get(linkId)!
      values[key] = (values[key] ?? 0) + row.n
    }
    if (row.page_id) {
      if (!byPage.has(row.page_id)) byPage.set(row.page_id, none())
      byPage.get(row.page_id)![key]! += row.n
    }
  }
  return { brand, byLink, byPage }
}
