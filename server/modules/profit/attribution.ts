import type { BrandId } from '../../../shared/brands.ts'
import { DAY } from '../../../shared/time.ts'
import type { Credit } from '../../../shared/profit.ts'

/**
 * Who gets the credit for an order. The rule is in docs/CONTRACTS.md, section 3: the last campaign link that somebody clicked in the
 * 30 days before the order. Everything here is a pure function, so the same records always give the same answer.
 */
export const CREDIT_DAYS = 30

export type Claim = {
  orderId: string
  /** When the checkout was sent. The 30 days count from here, not from the payment. */
  orderedAt: number
  link: string
  campaign: string
  /** When the link was clicked, by the clock of the visitor. null: not known. */
  clickedAt: number | null
}
export type Known = {
  links: Map<string, { id: string; campaignId: string; brand: BrandId }>
  campaigns: Map<string, { id: string; brand: BrandId }>
  /** utm_campaign texts that people wrote themselves. null: several campaigns use the same words, so they prove nothing. */
  tags: Map<string, string | null>
  decisions: Map<string, { campaignId: string | null }>
}
export type Verdict = { campaignId: string | null; linkId: string | null; credit: Credit; reason: '' | 'late' | 'unknown' }

export const campaignCode = (text: string) => text.trim().toUpperCase()
export const tagOf = (text: string) => text.trim().toLowerCase()

/** The link code first, then the campaign in the address, then what a person decided. Otherwise nobody gets the credit. */
export function creditOf(claim: Claim, known: Known): Verdict {
  const code = claim.link.trim().toLowerCase()
  const said = claim.campaign.trim()
  const claimed = !!code || !!said
  // The click travelled with the checkout, so it always happened before it. A clock that runs ahead must not cost a campaign its order.
  const late = claimed && claim.clickedAt !== null && claim.clickedAt > 0 && claim.orderedAt - claim.clickedAt > CREDIT_DAYS * DAY
  if (claimed && !late) {
    const link = code ? known.links.get(code) : undefined
    if (link) return { campaignId: link.campaignId, linkId: link.id, credit: 'link', reason: '' }
    const campaign = said ? (known.campaigns.get(campaignCode(said))?.id ?? known.tags.get(tagOf(said)) ?? null) : null
    if (campaign) return { campaignId: campaign, linkId: null, credit: 'campaign', reason: '' }
  }
  const reason = late ? 'late' : claimed ? 'unknown' : ''
  const decision = known.decisions.get(claim.orderId)
  if (decision?.campaignId) return { campaignId: decision.campaignId, linkId: null, credit: 'person', reason }
  return { campaignId: null, linkId: null, credit: 'none', reason }
}

/**
 * Where one product of an order counts. A campaign only gets credit for products of its own brand. One whose brand nobody knows is not
 * one of another brand: it may be its own.
 */
export type Place = 'campaign' | 'cross' | 'none' | 'channel'
export function placeOf(brand: BrandId | '', campaign: { id: string; brand: BrandId } | null): Place {
  if (!campaign || !brand) return 'none'
  return campaign.brand === brand ? 'campaign' : 'cross'
}

/**
 * Divides an amount so that the parts always add up to it exactly. The rupiah that are left over after rounding go to the parts that
 * lost the most, and to the first one when they lost the same.
 */
export function divide(amount: number, weights: number[]): number[] {
  if (!weights.length) return []
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0))
  const total = safe.reduce((a, b) => a + b, 0)
  // Nothing to go by: the first one carries it, so that nothing gets lost.
  if (!total) return weights.map((_, i) => (i === 0 ? amount : 0))
  const sign = amount < 0 ? -1 : 1
  const whole = Math.abs(amount)
  const exact = safe.map((w) => whole * (w / total))
  const parts = exact.map(Math.floor)
  let left = whole - parts.reduce((a, b) => a + b, 0)
  const order = exact.map((e, i) => ({ i, lost: e - parts[i] })).sort((a, b) => b.lost - a.lost || a.i - b.i)
  for (let n = 0; left > 0; n = (n + 1) % order.length) {
    if (safe[order[n].i] > 0) {
      parts[order[n].i]++
      left--
    }
  }
  for (let n = order.length - 1; left < 0; n = (n + order.length - 1) % order.length) {
    if (parts[order[n].i] > 0) {
      parts[order[n].i]--
      left++
    }
  }
  return parts.map((p) => (p === 0 ? 0 : sign * p))
}
