import type { Stamp } from './types.ts'
import type { Values } from './metrics.ts'

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'ended'
export const GOALS = ['sales', 'launch', 'traffic', 'awareness', 'retention'] as const
export type Goal = (typeof GOALS)[number]
export const PLACEMENTS = ['bio', 'post', 'story', 'live', 'ad', 'creator', 'whatsapp', 'email', 'print', 'other'] as const
export type Placement = (typeof PLACEMENTS)[number]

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
}
export type TrackLink = {
  id: string
  campaignId: string
  code: string
  label: string
  placement: Placement
  platform: string
  accountId: string | null
  assetId: string | null
  kind: 'page' | 'url' | 'marketplace' | 'whatsapp'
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
}
