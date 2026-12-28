import type { App } from '../../core/app.ts'
import type { Row } from '../../core/db.ts'
import { Reply, fileReply } from '../../core/http.ts'
import { sha256 } from '../../core/ids.ts'
import type { BrandId } from '../../../shared/brands.ts'
import { SITE_BRANDS, assetsOf, coverOf, isSite, minutesOf, productsOf, type PageDoc, type PageKind, type SiteId } from '../../../shared/pages.ts'
import { addressOf, docOf, feedPicture, htmlFor, marks } from '../pages/content.ts'
import { previewUntil } from '../pages/service.ts'
import { assetFile } from '../media/service.ts'
import { trackingUrl } from '../campaigns/links.ts'

/**
 * What the two websites read (docs/CONTRACTS.md, section 2). Everything here is public, so nothing leaves this file that is not
 * published: only the revision that a person put online, and only the pictures that this revision uses.
 */
const JSON_TYPE = { 'Content-Type': 'application/json; charset=utf-8' }
const say = (body: unknown, status: number, cache: string, headers: Record<string, string> = {}) => new Reply(JSON.stringify(body), { ...JSON_TYPE, 'Cache-Control': cache, ...headers }, status)
const nothing = () => say({ ok: false }, 404, 'no-store')
const gone = () => say({ ok: false, gone: true }, 410, 'no-store')

