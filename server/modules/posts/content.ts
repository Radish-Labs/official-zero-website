import type { Ctx } from '../../core/ctx.ts'
import { check, fail } from '../../core/errors.ts'
import { digestOf } from '../../core/ids.ts'
import { json, type Row } from '../../core/db.ts'
import { PLATFORMS, formatRule, showsTitle, type Platform } from '../../../shared/platforms.ts'
import { asRead, asTyped, chooseFormat } from '../../../shared/compose.ts'
import { tidyOptions } from '../../../shared/publish.ts'
import { issuesOf, type Issue, type Media, type MediaItem, type PostContent } from '../../../shared/posts.ts'
import { placesIn } from '../campaigns/leads.ts'

/** What somebody may send for a post. Media is a list of library files. */
export type PostInput = {
  accountId?: string
  format?: string
  title?: string
  caption?: string
  firstComment?: string
  link?: string
  options?: Record<string, string | number | boolean>
  media?: Media[]
}

export type AccountRow = {
  id: string
  brand_id: string
  platform: Platform
  handle: string
  name: string
  connection_id: string | null
  external_id: string | null
  external: string
  auto_publish: number
  archived_at: number | null
}

export function accountRow(ctx: Pick<Ctx, 'db' | 'brand'>, id: string, alsoArchived = false): AccountRow {
  const row = ctx.db.get<AccountRow>('SELECT * FROM accounts WHERE id=? AND brand_id=?', id, ctx.brand)
  if (!row) fail(404, 'This account does not belong to this brand.', {}, 'missing')
  check(alsoArchived || !row.archived_at, 'This account has been removed. Choose another one.', 409)
  return row
}

const text = (value: string, max: number) => {
  const clean = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  check([...clean].length <= max, 'This text is too long. {max} characters is the limit.', 400, { max })
  return clean
}

export function cleanLink(value: string): string {
  const link = value.trim()
  if (!link) return ''
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return fail(400, 'This link does not look right. Start it with https://')
  }
  check(url.protocol === 'https:' && link.length <= 2000 && !url.username && !url.password, 'This link does not look right. Start it with https://')
  return url.href
}

/** A file brings its description from the library, except where the post already has the file and says nothing about it. */
export function mediaItems(ctx: Pick<Ctx, 'db' | 'brand'>, media: Media[], known: (assetId: string) => boolean = () => false): MediaItem[] {
  return media.map(({ assetId, alt }) => {
    const a = ctx.db.get('SELECT * FROM assets WHERE id=? AND brand_id=?', assetId, ctx.brand)
    if (!a) fail(404, 'A photo or video in this post is not in the library of this brand.', {}, 'missing')
    return {
      assetId,
      alt: alt || (known(assetId) ? '' : a.alt),
      kind: a.kind,
      mime: a.mime,
      width: a.width,
      height: a.height,
      durationMs: a.duration_ms,
      bytes: a.bytes,
      codec: a.codec,
      thumb: !!a.thumb,
      poster: !!a.poster,
      title: a.title,
    }
  })
}

/** Lays the new parts over the old ones and checks that they belong together. */
export function mergeContent(ctx: Ctx, input: PostInput, before?: PostContent & { platform: Platform }): PostContent & { platform: Platform } {
  const accountId = input.accountId ?? before?.accountId ?? fail(400, 'Choose an account.')
  const account = accountRow(ctx, accountId, accountId === before?.accountId)
  const rule = PLATFORMS[account.platform]
  const media = input.media ? mediaItems(ctx, input.media.slice(0, 40), (id) => !!before?.media.some((m) => m.assetId === id)) : (before?.media ?? [])
  let format = input.format ?? before?.format ?? ''
  if (!formatRule(account.platform, format)) {
    // Moving a post to another network keeps what fits there best.
    if (input.format) fail(400, '{platform} has no such format. Choose another one.', { platform: rule.name })
    format = chooseFormat(account.platform, media)
  }
  const options = input.options ?? before?.options ?? {}
  // Without a new text, the old one stays, but not the old link under it.
  const caption = input.caption ?? (before ? asTyped(before) : '')
  // Where a link only works inside the text it has to stand there, whoever wrote the post.
  return asRead({
    platform: account.platform,
    accountId,
    format: format as PostContent['format'],
    title: text(input.title ?? before?.title ?? '', 200).replace(/\s+/g, ' ').trim(),
    caption: text(caption, 65_000).trimEnd(),
    firstComment: text(input.firstComment ?? before?.firstComment ?? '', 5000).trimEnd(),
    link: input.link === undefined ? (before?.link ?? '') : cleanLink(input.link),
    options: tidyOptions({ platform: account.platform, format: format as PostContent['format'], media }, options),
    media,
  })
}

const DEAD = { off: 'The link “{name}” is switched off. Choose another one, or switch it on again.', gone: 'The link leads to “{name}”, and that page was deleted. Choose another one.' }
/** What stops this post, and what its reviewer should know: the rules of the network, and what only the server sees. */
export function issuesFor(ctx: Ctx, content: PostContent & { platform: Platform }): Issue[] {
  const out: Issue[] = []
  if (ctx.db.get('SELECT archived_at FROM accounts WHERE id=?', content.accountId)?.archived_at) out.push({ level: 'block', message: 'This account has been removed. Choose another one.' })
  for (const { dead, name } of placesIn(ctx, [content.link, content.caption, content.firstComment].join(' '))) {
    if (dead === 'offline') out.push({ level: 'warn', message: 'The link leads to “{name}”, which is not online. Publish that page before this goes out.', vars: { name } })
    else if (dead) out.push({ level: 'block', message: DEAD[dead], vars: { name } })
  }
  return [...out, ...issuesOf(content.platform, content)]
}

/**
 * The fingerprint of what the public would see. An approval keeps this value, and sending compares it again. Files count by
 * their content, so replacing a photo with another one of the same name is a change.
 */
export function digestContent(ctx: Pick<Ctx, 'db'>, content: PostContent & { platform: Platform }): string {
  const rule = PLATFORMS[content.platform]
  return digestOf({
    account: content.accountId,
    format: content.format,
    title: showsTitle(content.platform, content.media) ? content.title : undefined,
    caption: content.caption,
    firstComment: rule.firstComment ? content.firstComment : '',
    link: content.link,
    options: content.options,
    media: content.media.map((m) => [ctx.db.get<{ sha256: string }>('SELECT sha256 FROM assets WHERE id=?', m.assetId)?.sha256 ?? '', m.alt]),
  })
}

export const readContent = (value: string): PostContent & { platform: Platform } => json(value, null as unknown as PostContent & { platform: Platform })

export function contentOf(ctx: Pick<Ctx, 'db' | 'brand'>, post: Row): PostContent & { platform: Platform } {
  const media = ctx.db.all<{ asset_id: string; alt: string }>('SELECT asset_id, alt FROM post_media WHERE post_id=? ORDER BY position', post.id)
  const account = ctx.db.get<{ platform: Platform }>('SELECT platform FROM accounts WHERE id=?', post.account_id)!
  return {
    platform: account.platform,
    accountId: post.account_id,
    format: post.format,
    title: post.title,
    caption: post.caption,
    firstComment: post.first_comment,
    link: post.link,
    options: json(post.options, {}),
    // Only what this post itself says. A description that somebody adds in the library later must not change an approved post.
    media: mediaItems(ctx, media.map((m) => ({ assetId: m.asset_id, alt: m.alt })), () => true),
  }
}
