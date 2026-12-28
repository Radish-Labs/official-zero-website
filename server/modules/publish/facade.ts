import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import * as outbox from './outbox.ts'

/**
 * What the rest of the app may ask of publishing. Everything here follows one rule: a post is only reported as taken back or moved
 * when the provider has confirmed it. Without a clear answer these throw a Problem and nothing changes.
 */

/** Can this post go out now, and if not, why? Shown beside the buttons. */
export function readiness(ctx: Pick<Ctx, 'db' | 'brand' | 'now' | 'app'>, post: Row): { ok: boolean; why: string } {
  const why = outbox.whyNot(ctx, post)
  return { ok: !why, why }
}

/** Queues an approved post when its account publishes by itself. Runs inside the caller's transaction. `moved`: it has another time now. */
export function autoQueue(ctx: Ctx, post: Row, moved = false): void {
  outbox.autoQueue(ctx, post, moved)
}

/** After an Undo: back in line when it stood there before, whoever had put it there. Only for a person who may schedule. */
export function requeue(ctx: Ctx, post: Row, before: string | undefined): void {
  outbox.requeue(ctx, post, before)
}

/** Starts the queue after the transaction. */
export function nudge(ctx: Pick<Ctx, 'app'>): void {
  if (ctx.app.db.get("SELECT 1 FROM deliveries WHERE state='waiting' LIMIT 1")) outbox.wake(ctx.app)
}

/** Makes certain that a post does not go out any more: from our own queue, or from Buffer. */
export async function takeBack(ctx: Ctx, post: Row, why: string): Promise<void> {
  await outbox.pull(ctx, post.id, why)
}

/** Moves a post that already waits at the provider. */
export async function changeTime(ctx: Ctx, post: Row, at: number | null): Promise<void> {
  if (at === null) await outbox.pull(ctx, post.id, 'no date')
  else await outbox.retime(ctx, post.id, at)
}
