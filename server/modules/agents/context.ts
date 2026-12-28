import type { App } from '../../core/app.ts'
import { can, isAgent, type Actor } from '../../core/actor.ts'
import type { Ctx } from '../../core/ctx.ts'
import { say, todoVars, wib } from '../../core/tools.ts'
import { allows, SCOPES } from '../../../shared/access.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { s } from '../../../shared/schema.ts'
import { addDays, clockOf, dayOf, weekdayName, ZONE } from '../../../shared/time.ts'
import type { Attention } from '../../../shared/types.ts'
import { listAccounts } from '../accounts/service.ts'
import { counts, listPosts } from '../posts/service.ts'
import { rightsOf } from './grants.ts'
import { getVoice } from './voice.ts'

/** The first things an app asks: where am I, who for, and what needs doing. */
export function contextTools(app: App) {
  app.tools.add(
    {
      name: 'context_get',
      title: 'Get to know the dashboard',
      description:
        'Call this first in every conversation. Returns today’s date in Jakarta, the person you work for, and for each brand of this connection: what you may do there, its social accounts with their ids and usual posting times, who can approve, what is waiting, and the brand voice with its rules. Follow voice_and_rules whenever you write for that brand. Changes nothing.',
      scope: 'read',
      need: 'view',
      brand: 'none',
      readOnly: true,
      input: s.object({}),
      run: (ctx) => context(ctx),
    },
    {
      name: 'briefing_get',
      title: 'See what needs attention',
      description:
        'What needs a person or you right now in one brand: posts that were sent back or did not go out, lives without a rundown, connections in trouble and so on, the most urgent first, plus the posts of the next 7 days. Use it for questions such as “what should I do today?”; for results and money use overview_get. Items that need an approval or a setting can only be solved by a person; give them the link in `open`. An empty list means that nothing is waiting. Changes nothing.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      readOnly: true,
      input: s.object({}),
      run: (ctx) => briefing(ctx),
    },
  )
}

const personRights = (ctx: Ctx) => {
  const user = isAgent(ctx.actor) ? ctx.actor.userId : ctx.actor.id
  const row = ctx.db.get('SELECT id, is_owner FROM users WHERE id=?', user)
  return row ? rightsOf(ctx.app, row as { id: string; is_owner: number }) : {}
}

function context(ctx: Ctx) {
  const { app, actor } = ctx
  const mine = isAgent(actor) ? (Object.keys(actor.memberships) as BrandId[]) : []
  const rights = personRights(ctx)
  const grant = ctx.db.get<{ expires_at: number }>('SELECT expires_at FROM agent_grants WHERE id=?', actor.id)
  return {
    today: dayOf(ctx.now),
    weekday: weekdayName(dayOf(ctx.now), 'en'),
    time: clockOf(ctx.now),
    time_zone: `${ZONE} (WIB)`,
    you: { app: actor.name, work_for: isAgent(actor) ? actor.userName : actor.name, connection_ends_on: grant ? dayOf(grant.expires_at) : null },
    brands: mine.map((id) => {
      const inside = app.ctx(actor, id)
      const n = counts(inside)
      const voice = getVoice(inside).text
      return {
        brand: id,
        name: BRANDS[id].name,
        about: BRANDS[id].about,
        website: app.config.sites[id],
        role_of_the_person: rights[id]?.role ?? null,
        you_may: isAgent(actor) ? SCOPES.filter((one) => actor.scopes.includes(one.id) && can(actor, id, one.need)).map((one) => one.label) : [],
        approvers: approvers(ctx, id),
        accounts: listAccounts(inside).map((a) => ({ account_id: a.id, platform: a.platform, handle: a.handle, usual_times: a.slots })),
        waiting: { to_review: n.review, changed_after_review: n.changed, sent_back: n.sent_back, drafts: n.draft, on_hold: n.hold, approved: n.approved, scheduled: n.scheduled, not_sent: n.failed, missed_their_time: n.missed },
        voice_and_rules: voice || null,
        ...(voice ? {} : { voice_hint: 'Nobody wrote down the voice of this brand yet. Read a few approved or live posts with posts_list and posts_get, and write like them.' }),
      }
    }),
    dashboard: app.config.origin,
    remember: 'People approve and publish in the dashboard. You prepare, and everything you write goes to a reviewer.',
  }
}

/** Names only, so that an app can say who to ask. */
const approvers = (ctx: Ctx, brand: BrandId): string[] => {
  const team = ctx.db.all<{ name: string }>("SELECT u.name FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.brand_id=? AND m.role IN ('approver','manager') AND u.disabled_at IS NULL AND u.password IS NOT NULL ORDER BY u.name", brand).map((r) => r.name)
  return team.length ? team : ctx.db.all<{ name: string }>('SELECT name FROM users WHERE is_owner=1 AND disabled_at IS NULL').map((r) => r.name)
}

const LEVEL = { red: 'urgent', amber: 'soon', info: 'good to know' } as const

/** Everything that the parts of the dashboard report for this person. One that fails does not hide the others. */
export function attentionFor(ctx: Ctx): Attention[] {
  const right = personRights(ctx)[ctx.brand]
  // What waits for the person counts, also when only the person can do it. Still an app, so nothing that needs a person can run.
  const seen = isAgent(ctx.actor) ? ctx.actor.memberships[ctx.brand] : undefined
  const actor: Actor = isAgent(ctx.actor) && right && seen ? { ...ctx.actor, memberships: { [ctx.brand]: { role: right.role, profit: seen.profit } } } : ctx.actor
  const inside: Ctx = { ...ctx, actor }
  const found = new Map<string, Attention>()
  for (const look of ctx.app.attention) {
    try {
      for (const item of look(inside)) if ((!item.need || can(actor, ctx.brand, item.need)) && !found.has(item.key)) found.set(item.key, item)
    } catch (error) {
      ctx.app.log('error', 'attention', error)
    }
  }
  const order = { red: 0, amber: 1, info: 2 }
  return [...found.values()].sort((a, b) => order[a.level] - order[b.level] || (a.at ?? 0) - (b.at ?? 0))
}

function briefing(ctx: Ctx) {
  const n = counts(ctx)
  const today = dayOf(ctx.now)
  const next = listPosts(ctx, { from: today, to: addDays(today, 6), limit: 60 }).items.filter((p) => p.board !== 'live' && (p.scheduledAt ?? 0) >= ctx.now - 3600_000)
  const items = attentionFor(ctx)
  const right = personRights(ctx)[ctx.brand]
  return {
    brand: ctx.brand,
    now: wib(ctx.now),
    needs_attention: items.slice(0, 40).map((item) => ({ how: LEVEL[item.level], what: say(item.title, todoVars(item)), note: item.note ? say(item.note, todoVars(item)) : undefined, since: wib(item.at) ?? undefined, open: `${ctx.app.config.origin}/${ctx.brand}${item.to}` })),
    posts: { to_review: n.review, changed_after_review: n.changed, sent_back: n.sent_back, drafts: n.draft, approved: n.approved, scheduled: n.scheduled, not_sent: n.failed, missed_their_time: n.missed },
    the_person_can_approve: allows(right, 'approve'),
    next_7_days: next.slice(0, 25).map((p) => ({ post_id: p.id, title: p.title, platform: PLATFORMS[p.platform].name, account: p.handle, status: p.board, scheduled_for: wib(p.scheduledAt) })),
    ...(next.length > 25 ? { there_is_more: `${next.length} posts are planned. posts_list shows all of them.` } : {}),
  }
}
