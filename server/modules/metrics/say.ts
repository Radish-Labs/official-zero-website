import { METRICS, type MetricKey, type Unit } from '../../../shared/metrics.ts'
import type { Cell } from '../../../shared/analytics.ts'
import { duration, idr, percent, plain, times } from '../../../shared/money.ts'

/** The value as a person would read it. Agents quote this instead of working out units themselves. */
export function say(key: string, value: number | null | undefined, unit: Unit | undefined = METRICS[key as MetricKey]?.unit): string {
  if (value == null) return 'unknown'
  if (unit === 'percent') return percent(value, 1)
  if (unit === 'idr') return idr(value)
  if (unit === 'ms') return duration(value)
  if (unit === 'times') return times(value)
  return plain(value)
}

/** One number of a period for the tools of Claude and ChatGPT, with the change that the pages show. */
export function sayCell(key: string, cell: Pick<Cell, 'value' | 'before' | 'fair'> & Partial<Cell>, unit?: Unit) {
  const { fair } = cell
  return {
    value: cell.value,
    text: say(key, cell.value, unit),
    before: cell.before,
    change: fair && fair.before ? percent((fair.now - fair.before) / Math.abs(fair.before), 1) : null,
    // Without this, somebody would work out another change from value and before.
    ...(fair && !fair.all ? { change_compares: `${say(key, fair.now, unit)} with ${say(key, fair.before, unit)}, only over days that both periods know` } : {}),
    ...(cell.of ? { days_with_numbers: `${cell.days} of ${cell.of}` } : {}),
    ...(cell.lives ? { lives_with_this_number: `${cell.lives.known} of ${cell.lives.all}` } : {}),
  }
}
