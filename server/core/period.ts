import { check } from './errors.ts'
import { addDays, dayOf, daysBetween, isDay, type Day } from '../../shared/time.ts'

export const LONGEST = 400

/**
 * The period that somebody asks about; without a first day it is `usual` days long. Every page and every tool reads it here, so that the
 * same question always means the same days: days that are still to come are cut off, because a comparison of 28 days with a whole month
 * would look like a fall, and a period that has not started yet is refused instead of being answered with zero.
 */
export function readPeriod(ask: { from?: string | null; to?: string | null }, now: number, longest = LONGEST, usual = 28): { from: Day; to: Day } {
  const today = dayOf(now)
  const to = ask.to || today
  const from = ask.from || addDays(to > today ? today : to, 1 - usual)
  check(isDay(from) && isDay(to), 'Choose a first and a last day.')
  check(from <= to, 'The first day comes after the last one.')
  check(from <= today, 'This period has not started yet.')
  const period = { from, to: to > today ? today : to }
  check(daysBetween(period.from, period.to) < longest, 'Choose a shorter period. {n} days is the limit.', 400, { n: longest })
  return period
}
