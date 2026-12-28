import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { App } from '../../core/app.ts'
import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { stampOf, type Actor } from '../../core/actor.ts'
import { check, fail, missing } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId, randomText, sha256 } from '../../core/ids.ts'
import { probe } from '../../core/probe.ts'
import type { BrandId } from '../../../shared/brands.ts'
import type { Asset } from '../../../shared/types.ts'
import { boardStatus } from '../../../shared/posts.ts'
import { DAY, HOUR } from '../../../shared/time.ts'
import { cut } from '../../../shared/text.ts'

export const PART = 8 * 1024 * 1024
export const LARGEST = 1024 * 1024 * 1024
const LARGEST_IMAGE = 40 * 1024 * 1024

/** One folder per brand, named by content. The same file uploaded twice is stored once. */
export function assetFile(app: App, asset: { brand_id: string; sha256: string; ext: string }, kind: 'file' | 'thumb' | 'poster' = 'file') {
  const folder = join(app.config.mediaDir, asset.brand_id, asset.sha256.slice(0, 2))
  return join(folder, asset.sha256 + (kind === 'file' ? '.' + asset.ext : kind === 'thumb' ? '.thumb' : '.poster'))
}

export const toAsset = (row: Row): Asset => ({
  id: row.id,
  kind: row.kind,
  mime: row.mime,
  bytes: row.bytes,
  width: row.width,
  height: row.height,
  durationMs: row.duration_ms,
  codec: row.codec,
  audio: row.audio == null ? null : !!row.audio,
  title: row.title,
  alt: row.alt,
  tags: json(row.tags, []),
  thumb: !!row.thumb,
  poster: !!row.poster,
  by: json(row.created_by, { type: 'system', id: 'system', name: '' }),
  createdAt: row.created_at,
  archived: !!row.archived_at,
  uses: row.uses ?? 0,
})

export function assetRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row {
  // The brand is part of the question, so another brand's file simply does not exist.
  return ctx.db.get('SELECT * FROM assets WHERE id=? AND brand_id=?', id, ctx.brand) ?? fail(404, 'This file is not in the library of this brand.', {}, 'missing')
}

const USES = 'FROM post_media m JOIN posts p ON p.id = m.post_id WHERE m.asset_id = a.id AND p.deleted_at IS NULL'

export type AssetFilter = { q?: string; kind?: string; tag?: string; unused?: boolean; archived?: boolean; before?: number; beforeId?: string; limit?: number }

export function listAssets(ctx: Ctx, input: AssetFilter = {}) {
  guard(ctx, 'view', 'read')
  const limit = Math.min(100, input.limit ?? 60)
  const q = (input.q ?? '').trim().toLowerCase()
  const before = input.before ?? Number.MAX_SAFE_INTEGER
  const rows = ctx.db.all(
    `SELECT a.*, (SELECT count(*) ${USES}) AS uses,
       (SELECT group_concat(DISTINCT c.platform) FROM post_media m JOIN posts p ON p.id = m.post_id JOIN accounts c ON c.id = p.account_id WHERE m.asset_id = a.id AND p.deleted_at IS NULL) AS platforms
     FROM assets a WHERE a.brand_id=? AND (a.archived_at IS NOT NULL) = ? AND (? = '' OR a.kind = ?) AND (a.created_at < ? OR a.created_at = ? AND a.id > ?)
       AND (? = '' OR lower(a.title || ' ' || a.tags || ' ' || a.alt) LIKE '%' || replace(replace(?, '%', ''), '_', ' ') || '%')
       AND (? = '' OR EXISTS (SELECT 1 FROM json_each(a.tags) WHERE value = ?))
       AND (? = 0 OR NOT EXISTS (SELECT 1 ${USES}))
     ORDER BY a.created_at DESC, a.id LIMIT ?`,
    ctx.brand,
    input.archived ? 1 : 0,
    input.kind ?? '',
    input.kind ?? '',
    before,
    before,
    input.beforeId ?? '\uffff',
    q,
    q,
    input.tag ?? '',
    input.tag ?? '',
    input.unused ? 1 : 0,
    limit + 1,
  )
  return { items: rows.slice(0, limit).map((row) => ({ ...toAsset(row), platforms: row.platforms ? row.platforms.split(',') : [] })), more: rows.length > limit }
}

