import { existsSync, readFileSync, statSync } from 'node:fs'
import type { App } from '../../core/app.ts'
import { guard, type Ctx } from '../../core/ctx.ts'
import { check } from '../../core/errors.ts'
import { WithPictures, wib } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import type { Asset } from '../../../shared/types.ts'
import { HOUR } from '../../../shared/time.ts'
import { download, LARGEST_LINK, PLACE_NAMES, type From } from './download.ts'
import * as media from './service.ts'

/** A picture that a model looks at. An answer may have about 150,000 characters in Claude, and a picture needs a third more than its bytes. */
const LARGEST_LOOK = 105_000
const SEEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

const megabytes = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10
const line = (a: Asset) => ({
  asset_id: a.id,
  kind: a.kind,
  title: a.title,
  alt: a.alt || null,
  tags: a.tags.length ? a.tags : undefined,
  width: a.width,
  height: a.height,
  seconds: a.durationMs == null ? undefined : Math.round(a.durationMs / 100) / 10,
  sound: a.kind === 'video' ? a.audio : undefined,
  megabytes: megabytes(a.bytes),
  used_in_posts: a.uses,
  added: wib(a.createdAt),
})

/** The smallest copy that still shows everything: what the browser drew for the library, or the file itself when it is small. */
function picture(ctx: Ctx, id: string): { mime: string; bytes: Buffer } | null {
  const row = media.assetRow(ctx, id)
  const small = (['poster', 'thumb'] as const).filter((kind) => row[kind]).map((kind) => media.assetFile(ctx.app, row as any, kind))
  const own = row.kind === 'image' && SEEN.includes(row.mime) ? [media.assetFile(ctx.app, row as any)] : []
  for (const file of [...small, ...own]) {
    if (!existsSync(file) || statSync(file).size > LARGEST_LOOK) continue
    return { mime: small.includes(file) ? media.previewType(file) : row.mime, bytes: readFileSync(file) }
  }
  return null
}

const describing = {
  title: s.text(200, 'What the library calls it, such as “Botol sirup di dapur”'),
  alt: s.text(1000, 'What is in the picture, for people who cannot see it. Only write what you know or can see.'),
  tags: s.list(s.text(40), 20, 'Words to find it by, in lower case'),
}

