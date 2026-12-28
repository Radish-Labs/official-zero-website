import { createHmac } from 'node:crypto'
import type { App } from '../../core/app.ts'
import type { Ctx } from '../../core/ctx.ts'
import type { Db, Row } from '../../core/db.ts'
import { Problem, check, fail } from '../../core/errors.ts'
import { digestOf, sameText } from '../../core/ids.ts'
import { DAY } from '../../../shared/time.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import {
  PageProblem,
  SITE_BRANDS,
  SITE_PLACES,
  assetsOf,
  materialOf,
  pageIssues,
  pagePath,
  readDoc,
  renderPage,
  siteOf,
  withNames,
  type PageDoc,
  type PageFacts,
  type PageInput,
  type PageKind,
  type PageMedia,
  type RenderEnv,
  type SiteId,
} from '../../../shared/pages.ts'
import { fill } from '../../../shared/text.ts'

type Reader = Pick<Ctx, 'app' | 'db' | 'brand'>
export const marks = (list: readonly unknown[]) => list.map(() => '?').join(', ')

/** The page of this brand, or a refusal that does not tell whether it exists elsewhere. */
export function pageRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  return ctx.db.get('SELECT * FROM pages WHERE id=? AND brand_id=? AND archived_at IS NULL', id, ctx.brand) ?? fail(404, 'This page is not here any more.', {}, 'missing')
}
export const revisionRow = (db: Db, id: string, revision: number): Row | undefined => db.get('SELECT * FROM page_revisions WHERE page_id=? AND revision=?', id, revision)
export const docOf = (row: Row): PageDoc => JSON.parse(row.content)
export const docAt = (db: Db, id: string, revision: number): PageDoc => docOf(revisionRow(db, id, revision) ?? fail(404, 'This version is not here any more.', {}, 'missing'))

/** What an approval is for. It covers everything that the public can see, the address and the search texts included. */
export const digestPage = (doc: PageDoc) => digestOf(materialOf(doc))

/** Lays what somebody sent over what is there, and makes sure that every picture belongs to this brand. */
export function mergeDoc(ctx: Reader, input: PageInput, before: PageDoc, kind: PageKind): PageDoc {
  let doc: PageDoc
  try {
    doc = readDoc(input, before, kind, ctx.brand)
  } catch (error) {
    if (error instanceof PageProblem) throw new Problem(400, error.message, withNames(error.vars, fill), 'invalid')
    throw error
  }
  const known = new Set(assetsOf(before))
  for (const id of assetsOf(doc)) {
    if (known.has(id)) continue
    const asset = ctx.db.get('SELECT kind FROM assets WHERE id=? AND brand_id=?', id, ctx.brand)
    check(asset, 'This file is not in the library of this brand.', 404, {}, 'missing')
    check(asset.kind === 'image', 'Choose a picture here, not a video or a document.')
  }
  return doc
}

export const addressOf = (app: Pick<App, 'config'>, brand: BrandId, page: { kind: PageKind; slug: string; topic: string }) => app.config.sites[brand] + pagePath(brand, page)

/* ---- What the checks and the renderer need to know ---- */

