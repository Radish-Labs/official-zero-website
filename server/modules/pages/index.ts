import type { App } from '../../core/app.ts'
import type { Attention } from '../../../shared/types.ts'
import { can } from '../../core/actor.ts'
import type { Ctx } from '../../core/ctx.ts'
import { pageRoutes } from './routes.ts'
import { pageTools } from './tools.ts'
import { checkPage } from './check.ts'

/** Landing pages and articles: written as blocks, reviewed by a person, and served to the brand's website by the module `site`. */
export function install(app: App) {
  pageRoutes(app)
  pageTools(app)
  app.jobs.on('page-check', checkPage)
  app.attention.push(attention)
}

function attention(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  const rows = ctx.db.all("SELECT id, title, status, live_revision, live_check, live_checked_at, updated_at FROM pages WHERE brand_id=? AND archived_at IS NULL AND (status IN ('review','sent_back') OR live_check IN ('old','missing','silent','still')) ORDER BY updated_at", ctx.brand)
  const waiting = rows.filter((r) => r.status === 'review')
  const back = rows.filter((r) => r.status === 'sent_back')
  // Somebody approved it, somebody else changed it before it was online, and nobody has handed it in again.
  const lost = ctx.db.all(
    `SELECT p.id, p.title, e.at AS updated_at FROM pages p JOIN page_events e ON e.id=(SELECT max(id) FROM page_events WHERE page_id=p.id AND kind IN ('approval_lost','submitted','approved','sent_back'))
     WHERE p.brand_id=? AND p.archived_at IS NULL AND p.status='draft' AND e.kind='approval_lost' AND json_extract(e.data, '$.awaited') IS NOT NULL ORDER BY e.at`,
    ctx.brand,
  )
  const one = (list: typeof rows, status: string) => (list.length === 1 ? `/editor/${list[0].id}` : `/pages?status=${status}`)
  if (waiting.length) {
    out.push({
      key: 'pages-review',
      level: 'amber',
      title: waiting.length === 1 ? 'The page “{title}” waits for your review.' : '{n} pages wait for your review.',
      vars: { n: waiting.length, title: waiting[0].title },
      to: one(waiting, 'review'),
      action: 'Review',
      at: waiting[0].updated_at,
      need: 'approve',
    })
  }
  if (lost.length) {
    out.push({
      key: 'pages-approval-lost',
      level: 'amber',
      title: lost.length === 1 ? 'The page “{title}” was approved, but it changed before it was published.' : '{n} pages were approved, but they changed before they were published.',
      vars: { n: lost.length, title: lost[0].title },
      note: 'It needs a new approval.',
      to: one(lost, 'draft'),
      action: 'Open',
      at: lost[0].updated_at,
      need: 'approve',
    })
  }
  if (back.length) {
    out.push({
      key: 'pages-sent-back',
      level: can(ctx.actor, ctx.brand, 'approve') ? 'info' : 'amber',
      title: back.length === 1 ? 'The page “{title}” came back with a note.' : '{n} pages came back with a note.',
      vars: { n: back.length, title: back[0].title },
      to: one(back, 'sent_back'),
      action: 'Open',
      at: back[0].updated_at,
      need: 'create',
    })
  }
  for (const row of rows.filter((r) => ['old', 'missing', 'still'].includes(r.live_check))) {
    out.push({
      key: `page-live:${row.id}`,
      level: 'red',
      title: { old: 'The website still shows an older version of “{title}”.', missing: '“{title}” is published, but the website does not show it.', still: '“{title}” was taken offline, but the website still shows it.' }[row.live_check as 'old'],
      vars: { title: row.title },
      to: `/editor/${row.id}`,
      action: 'Open',
      at: row.live_checked_at,
      need: 'approve',
    })
  }
  return out
}