export function mediaTools(app: App) {
  app.tools.add(
    {
      name: 'assets_list',
      title: 'Look through the library',
      description:
        'Photos, videos and PDFs in the library of one brand, the newest first. Search by title, tag or description before you ask the person for a file. Returns asset_id, shape and length, so you can pick what fits the format: 4:5 or 1:1 for posts, 9:16 for stories and reels. assets_get shows the picture itself. Changes nothing.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      readOnly: true,
      input: s.object({
        search: s.text(100, 'Words in the title, tags or description'),
        kind: s.pick(['image', 'video', 'document']),
        limit: s.int(1, 50, 'How many, 25 unless you say otherwise'),
        cursor: s.text(30, 'next_cursor of the last answer'),
      }),
      run(ctx, args: { search?: string; kind?: string; limit?: number; cursor?: string }) {
        // Several files can arrive in the same moment, so the place in the list is a moment and how many of it were shown.
        const [from, shown] = (args.cursor ?? '').split('-').map(Number)
        const size = args.limit ?? 25
        const skip = Number.isInteger(shown) ? Math.min(50, shown) : 0
        const found = media.listAssets(ctx, { q: args.search, kind: args.kind, before: from ? from + 1 : undefined, limit: size + skip })
        const items = found.items.slice(skip)
        const last = items.at(-1)
        const same = last ? found.items.filter((a) => a.createdAt === last.createdAt).length : 0
        return {
          files: items.map(line),
          next_cursor: found.more && last ? `${last.createdAt}-${same}` : null,
          ...(items.length ? {} : { hint: 'Nothing matches. Try fewer words, or ask the person to add the file.' }),
        }
      },
    },
    {
      name: 'assets_get',
      title: 'Look at one file',
      description:
        'One photo, video or PDF of the library with its details and the posts that use it. For a photo you also get the picture, and for a video its first frame, so you can write a caption and an alt text that fit. If the answer has no picture, or you cannot see it, say so and never describe it from its title. Changes nothing.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      readOnly: true,
      input: s.object({ asset_id: s.text(40, 'From assets_list or posts_get') }, ['asset_id']),
      run(ctx, args: { asset_id: string }) {
        const asset = media.getAsset(ctx, args.asset_id)
        const look = picture(ctx, args.asset_id)
        return new WithPictures(
          {
            ...line(asset),
            type: asset.mime,
            used_in: asset.posts.map((p) => ({ post_id: p.id, title: p.title, scheduled_for: wib(p.scheduled_at) })),
            picture: look ? (asset.kind === 'video' ? 'The first frame of the video comes with this answer.' : 'The picture comes with this answer.') : 'There is no small copy to look at yet. It appears after somebody opened the library in the dashboard.',
            open: `${ctx.app.config.origin}/${ctx.brand}/library`,
          },
          look ? [look] : [],
        )
      },
    },
    {
      name: 'assets_change',
      title: 'Change the details of a file',
      description:
        'Changes the title, the alt text or the tags of one file in the library, so that people find it and new posts get the right text. Send only what changes; tags replaces the whole list. Look at the picture with assets_get before you describe it. Posts and pages that already use the file keep their own alt text; for a post change that with posts_revise. The file itself stays as it is, and it cannot be deleted here.',
      scope: 'assets.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      destructive: true,
      input: s.object({ asset_id: s.text(40, 'From assets_list or posts_get'), ...describing }, ['asset_id']),
      run: (ctx, { asset_id, ...change }: { asset_id: string; title?: string; alt?: string; tags?: string[] }) => line(media.changeAsset(ctx, asset_id, change)),
    },
    {
      name: 'assets_upload_link',
      title: 'Get an address for a new file',
      description:
        'Gives an address that takes one photo, video or PDF, so the file never has to pass through the chat. Use it when you have a file in your workspace. Say the name and the exact size in bytes, then send it with the command in the answer; it works once and for one hour, and the reply to the upload holds the asset_id for posts_create or posts_revise. JPG, PNG, WebP, GIF, MP4, MOV and PDF, up to 1 GB. If your workspace cannot reach the address, ask the person to add the file under Library and find it with assets_list.',
      scope: 'assets.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      always: true,
      input: s.object({ name: s.text(200, 'The file name, such as sirup-dapur.jpg'), bytes: s.int(1, media.LARGEST, 'The exact size in bytes'), ...describing }, ['name', 'bytes']),
      run(ctx, args: { name: string; bytes: number; title?: string; alt?: string; tags?: string[] }) {
        const { link } = media.openUpload(ctx, { name: args.name, bytes: args.bytes, meta: { title: args.title, alt: args.alt, tags: args.tags } }, true)
        return {
          address: link,
          send_it_with: `curl -sS -T "<your file>" "${link}"`,
          works_until: wib(ctx.now + HOUR),
          bytes: args.bytes,
          then: 'The reply holds asset_id. Use it in files of posts_create or posts_revise.',
          if_it_cannot_be_reached: `Ask the person to add the file here: ${ctx.app.config.origin}/${ctx.brand}/library`,
        }
      },
    },
    {
      name: 'assets_add_from_link',
      title: 'Add a file from a link',
      description:
        `Fetches one photo, video or PDF from a link into the library. Works for ${PLACE_NAMES.join(', ')} and the websites of the brands, up to ${LARGEST_LINK / 1048576} MB, when the file is shared with everybody who has the link. Only use a link that the person gave you or that belongs to the brand; never take pictures of others from the internet. For everything else use assets_upload_link. Returns the asset_id. The same file is never stored twice.`,
      scope: 'assets.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      outside: true,
      input: s.object({ link: s.text(2000, 'The address of the file, starting with https://'), ...describing }, ['link']),
      run: (ctx, args: { link: string; title?: string; alt?: string; tags?: string[] }) => fetched(ctx, args.link, args, 'link'),
    },
    {
      name: 'assets_add_file',
      title: 'Add a file from this chat',
      description:
        'Puts a photo, video or PDF that the person attached to this chat, or that you made here, into the library of the brand. Returns the asset_id for posts_create or posts_revise. JPG, PNG, WebP, GIF, MP4, MOV and PDF, up to 100 MB. The same file is never stored twice.',
      scope: 'assets.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      outside: true,
      only: 'chatgpt.com',
      // ChatGPT fills this argument with a file of the chat. It needs exactly these names.
      meta: { 'openai/fileParams': ['file'] },
      input: s.object(
        {
          file: s.object({ download_url: s.text(4000), file_id: s.text(200), mime_type: s.text(100), file_name: s.text(300) }, ['download_url', 'file_id'], 'The file from this chat'),
          ...describing,
        },
        ['file'],
      ),
      run: (ctx, args: { file: { download_url: string; file_name?: string }; title?: string; alt?: string; tags?: string[] }) => fetched(ctx, args.file.download_url, args, 'chat', args.file.file_name),
    },
  )
}

async function fetched(ctx: Ctx, link: string, about: { title?: string; alt?: string; tags?: string[] }, from: From, name?: string) {
  guard(ctx, 'create', 'assets.write')
  const got = await download(ctx.app, link, from)
  const asset = media.addFile(ctx, got.file, name || got.name, { title: about.title, alt: about.alt, tags: about.tags?.map((t) => t.trim().toLowerCase()).filter(Boolean) })
  check(asset.id, 'The file could not be saved.')
  return { ...line(asset), already_there: !!asset.already, next_step: 'Use asset_id in files of posts_create or posts_revise.' }
}
