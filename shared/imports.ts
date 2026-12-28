import type { MetricKey, Values } from './metrics.ts'
import type { DateOrder, Zone } from './csv.ts'
import type { Day } from './time.ts'

/** What a column of a file means. A metric key, or one of these. */
export type Role = 'skip' | 'day' | 'link' | 'id' | 'title' | 'posted' | 'account' | MetricKey
export type TimeUnit = 'ms' | 's' | 'min' | 'h'

export type ImportSettings = {
  /** The account that the numbers belong to. Empty while nobody chose one. */
  accountId: string
  /** 'days': one row per day for the whole account. 'posts': one row per post with everything it collected until now. */
  kind: 'days' | 'posts'
  sheet: string
  /** The row with the names of the columns, counted from 0. */
  header: number
  roles: Record<string, Role>
  units: Record<string, TimeUnit>
  order: DateOrder
  /** Where the clock of the file stands. */
  zone: Zone
  decimal: '.' | ',' | ''
  /** For files with posts: the day on which the file was made. */
  asOf: Day
}

export type ImportPreview = {
  file: { name: string; sheets: string[]; rows: number }
  settings: ImportSettings
  /** Things the file did not tell, so a person should look at them. */
  unsure: ('account' | 'order' | 'columns')[]
  columns: { index: number; name: string; samples: string[]; role: Role }[]
  rows: { line: number; label: string; day: Day | null; postId: string | null; values: Values; problem: string }[]
  counts: { rows: number; ready: number; values: number; left: number; replaced: number; same: number; twice: number }
  problems: { text: string; vars?: Record<string, string | number>; n: number }[]
  span: { from: Day; to: Day } | null
}
export type ImportResult = { run: number; values: number; replaced: number; rows: number; span: { from: Day; to: Day } | null }
