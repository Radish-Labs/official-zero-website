import type { Ctx } from '../../core/ctx.ts'
import type { Attention } from '../../../shared/types.ts'
import { dayOf } from '../../../shared/time.ts'
import { idrShort } from '../../../shared/money.ts'
import { listCampaigns } from './service.ts'

/** What needs a person: a campaign without links, one that should have ended, a budget that is gone, a link to a page that is offline. */
export function campaignAttention(ctx: Ctx): Attention[] {
  const today = dayOf(ctx.now)
  const active = listCampaigns(ctx, { status: 'active' }).items
  if (!active.length) return []
  const offline = new Map(
    ctx.db
      .all<{ id: string; n: number; page: string }>(
        `SELECT l.campaign_id AS id, count(*) AS n, min(p.title) AS page FROM links l JOIN pages p ON p.id=l.page_id JOIN campaigns c ON c.id=l.campaign_id
         WHERE l.brand_id=? AND l.status='active' AND c.status='active' AND (p.live_revision IS NULL OR p.archived_at IS NOT NULL) GROUP BY l.campaign_id`,
        ctx.brand,
      )
      .map((r) => [r.id, r]),
  )
  const out: Attention[] = []
  for (const c of active) {
    const to = `/campaigns/${c.id}`
    const over = !!c.endsOn && c.endsOn < today
    if (over) out.push({ key: `campaign.over:${c.id}`, level: 'amber', title: '{name} should have ended on {day}', vars: { name: c.name }, day: c.endsOn!, note: 'End it, or choose a later last day.', to, action: 'Open', need: 'create' })
    if (!c.links && !over) out.push({ key: `campaign.links:${c.id}`, level: 'amber', title: '{name} has no tracking link yet', vars: { name: c.name }, note: 'Without a link, no order can be matched with it.', to: `${to}?links=1`, action: 'Add links', need: 'create' })
    const page = offline.get(c.id)
    if (page && !over)
      out.push({ key: `campaign.page:${c.id}`, level: !c.startsOn || c.startsOn <= today ? 'red' : 'info', title: page.n === 1 ? 'A link of {name} leads to a page that is not online' : '{n} links of {name} lead to a page that is not online', vars: { name: c.name, n: page.n }, note: page.page, to, action: 'Open', need: 'create' })
    if (c.budget != null && c.budget > 0 && c.spent != null && c.spent >= c.budget)
      out.push({
        key: `campaign.budget:${c.id}`,
        level: c.spent > c.budget ? 'red' : 'amber',
        title: c.spent > c.budget ? '{name} is {amount} over its budget' : 'The budget of {name} is used up',
        vars: { name: c.name, amount: idrShort(c.spent - c.budget) },
        to,
        action: 'Open',
        need: 'create',
      })
  }
  return out
}
