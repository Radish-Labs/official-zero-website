import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import { json } from '../../core/db.ts'
import type { Attention } from '../../../shared/types.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { DAY, addDays, dayOf, daysBetween, type Day } from '../../../shared/time.ts'
import { decimal } from '../../../shared/money.ts'
import { History, mainKey, usualOf } from './usual.ts'
import { loadGrid } from './grid.ts'
import { NEWEST } from './collect/run.ts'

const QUIET = 3
const FAR = 2.5

/** What the results say that somebody should know today. */
export function attention(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  const today = dayOf(ctx.now)
  const accounts = ctx.db.all<Row>('SELECT id, platform, handle FROM accounts WHERE brand_id=? AND archived_at IS NULL ORDER BY sort', ctx.brand)
  const name = (a: Row) => `${PLATFORMS[a.platform as Platform]?.name ?? a.platform} ${a.handle}`

  for (const a of accounts) {
    const run = ctx.db.get<Row>(`SELECT source, state, counts, started_at FROM sync_runs WHERE scope=? AND brand_id=? AND source NOT IN ('file','typed','buffer') AND ${NEWEST} ORDER BY id DESC LIMIT 1`, a.id, ctx.brand)
    const why = run?.state === 'failed' ? json<{ why?: string }>(run.counts, {}).why : ''
    if (why === 'key' || why === 'rights') {
      out.push({ key: `metrics-key:${a.id}`, level: 'amber', title: why === 'key' ? '{account}: the connection has ended, so no new numbers arrive' : '{account}: the connection may not read numbers', vars: { account: name(a) }, to: '/analytics?panel=sources', action: 'Open', at: run!.started_at, need: 'manage' })
      continue
    }
    const newest = ctx.db.get<{ day: Day | null; at: number | null }>('SELECT max(day) AS day, max(read_at) AS at FROM metric_coverage WHERE account_id=? AND brand_id=?', a.id, ctx.brand)
    // An account that never had numbers is a matter of setting up, which the page itself explains.
    const days = newest?.day ? daysBetween(newest.day, today) : 0
    if (days > QUIET) out.push({ key: `metrics-old:${a.id}`, level: 'amber', title: '{account}: no new numbers for {n} days', vars: { account: name(a), n: days }, note: 'Totals of these days miss this account.', to: '/analytics?panel=sources', action: 'Open', at: newest!.at ?? undefined })
  }

  // The last seven days that are over, so that an unfinished day never looks like a loss.
  const period = { from: addDays(today, -7), to: addDays(today, -1) }
  const grid = loadGrid(ctx, period, accounts as { id: string; platform: string }[], ['growth', 'followers'])
  for (const a of accounts) {
    const growth = grid.lines.get(a.id)?.get('growth')
    const size = grid.lines.get(a.id)?.get('followers')?.last ?? null
    if (!growth || growth.sum === null || growth.sum >= 0 || growth.covered.filter(Boolean).length < 5) continue
    if (-growth.sum < Math.max(15, (size ?? 0) * 0.005)) continue
    out.push({ key: `followers:${a.id}:${period.to.slice(0, 7)}`, level: 'amber', title: '{account} lost {n} followers in a week', vars: { account: name(a), n: Math.round(-growth.sum) }, to: `/analytics?metric=growth&accounts=${a.id}`, action: 'Open' })
  }

  const young = ctx.db.all<{ id: string; title: string; platform: string; live_at: number }>(
    "SELECT p.id, p.title, a.platform, p.live_at FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.brand_id=? AND p.delivery='live' AND p.deleted_at IS NULL AND p.live_at>=? AND p.live_at<=?",
    ctx.brand, ctx.now - 10 * DAY, ctx.now,
  )
  if (young.length) {
    const history = new History(ctx, { from: ctx.now - 10 * DAY })
    young
      .map((p) => ({ p, usual: usualOf(history, p.id, mainKey(p.platform)) }))
      .filter((x) => x.usual && x.usual.times >= FAR)
      .sort((a, b) => b.usual!.times - a.usual!.times)
      .slice(0, 2)
      .forEach(({ p, usual }) => out.push({ key: `metrics-great:${p.id}`, level: 'info', title: '“{title}” does {times}× better than usual', vars: { title: p.title, times: decimal(usual!.times, 1) }, note: 'Do more of this.', to: `/analytics/post/${p.id}`, action: 'Open', at: p.live_at }))
  }
  return out
}
