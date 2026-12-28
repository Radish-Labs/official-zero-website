import type { MetricKey, Values } from './metrics.ts'
import type { DateOrder, Zone } from './csv.ts'
import type { Day } from './time.ts'
import type { AdNetwork } from './ads.ts'
import type { Stamp } from './types.ts'

/** What a column of a file means. A metric key, or one of these. The last six only stand in files about ads. */
export type Role = 'skip' | 'day' | 'link' | 'id' | 'title' | 'posted' | 'account' | 'campaign' | 'adset' | 'ad' | 'start' | 'end' | 'currency' | MetricKey
export type TimeUnit = 'ms' | 's' | 'min' | 'h'

export type ImportSettings = {
  /** The account that the numbers belong to. Empty while nobody chose one. */
  accountId: string
  /**
   * 'days': one row per day for the whole account. 'posts': one row per post with everything it collected until now. 'ads': one row per
   * day for a campaign, an ad set or an ad. Those belong to a campaign of ours and to no account.
   */
  kind: 'days' | 'posts' | 'ads'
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
  /** For ads: where they ran. Empty while nobody knows. */
  network: AdNetwork | ''
  /** For ads: the campaign on whose page somebody chose the file. It is the answer when the file asks about one thing only. */
  campaignId: string
  /** For ads: what a person chose for the campaigns of the file, by the key of ImportPreview.ads. Empty leaves its rows out. */
  chosen: Record<string, string>
}

/** Rows of a file about ads that belong together: one campaign of the ad account, as far as it is about one campaign of ours. */
export type AdGroup = { key: string; name: string; rows: number; campaignId: string; by: 'code' | 'name' | 'person' | '' }
export type AdCampaign = { id: string; code: string; name: string; archived: boolean }

export type ImportPreview = {
  file: { name: string; sheets: string[]; rows: number }
  settings: ImportSettings
  /** Things the file did not tell, so a person should look at them. */
  unsure: ('account' | 'order' | 'columns' | 'network' | 'span')[]
  columns: { index: number; name: string; samples: string[]; role: Role }[]
  /** The first rows. For ads, they are added up already: one row for each campaign and day, the newest first. */
  rows: { line: number; label: string; day: Day | null; postId: string | null; values: Values; problem: string }[]
  counts: { rows: number; ready: number; values: number; left: number; replaced: number; same: number; twice: number }
  /** The files and typed sets whose numbers would go, the newest first: a new number takes the place of the old one and is not added to it. */
  older: { name: string; typed: boolean; day: Day | null; by?: Stamp }[]
  problems: { text: string; vars?: Record<string, string | number>; n: number }[]
  span: { from: Day; to: Day } | null
  /** Only for ads: what stands in the file, our campaigns to choose from, and how many rows hold the sum of others. Those are left out. */
  ads?: { groups: AdGroup[]; campaigns: AdCampaign[]; totals: number }
}
export type ImportResult = { run: number; values: number; replaced: number; rows: number; span: { from: Day; to: Day } | null }
