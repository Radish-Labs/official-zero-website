import type { Ctx } from '../../core/ctx.ts'
import { say, todoVars, wib } from '../../core/tools.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import type { PostCard } from '../../../shared/posts.ts'
import { HOUR } from '../../../shared/time.ts'
import type { Attention } from '../../../shared/types.ts'

/** What an app hears of the overview. The briefing says it in the same words, so that an app never reads two lists that differ. */

const LEVEL = { red: 'urgent', amber: 'soon', info: 'good to know' } as const

/** What needs a person. `when` is the moment that it is about: some things wait since then, others are planned for it. */
export const sayTodo = (ctx: Pick<Ctx, 'app' | 'brand'>, items: Attention[]) =>
  items.map((item) => ({
    how: LEVEL[item.level],
    what: say(item.title, todoVars(item)),
    note: item.note ? say(item.note, todoVars(item)) : undefined,
    when: item.day ?? wib(item.at) ?? undefined,
    open: `${ctx.app.config.origin}/${ctx.brand}${item.to}`,
  }))

export const sayPost = (p: PostCard) => ({ post_id: p.id, title: p.title, platform: PLATFORMS[p.platform].name, account: p.handle, status: p.board, scheduled_for: wib(p.scheduledAt) })

/** Out of the posts of a week those that are still to come, each one short enough that a full week fits in one answer. */
export const sayWeek = (ctx: Pick<Ctx, 'now'>, posts: PostCard[]) => posts.filter((p) => p.board !== 'live' && (p.scheduledAt ?? 0) >= ctx.now - HOUR).map(sayPost)
