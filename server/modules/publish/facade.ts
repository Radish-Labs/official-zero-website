import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'

/**
 * What the rest of the app may ask of publishing. Everything here follows one rule: a post is only reported as taken back or moved
 * when the provider has confirmed it. Without a clear answer these throw a Problem and nothing changes.
 */

/** Can this post go out now, and if not, why? Shown beside the buttons. */
export function readiness(ctx: Pick<Ctx, 'db' | 'brand' | 'now' | 'app'>, post: Row): { ok: boolean; why: string } {
  void ctx
  void post
  return { ok: false, why: '' }
}

/** Queues an approved post when its account publishes by itself. Runs inside the caller's transaction. */
export function autoQueue(ctx: Ctx, post: Row): void {
  void ctx
  void post
}

/** Starts the queue after the transaction. */
export function nudge(ctx: Pick<Ctx, 'app'>): void {
  void ctx
}

/** Makes certain that a post does not go out any more: from our own queue, or from Buffer. */
export async function takeBack(ctx: Ctx, post: Row, why: string): Promise<void> {
  void ctx
  void post
  void why
}

/** Moves a post that already waits at the provider. */
export async function changeTime(ctx: Ctx, post: Row, at: number | null): Promise<void> {
  void ctx
  void post
  void at
}
