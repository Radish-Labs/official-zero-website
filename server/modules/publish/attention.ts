import { can } from '../../core/actor.ts'
import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import type { Attention } from '../../../shared/types.ts'
import { deliverySentence, deliveryWords } from '../../../shared/publish.ts'
import { DAY, HOUR, MINUTE } from '../../../shared/time.ts'
import { connectionRows, expiryOf } from './connections.ts'
import { blockOf } from './line.ts'

const calendar = '/calendar?status='
/** One post is named. More of them become one line, so a bad morning does not fill the whole list. */
const one = (ctx: Ctx, where: string, order = 'coalesce(scheduled_at, updated_at)') =>
  ctx.db.all(`SELECT id, title, scheduled_at, delivery_code, delivery_note, updated_at, (SELECT platform FROM accounts WHERE id=posts.account_id) AS platform FROM posts WHERE brand_id=? AND deleted_at IS NULL AND ${where} ORDER BY ${order} LIMIT 200`, ctx.brand)

/** What needs a person because of publishing. */
export function attention(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  const now = ctx.now
  const posts = (rows: Row[], key: string, level: Attention['level'], single: string, many: string, to: string, extra: Partial<Attention> = {}) => {
    if (!rows.length) return
    const first = rows[0]
    out.push(
      rows.length === 1
        ? { key: `publish:${key}:${first.id}`, level, title: single, vars: { title: first.title }, to: `/connections?delivery=${first.id}`, action: 'Open', at: first.scheduled_at ?? first.updated_at, need: 'approve', ...extra }
        : { key: `publish:${key}`, level, title: many, vars: { n: rows.length }, to, action: 'Open', at: first.scheduled_at ?? first.updated_at, need: 'approve', ...extra },
    )
  }

  const failed = one(ctx, "delivery='failed' AND status='approved'", 'updated_at DESC')
  const why = failed.length === 1 ? deliverySentence(failed[0].delivery_note, failed[0].delivery_code, failed[0].platform) : null
  posts(failed, 'failed', 'red', '“{title}” was not published', '{n} posts were not published', calendar + 'failed', {
    ...(why ? { note: why.text, vars: { ...why.vars, title: failed[0].title } } : {}),
    // Often only another video or text helps, and that is the work of a writer. The post itself has the button for that.
    need: 'create',
    ...(failed.length === 1 && !can(ctx.actor, ctx.brand, 'approve') ? { to: `/review/${failed[0].id}?from=overview` } : {}),
  })

  // A post that nobody scheduled is not a failure, but it is late. After two weeks nobody is waiting for it any more.
  const missed = one(ctx, `status='approved' AND delivery='none' AND scheduled_at < ${Math.floor(now)} AND scheduled_at > ${Math.floor(now - 14 * DAY)}`)
  posts(missed, 'missed', 'amber', 'The time of “{title}” has passed, and it was not scheduled', '{n} approved posts passed their time and were not scheduled', calendar + 'approved', {
    note: 'Give it a new time, publish it now, or mark it as posted.',
    ...(missed.length === 1 ? { to: `/review/${missed[0].id}?from=overview` } : {}),
  })

  // Approving never publishes. Before the time comes, somebody has to schedule the post, or to put it online by hand where Buffer cannot.
  const soon = `status='approved' AND delivery='none' AND scheduled_at >= ${Math.floor(now)} AND scheduled_at < ${Math.floor(now + 2 * DAY)}`
  const linked = "EXISTS (SELECT 1 FROM accounts a JOIN connections c ON c.id=a.connection_id AND c.removed_at IS NULL WHERE a.id=posts.account_id AND a.external_id IS NOT NULL)"
  const ready = one(ctx, `${soon} AND ${linked}`)
  posts(ready, 'unscheduled', 'amber', '“{title}” is planned for {when}, but nobody scheduled it yet', '{n} approved posts of the next two days are not scheduled yet', calendar + 'approved', {
    note: 'Approved posts go out only when somebody schedules them.',
    action: 'Schedule',
    ...(ready.length === 1 ? { to: `/review/${ready[0].id}?from=overview` } : {}),
  })
  const hand = one(ctx, `${soon} AND NOT ${linked}`)
  posts(hand, 'by-hand', 'amber', 'Post “{title}” by hand {when}', 'Post {n} approved posts by hand in the next two days', calendar + 'approved', {
    note: hand.length === 1 ? 'Its account is not connected. Mark it as posted afterwards.' : 'Their accounts are not connected. Mark them as posted afterwards.',
    ...(hand.length === 1 ? { to: `/review/${hand[0].id}?from=overview` } : {}),
  })

  posts(one(ctx, `delivery='unsure' AND updated_at < ${Math.floor(now - 10 * MINUTE)}`), 'unsure', 'amber', 'We do not know yet whether Buffer has “{title}”', 'For {n} posts we do not know yet whether Buffer has them', '/connections')
  posts(one(ctx, "delivery='scheduled' AND delivery_code='reminded'"), 'reminded', 'amber', 'Post “{title}” by hand, then mark it as posted', '{n} posts wait for you to post them by hand', '/connections')
  posts(one(ctx, `delivery='scheduled' AND delivery_code='no-link' AND scheduled_at < ${Math.floor(now - 6 * HOUR)}`), 'no-link', 'amber', 'Look whether “{title}” is online', '{n} posts were sent, but Buffer gave no link', '/connections', {
    note: deliveryWords('no-link'),
  })
  posts(one(ctx, "delivery='scheduled' AND delivery_code='edited'"), 'edited', 'amber', 'Somebody changed “{title}” in Buffer', 'Somebody changed {n} posts in Buffer', '/connections', { note: deliveryWords('edited') })
  const rewritten = one(ctx, "delivery='live' AND delivery_code='edited'", 'live_at DESC')
  posts(rewritten, 'rewritten', 'red', '“{title}” is online with other words than the approved ones', '{n} posts are online with other words than the approved ones', calendar + 'live', {
    note: 'Somebody changed them in Buffer before they went out.',
    ...(rewritten.length === 1 ? { to: `/review/${rewritten[0].id}` } : {}),
  })
  posts(one(ctx, "delivery='scheduled' AND delivery_code='not-now'"), 'not-now', 'amber', '“{title}” did not go out right away', '{n} posts did not go out right away', '/connections', { note: deliveryWords('not-now') })
  posts(one(ctx, "delivery='waiting' AND delivery_code='full'"), 'full', 'amber', '“{title}” waits, because the Buffer plan is full', '{n} posts wait, because the Buffer plan is full', '/connections')

  // An account can go while posts for it are still planned. They stay where they are, and nothing would say so.
  for (const gone of ctx.db.all(
    `SELECT a.id, a.handle, count(*) AS n, min(p.id) AS post, min(p.title) AS title, min(p.scheduled_at) AS at FROM posts p JOIN accounts a ON a.id=p.account_id
     WHERE p.brand_id=? AND a.archived_at IS NOT NULL AND p.deleted_at IS NULL AND p.delivery<>'live' AND p.status IN ('review','hold','approved') GROUP BY a.id`,
    ctx.brand,
  ))
    out.push({
      key: `publish:stranded:${gone.id}`,
      level: 'amber',
      title: gone.n === 1 ? '“{title}” cannot go out, because the account {handle} was removed' : '{n} posts cannot go out, because the account {handle} was removed',
      vars: { n: gone.n, title: gone.title, handle: gone.handle },
      note: 'Choose another account first.',
      to: gone.n === 1 ? `/review/${gone.post}` : `/calendar?account=${gone.id}`,
      action: 'Open',
      at: gone.at ?? undefined,
      need: 'create',
    })

  const today = now
  for (const row of connectionRows(ctx)) {
    const shared = row.brand_id === ''
    const about = { to: '/connections', action: 'Open', need: 'manage' as const }
    if (row.state === 'trouble' && row.trouble !== 'busy') {
      out.push({ key: `publish:connection:${row.id}`, level: 'red', title: row.trouble === 'silent' ? 'Buffer does not answer' : 'Buffer needs a new key', note: deliveryWords(row.trouble), at: row.checked_at, ...about })
      continue
    }
    const expiry = expiryOf(row)
    if (expiry !== null && expiry - today < 14 * DAY) {
      const days = Math.max(1, Math.ceil((expiry - today) / DAY))
      out.push(
        expiry <= today
          ? { key: `publish:expiry:${row.id}`, level: 'red', title: 'The Buffer key has expired', note: 'Make a new one in Buffer, so posts keep going out.', at: expiry, ...about }
          : { key: `publish:expiry:${row.id}`, level: 'amber', title: days === 1 ? 'The Buffer key stops working within a day' : 'The Buffer key stops working in {days} days', vars: { days }, note: shared ? 'All brands use this key.' : 'Make a new one in Buffer before that.', at: expiry, ...about },
      )
    }
  }
  for (const account of ctx.db.all(
    `SELECT id, handle, platform, external FROM accounts WHERE brand_id=? AND archived_at IS NULL AND external_id IS NOT NULL
       AND (json_extract(external,'$.disconnected') OR json_extract(external,'$.locked') OR (json_extract(external,'$.paused') AND EXISTS (SELECT 1 FROM posts p WHERE p.account_id = accounts.id AND p.delivery='scheduled')))`,
    ctx.brand,
  )) {
    const channel = JSON.parse(account.external)
    out.push({
      key: `publish:account:${account.id}`,
      level: blockOf(channel) ? 'red' : 'amber',
      title: '{handle} needs a look in Buffer',
      vars: { handle: account.handle },
      note: deliveryWords(blockOf(channel) || 'paused'),
      to: '/connections',
      action: 'Open',
      need: 'approve',
    })
  }
  return out
}
