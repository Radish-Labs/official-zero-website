import type { App } from '../../core/app.ts'
import type { JobHandler } from '../../core/jobs.ts'
import { touch } from '../../core/ctx.ts'
import { HOUR, MINUTE } from '../../../shared/time.ts'
import type { BrandId } from '../../../shared/brands.ts'
import { piecesOf, type LiveCheck, type PageDoc, type PageKind } from '../../../shared/pages.ts'
import { addressOf, docOf } from './content.ts'

/**
 * Looks at the real website after somebody published something. “Online” in our own table only means that we offer the page; a
 * person wants to know that visitors really see it. Without an answer from the website the dashboard says “Not checked yet”.
 */
const WAITS = [3 * MINUTE, 10 * MINUTE, HOUR]
const LARGEST = 3_000_000

/** The demo and the tests must never call a real website. */
const mayAsk = (app: App, address: string) => app.config.mode === 'live' || ['localhost', '127.0.0.1'].includes(new URL(address).hostname)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const flat = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
/** What somebody would read on the page, without the tags. */
export const visibleText = (html: string) =>
  flat(
    html
      .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => (name[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, Number(name[1] === 'x' ? '0' + name.slice(1) : name.slice(1)) || 32)) : (ENTITIES[name.toLowerCase()] ?? whole))),
  )

/** Whether the text of this version is what the website shows. Tags may split a sentence, so spaces do not count. */
export function shows(html: string, doc: PageDoc): boolean {
  const seen = visibleText(html).replace(/ /g, '')
  const lines = doc.blocks
    .flatMap(piecesOf)
    .filter((p) => !['side', 'youtube', 'url', 'keys', 'image', 'images'].includes(p.field))
    .flatMap((p) => p.text.split(/\n| · /))
    .map((line) => flat(line).replace(/ /g, ''))
    .filter((line) => line.length >= 8)
  if (!lines.length) return seen.includes(flat(doc.title).replace(/ /g, ''))
  return lines.every((line) => seen.includes(line))
}

async function look(address: string, doc: PageDoc | null): Promise<LiveCheck> {
  let response: Response
  try {
    response = await fetch(address, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'zero-foods-marketing (page check)', 'Cache-Control': 'no-cache', Accept: 'text/html' } })
  } catch {
    return 'silent'
  }
  if (response.status === 404 || response.status === 410) return doc ? 'missing' : 'gone'
  if (!response.ok) return 'silent'
  if (!doc) return 'still'
  const html = (await response.text().catch(() => '')).slice(0, LARGEST)
  return shows(html, doc) ? 'ok' : 'old'
}

export const checkPage: JobHandler = async (app, job) => {
  const { id, want, tries = 0 } = job.payload as { id: string; want: number | null; tries?: number }
  const page = app.db.get('SELECT * FROM pages WHERE id=?', id)
  // Somebody published something else in the meantime, and that brought its own check.
  if (!page || (page.live_revision ?? null) !== want) return
  const row = app.db.get('SELECT content FROM page_revisions WHERE page_id=? AND revision=?', id, want ?? page.revision)!
  const doc = docOf(row)
  const address = addressOf(app, page.brand_id as BrandId, { kind: page.kind as PageKind, slug: page.slug, topic: doc.topic })
  if (!mayAsk(app, address)) return
  const found = await look(address, want == null ? null : doc)
  const good = found === 'ok' || found === 'gone'
  // The website may still show its copy from a minute ago, so the first look alone is no reason to worry anybody.
  if (good || tries > 0) {
    app.db.run('UPDATE pages SET live_check=?, live_checked_at=? WHERE id=? AND live_revision IS ?', found, job.now, id, want)
    touch({ db: app.db, brand: page.brand_id as BrandId }, 'pages')
  }
  if (good) return
  const wait = WAITS[tries]
  if (wait) app.jobs.add('page-check', job.key, job.now + wait, { id, want, tries: tries + 1 })
}
