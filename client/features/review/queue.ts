import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import type { PostCard, PostFull } from '../../../shared/posts.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { addDays, dayOf, type Day } from '../../../shared/time.ts'
import { arrange } from './order.ts'

type Answer = { items?: PostCard[]; posts?: PostCard[]; waiting?: PostCard[] }
export type Filter = { board: string; campaign: string; account: string }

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

  // The calendar can also filter by all accounts of one network.
  const network = filter.account in PLATFORMS ? filter.account : ''
  let path: string | null = null
  if (narrow) {
    const query = new URLSearchParams({ limit: '200' })
    const board = filter.board || (id ? '' : 'review')
    if (board) query.set('board', board)
    if (filter.campaign) query.set('campaign', filter.campaign)
    if (filter.account && !network) query.set('account', filter.account)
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
    const fresh = [...(list.data?.waiting ?? []), ...(list.data?.items ?? list.data?.posts ?? [])].filter((card) => !network || card.platform === network)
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
