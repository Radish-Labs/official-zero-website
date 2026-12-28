import type { BrandId } from '../../shared/brands.ts'
import type { Need, Scope } from '../../shared/access.ts'
import type { App } from './app.ts'
import type { Db } from './db.ts'
import { requireBrand, requireScope, stampOf, type Actor } from './actor.ts'
import { noted } from './trace.ts'

/** What a service function works with. `brand` is the only brand it may touch. */
export type Ctx = {
  app: App
  db: Db
  actor: Actor
  brand: BrandId
  now: number
}

/** The first line of every service function: who may do this, and which scope an agent needs for it. */
export function guard(ctx: Ctx, need: Need, scope?: Scope) {
  requireBrand(ctx.actor, ctx.brand, need)
  if (scope) requireScope(ctx.actor, scope)
}

export type Area = 'posts' | 'accounts' | 'assets' | 'campaigns' | 'pages' | 'live' | 'metrics' | 'profit' | 'team' | 'agents'

/** Tells open pages which part of a brand has changed. */
export function touch(ctx: { db: Db; brand: BrandId }, ...areas: Area[]) {
  for (const area of new Set(areas)) {
    ctx.db.run(
      'INSERT INTO pulses (brand_id, area, version) VALUES (?, ?, 1) ON CONFLICT (brand_id, area) DO UPDATE SET version = version + 1',
      ctx.brand,
      area,
    )
  }
}

/** The activity log. It is written in the same transaction as the change, and nothing in the app edits or deletes it. */
export function audit(
  ctx: { db: Db; brand?: BrandId; actor: Actor; now: number },
  action: string,
  target: { type: string; id: string; name?: string },
  note = '',
  detail?: object,
) {
  const stamp = stampOf(ctx.actor)
  ctx.db.run(
    `INSERT INTO audit_log (at, brand_id, actor_type, actor_id, actor_name, user_id, action, target_type, target_id, target_name, note, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.now,
    ctx.brand ?? null,
    stamp.type,
    stamp.id,
    stamp.name,
    stamp.type === 'agent' ? stamp.userId! : stamp.type === 'user' ? stamp.id : null,
    action,
    target.type,
    target.id,
    target.name ?? '',
    note,
    detail === undefined ? null : JSON.stringify(detail),
  )
  noted(ctx.db, action, target.id, detail)
}
