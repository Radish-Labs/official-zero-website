import type { MetricKey } from './metrics.ts'

/**
 * Results of ads, as the network that sold them tells them. They belong to a campaign of ours and a day, and stay what a network says
 * about itself: never a paid order, and never a number of the account.
 */
export type AdNetwork = 'meta' | 'tiktok' | 'google' | 'shopee'
export const AD_NETWORKS: AdNetwork[] = ['meta', 'tiktok', 'google', 'shopee']
export const isAdNetwork = (value: unknown): value is AdNetwork => AD_NETWORKS.includes(value as AdNetwork)

/** Their names, and how to get a file with one row for each day out of them. */
export const ADS: Record<AdNetwork, { name: string; hint: string }> = {
  meta: { name: 'Meta Ads', hint: 'Meta Ads Manager: Breakdown, By time, Day. Then Export table data.' },
  tiktok: { name: 'TikTok Ads', hint: 'TikTok Ads Manager: a custom report with Campaign name and By Day, then Export.' },
  google: { name: 'Google Ads', hint: 'Google Ads: Campaigns, Segment, Time, Day. Then Download.' },
  shopee: { name: 'Shopee Ads', hint: 'Shopee Seller Centre: Shopee Ads, one single day, then Export. One file for each day.' },
}

/** What is taken over. The people that ads reached cannot be added up, and what ads cost comes from Executive. */
export const AD_KEYS: MetricKey[] = ['impressions', 'clicks', 'est_orders', 'est_sales']
/** Stored as 'impressions:meta', because a campaign can run on two networks on one day and both count. */
export const adMetric = (key: MetricKey, network: AdNetwork) => `${key}:${network}`
