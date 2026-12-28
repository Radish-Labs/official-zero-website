import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import type { PostCard, PostFull } from '../../../shared/posts.ts'
import { addDays, dayOf, type Day } from '../../../shared/time.ts'

type Answer = { items?: PostCard[]; posts?: PostCard[]; waiting?: PostCard[] }
export type Filter = { board: string; campaign: string; account: string }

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

/**
 * The posts of this visit: the ones that a list or filter gave, or everything around the post that was opened first. Posts that
 * were decided here stay in their place with their new status, although the server no longer counts them as “to review”.
 */
export function useQueue({ id, current, filter }: { id?: string; current?: PostFull; filter: Filter }) {
  const at = useAt()
  const [turn, redraw] = useReducer((n: number) => n + 1, 0)
  const narrow = !id || !!(filter.board || filter.campaign || filter.account)
  const key = narrow ? JSON.stringify([filter.board || (id ? '' : 'review'), filter.campaign, filter.account]) : 'around'
  const memory = useRef({ key: '', order: [] as string[], cards: new Map<string, PostCard>(), decided: new Set<string>() })

  const [around, setAround] = useState<Day | null>(null)
  const day = current ? dayOf(current.liveAt ?? current.scheduledAt ?? Date.now()) : null
  useEffect(() => {
    if (day && !around) setAround(day)
  }, [day, around])

  let path: string | null = null
  if (narrow) {
    const query = new URLSearchParams({ limit: '200' })
    const board = filter.board || (id ? '' : 'review')
    if (board) query.set('board', board)
    if (filter.campaign) query.set('campaign', filter.campaign)
    if (filter.account) query.set('account', filter.account)
    path = at(`/posts?${query}`)
  } else if (around) path = at(`/board?from=${addDays(around, -14)}&to=${addDays(around, 35)}`)
  const list = useApi<Answer>(path)

  const items = useMemo(() => {
    const kept = memory.current
    // The old row stays on the screen until the new one is there.
    if (kept.key !== key && list.data) Object.assign(kept, { key, order: [] })
    const put = (card: PostCard) => {
      // A slow list may still hold a post as it was before the last decision.
      if ((kept.cards.get(card.id)?.version ?? 0) <= card.version) kept.cards.set(card.id, card)
    }
    const fresh = [...(list.data?.waiting ?? []), ...(list.data?.items ?? list.data?.posts ?? [])]
    fresh.forEach(put)
    if (current) put(current)
    if (list.data) kept.order = arrange(kept.order, kept.cards, fresh, (one) => kept.decided.has(one) || one === id)
    if (current && !kept.order.includes(current.id)) kept.order = arrange(kept.order, kept.cards, [current], () => true)
    return kept.order.map((one) => kept.cards.get(one)!)
  }, [list.data, current, key, id, turn])

  return {
    items,
    ready: !!list.data,
    error: list.error,
    reload: list.reload,
    /** Shows the newest state of a post. One that was just decided keeps its place; after an Undo the list decides again. */
    put(post: PostFull, decided?: boolean) {
      memory.current.cards.set(post.id, post)
      if (decided) memory.current.decided.add(post.id)
      else if (decided === false) memory.current.decided.delete(post.id)
      redraw()
    },
    drop(gone: string) {
      memory.current.decided.delete(gone)
      memory.current.order = memory.current.order.filter((one) => one !== gone)
      memory.current.cards.delete(gone)
      redraw()
    },
  }
}

/** The next post that still waits for a decision: first the later ones, then the ones before. */
export function nextToReview(items: PostCard[], id: string): PostCard | undefined {
  const at = items.findIndex((post) => post.id === id)
  return [...items.slice(at + 1), ...items.slice(0, Math.max(0, at))].find((post) => post.board === 'review' && post.id !== id)
}
