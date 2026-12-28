import type { App } from '../../core/app.ts'
import type { Row } from '../../core/db.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { withFields } from '../../../shared/links.ts'

type Host = Pick<App, 'config'> & Partial<Pick<App, 'db'>>

/** Where a landing page or article lives on the website of its brand. */
export const pageAddress = (app: Pick<App, 'config'>, brand: BrandId, page: { kind: string; slug: string }) =>
  `${app.config.sites[brand]}${page.kind === 'article' ? BRANDS[brand].articlePath : BRANDS[brand].landingPath}${page.slug}/`

/** Where people end up, without tracking. A page can get another address later, so its row has the last word. */
export function destinationOf(app: Host, link: Row): string {
  if (link.dest_kind !== 'page' || !link.page_id) return link.dest_url
  const page = link.page_slug !== undefined ? { kind: link.page_kind, slug: link.page_slug } : app.db?.get('SELECT kind, slug FROM pages WHERE id=?', link.page_id)
  return page?.slug ? pageAddress(app, link.brand_id, page as { kind: string; slug: string }) : link.dest_url
}

/**
 * The address people copy. Links to our own websites carry the usual utm_… fields for other tools, and `mk`, the code of this one
 * placement, which is what an order is matched with. Links to a marketplace or WhatsApp go through /go/<code> on the brand's own
 * website, because those places drop our fields: there we can count the click, but never the sale.
 */
export function trackingUrl(app: Host, link: Row): string {
  if (link.dest_kind === 'marketplace' || link.dest_kind === 'whatsapp') return shortUrl(app, link)
  return withFields(destinationOf(app, link), {
    utm_source: link.utm_source,
    utm_medium: link.utm_medium,
    utm_campaign: link.utm_campaign,
    utm_content: link.utm_content,
    utm_term: link.utm_term,
    mk: link.code,
  })
}

/** Short enough to read out loud or print. It leads to the same place with the same tracking. */
export const shortUrl = (app: Pick<App, 'config'>, link: Row) => `${app.config.sites[link.brand_id as BrandId]}/go/${link.code}`
