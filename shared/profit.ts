import type { BrandId } from './brands.ts'
import type { Day } from './time.ts'
import type { Stamp } from './types.ts'
import { idrShort, num, times } from './money.ts'

/**
 * Words and shapes of the profit part, for the server and the page. Amounts are whole rupiah. null means that nobody knows, and
 * a field that is missing altogether means that this person may not see it.
 */
export type Span = { from: Day; to: Day }

/** Our own websites. Every other channel only reports totals per day, so its sales cannot be traced to a campaign. */
export const WEBSITE = 'website'
/** In the place of a campaign: everything that belongs to none. */
export const NO_CAMPAIGN = 'none'
export const CHANNELS: Record<string, string> = {
  website: 'Website',
  shopee: 'Shopee',
  tiktok: 'TikTok Shop',
  tokopedia: 'Tokopedia',
  whatsapp: 'WhatsApp',
  walk_in: 'Walk-in',
  partner: 'Partners',
}
export const SPEND_CHANNELS: Record<string, string> = { meta: 'Meta', tiktok: 'TikTok', google: 'Google', shopee: 'Shopee', youtube: 'YouTube', creator: 'Creators', other: 'Other' }

/** What was sold, what it cost and what is left. */
export type Result = {
  /** What we receive for the sold products, before refunds. */
  sold: number
  refunds: number
  /** sold − refunds */
  net_sales: number
  product_cost?: number | null
  packing?: number | null
  /** null: nothing is known, see unknown_fees. */
  variable_costs?: number | null
  /** Orders whose payment fee Executive does not know yet. It is not in variable_costs. */
  unknown_fees?: number
  /** net_sales − product cost − packing − other costs per order. Marketing is paid from this. */
  earned?: number | null
  ad_spend: number
  campaign_costs: number
  /** earned − ad spend − other campaign costs */
  contribution?: number | null
  /** Paid website orders. A marketplace only reports a total, see all_orders. */
  orders: number
  /** With the orders of every other channel. null when one of them does not report orders. */
  all_orders: number | null
  units: number
  new_customers: number
  repeat_customers: number
  unknown_customers: number
  /** Orders that an affiliate also claims. */
  affiliate_orders: number
  /** Orders of customers that were only recognised by their name, or not at all, so new and repeat are an estimate. */
  guessed_customers: number
  roas: number | null
  cost_per_order: number | null
  cac: number | null
  /** Net sales per website order. */
  aov: number | null
  margin?: number | null
  /** The ROAS at which nothing is left and nothing is lost. */
  break_even_roas?: number | null
  /** How many orders like these pay for the marketing. */
  break_even_orders?: number | null
  /** Sold products for which Executive has no product cost. */
  no_cost?: { units: number; net: number }
}
/**
 * The same for one campaign, or for one day of it. Until somebody assigns a cost to a campaign in Executive nobody knows what it cost, so
 * here both costs can be null, and with them the rates that need them. In a sum over campaigns or over a brand they never are.
 */
export type CampaignSum = Omit<Result, 'ad_spend' | 'campaign_costs'> & { ad_spend: number | null; campaign_costs: number | null }
/** Both kinds of costs together. null: nobody assigned any. */
export const spentOf = ({ ad_spend, campaign_costs }: Partial<Pick<CampaignSum, 'ad_spend' | 'campaign_costs'>>): number | null =>
  ad_spend == null && campaign_costs == null ? null : (ad_spend ?? 0) + (campaign_costs ?? 0)

/** Something to know about the numbers. `level` missing: the result is not complete because of it. */
export type Remark = { key: string; level: 'missing' | 'note'; text: string; vars?: Record<string, string | number>; open?: 'products' | 'costs' | 'orders' | 'refunds' | 'connection' }

/** red: it loses money, or it is below its goal. mint: it does well. amber: nobody can say it yet, or it is close. */
export type Advice = { tone: 'red' | 'amber' | 'mint' | ''; text: string; vars: Record<string, string | number> }
/** Fewer orders than this say nothing about a campaign. */
export const FEW_ORDERS = 5
/** With less spend than this, no orders is not a verdict yet. */
export const LITTLE_SPEND = 250_000

/**
 * The amounts and ratios inside a sentence, written the way people read them. A month is written with numbers, because the server does
 * not know the language of the reader. A day stays 2026-12-25, which t() writes for the reader.
 */
