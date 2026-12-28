import type { Ctx } from '../../core/ctx.ts'
import type { Values } from '../../../shared/metrics.ts'
import type { Day } from '../../../shared/time.ts'

/** What the rest of the app may ask about results. A number that nobody reported is null or absent, never zero. */
export type Span = { from: Day; to: Day }

/** Lifetime results of posts, by post id. */
export function postValues(ctx: Ctx, postIds: string[]): Map<string, Values> {
  void ctx
  void postIds
  return new Map()
}
/** What happened in a period, by account id. Reach is only there when the network gave one number for exactly this period. */
export function accountValues(ctx: Ctx, span: Span, accountId?: string): Map<string, Values> {
  void ctx
  void span
  void accountId
  return new Map()
}
/** Visits, carts, checkouts and handoffs that our websites counted. */
export function siteValues(ctx: Ctx, span: Span): { brand: Values; byLink: Map<string, Values>; byPage: Map<string, Values> } {
  void ctx
  void span
  return { brand: {}, byLink: new Map(), byPage: new Map() }
}
/** Stores values that a provider, a file or a person gave. Each caller says its source; a later reading of the same day replaces the earlier one. */
export type Point = { subject: 'account' | 'post' | 'stream' | 'campaign' | 'link'; subjectId: string; accountId?: string | null; metric: string; kind: 'day' | 'total'; day: Day; value: number }
export function savePoints(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, source: string, points: Point[]): void {
  for (const p of points)
    ctx.db.run(
      `INSERT INTO metric_points (brand_id, subject, subject_id, account_id, metric, kind, day, value, source, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (subject, subject_id, metric, kind, day) DO UPDATE SET value=excluded.value, source=excluded.source, read_at=excluded.read_at`,
      ctx.brand, p.subject, p.subjectId, p.accountId ?? null, p.metric, p.kind, p.day, p.value, source, ctx.now,
    )
}
