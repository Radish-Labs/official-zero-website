import { createWriteStream, existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { join } from 'node:path'
import type { App } from '../../core/app.ts'
import { fileReply } from '../../core/http.ts'
import { check, fail, missing } from '../../core/errors.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import * as media from './service.ts'

export function mediaRoutes(app: App) {
  const r = app.router
  r.get('/api/b/:brand/assets', 'view', ({ ctx, query }) =>
    media.listAssets(ctx, {
      q: query.get('q') ?? '',
      kind: query.get('kind') ?? '',
      tag: query.get('tag') ?? '',
      unused: query.get('unused') === '1',
      before: Number(query.get('before')) || undefined,
      beforeId: query.get('beforeId') ?? undefined,
      archived: query.get('archived') === '1',
    }),
  )
  r.get('/api/b/:brand/assets/tags', 'view', ({ ctx }) => media.listTags(ctx))
  r.get('/api/b/:brand/assets/:id', 'view', ({ ctx, params }) => media.getAsset(ctx, params.id))
  r.patch('/api/b/:brand/assets/:id', 'create', async (call) =>
    media.changeAsset(
      call.ctx,
      call.params.id,
      accept(s.object({ title: s.text(200), alt: s.text(1000), tags: s.list(s.text(40), 20), archived: s.bool() }), await call.body()),
    ),
  )

  r.post('/api/b/:brand/uploads', 'create', async (call) =>
    media.openUpload(call.ctx, accept(s.object({ name: s.text(300), bytes: s.int(1, media.LARGEST) }, ['name', 'bytes']), await call.body(4000))),
  )
  r.get('/api/b/:brand/uploads/:id', 'create', ({ ctx, params }) => {
    const row = media.uploadRow(ctx, params.id)
    return { id: row.id, part: media.PART, received: row.received }
  })
  r.put('/api/b/:brand/uploads/:id', 'create', async (call) => media.addPart(app, media.uploadRow(call.ctx, call.params.id), Number(call.query.get('from')), await call.bytes(media.PART)))
  r.post('/api/b/:brand/uploads/:id/done', 'create', async (call) =>
    media.finishUpload(call.ctx, call.params.id, accept(s.object({ title: s.text(200), alt: s.text(1000), tags: s.list(s.text(40), 20) }), await call.body(8000))),
  )

  for (const kind of ['thumb', 'poster'] as const) {
    r.post(`/api/b/:brand/assets/:id/${kind}`, 'create', async (call) => media.savePreview(call.ctx, call.params.id, kind, await call.bytes(1_500_000)))
  }
  for (const kind of ['file', 'thumb', 'poster'] as const) {
    r.get(`/api/b/:brand/assets/:id/${kind}`, 'view', ({ ctx, params, query }) => {
      const row = media.assetRow(ctx, params.id)
      if (kind !== 'file' && !row[kind]) throw missing('This preview')
      const file = media.assetFile(app, row as any, kind)
      if (!existsSync(file)) fail(404, 'This file is missing from storage. Restore it from the backup.', {}, 'missing-file')
      const name = encodeURIComponent(`${row.title}.${row.ext}`)
      return fileReply(file, {
        'Content-Type': kind === 'file' ? row.mime : media.previewType(file),
        // The address never changes its content, but only this person's browser may keep it.
        'Cache-Control': 'private, max-age=604800, immutable',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Content-Disposition': `${query.has('download') ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`,
      })
    })
  }

  // The link from the upload tool: curl -T photo.jpg <link>
  const takeLinked = async (call: Parameters<Parameters<typeof r.put>[2]>[0]) => {
    await media.freshLink(app, call.params.token)
    const { row } = media.linkedUpload(app, call.params.token)
    // Taken with its first byte: a second file that came through the same link could change the first one after it was stored.
    check(!row.begun_at, 'This link has been used.', 409)
    media.beginUpload(app, row)
    const target = join(app.config.uploadDir, row.id)
    let size = 0
    const counter = new Transform({
      transform(chunk, _, done) {
        size += chunk.length
        if (size > row.bytes) done(new Error('too large'))
        else done(null, chunk)
      },
    })
    try {
      await pipeline(call.req, counter, createWriteStream(target, { mode: 0o600 }))
    } catch {
      media.giveBack(app, row.id)
      fail(400, 'The file did not arrive in full, or is larger than announced.')
    }
    if (size !== row.bytes) {
      media.giveBack(app, row.id)
      fail(400, 'The file did not arrive in full. Send it again with a new link.')
    }
    app.db.run('UPDATE uploads SET received=? WHERE id=?', size, row.id)
    // Asked once more, because the access can have ended while the file was on its way.
    const asset = media.finishUpload(media.linkedUpload(app, call.params.token).ctx, row.id)
    return { ok: true, asset_id: asset.id, title: asset.title, kind: asset.kind, width: asset.width, height: asset.height }
  }
  r.put('/api/uploads/:token', 'public', takeLinked)
  r.post('/api/uploads/:token', 'public', takeLinked)
}
