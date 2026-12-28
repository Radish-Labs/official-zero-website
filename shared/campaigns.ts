import type { Stamp } from './types.ts'
import type { AdNetwork } from './ads.ts'
import type { MetricKey, Values } from './metrics.ts'
import type { Advice } from './profit.ts'
import type { Day } from './time.ts'

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'ended'
/** A campaign can run for years, so its pages show up to three of them. Other pages stop earlier. */
export const LONGEST = 1100
export const GOALS = ['sales', 'launch', 'traffic', 'awareness', 'retention'] as const
export type Goal = (typeof GOALS)[number]
export const PLACEMENTS = ['bio', 'post', 'story', 'live', 'ad', 'creator', 'whatsapp', 'email', 'print', 'other'] as const
export type Placement = (typeof PLACEMENTS)[number]
/** These belong to one of the brand's accounts. The others are shared somewhere else. */
export const ACCOUNT_PLACEMENTS: Placement[] = ['bio', 'post', 'story', 'live', 'ad']
export const OTHER_PLACEMENTS: Placement[] = ['creator', 'whatsapp', 'email', 'print', 'other']

/** A reason why a number is missing or incomplete. The text is a sentence that is also the translation key. */
export type Note = { text: string; vars?: Record<string, string | number> }

export type CampaignCard = {
  id: string
  code: string
  name: string
  goal: Goal
  status: CampaignStatus
  startsOn: string | null
  endsOn: string | null
  budget: number | null
  targetRoas: number | null
  links: number
  posts: number
  updatedAt: number
  version: number
  archived: boolean
  /** Ad spend and other costs since the campaign began, whatever period is chosen. null: nothing is assigned yet. */
  spent: number | null
  /** Results in the chosen period. A number that nobody reported is null, never zero. */
  values?: Values
  /** False when Executive says that a part is missing. */
  complete?: boolean
  notes?: Note[]
  /** What to do with it, by its results in the chosen period: the same sentence as on the overview and in Profit. null: nothing can be said. */
  advice?: Advice | null
}

export type LinkKind = 'page' | 'url' | 'marketplace' | 'whatsapp'
export type TrackLink = {
  id: string
  campaignId: string
  code: string
  label: string
  placement: Placement
  platform: string
  accountId: string | null
  assetId: string | null
  kind: LinkKind
  destUrl: string
  pageId: string | null
  utm: { source: string; medium: string; campaign: string; content: string; term: string }
  /** The full address to copy, and the short /go/ address for print and voice. */
  url: string
  shortUrl: string
  budget: number | null
  active: boolean
  by: Stamp
  createdAt: number
  version: number
  /** Visits, carts, checkouts, handoffs, orders, net_sales in the chosen period. */
  values?: Values
  handle: string
  creative: { id: string; title: string; kind: 'image' | 'video' | 'document'; thumb: boolean } | null
  page: { id: string; title: string; kind: 'landing' | 'article'; online: boolean } | null
  /** Somebody came or ordered through it. From then on an approver decides where it leads. */
  opened: boolean
  /** A page, post or live with it is out, approved or waits for approval. Then an approver also decides whether it works. */
  approved: boolean
  /** Opened, or some page, post or live has it. Then it can be switched off, but not deleted. */
  used: boolean
  /** Only after a change of where it leads: how many approved posts and pages use it. */
  uses?: number
}

/** A page of this brand that a link can lead to. */
export type CampaignPage = { id: string; kind: 'landing' | 'article'; title: string; slug: string; url: string; online: boolean; links: number }

/** What campaigns and links do as time passes. Nothing changes by itself: a person starts and ends a campaign. */
export type Phase = 'draft' | 'planned' | 'running' | 'over' | 'paused' | 'ended'
export function phaseOf(c: Pick<CampaignCard, 'status' | 'startsOn' | 'endsOn'>, today: Day): Phase {
  if (c.status !== 'active') return c.status
  if (c.startsOn && c.startsOn > today) return 'planned'
  if (c.endsOn && c.endsOn < today) return 'over'
  return 'running'
}

export type CampaignFull = CampaignCard & {
  brief: string
  pageId: string | null
  landingUrl: string
  /** Where new links of this campaign lead, unless somebody chooses another place. */
  landing: { kind: LinkKind; url: string; title: string; online: boolean } | null
  createdBy: Stamp
  createdAt: number
}
/** A cost that somebody assigned to this campaign in Executive. */
export type CampaignCost = { id: string; day: string; kind: string; channel: string; label: string; amount: number; counted: boolean; pending: boolean; why: string }
export type CampaignEvent = { id: number; at: number; by: Stamp; action: string; name: string; note: string; detail: Record<string, unknown> | null }
export type CampaignPageData = {
  campaign: CampaignFull
  links: TrackLink[]
  /** The posts closest to now, and how many there are in all. */
  posts: import('./posts.ts').PostCard[]
  postCount: number
  pages: CampaignPage[]
  values: Values
  complete: boolean
  notes: Note[]
  advice: Advice | null
  /** Products of other brands that people bought after a click on this campaign. They are not among its sales. */
  others: { sold: number; orders: number } | null
  /** From a visit to a paid order, counted over the days for which both are known. null: there is no such day. */
  way: { days: { from: Day; to: Day } | null; values: Values }
  /**
   * What the networks and ad accounts say themselves. Never added to confirmed sales. `typed` has the numbers that somebody typed, at
   * least in part, and `typedAds` the ones of ads among them. `networks` and `days` say where and when the ads ran that we know of.
   */
  estimates: { ads: Values; posts: Values; typed: MetricKey[]; typedAds: MetricKey[]; networks: AdNetwork[]; days: { from: Day; to: Day } | null; sources: string[]; readAt: number | null }
  costs: {
    items: CampaignCost[]
    /** Bills in Executive that nobody paid yet, and charges that wait for approval. They are among the items, but not in the results. */
    pending: number
    /** Costs of this brand in the period of the page that belong to no campaign yet: the amount of the profit page. null: not known. */
    unassigned: number | null
    gaps: { month: string; source: string; note: string }[]
  }
  activity: CampaignEvent[]
  span: { from: Day; to: Day }
  fresh: { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }
}