/** Which page belongs to a path of the website. */
function pageKey(brand: BrandId, address: string): { path: string; kind: PageKind | null; slug: string } {
  const path = address.split(/[?#]/)[0].replace(/\/?$/, '/')
  const { landingPath, articlePath } = BRANDS[brand]
  return { path, kind: path.startsWith(landingPath) ? 'landing' : path.startsWith(articlePath) ? 'article' : null, slug: path.split('/').at(-2) ?? '' }
}
/** The page at a path of the website, or the one that was there last. */
export function pageAt(db: Db, brand: BrandId, address: string): Row | undefined {
  const { kind, slug } = pageKey(brand, address)
  return kind ? db.get('SELECT * FROM pages WHERE site=? AND kind=? AND slug=? ORDER BY archived_at IS NOT NULL, archived_at DESC LIMIT 1', siteOf(brand), kind, slug) : undefined
}

/** The version that a brand may know of page `p`: the newest of its own, and what is online of the other brand on the same website. */
export const KNOWN = 'r.page_id=p.id AND r.revision=CASE WHEN p.brand_id=? THEN p.revision ELSE p.live_revision END'

/** Our own page behind a path of the website. Unpublished pages of the other brand on the same website are not mentioned. */
function pathState(db: Db, brand: BrandId, address: string): 'online' | 'offline' | 'missing' | 'other' {
  const site = siteOf(brand)
  const { path, kind, slug } = pageKey(brand, address)
  if (SITE_PLACES[site].some((p) => p.path.replace(/\/?$/, '/') === path)) return 'online'
  if (!kind) return 'other'
  const row = db.get('SELECT brand_id, live_revision FROM pages WHERE site=? AND kind=? AND slug=? AND archived_at IS NULL', site, kind, slug)
  if (row?.live_revision != null) return 'online'
  if (row?.brand_id === brand) return 'offline'
  // zerofoods.id also has articles that were written elsewhere.
  return kind === 'article' && site === 'zero' ? 'other' : 'missing'
}

export function factsFor(ctx: Reader, kind: PageKind): PageFacts {
  const site = siteOf(ctx.brand)
  const { db } = ctx
  return {
    kind,
    brand: ctx.brand,
    page: (id) => {
      const row = db.get(`SELECT r.content, p.title, p.live_revision FROM pages p JOIN page_revisions r ON ${KNOWN} WHERE p.id=? AND p.site=? AND p.archived_at IS NULL`, ctx.brand, id, site)
      return row ? { title: docOf(row).title || row.title, online: row.live_revision != null } : null
    },
    path: (path) => pathState(db, ctx.brand, path),
    link: (id) => {
      const row = db.get('SELECT status FROM links WHERE id=? AND brand_id=?', id, ctx.brand)
      return row ? { active: row.status === 'active' } : null
    },
    code: (code) => !!db.get(`SELECT 1 FROM links WHERE code=? AND status='active' AND brand_id IN (${marks(SITE_BRANDS[site])})`, code, ...SITE_BRANDS[site]),
    picture: (id) => db.get('SELECT width, height, bytes FROM assets WHERE id=? AND brand_id=?', id, ctx.brand) ?? null,
  } as PageFacts
}
export const issuesFor = (ctx: Reader, kind: PageKind, doc: PageDoc) => pageIssues(doc, factsFor(ctx, kind))

/** Everything that the renderer looks up. `src` decides where pictures come from: the public feed or the dashboard. */
export function renderEnv(ctx: Reader, kind: PageKind, src: (asset: { id: string; ext: string }) => string, preview = false): RenderEnv {
  const site = siteOf(ctx.brand)
  return {
    site,
    kind,
    preview,
    picture: (id) => {
      const row = ctx.db.get("SELECT id, ext, width, height FROM assets WHERE id=? AND brand_id=? AND kind='image'", id, ctx.brand)
      return row ? { src: src({ id: row.id, ext: row.ext }), width: row.width, height: row.height } : null
    },
    page: (id) => {
      const row = ctx.db.get('SELECT p.brand_id, p.kind, p.slug, r.content FROM pages p JOIN page_revisions r ON r.page_id=p.id AND r.revision=coalesce(p.live_revision, p.revision) WHERE p.id=? AND p.site=? AND p.archived_at IS NULL', id, site)
      return row ? pagePath(row.brand_id, { kind: row.kind, slug: row.slug, topic: docOf(row).topic }) : null
    },
    link: (id) => {
      const row = ctx.db.get('SELECT code, dest_kind, dest_url FROM links WHERE id=? AND brand_id=?', id, ctx.brand)
      return row ? { code: row.code, kind: row.dest_kind, url: row.dest_url } : null
    },
  }
}

export const feedPicture = (app: Pick<App, 'config'>, site: SiteId, asset: { id: string; ext: string }, token = '') =>
  `${app.config.origin}/api/site/${site}/media/${asset.id}.${asset.ext}${token ? '?token=' + token : ''}`

/** The HTML for the website. Pass the token for a preview, because its pictures are not public yet. */
export function htmlFor(ctx: Reader, kind: PageKind, doc: PageDoc, token = '') {
  const site = siteOf(ctx.brand)
  return renderPage(doc, renderEnv(ctx, kind, (asset) => feedPicture(ctx.app, site, asset, token)))
}

/* ---- Pictures in the editor's preview. That frame has no cookies on purpose, so its pictures carry a signature instead ---- */

const WEEK = 7 * DAY
const signature = (app: Pick<App, 'config'>, id: string, week: number) => createHmac('sha256', app.config.key).update(`page-picture:${id}:${week}`).digest('base64url').slice(0, 24)
export const framePicture = (app: App, asset: { id: string; ext: string }) => `/api/pages/picture/${asset.id}.${asset.ext}?k=${signature(app, asset.id, Math.floor(app.now() / WEEK))}`
export function framePictureAllowed(app: App, id: string, key: string) {
  const week = Math.floor(app.now() / WEEK)
  return sameText(key, signature(app, id, week)) || sameText(key, signature(app, id, week - 1))
}

export function mediaFor(ctx: Reader, ids: string[]): PageMedia {
  const all = [...new Set(ids)].slice(0, 200)
  if (!all.length) return {}
  const rows = ctx.db.all(`SELECT id, ext, width, height, title, thumb FROM assets WHERE brand_id=? AND kind='image' AND id IN (${marks(all)})`, ctx.brand, ...all)
  return Object.fromEntries(rows.map((a) => [a.id, { src: framePicture(ctx.app, { id: a.id, ext: a.ext }), width: a.width, height: a.height, title: a.title, thumb: !!a.thumb }]))
}
