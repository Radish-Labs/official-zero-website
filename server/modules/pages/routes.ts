import { randomBytes } from 'node:crypto'
import type { App } from '../../core/app.ts'
import { can } from '../../core/actor.ts'
import { Reply, fileReply } from '../../core/http.ts'
import { accept } from '../../core/tools.ts'
import { check, missing } from '../../core/errors.ts'
import { isBrand } from '../../../shared/brands.ts'
import { s } from '../../../shared/schema.ts'
import { TOPICS, articleHead, hasTopics, renderPage, type PageKind } from '../../../shared/pages.ts'
import { assetFile } from '../media/service.ts'
import { docAt, framePicture, framePictureAllowed, mediaFor, renderEnv } from './content.ts'
import { frameHtml, framePolicy } from './look.ts'
import * as pages from './service.ts'

const version = s.int(1, 1e9)
const kinds = ['landing', 'article'] as const
/** The page itself is checked field by field in shared/pages.ts, because blocks differ from each other. */
function split(body: any, names: string[]) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const rest: Record<string, unknown> = {}
  const page: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) (names.includes(key) ? rest : page)[key] = value
  for (const key of Object.keys(page)) check(['slug', 'lang', 'title', 'summary', 'seo', 'topic', 'author', 'blocks'].includes(key), '{field} is not something this accepts.', 400, { field: key })
  return { rest, page }
}

export function pageRoutes(app: App) {
  const r = app.router

  r.get('/api/b/:brand/pages', 'view', ({ ctx }) => pages.listPages(ctx))
  r.get('/api/b/:brand/pages/choices', 'view', ({ ctx }) => pages.choices(ctx))
  r.get('/api/b/:brand/pages/pictures', 'view', ({ ctx, query }) => mediaFor(ctx, (query.get('ids') ?? '').split(',').filter((id) => /^as_[0-9a-z]{16}$/.test(id))))
  r.get('/api/b/:brand/pages/address', 'create', ({ ctx, query }) =>
    pages.checkAddress(ctx, { kind: query.get('kind') === 'article' ? 'article' : 'landing', slug: query.get('slug') ?? '', page: query.get('page') ?? undefined }),
  )
  r.post('/api/b/:brand/pages', 'create', async (call) => {
    const { rest, page } = split(await call.body(2_000_000), ['kind', 'template', 'from', 'revision', 'campaignId'])
    const input = accept(s.object({ kind: s.pick(kinds), template: s.text(20), from: s.id(), revision: version, campaignId: s.orNull(s.text(40)) }, ['kind']), rest)
    return pages.createPage(call.ctx, { ...page, ...input })
  })
  r.get('/api/b/:brand/pages/:id', 'view', ({ ctx, params }) => pages.getPage(ctx, params.id))
  r.get('/api/b/:brand/pages/:id/leads', 'view', ({ ctx, params }) => pages.leadsHere(ctx, params.id))
  r.get('/api/b/:brand/pages/:id/revisions/:n', 'view', ({ ctx, params }) => pages.getRevision(ctx, params.id, Number(params.n)))
  r.patch('/api/b/:brand/pages/:id', 'create', async (call) => {
    const { rest, page } = split(await call.body(2_000_000), ['version', 'campaignId', 'apart', 'note'])
    return pages.savePage(call.ctx, call.params.id, { ...page, ...accept(s.object({ version, campaignId: s.orNull(s.text(40)), apart: s.bool(), note: s.text(2000) }, ['version']), rest) })
  })
  r.post('/api/b/:brand/pages/:id/submit', 'create', async (call) => pages.submitPage(call.ctx, call.params.id, accept(s.object({ version, note: s.text(2000) }, ['version']), await call.body())))
  r.post('/api/b/:brand/pages/:id/preview', 'create', ({ ctx, params }) => pages.renewPreview(ctx, params.id))
  r.delete('/api/b/:brand/pages/:id', 'create', (call) => pages.archivePage(call.ctx, call.params.id, { version: Number(call.query.get('version')) }))
  r.post('/api/b/:brand/pages/:id/restore', 'create', ({ ctx, params }) => pages.restorePage(ctx, params.id))

  // Decisions. The service refuses anybody who is not a signed-in approver.
  const decision = s.object({ version, revision: version }, ['version', 'revision'])
  r.post('/api/b/:brand/pages/:id/approve', 'approve', async (call) => pages.approvePage(call.ctx, call.params.id, accept(decision, await call.body())))
  r.post('/api/b/:brand/pages/:id/send-back', 'approve', async (call) => pages.sendBackPage(call.ctx, call.params.id, accept(s.object({ version, note: s.text(2000) }, ['version', 'note']), await call.body())))
  r.post('/api/b/:brand/pages/:id/publish', 'approve', async (call) => pages.publishPage(call.ctx, call.params.id, accept(decision, await call.body())))
  r.post('/api/b/:brand/pages/:id/roll-back', 'approve', async (call) => pages.rollBackPage(call.ctx, call.params.id, accept(decision, await call.body())))
  r.post('/api/b/:brand/pages/:id/offline', 'approve', async (call) => pages.takeOffline(call.ctx, call.params.id, accept(s.object({ version }, ['version']), await call.body())))

  /**
   * The inside of the preview. Its address names no brand, so the brand of the page is checked here. The editor adds its pale examples
   * itself. With `look` it is a page to look at in a tab of its own: the version that is online, or the newest one.
   */
  r.get('/api/pages/frame/:id', 'person', ({ actor, params, query }) => {
    const row = app.db.get('SELECT id, brand_id, kind, revision, live_revision FROM pages WHERE id=? AND archived_at IS NULL', params.id)
    if (!row || !isBrand(row.brand_id) || !can(actor, row.brand_id, 'view')) throw missing('This page')
    const ctx = app.ctx(actor, row.brand_id)
    const kind = row.kind as PageKind
    const look = query.get('look')
    const wanted = Number(query.get('rev')) || (look === 'online' && row.live_revision) || row.revision
    const doc = docAt(app.db, row.id, wanted)
    const env = renderEnv(ctx, kind, (asset) => framePicture(app, asset), true)
    const topic = hasTopics(row.brand_id) ? (TOPICS.find((t) => t.id === doc.topic)?.name ?? '') : doc.topic
    const nonce = randomBytes(16).toString('base64')
    return new Reply(frameHtml(row.brand_id, kind, doc.lang, nonce, renderPage(doc, env), kind === 'article' ? articleHead(doc, env, topic) : '', !!look), {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': framePolicy(app, nonce),
      'Referrer-Policy': 'no-referrer',
    })
  })
  r.get('/api/pages/picture/:file', 'public', ({ params, query }) => {
    const id = params.file.split('.')[0]
    if (!framePictureAllowed(app, id, query.get('k') ?? '')) throw missing('This file')
    const row = app.db.get("SELECT * FROM assets WHERE id=? AND kind='image'", id)
    if (!row) throw missing('This file')
    return fileReply(assetFile(app, row as any), { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=604800, immutable', 'Referrer-Policy': 'no-referrer' })
  })
}
