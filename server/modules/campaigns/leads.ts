import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { leadsOf, siteOf } from '../../../shared/pages.ts'
import { DAY } from '../../../shared/time.ts'
import { docAt, docOf, pageAt } from '../pages/content.ts'
import { linkOf } from './facade.ts'

type Reader = Pick<Ctx, 'app' | 'db' | 'brand' | 'now'>

/** One of our links or pages that something leads to. `dead` says why people find nothing there. */
export type Place = { link: string | null; page: string | null; name: string; dead: '' | 'off' | 'offline' | 'gone' }
/** A post or page that somebody approved, or that is online already, and a place that it sends people to. */
export type Lead = Place & { kind: 'post' | 'page'; brand: BrandId; id: string; title: string; online: boolean; at: number | null }

/** Of the other brand on the same website people here know what visitors saw: no draft, and no title that somebody is working on. */
function placeOfPage(ctx: Reader, page: Row): Place | null {
  const mine = page.brand_id === ctx.brand
  if (!mine && page.first_live_at === null) return null
  const dead = page.archived_at ? 'gone' : page.live_revision === null ? 'offline' : ''
  return { link: null, page: page.id, name: mine ? page.title : dead ? page.slug : docAt(ctx.db, page.id, page.live_revision).title, dead }
}
function placeOfLink(ctx: Reader, id: string): Place | null {
  const link = ctx.db.get('SELECT * FROM links WHERE id=? AND brand_id=?', id, ctx.brand)
  if (!link) return null
  const page = link.dest_kind === 'page' ? ctx.db.get('SELECT * FROM pages WHERE id=?', link.page_id) : undefined
  if (link.status !== 'active' || !page) return { link: id, page: page?.id ?? null, name: link.label, dead: link.status === 'active' ? '' : 'off' }
  const place = placeOfPage(ctx, page)
  return place && { ...place, link: id }
}
/** Our link or page behind an address or a path of the website. null for every other place. */
function placeAt(ctx: Reader, address: string): Place | null {
  const home = new URL(ctx.app.config.sites[ctx.brand])
  const url = URL.canParse(address, home) ? new URL(address, home) : null
  if (!url || (url.host !== home.host && !BRANDS[ctx.brand].hosts.includes(url.hostname))) return null
  const link = linkOf(ctx, url.href)
  if (link) return placeOfLink(ctx, link)
  const page = pageAt(ctx.db, ctx.brand, url.pathname)
  return page ? placeOfPage(ctx, page) : null
}

const each = (places: (Place | null)[]) => [...new Map(places.filter((one) => one !== null).map((one) => [one.link ?? one.page, one])).values()]
/** Every place of ours that a text sends people to. */
export const placesIn = (ctx: Reader, text: string): Place[] => each((text.match(/https:\/\/[^\s<>"“”]+/g) ?? []).map((address) => placeAt(ctx, address.replace(/[.,;:!?)\]]+$/, ''))))

const STANDS = "deleted_at IS NULL AND (status='approved' OR (status='hold' AND hold_from='approved'))"
/** What visitors see, and what somebody approved to come next. From the other brand on the same website only what is public. */
const PAGES = `SELECT p.id, p.title, p.brand_id, p.live_revision IS NOT NULL AS online, v.content FROM pages p
  JOIN page_revisions v ON v.page_id=p.id AND (v.revision=p.live_revision OR (v.revision=p.approved_revision AND p.brand_id=?))
  WHERE p.site=? AND p.archived_at IS NULL`

/** Where approved posts that are still to come and approved or online pages send people. After two weeks nobody waits for a post any more. */
export function leads(ctx: Reader): Lead[] {
  const out = new Map<string, Lead>()
  const add = (from: Omit<Lead, keyof Place>, places: Place[]) => places.forEach((place) => out.set([from.id, place.link, place.page].join(), { ...from, ...place }))
  for (const post of ctx.db.all(`SELECT id, title, scheduled_at, link || ' ' || caption || ' ' || first_comment AS text FROM posts WHERE brand_id=? AND ${STANDS} AND delivery<>'live' AND (scheduled_at IS NULL OR scheduled_at > ?)`, ctx.brand, ctx.now - 14 * DAY))
    add({ kind: 'post', brand: ctx.brand, id: post.id, title: post.title, online: false, at: post.scheduled_at }, placesIn(ctx, post.text))
  for (const page of ctx.db.all(PAGES, ctx.brand, siteOf(ctx.brand))) {
    const reader = { ...ctx, brand: page.brand_id }
    const places = leadsOf(docOf(page), page.brand_id).map((to) => {
      if (to.path !== undefined) return placeAt(reader, to.path)
      if (to.link) return placeOfLink(reader, to.link)
      const target = to.page ? ctx.db.get('SELECT * FROM pages WHERE id=?', to.page) : undefined
      return target ? placeOfPage(reader, target) : null
    })
    add({ kind: 'page', brand: page.brand_id, id: page.id, title: page.brand_id === ctx.brand ? page.title : docOf(page).title, online: !!page.online, at: null }, each(places))
  }
  return [...out.values()]
}

/** How many approved posts and approved or online pages use this link. Posts that are online count too: people still follow them. */
export function approvedUses(ctx: Reader, link: Row): number {
  const posts = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM posts WHERE brand_id=? AND ${STANDS} AND (link_id=? OR instr(link || ' ' || caption || ' ' || first_comment, ?))`, ctx.brand, link.id, link.code)!.n
  const pages = ctx.db.all(`${PAGES} AND (instr(v.content, ?) OR instr(v.content, ?))`, ctx.brand, siteOf(ctx.brand), link.id, '/go/' + link.code)
  return posts + new Set(pages.map((page) => page.id)).size
}
