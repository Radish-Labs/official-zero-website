import type { App } from '../../core/app.ts'
import type { Row } from '../../core/db.ts'
import type { BrandId } from '../../../shared/brands.ts'

/**
 * The address people copy. Links to our own websites carry the usual utm_… fields for other tools, and `mk`, the code of this one
 * placement, which is what an order is matched with. Links to a marketplace or WhatsApp go through /go/<code> on the brand's own
 * website, because those places drop our fields: there we can count the click, but never the sale.
 */
export function trackingUrl(app: Pick<App, 'config'>, link: Row): string {
  const site = app.config.sites[link.brand_id as BrandId]
  if (link.dest_kind === 'marketplace' || link.dest_kind === 'whatsapp') return `${site}/go/${link.code}`
  const url = new URL(link.dest_url)
  for (const [name, value] of [
    ['utm_source', link.utm_source],
    ['utm_medium', link.utm_medium],
    ['utm_campaign', link.utm_campaign],
    ['utm_content', link.utm_content],
    ['utm_term', link.utm_term],
    ['mk', link.code],
  ]) {
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
  }
  return url.href
}

/** Short enough to read out loud or print. It leads to the same place with the same tracking. */
export const shortUrl = (app: Pick<App, 'config'>, link: Row) => `${app.config.sites[link.brand_id as BrandId]}/go/${link.code}`
