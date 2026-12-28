import type { Ctx } from '../../core/ctx.ts'
import type { Attention } from '../../../shared/types.ts'
import { executiveWords, wordVars } from '../../../shared/profit.ts'
import { addDays, dayOf, monthOf } from '../../../shared/time.ts'
import { linkOf } from './executive.ts'
import { bookOf, brandResult, campaignResults, gapSentence, seesProfit, unassignedOf } from './service.ts'
import { STALE, freshnessOf } from './sync.ts'

/** Less than this is not worth interrupting anybody for. */
const SMALL = 50_000

/** What needs a person: money without a campaign, campaigns that lose money, missing costs, and a link to Executive that is stuck. */
export function profitAttention(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  if (!linkOf(ctx.app)) return out
  const fresh = freshnessOf(ctx.app)
  if (fresh.state === 'failed' || (fresh.at !== null && ctx.now - fresh.at > STALE))
    out.push({ key: 'executive', level: 'red', title: 'Orders and costs are not up to date.', note: fresh.note || 'The numbers are older than 6 hours.', to: '/connections', action: 'Look', at: fresh.at ?? undefined })
  else if (fresh.state === 'part') out.push({ key: 'executive', level: 'amber', title: 'Some numbers from Executive could not be refreshed.', note: fresh.note, to: '/connections', action: 'Look', at: fresh.at ?? undefined })
  if (!fresh.from) return out
  const today = dayOf(ctx.now)
  const span = { from: addDays(today, -27), to: today }
  const sees = seesProfit(ctx)
  const book = bookOf(ctx, span)
  const open = unassignedOf(book)
  if (open.spend.amount >= SMALL)
    out.push({ key: 'spend-open', level: 'amber', title: open.spend.count === 1 ? '{amount} of spend has no campaign yet.' : '{amount} of spend in {n} charges has no campaign yet.', vars: wordVars({ amount: open.spend.amount, n: open.spend.count }), to: '/profit?open=costs-open', action: 'Look', need: 'profit' })
  const losing = campaignResults(ctx, span, book, null, sees).filter((c) => c.advice?.tone === 'red' && (c.status === 'active' || c.status === 'paused'))
  if (!sees) {
    // Without the amount, and only when the ads cost more than they sell, so that nobody can work out a margin from it.
    for (const c of losing)
      if (c.status === 'active' && c.result.roas != null && c.result.roas < 1)
        out.push({ key: `campaign-loss:${c.id}`, level: 'red', title: 'The ads of “{name}” cost more than they sell', vars: { name: c.name }, note: 'Pause them, or change the ad, the page or the offer.', to: `/campaigns/${c.id}`, action: 'Look', need: 'create' })
    return out
  }
  for (const c of losing)
    out.push({ key: `campaign-loss:${c.id}`, level: c.status === 'active' ? 'red' : 'amber', title: '“{name}” loses money: {loss} in 4 weeks.', vars: { name: c.name, ...wordVars({ loss: -(c.result.contribution ?? -(c.result.ad_spend + c.result.campaign_costs)) }) }, to: `/profit?campaign=${c.id}`, action: 'Look', need: 'profit' })
  const missing = brandResult(book.mine).no_cost!
  if (missing.units) out.push({ key: 'no-cost', level: 'amber', title: missing.units === 1 ? 'One sold product has no product cost in Executive, so the profit looks too good.' : '{units} sold products have no product cost in Executive, so the profit looks too good.', vars: wordVars({ units: missing.units }), to: '/profit?open=products', action: 'Look', need: 'profit' })
  for (const g of ctx.db.all("SELECT * FROM ex_gaps WHERE id LIKE 'wallet:%' AND brand_id IN (?, '') AND month >= ? ORDER BY month", ctx.brand, monthOf(addDays(today, -60)))) {
    const title = gapSentence(g.id, { source: g.source, month: g.month, note: g.note })
    const said = executiveWords(g.note)
    out.push({ key: `gap:${g.id}`, level: 'amber', title: title.text, vars: { ...said.vars, ...title.vars }, note: said.text, to: '/profit?open=costs', action: 'Look', need: 'profit' })
  }
  return out
}