/** The words that people gave to their files, the most used ones first. */
export function listTags(ctx: Ctx): { tag: string; n: number }[] {
  guard(ctx, 'view', 'read')
  return ctx.db.all('SELECT j.value AS tag, count(*) AS n FROM assets a, json_each(a.tags) j WHERE a.brand_id=? AND a.archived_at IS NULL GROUP BY j.value ORDER BY n DESC, tag LIMIT 60', ctx.brand) as { tag: string; n: number }[]
}

export function getAsset(ctx: Ctx, id: string) {
  guard(ctx, 'view', 'read')
  const row = assetRow(ctx, id)
  const posts = ctx.db
    .all(
      `SELECT DISTINCT p.id, p.title, p.scheduled_at, p.live_at, p.format, p.status, p.delivery, c.platform, c.handle
       FROM post_media m JOIN posts p ON p.id=m.post_id JOIN accounts c ON c.id=p.account_id
       WHERE m.asset_id=? AND p.deleted_at IS NULL ORDER BY coalesce(p.live_at, p.scheduled_at) IS NULL, coalesce(p.live_at, p.scheduled_at) DESC LIMIT 20`,
      id,
    )
    .map((p) => ({ id: p.id, title: p.title, scheduled_at: p.scheduled_at, when: p.live_at ?? p.scheduled_at, platform: p.platform, handle: p.handle, format: p.format, board: boardStatus(p as any) }))
  return { ...toAsset({ ...row, uses: posts.length }), posts }
}

