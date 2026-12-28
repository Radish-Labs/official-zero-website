import type { Ctx } from '../../core/ctx.ts'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { SITE_KEYS, cutTo, pairOf, type Period } from '../../../shared/analytics.ts'
import { dayOf } from '../../../shared/time.ts'
import { knownDays, openDay } from '../profit/facade.ts'
import { countedSince } from './site.ts'

/**
 * Which days a number of the whole brand is known for. Our websites count since a first day, and sales and costs are read from
 * Executive. A number that needs both, such as paid orders per visit, only exists on the days that both know: otherwise the orders of a
 * month would be divided by the visits of three days.
 */
type Asks = Pick<Ctx, 'db' | 'brand' | 'now'>
export type Sources = 'site' | 'money' | 'both'

export function sourcesOf(keys: MetricKey[]): Sources {
  const parts = keys.flatMap((key) => (METRICS[key].parts ? [...METRICS[key].parts!.top, METRICS[key].parts!.bottom] : [key]))
  const site = parts.filter((k) => SITE_KEYS.includes(k)).length
  return !site ? 'money' : site === parts.length ? 'site' : 'both'
}

/** The days of a period that these sources know, or null when there is none. */
export function daysOf(ctx: Asks, sources: Sources, period: Period): Period | null {
  const days = sources === 'money' ? period : cutTo(period, countedSince(ctx), dayOf(ctx.now))
  return days && sources !== 'site' ? knownDays(ctx, days) : days
}

/**
 * The days for the way from a visit to a paid order. Each step is a part of the one before, so all of them count the same days: those for
 * which visits and orders are both known. When one of the two is not known at all, the other is shown alone.
 */
export const wayDays = (ctx: Asks, period: Period): Period | null => daysOf(ctx, 'both', period) ?? daysOf(ctx, 'site', period) ?? daysOf(ctx, 'money', period)

/** The days of this period and of the one before that can be compared, see `pairOf`. `known` are the days that this period knows. */
export function pairFor(ctx: Asks, sources: Sources, period: Period, before: Period, known = daysOf(ctx, sources, period)): ReturnType<typeof pairOf> {
  // Visits are counted at once, so only today is open. Sales and costs are as old as the last answer of Executive.
  const open = (sources !== 'site' && openDay(ctx)) || dayOf(ctx.now)
  return pairOf(period, before, known, daysOf(ctx, sources, before), open)
}
