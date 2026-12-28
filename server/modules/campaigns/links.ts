import type { App } from '../../core/app.ts'
import type { Row } from '../../core/db.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { withFields } from '../../../shared/links.ts'

type Host = Pick<App, 'config'> & Partial<Pick<App, 'db'>>

/** The topic of page `p`, as visitors see it or, before it is online, as it is written. For the SELECT list of a query. */
export const TOPIC = `(SELECT CASE WHEN json_valid(v.content) THEN json_extract(v.content, '$.topic') END
  FROM page_revisions v WHERE v.page_id=p.id AND v.revision=coalesce(p.live_revision, p.revision))`

/** Where a landing page or article lives on the website of its brand. zerofoods.id has the topic of an article in its address. */
export function pageAddress(app: Pick<App, 'config'>, brand: BrandId, page: { kind: string; slug: string; topic?: string | null }): string {
  const { landingPath, articlePath } = BRANDS[brand]
  const folder = page.kind !== 'article' ? landingPath : page.topic && brand !== 'jenang-gemi' ? `${articlePath}${page.topic}/` : articlePath
  return `${app.config.sites[brand]}${folder}${page.slug}/`
}

/** Where people end up, without tracking. A page can get another address later, so its row has the last word. */
export function destinationOf(app: Host, link: Row): string {
  if (link.dest_kind !== 'page' || !link.page_id) return link.dest_url
  // A page never has the address of the home page. Whoever passes that one means it: the page is offline, so visitors go home instead.
  if (link.dest_url === `${app.config.sites[link.brand_id as BrandId]}/`) return link.dest_url
  const page = link.page_slug !== undefined ? { kind: link.page_kind, slug: link.page_slug, topic: link.page_topic } : app.db?.get(`SELECT p.kind, p.slug, ${TOPIC} AS topic FROM pages p WHERE p.id=?`, link.page_id)
  return page?.slug ? pageAddress(app, link.brand_id, page as { kind: string; slug: string; topic: string | null }) : link.dest_url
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