/** Answers “not changed” when the website already has this version. */
function cached(request: { headers: Record<string, unknown> }, body: unknown) {
  const tag = `"${sha256(JSON.stringify(body)).slice(0, 32)}"`
  const headers = { ETag: tag }
  if (String(request.headers['if-none-match'] ?? '').split(/,\s*/).some((t) => t.replace(/^W\//, '') === tag)) return new Reply(null, { ...headers, 'Cache-Control': 'public, max-age=60' }, 304)
  return say(body, 200, 'public, max-age=60', headers)
}

const LIVE = `
SELECT p.*, r.content FROM pages p JOIN page_revisions r ON r.page_id = p.id AND r.revision = p.live_revision
WHERE p.site = ? AND p.live_revision IS NOT NULL AND p.archived_at IS NULL`

const kindOf = (value: string | null): PageKind | null => (value === 'landing' || value === 'article' ? value : null)
const imageOf = (app: App, site: SiteId, brand: BrandId, doc: PageDoc, token = '') => {
  const id = coverOf(doc)
  const asset = id && app.db.get("SELECT id, ext FROM assets WHERE id=? AND brand_id=? AND kind='image'", id, brand)
  return asset ? feedPicture(app, site, { id: asset.id, ext: asset.ext }, token) : ''
}

function pageOf(app: App, row: Row, revision: number, token = '') {
  const doc = docOf(row)
  const brand = row.brand_id as BrandId
  const kind = row.kind as PageKind
  const site = row.site as SiteId
  return {
    kind,
    slug: row.slug,
    brand,
    lang: doc.lang,
    title: doc.title,
    summary: doc.summary,
    seo: { title: doc.seo.title, description: doc.seo.description || doc.summary, image: imageOf(app, site, brand, doc, token), index: !token && doc.seo.index },
    html: htmlFor({ app, db: app.db, brand }, kind, doc, token),
    products: productsOf(doc),
    topic: doc.topic,
    author: doc.author,
    minutes: kind === 'article' ? minutesOf(doc) : 0,
    revision,
    published_at: row.first_live_at ?? row.updated_at,
    updated_at: row.live_at ?? row.updated_at,
  }
}

export function feedRoutes(app: App) {
  const r = app.router
  const { db } = app

  r.get('/api/site/:site/page', 'public', ({ params, query, req }) => {
    const kind = kindOf(query.get('kind'))
    const slug = query.get('slug') ?? ''
    if (!isSite(params.site) || !kind || !/^[a-z0-9-]{1,120}$/.test(slug)) return nothing()
    const row = db.get(`${LIVE} AND p.kind=? AND p.slug=?`, params.site, kind, slug)
    if (row) return cached(req, { ok: true, page: pageOf(app, row, row.live_revision) })
    // It was online once. The website must drop its copy at once instead of keeping it for a week.
    return db.get('SELECT 1 FROM pages WHERE site=? AND kind=? AND slug=? AND first_live_at IS NOT NULL', params.site, kind, slug) ? gone() : nothing()
  })

  r.get('/api/site/:site/pages', 'public', ({ params, query, req }) => {
    const kind = kindOf(query.get('kind'))
    if (!isSite(params.site) || !kind) return nothing()
    const site = params.site
    const rows = db.all(`${LIVE} AND p.kind=? ORDER BY p.first_live_at DESC, p.id LIMIT 1000`, site, kind)
    return cached(req, {
      ok: true,
      pages: rows.map((row) => {
        const doc = docOf(row)
        return {
          kind,
          slug: row.slug,
          brand: row.brand_id,
          lang: doc.lang,
          title: doc.title,
          summary: doc.summary,
          image: imageOf(app, site, row.brand_id as BrandId, doc),
          topic: doc.topic,
          author: doc.author,
          minutes: kind === 'article' ? minutesOf(doc) : 0,
          index: doc.seo.index,
          published_at: row.first_live_at,
          updated_at: row.live_at,
        }
      }),
    })
  })

  r.get('/api/site/:site/preview', 'public', ({ params, query }) => {
    const row = isSite(params.site) ? previewRow(app, params.site, query.get('token') ?? '') : null
    return row ? say({ ok: true, page: pageOf(app, row, row.revision, row.preview) }, 200, 'private, no-store') : nothing()
  })

  r.get('/api/site/:site/link/:code', 'public', ({ params }) => {
    if (!isSite(params.site) || !/^[0-9a-z]{4,12}$/.test(params.code)) return nothing()
    const brands = SITE_BRANDS[params.site]
    const link = db.get(`SELECT * FROM links WHERE code=? AND status='active' AND brand_id IN (${marks(brands)})`, params.code, ...brands)
    const url = link && targetOf(app, link)
    if (!link || !url) return nothing()
    return say({ ok: true, code: link.code, brand: link.brand_id, kind: link.dest_kind, url }, 200, 'public, max-age=300')
  })

  r.get('/api/site/:site/media/:file', 'public', ({ params, query }) => {
    const [id, ext] = params.file.split('.')
    if (!isSite(params.site) || !/^as_[0-9a-z]{16}$/.test(id)) return nothing()
    const token = query.get('token')
    const page = token ? previewRow(app, params.site, token) : null
    const shown = token ? !!page && assetsOf(docOf(page)).includes(id) : db.all(`${LIVE} AND instr(r.content, ?) > 0`, params.site, id).some((row) => assetsOf(docOf(row)).includes(id))
    const asset = shown && db.get("SELECT * FROM assets WHERE id=? AND ext=? AND kind='image'", id, ext ?? '')
    if (!asset) return nothing()
    return fileReply(assetFile(app, asset as any), {
      'Content-Type': asset.mime,
      'Cache-Control': token ? 'private, no-store' : 'public, max-age=86400',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Robots-Tag': token ? 'noindex, nofollow' : 'all',
    })
  })
}

/** The version that somebody is working on, for whoever has the secret address. It works for two weeks or until it is renewed. */
function previewRow(app: App, site: SiteId, token: string): Row | null {
  if (!/^[0-9a-z]{20,60}\.[0-9a-z]{4,12}$/.test(token) || previewUntil(token) < app.now()) return null
  return app.db.get('SELECT p.*, r.content FROM pages p JOIN page_revisions r ON r.page_id=p.id AND r.revision=p.revision WHERE p.preview=? AND p.site=? AND p.archived_at IS NULL', token, site) ?? null
}

/** Where a short link leads right now, or null when that is nowhere safe. */
function targetOf(app: App, link: Row): string | null {
  const brand = link.brand_id as BrandId
  // These two places drop our fields. Their plain address is all that we may send people to.
  if (link.dest_kind === 'marketplace' || link.dest_kind === 'whatsapp') return safe(link.dest_url)
  let dest: string = link.dest_url
  if (link.page_id) {
    const page = app.db.get('SELECT p.kind, p.slug, p.live_revision, r.content FROM pages p JOIN page_revisions r ON r.page_id=p.id AND r.revision=coalesce(p.live_revision, p.revision) WHERE p.id=?', link.page_id)
    // A page that is not online would be a dead end. The front page keeps the visitor, and the code keeps the campaign.
    dest = page?.live_revision != null ? addressOf(app, brand, { kind: page.kind as PageKind, slug: page.slug, topic: docOf(page).topic }) : app.config.sites[brand] + '/'
  }
  return safe(dest) && safe(trackingUrl(app, { ...link, dest_url: dest }))
}
function safe(address: string): string | null {
  try {
    const url = new URL(address)
    if (url.username || url.password) return null
    // http only for a website on the same computer, which the tests and the demo use.
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)) ? url.href : null
  } catch {
    return null
  }
}
