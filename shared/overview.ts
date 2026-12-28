import type { Cell, Note, Period } from './analytics.ts'
import type { BrandId } from './brands.ts'
import type { MetricKey, Values } from './metrics.ts'
import type { PostCard } from './posts.ts'
import type { Advice } from './profit.ts'
import type { Day } from './time.ts'
import type { Attention, Stamp } from './types.ts'

/** The numbers of a brand with their change, the same as in Analytics. Reach is not in here, because nobody may add up people. */
export type Numbers = Partial<Record<MetricKey, Cell>>
/** Is something missing in the money, and what? `until`: nothing is known after this day, so no campaign can be judged. */
export type MoneyState = { complete: boolean; until: Day | null; notes: Note[] }
/** Sales and costs of one day. A day that was never read has no values. */
export type MoneyDay = { day: Day; values: Values }

/** A campaign with the sentence of the Profit page. Without the profit permission the sentence is about the goal of the campaign. */
export type CampaignResult = { id: string; code: string; name: string; values: Values; advice: Advice }
/** `typed` is who typed the value, when no network reported it. */
export type PostResult = { post: PostCard; value: number; typed?: Stamp; times: number; usual: number; sample: number }
export type DayPlan = { day: Day; posts: PostCard[]; lives: { id: string; title: string; at: number }[] }

export type Overview = {
  now: number
  from: Day
  to: Day
  /** What the change compares with. */
  before: Period
  numbers: Numbers
  money: MoneyState
  days: MoneyDay[]
  todo: Attention[]
  review: { count: number; first: string | null }
  week: DayPlan[]
  worked: { posts: PostResult[]; campaigns: CampaignResult[] }
  /** Every campaign that lost money, the worst first. */
  lost: CampaignResult[]
  fresh: { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }
}

export type Together = {
  now: number
  from: Day
  to: Day
  before: Period
  brands: {
    id: BrandId
    name: string
    profit: boolean
    numbers: Numbers
    money: MoneyState
    days: MoneyDay[]
    review: { count: number; first: string | null }
    red: number
    todo: Attention[]
    planned: number
    nextPost: PostCard | null
  }[]
  /** All of them at once. An order with products of two brands counts once here, so this is not always the sum of the brands. */
  all: Values
  /** What belongs to no brand and is part of `all`. null: there is nothing, or this person does not see every brand. */
  nobody: Values | null
}
