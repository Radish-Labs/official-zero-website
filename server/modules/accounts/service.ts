import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { requirePerson } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { PLATFORMS, isPlatform, type Platform } from '../../../shared/platforms.ts'
import type { Account } from '../../../shared/types.ts'
import { cut } from '../../../shared/text.ts'

const LIST = `SELECT a.*, c.provider, c.label AS connection_label, c.state AS connection_state, c.trouble AS connection_trouble
  FROM accounts a LEFT JOIN connections c ON c.id = a.connection_id AND c.removed_at IS NULL`

export const toAccount = (row: Row): Account => ({
  id: row.id,
  platform: row.platform,
  platformName: PLATFORMS[row.platform as Platform]?.name ?? row.platform,
  handle: row.handle,
  name: row.name,
  url: row.url,
  auto: !!row.auto_publish,
  slots: json(row.slots, []),
  connection: row.connection_id && row.provider ? { id: row.connection_id, provider: row.provider, label: row.connection_label, state: row.connection_state, trouble: row.connection_trouble } : null,
  linked: !!row.external_id,
  channel: json(row.external, {}),
  archived: !!row.archived_at,
})

export function listAccounts(ctx: Ctx, alsoArchived = false): Account[] {
  guard(ctx, 'view', 'read')
  return ctx.db.all(`${LIST} WHERE a.brand_id=? AND (? OR a.archived_at IS NULL) ORDER BY a.sort, a.created_at, a.id`, ctx.brand, alsoArchived ? 1 : 0).map(toAccount)
}

export function getAccount(ctx: Ctx, id: string): Account {
  guard(ctx, 'view', 'read')
  return toAccount(ctx.db.get(`${LIST} WHERE a.id=? AND a.brand_id=?`, id, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing'))
}

const cleanHandle = (value: string) => {
  const handle = value.normalize('NFC').replace(/[\s\u0000-\u001f]+/g, ' ').trim().replace(/^@+/, '')
  check(handle.length >= 1 && handle.length <= 80, 'Enter the name of the account, for example @zerofoods.id.')
  return handle
}
const cleanSlots = (slots: string[]) => {
  check(slots.every((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)), 'Write times as 19:00.')
  return JSON.stringify([...new Set(slots)].sort().slice(0, 12))
}
const cleanUrl = (value: string) => {
  if (!value.trim()) return ''
  check(/^https:\/\/[^\s"'<>]+$/.test(value.trim()) && value.length <= 300, 'This link does not look right. Start it with https://')
  return value.trim()
}

/** An account can be added by hand, so a team can plan and review before anything is connected. */
export function addAccount(ctx: Ctx, input: { platform: string; handle: string; name?: string; url?: string; slots?: string[] }): Account {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  check(isPlatform(input.platform), 'Choose a platform.')
  const handle = cleanHandle(input.handle)
  check(!ctx.db.get('SELECT 1 FROM accounts WHERE brand_id=? AND platform=? AND handle=? COLLATE NOCASE AND archived_at IS NULL', ctx.brand, input.platform, handle), 'This account is already here.', 409)
  const id = newId('ac')
  ctx.db.tx(() => {
    ctx.db.run(
      'INSERT INTO accounts (id, brand_id, platform, handle, name, url, slots, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT coalesce(max(sort), 0) + 1 FROM accounts WHERE brand_id=?), ?)',
      id, ctx.brand, input.platform, handle, cut((input.name ?? '').trim(), 80), cleanUrl(input.url ?? ''), cleanSlots(input.slots ?? []), ctx.brand, ctx.now,
    )
    audit(ctx, 'account.added', { type: 'account', id, name: handle })
    touch(ctx, 'accounts')
  })
  return getAccount(ctx, id)
}

export function changeAccount(ctx: Ctx, id: string, input: { handle?: string; name?: string; url?: string; slots?: string[]; auto?: boolean; archived?: boolean }): Account {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const row = ctx.db.get('SELECT * FROM accounts WHERE id=? AND brand_id=?', id, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
  if (input.archived) {
    const open = ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM posts WHERE account_id=? AND deleted_at IS NULL AND delivery IN ('waiting','sending','unsure','scheduled')", id)!.n
    check(!open, '{n} posts are still waiting to go out on this account. Take them back first.', 409, { n: open })
  }
  ctx.db.tx(() => {
    ctx.db.run(
      'UPDATE accounts SET handle=?, name=?, url=?, slots=?, auto_publish=?, archived_at=? WHERE id=?',
      input.handle === undefined ? row.handle : cleanHandle(input.handle),
      input.name === undefined ? row.name : cut(input.name.trim(), 80),
      input.url === undefined ? row.url : cleanUrl(input.url),
      input.slots === undefined ? row.slots : cleanSlots(input.slots),
      input.archived ? 0 : input.auto === undefined ? row.auto_publish : input.auto ? 1 : 0,
      input.archived === undefined ? row.archived_at : input.archived ? ctx.now : null,
      id,
    )
    const action = input.archived ? 'account.removed' : input.auto !== undefined && !!input.auto !== !!row.auto_publish ? (input.auto ? 'account.auto-on' : 'account.auto-off') : 'account.changed'
    audit(ctx, action, { type: 'account', id, name: row.handle })
    touch(ctx, 'accounts', 'posts')
  })
  return getAccount(ctx, id)
}
