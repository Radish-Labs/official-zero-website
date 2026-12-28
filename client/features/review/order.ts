import type { PostCard, PostFull } from '../../../shared/posts.ts'
import type { Account } from '../../../shared/types.ts'
import { MINUTE } from '../../../shared/time.ts'

const timeOf = (post: PostCard) => post.liveAt ?? post.scheduledAt ?? Infinity
const inOrder = (a: PostCard, b: PostCard) => (timeOf(a) === timeOf(b) ? a.id.localeCompare(b.id) : timeOf(a) - timeOf(b))

/** The order in which somebody goes through the posts. It only grows, so nothing jumps while they are at it. */
export function arrange(old: string[], cards: Map<string, PostCard>, fresh: PostCard[], stays: (id: string) => boolean): string[] {
  const here = new Set(fresh.map((card) => card.id))
  const order = old.filter((id) => here.has(id) || stays(id))
  const known = new Set(order)
  for (const card of [...fresh].sort(inOrder)) {
    if (known.has(card.id)) continue
    const mine = cards.get(card.id) ?? card
    const place = order.findIndex((id) => inOrder(mine, cards.get(id)!) < 0)
    order.splice(place < 0 ? order.length : place, 0, card.id)
    known.add(card.id)
  }
  return order
}

/** The next post that still waits for a decision: first the later ones, then the ones before. */
export function nextToReview(items: PostCard[], id: string): PostCard | undefined {
  const at = items.findIndex((post) => post.id === id)
  return [...items.slice(at + 1), ...items.slice(0, Math.max(0, at))].find((post) => post.board === 'review' && post.id !== id)
}

const DECISIONS = ['approved', 'sent_back', 'held', 'released']
/** What Buffer reports. It does not change what people decided. */
const REPORTS = ['queued', 'scheduled', 'reminded', 'live', 'failed', 'taken_back', 'rewritten', 'corrected', 'unmarked']
/** Your own last decision, while the server still lets you take it back. */
export function undoable(post: Pick<PostFull, 'events' | 'delivery'>, person: string) {
  const last = post.events.find((event) => !REPORTS.includes(event.kind))
  return last && DECISIONS.includes(last.kind) && last.by.id === person && Date.now() - last.at < 9.5 * MINUTE && post.delivery !== 'live' ? last : null
}

/**
 * Approving never publishes. These are the approved posts that nobody scheduled yet: the ones that Buffer can take now, the ones that
 * somebody has to put online by hand at their time, and the ones without a time ahead of them.
 */
export type Unscheduled = { ready: PostCard[]; hand: PostCard[]; timeless: PostCard[] }
export function unscheduled(posts: PostCard[], accounts: Pick<Account, 'id' | 'linked' | 'connection'>[] | undefined, now: number): Unscheduled {
  const open = posts.filter((post) => post.board === 'approved').sort(inOrder)
  const ahead = (post: PostCard) => post.scheduledAt !== null && post.scheduledAt > now + MINUTE
  const linked = new Map(accounts?.map((account) => [account.id, account.linked && !!account.connection]))
  return {
    ready: open.filter((post) => ahead(post) && linked.get(post.accountId) === true),
    hand: open.filter((post) => ahead(post) && linked.get(post.accountId) === false),
    timeless: open.filter((post) => !ahead(post)),
  }
}

/** Where “close” goes: `from=calendar`, `from=campaigns/ca_1` or a whole address inside this brand. Nothing outside of it. */
export function wayBack(brand: string, from: string | null): string {
  const path = !from || /[:\\]|\/\/|\.\./.test(from) ? '' : from.startsWith('/') ? from : `/${brand}/${from}`
  return (path === `/${brand}` || path.startsWith(`/${brand}/`)) && !path.startsWith(`/${brand}/review`) ? path : `/${brand}/calendar`
}