export function changeAsset(ctx: Ctx, id: string, input: { title?: string; alt?: string; tags?: string[]; archived?: boolean }) {
  guard(ctx, 'create', 'assets.write')
  const row = assetRow(ctx, id)
  if (input.archived) {
    const open = ctx.db.get("SELECT p.title FROM post_media m JOIN posts p ON p.id=m.post_id WHERE m.asset_id=? AND p.deleted_at IS NULL AND p.delivery <> 'live' LIMIT 1", id)
    check(!open, 'This file is still in the post “{title}”. Take it out there first.', 409, { title: open?.title ?? '' })
  }
  ctx.db.tx(() => {
    ctx.db.run(
      'UPDATE assets SET title=?, alt=?, tags=?, archived_at=? WHERE id=?',
      cut((input.title ?? row.title).trim(), 200) || row.title,
      (input.alt ?? row.alt).trim().slice(0, 1000),
      input.tags ? JSON.stringify([...new Set(input.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20)) : row.tags,
      input.archived === undefined ? row.archived_at : input.archived ? ctx.now : null,
      id,
    )
    audit(ctx, input.archived ? 'asset.archived' : 'asset.changed', { type: 'asset', id, name: row.title })
    touch(ctx, 'assets')
  })
  return getAsset(ctx, id)
}

/* ---- Uploading in parts, so a large video survives a bad connection ---- */

export function openUpload(ctx: Ctx, input: { name: string; bytes: number; meta?: Record<string, unknown> }, withLink = false) {
  guard(ctx, 'create', 'assets.write')
  check(Number.isInteger(input.bytes) && input.bytes > 0, 'This file is empty.')
  check(input.bytes <= LARGEST, 'This file is too large. The limit is 1 GB.', 413)
  sweep(ctx.app)
  const open = ctx.db.get<{ n: number; size: number }>('SELECT count(*) AS n, coalesce(sum(bytes),0) AS size FROM uploads WHERE brand_id=? AND asset_id IS NULL', ctx.brand)!
  check(open.n < 40 && open.size + input.bytes < 6 * LARGEST, 'Too many uploads are still open. Wait until they finish.', 429)
  const id = newId('up')
  // Letters and digits only: some chats drop a dash at the end of a link.
  const token = withLink ? randomText(40) : null
  ctx.db.run(
    'INSERT INTO uploads (id, brand_id, actor, name, bytes, token, meta, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    ctx.brand,
    JSON.stringify(stampOf(ctx.actor)),
    cleanName(input.name),
    input.bytes,
    token && sha256(token),
    JSON.stringify(input.meta ?? {}),
    ctx.now,
    ctx.now + (withLink ? HOUR : DAY),
  )
  return { id, part: PART, received: 0, link: token ? `${ctx.app.config.origin}/api/uploads/${token}` : null }
}

const cleanName = (name: string) => cut(name.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').replace(/\s+/g, ' ').trim(), 200) || 'File'
const partFile = (app: App, id: string) => join(app.config.uploadDir, id)

export function addPart(app: App, upload: Row, from: number, bytes: Buffer) {
  check(upload.asset_id == null, 'This upload is already finished.', 409)
  check(from === upload.received, 'This part does not fit. Continue from {received}.', 409, { received: upload.received }, 'wrong-part')
  check(from + bytes.length <= upload.bytes, 'This is more than the file should be.', 400)
  const file = partFile(app, upload.id)
  // A part that was written but not counted would otherwise appear twice.
  if (existsSync(file) && statSync(file).size !== upload.received) {
    const kept = Buffer.alloc(0)
    if (upload.received === 0) writeFileSync(file, kept, { mode: 0o600 })
    else fail(409, 'This upload was interrupted in a way that cannot be repaired. Start it again.', {}, 'restart')
  }
  appendFileSync(file, bytes, { mode: 0o600 })
  app.db.run('UPDATE uploads SET received=? WHERE id=?', from + bytes.length, upload.id)
  return { received: from + bytes.length }
}

export function uploadRow(ctx: Ctx, id: string): Row {
  return ctx.db.get('SELECT * FROM uploads WHERE id=? AND brand_id=? AND expires_at > ?', id, ctx.brand, ctx.now) ?? fail(404, 'This upload is not here any more. Start it again.', {}, 'missing')
}

export function finishUpload(ctx: Ctx, id: string, meta: { alt?: string; title?: string; tags?: string[] } = {}): Asset {
  const upload = uploadRow(ctx, id)
  if (upload.asset_id) return toAsset(assetRow(ctx, upload.asset_id))
  check(upload.received === upload.bytes, 'The file is not complete yet.', 409, { received: upload.received }, 'incomplete')
  const asset = addFile(ctx, partFile(ctx.app, id), upload.name, { ...json(upload.meta, {}), ...meta }, JSON.parse(upload.actor))
  ctx.db.run('UPDATE uploads SET asset_id=? WHERE id=?', asset.id, id)
  return asset
}

/** Puts a finished file into the library. Also used by the demo and by links that an agent hands in. */
export function addFile(ctx: Ctx, file: string, name: string, meta: { alt?: string; title?: string; tags?: string[] } = {}, by: unknown = stampOf(ctx.actor), keep = false): Asset {
  const found = probe(file)
  if (!found) {
    if (!keep) rmSync(file, { force: true })
    fail(415, 'This kind of file does not work here. Use JPG, PNG, WebP, GIF, MP4, MOV or PDF.')
  }
  const bytes = statSync(file).size
  check(found.kind !== 'image' || bytes <= LARGEST_IMAGE, 'This picture is too large. The limit is 40 MB.', 413)
  check(found.kind !== 'image' || (found.width && found.height), 'This picture is damaged. Save it again and retry.', 415)
  const digest = hashFile(file)
  const existing = ctx.db.get('SELECT * FROM assets WHERE brand_id=? AND sha256=?', ctx.brand, digest)
  if (existing) {
    if (!keep) rmSync(file, { force: true })
    if (existing.archived_at) ctx.db.run('UPDATE assets SET archived_at=NULL WHERE id=?', existing.id)
    return toAsset({ ...existing, archived_at: null })
  }
  const target = assetFile(ctx.app, { brand_id: ctx.brand, sha256: digest, ext: found.ext })
  mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 })
  if (keep) copyFileSync(file, target)
  else renameSync(file, target)
  const id = newId('as')
  ctx.db.tx(() => {
    ctx.db.run(
      `INSERT INTO assets (id, brand_id, sha256, kind, mime, ext, bytes, width, height, duration_ms, codec, audio, title, alt, tags, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ctx.brand,
      digest,
      found.kind,
      found.mime,
      found.ext,
      bytes,
      found.width,
      found.height,
      found.durationMs,
      found.codec,
      found.audio == null ? null : found.audio ? 1 : 0,
      cut(meta.title || cleanName(name).replace(/\.\w{2,5}$/, ''), 200),
      (meta.alt ?? '').slice(0, 1000),
      JSON.stringify(meta.tags ?? []),
      typeof by === 'string' ? by : JSON.stringify(by),
      ctx.now,
    )
    audit(ctx, 'asset.added', { type: 'asset', id, name: cleanName(name) })
    touch(ctx, 'assets')
  })
  return toAsset(assetRow(ctx, id))
}

function hashFile(file: string) {
  const hash = createHash('sha256')
  const fd = openSync(file, 'r')
  try {
    const block = Buffer.alloc(1 << 20)
    for (let n = readSync(fd, block); n > 0; n = readSync(fd, block)) hash.update(block.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

/**
 * The host has no picture tools, so the first browser that shows a file draws its small copy and hands it in.
 * It must be a small JPEG or WebP, and it never replaces the file itself.
 */
export function savePreview(ctx: Ctx, id: string, kind: 'thumb' | 'poster', bytes: Buffer) {
  guard(ctx, 'create')
  const row = assetRow(ctx, id)
  if (row[kind]) return
  check(bytes.length > 100 && bytes.length <= (kind === 'thumb' ? 400_000 : 1_500_000), 'This preview has the wrong size.')
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  const webp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
  check(jpeg || webp, 'This preview is not a picture.', 415)
  writeFileSync(assetFile(ctx.app, row as any, kind), bytes, { mode: 0o600 })
  ctx.db.run(`UPDATE assets SET ${kind}=1 WHERE id=?`, id)
}

export function previewType(file: string) {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(4)
    readSync(fd, head, 0, 4, 0)
    return head[0] === 0xff ? 'image/jpeg' : 'image/webp'
  } finally {
    closeSync(fd)
  }
}

/** Removes parts of uploads that nobody finished. */
export function sweep(app: App) {
  for (const row of app.db.all<{ id: string }>('SELECT id FROM uploads WHERE expires_at < ?', app.now())) {
    rmSync(partFile(app, row.id), { force: true })
    app.db.run('DELETE FROM uploads WHERE id=?', row.id)
  }
}

/** The one-time link that an agent gets, so a file never has to pass through a chat. */
export function linkedUpload(app: App, token: string): { ctx: Ctx; row: Row } {
  const row = app.db.get('SELECT * FROM uploads WHERE token=? AND expires_at > ?', sha256(token), app.now())
  if (!row) throw missing('This upload link')
  const by = JSON.parse(row.actor)
  // The link carries only the right to finish this one file: the actor has a name for the log, and no permissions.
  const actor: Actor =
    by.type === 'agent'
      ? { type: 'agent', id: by.id, name: by.name, userId: by.userId, userName: by.userName, memberships: {}, scopes: [] }
      : { type: 'user', id: by.id, name: by.name, owner: false, memberships: {}, sessionId: '' }
  return { ctx: app.ctx(actor, row.brand_id as BrandId), row }
}
