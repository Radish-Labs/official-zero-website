import { can } from '../../core/actor.ts'
import { guard, type Ctx } from '../../core/ctx.ts'
import { check } from '../../core/errors.ts'
import type { Platform } from '../../../shared/platforms.ts'

export type ActivityLine = {
  id: number
  at: number
  by: { type: 'user' | 'agent' | 'system'; name: string; person: string | null }
  action: string
  target: { type: string; id: string; name: string }
  note: string
  /** Only for a post that did not go out. With it the page can say whose words the note holds. */
  delivery?: { code: string; platform: Platform }
  /** Nobody pressed Delete. The next try of the same draft took the place of this post. */
  replaced?: true
}
export type ActivityFilter = { who?: string; person?: string; kind?: string; before?: string }

const WHO = ['user', 'agent', 'system']

/** What people and apps changed in this brand, newest first. A manager sees everything, everybody else what they and their apps did. */
export function activity(ctx: Ctx, input: ActivityFilter = {}): { items: ActivityLine[]; more: boolean; all: boolean; people: { id: string; name: string }[] } {
  guard(ctx, 'view')
  check(!input.who || WHO.includes(input.who), 'Choose people or apps.')
  const all = can(ctx.actor, ctx.brand, 'manage')
  const person = all ? input.person || '' : ctx.actor.type === 'agent' ? ctx.actor.userId : ctx.actor.id
  // The place of a line is its time and then its number, so that a page starts exactly where the last one ended.
  const [at = Number.MAX_SAFE_INTEGER, id = 0] = /^\d+\.\d+$/.test(input.before ?? '') ? input.before!.split('.').map(Number) : []
  const rows = ctx.db.all(
    `SELECT a.id, a.at, a.actor_type, a.actor_name, a.action, a.target_type, a.target_id, a.target_name, a.note, u.name AS person, json_extract(a.detail, '$.code') AS code, c.platform, a.action = 'post.deleted' AND json_extract(a.detail, '$.next') IS NOT NULL AS replaced
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN posts p ON a.action = 'post.not-published' AND p.id = a.target_id LEFT JOIN accounts c ON c.id = p.account_id
     WHERE a.brand_id = ? AND (a.at, a.id) < (?, ?) AND (? = '' OR a.actor_type = ?) AND (? = '' OR a.user_id = ?) AND (? = '' OR a.target_type = ?)
     ORDER BY a.at DESC, a.id DESC LIMIT 41`,
    ctx.brand,
    at, id,
    input.who ?? '', input.who ?? '',
    person, person,
    input.kind ?? '', input.kind ?? '',
  )
  return {
    items: rows.slice(0, 40).map((r) => ({
      id: r.id,
      at: r.at,
      by: { type: r.actor_type, name: r.actor_name, person: r.person },
      action: r.action,
      target: { type: r.target_type, id: r.target_id, name: r.target_name },
      note: r.note,
      ...(r.platform && { delivery: { code: r.code, platform: r.platform } }),
      ...(r.replaced && { replaced: true }),
    })),
    more: rows.length > 40,
    all,
    people: all
      ? (ctx.db.all('SELECT DISTINCT u.id, u.name FROM users u WHERE u.id IN (SELECT user_id FROM memberships WHERE brand_id=?) OR u.is_owner=1 ORDER BY u.name COLLATE NOCASE', ctx.brand) as { id: string; name: string }[])
      : [],
  }
}