export function wordVars(vars: Record<string, string | number> = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries(vars).map(([key, value]) => {
      if (typeof value === 'string') return [key, key === 'month' ? value.split('-').reverse().join('/') : value]
      return [key, key === 'roas' || key === 'need' ? times(value) : key === 'n' || key === 'units' ? num(value) : idrShort(value)]
    }),
  )
}

/** Executive writes its reasons in English, some of them with days and amounts inside. */
export const EXECUTIVE_SAYS = [
  'No wallet entries from {a} to {b}. The import of this month may not be complete.',
  '{a} was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs.',
  '{a} was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs. Other {b} ads booked in this month: {c}.',
  '{a} was paid for affiliates from the wallet and is not booked in Accounting yet, so it is not in the costs.',
  '{a} was paid for affiliates from the wallet and is not booked in Accounting yet, so it is not in the costs. Other {b} marketing booked in this month: {c}.',
  'What the payment provider keeps is not recorded for {a} online orders, so it is not in the costs of those orders.',
  'What the payment provider keeps is not recorded for 1 online order, so it is not in the costs of that order.',
  'Sales before {a} are totals that were typed in, without orders behind them. Before that day the sales per day do not add up to Profit and Loss.',
  'The sales per day are {a} lower than Profit and Loss for this month.',
  'The sales per day are {a} higher than Profit and Loss for this month.',
  'The sales in Profit and Loss were last updated on {a}.',
  'The sales were last updated on {a}, before the month was over.',
  'Executive has no complete sales summary for {a} yet. Open its dashboard once.',
  '{a} wallet: {b}',
]
const SHAPES = EXECUTIVE_SAYS.map((text) => ({ text, shape: new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w\}/g, '(.+?)')}$`) }))

/** Such a sentence with its days and amounts apart, so that it can be translated. */
export function executiveWords(text: string): { text: string; vars: Record<string, string> } {
  const line = text.replace(/\bRp (?=\d)/g, 'Rp')
  for (const { text: found, shape } of SHAPES) {
    const parts = shape.exec(line)
    if (parts) return { text: found, vars: Object.fromEntries(parts.slice(1).map((value, i) => ['abc'[i], value])) }
  }
  return { text: line, vars: {} }
}

export type CampaignResult = {
  id: string
  code: string
  name: string
  status: string
  result: CampaignSum
  compared: { now: CampaignSum; before: CampaignSum } | null
  /** Products of other brands that people bought after a click on this campaign. They belong to the other brand's result. */
  others: { sold: number; orders: number }
  /** Given to this campaign in Executive, but not paid yet. */
  committed: number
  advice: Advice | null
}
/**
 * Where the result of a brand comes from. The rows add up to it exactly: website orders that campaigns brought (with the costs of the
 * campaigns), other website orders, each marketplace and other channel, refunds without an order, and spend without a campaign.
 */
export type SourceResult = { key: 'campaigns' | 'website' | 'refunds' | 'spend' | (string & {}); result: Result }

export type CompanyMonth = {
  month: string
  complete: boolean
  why: string
  revenue: number | null
  product_cost: number | null
  packing: number | null
  gross_profit: number | null
  ads: number | null
  other_marketing: number | null
  payroll: number | null
  operations: number | null
  fees: number | null
  net_profit: number | null
}

export type Unassigned = {
  /** These three are in the result of the brand, but no campaign carries them and nobody has looked at them yet. */
  spend: { amount: number; count: number }
  /** How much of `spend` went for ads. The rest are other costs of campaigns. */
  ads: number
  orders: { count: number; sold: number }
  refunds: { count: number; amount: number }
  /** Sold through a campaign of another brand. It is in the result of this brand, and not in the campaign's. */
  others: { count: number; sold: number }
  /** In no brand's result: what several brands share or what Executive could not give to a brand. Every brand sees it. */
  nobody: { spend: { amount: number; count: number }; refunds: { count: number; amount: number }; products: { units: number; sold: number } }
}

export type FreshState = 'ok' | 'part' | 'failed' | 'never' | 'off'
export type Fresh = {
  state: FreshState
  /** Until this moment everything is known. The part that was read the longest ago decides, so one part that fails is never hidden. */
  at: number | null
  note: string
  running: boolean
  /** Sales and costs are known from this day … */
  from: Day | null
  /** … until this one. The days outside are unknown and in no number. null: some part was never read. */
  to: Day | null
  /** The parts that hold the others back, because they were not read for longer, or never. */
  late: string[]
}

/** Like with like: the days of this period that can be compared, and the same days of the period before. */
export type Compared = { span: Span; now: Result; beforeSpan: Span; before: Result }

export type ProfitPage = {
  span: Span
  /** The days of it for which sales and costs are known. Every number is about these days only. */
  known: Span | null
  /** May this person see costs, margins and contribution? */
  sees: boolean
  fresh: Fresh
  /** null when no day of the period is known. The remarks say why. */
  result: Result | null
  /** null when the period before is not completely known. */
  compared: Compared | null
  complete: boolean
  remarks: Remark[]
  campaigns: CampaignResult[]
  sources: SourceResult[]
  /** null, like the two amounts after it, when nobody read what it is made of: a zero would say that nothing is open. */
  unassigned: Unassigned | null
  /** Bills of this brand that nobody has paid yet, whatever the period. */
  committed: { amount: number; count: number } | null
  /** Not part of the result: money that only moved into an ad wallet. */
  deposits: { amount: number; count: number } | null
  /** Only for the owner. */
  company: CompanyMonth[] | null
  /** Where spend gets its campaign: a page of Executive. */
  executive: string | null
}

export type Credit = 'link' | 'campaign' | 'person' | 'none'
export type OrderRow = {
  id: string
  at: number
  day: Day
  website: string
  /** Net sales of this brand's products in the order. */
  sold: number
  product_cost?: number | null
  packing?: number | null
  variable_costs?: number | null
  /** sold − costs. Refunds are listed on their own day. */
  earned?: number | null
  lines: { name: string; sku: string; quantity: number; net: number; cost?: number | null; brand: BrandId | '' }[]
  /** The other brands in the same order, without details. */
  others: { brand: BrandId; net: number }[]
  campaign: { id: string; code: string; name: string; brand: BrandId } | null
  link: { id: string; label: string } | null
  credit: Credit
  /** Why it has no campaign: late, unknown or nothing. */
  reason: '' | 'late' | 'unknown'
  decision: { note: string; by: Stamp; at: number; campaign: boolean } | null
  customer: 'new' | 'repeat' | 'unknown'
  matchedBy: string
  affiliate: boolean
  returned: number
  refunds: { day: Day; amount: number }[]
}
export type CostRow = {
  id: string
  /** When it was paid. */
  day: Day
  /** The month in which Profit and Loss counts it. */
  month: string
  kind: 'ads' | 'campaign_cost' | 'deposit' | 'tax'
  channel: string
  label: string
  /** The whole charge, and the part that this brand carries. */
  amount: number
  mine: number
  counted: boolean
  why: string
  state: string
  source: string
  /** Which campaigns of this brand carry which part. */
  given: { campaignId: string | null; code: string; name: string; amount: number }[]
  /** What campaigns of other brands carry. */
  others: number
  /** No campaign carries this part. */
  left: number
  /** Somebody said in Executive that this part belongs to no campaign. */
  settled: boolean
  /** More was given away than the charge itself. */
  over: boolean
  shared: boolean
}
export type RefundRow = {
  id: string
  day: Day
  amount: number
  label: string
  /** '' when nobody entered it. */
  order: string
  /** The order came through one of our websites. Otherwise it is an order of a marketplace, of WhatsApp or from before the first day that was read. */
  website: boolean
  orderDay: Day | null
  /** false: Executive does not know the brand, so it is in no brand's result. */
  mine: boolean
  campaign: { id: string; name: string } | null
}
export type ProductRow = { key: string; name: string; sku: string; channel: string; units: number; net: number; cost?: number | null; missing: number; before_marketing?: number | null }
export type DayRow = { day: Day; result: CampaignSum }

export type ExecutiveState = Fresh & {
  /** Hidden from everybody: the tokens. This only says whether they are there. */
  linked: boolean
  sends: boolean
  host: string
  parts: { id: string; ok: boolean; at: number | null; count: number | null; note: string }[]
  gaps: { id: string; brand: string; source: string; month: string; note: string }[]
  campaigns: { all: number; shared: number }
  page: string | null
}
