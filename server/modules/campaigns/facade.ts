import type { App } from '../../core/app.ts'
import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import { missing } from '../../core/errors.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { isLinkCode, ownAddress, shopAddress, readWhatsApp, whatsAppAddress, withFields } from '../../../shared/links.ts'
import { TOPIC, trackingUrl } from './links.ts'

/**
 * A campaign of this brand by its id or its code, or a refusal that does not tell whether it exists elsewhere. Everything that takes a
 * campaign asks here, so that a wrong one is refused everywhere in the same words, and never answered like a campaign without sales.
 */
export function campaignRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  const row = ctx.db.get('SELECT * FROM campaigns WHERE brand_id=? AND (id=? OR code=?)', ctx.brand, id, id.toUpperCase())
  if (!row) throw missing('This campaign')
  return row
}

/**
 * What /go/<code> on a website leads to, for the public feed. `site` is the website that asks. null means that there is no such link
 * on this website, so the visitor goes to its home page. The address is checked once more on its way out, so that even a damaged row
 * can never send a visitor to a place that is not ours, a marketplace or WhatsApp.
 */
export function publicLink(app: Pick<App, 'config' | 'db'>, site: string, code: string): { code: string; brand: BrandId; kind: string; url: string } | null {
  if (!isLinkCode(code)) return null
  const link = app.db.get<Row>(
    `SELECT l.*, p.slug AS page_slug, p.kind AS page_kind, ${TOPIC} AS page_topic, p.live_revision AS page_live, p.archived_at AS page_archived
     FROM links l LEFT JOIN pages p ON p.id = l.page_id WHERE l.code=? AND l.status='active'`,
    code,
  )
  if (!link || (site === 'jenang-gemi') !== (link.brand_id === 'jenang-gemi')) return null
  const brand = link.brand_id as BrandId
  const url = addressOut(app, link, brand)
  return url ? { code, brand, kind: link.dest_kind, url } : null
}

/** The tracking link of this brand that an address belongs to, or null when it is any other address. Nobody has to say it twice. */
export function linkOf(ctx: Pick<Ctx, 'app' | 'db' | 'brand'>, address: string): string | null {
  const home = ctx.app.config.sites[ctx.brand]
  if (!address.startsWith('https://') || !URL.canParse(address) || new URL(address).host !== new URL(home).host) return null
  const url = new URL(address)
  const code = url.searchParams.get('mk') ?? /^\/go\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  return isLinkCode(code) ? (ctx.db.get<{ id: string }>('SELECT id FROM links WHERE code=? AND brand_id=?', code, ctx.brand)?.id ?? null) : null
}

function addressOut(app: Pick<App, 'config' | 'db'>, link: Row, brand: BrandId): string | null {
  const home = app.config.sites[brand]
  if (link.dest_kind === 'whatsapp') {
    const wa = readWhatsApp(link.dest_url)
    const checked = wa && whatsAppAddress(wa.phone, wa.message)
    return checked?.ok ? checked.url : null
  }
  if (link.dest_kind === 'marketplace') {
    const checked = shopAddress(link.dest_url)
    return checked.ok ? checked.url : null
  }
  // A page that is offline would show an error, so its visitors land on the home page. The link still gets the credit.
  const offline = link.dest_kind === 'page' && (!link.page_live || link.page_archived)
  const full = trackingUrl(app, link)
  const checked = ownAddress(full, home, BRANDS[brand].hosts)
  if (!checked.ok) return null
  return offline ? withFields(home + '/', Object.fromEntries(new URL(full).searchParams)) : full
}
