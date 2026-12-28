import type { Ctx } from '../../core/ctx.ts'
import type { Attention } from '../../../shared/types.ts'
import { DAY, dayOf } from '../../../shared/time.ts'
import { idrShort } from '../../../shared/money.ts'
import { leads, type Lead } from './leads.ts'
import { listCampaigns } from './service.ts'

/** What stands on approved posts and pages, but leads to nothing. One place that went away is one line, however many lead there. */
function deadEnds(ctx: Ctx, dead: Lead[]): Attention[] {
  const words = {
    off: ['“{title}” uses the link “{place}”, which is switched off', '{n} approved posts and pages use the link “{place}”, which is switched off'],
    offline: ['“{title}” leads to “{place}”, which is not online', '{n} approved posts and pages lead to “{place}”, which is not online'],
    gone: ['“{title}” leads to “{place}”, and that page was deleted', '{n} approved posts and pages lead to “{place}”, and that page was deleted'],
  }
  const places = new Map<string, Lead[]>()
  for (const lead of dead) {
    const place = lead.dead === 'off' ? lead.link! : lead.page!
    places.set(place, [...(places.get(place) ?? []), lead])
  }
  return [...places].map(([place, all]) => {
    const [first] = all
    const at = Math.min(...all.map((one) => one.at ?? Infinity))
    const campaign = first.dead === 'off' && ctx.db.get('SELECT campaign_id FROM links WHERE id=?', place)?.campaign_id
    const mine = first.dead === 'offline' && ctx.db.get('SELECT 1 FROM pages WHERE id=? AND brand_id=?', place, ctx.brand)
    return {
      key: `lead.${first.dead}:${place}`,
      // Somebody follows it today already, or will within a day.
      level: all.some((one) => one.online) || at < ctx.now + DAY ? 'red' : 'amber',
      title: words[first.dead as keyof typeof words][all.length === 1 ? 0 : 1],
      vars: { n: all.length, title: first.title, place: first.name },
      note: all.length > 1 ? all.slice(0, 4).map((one) => one.title).join(' · ') : undefined,
      to: all.length > 1 && campaign ? `/campaigns/${campaign}` : all.length > 1 && mine ? `/editor/${place}` : first.kind === 'post' ? `/review/${first.id}` : `/editor/${first.id}`,
      action: 'Open',
      at: Number.isFinite(at) ? at : undefined,
      need: 'create',
    }
  })
}

/** What needs a person: a campaign without links, one that should have ended, a budget that is gone, and everything that leads to nothing. */
export function campaignAttention(ctx: Ctx): Attention[] {
  const dead = leads(ctx).filter((one) => one.dead && one.brand === ctx.brand)
  const told = new Set(dead.map((one) => one.page))
  return [...deadEnds(ctx, dead), ...campaignChecks(ctx, told)]
}

function campaignChecks(ctx: Ctx, told: Set<string | null>): Attention[] {
  const today = dayOf(ctx.now)
  const active = listCampaigns(ctx, { status: 'active' }).items
  if (!active.length) return []
  const offline = new Map<string, { n: number; page: string }>()
  for (const row of ctx.db.all<{ id: string; page_id: string; page: string }>(
    `SELECT l.campaign_id AS id, p.id AS page_id, p.title AS page FROM links l JOIN pages p ON p.id=l.page_id JOIN campaigns c ON c.id=l.campaign_id
     WHERE l.brand_id=? AND l.status='active' AND c.status='active' AND (p.live_revision IS NULL OR p.archived_at IS NOT NULL) ORDER BY p.title`,
    ctx.brand,
  ))
    if (!told.has(row.page_id)) offline.set(row.id, { n: (offline.get(row.id)?.n ?? 0) + 1, page: offline.get(row.id)?.page ?? row.page })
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
