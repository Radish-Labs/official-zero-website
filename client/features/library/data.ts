import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { remember } from './tile.tsx'
import type { Asset } from '../../../shared/types.ts'

export type Kinds = 'all' | 'image' | 'video' | 'unused' | 'archived'
export type Filter = { q: string; kind: Kinds; tag: string }
type Answer = { items: Asset[]; more: boolean }

/** The library page by page. The first page stays fresh by itself, and the older ones are added below it. */
export function useLibrary({ q, kind, tag }: Filter) {
  const at = useAt()
  const words = useSlow(q)
  const query = new URLSearchParams()
  if (words.trim()) query.set('q', words.trim())
  if (kind === 'image' || kind === 'video') query.set('kind', kind)
  if (kind === 'unused') query.set('unused', '1')
  if (kind === 'archived') query.set('archived', '1')
  if (tag) query.set('tag', tag)
  const path = at(`/assets${query.size ? '?' + query : ''}`)
  const first = useApi<Answer>(path, { keep: true })
  const [older, setOlder] = useState<{ path: string; items: Asset[]; more: boolean } | null>(null)
  const [loading, setLoading] = useState(false)
  const mine = older?.path === path ? older : null
  const items = useMemo(() => {
    const top = first.data?.items ?? []
    const known = new Set(top.map((one) => one.id))
    return [...top, ...(mine?.items ?? []).filter((one) => !known.has(one.id))]
  }, [first.data, mine])
  useEffect(() => remember(items), [items])
  const last = items.at(-1)
  const more = mine ? mine.more : !!first.data?.more
  const next = useCallback(async () => {
    if (loading || !more || !last) return
    setLoading(true)
    try {
      const answer = await api<Answer>(`${path}${path.includes('?') ? '&' : '?'}before=${last.createdAt}&beforeId=${last.id}`)
      setOlder((old) => ({ path, items: [...(old?.path === path ? old.items : []), ...answer.items], more: answer.more }))
    } finally {
      setLoading(false)
    }
  }, [loading, more, last, path])
  /** Shows a change at once, before the server is asked again. */
  const patch = (id: string, change: Partial<Asset> | null) => {
    const apply = (list: Asset[]) => (change ? list.map((one) => (one.id === id ? { ...one, ...change } : one)) : list.filter((one) => one.id !== id))
    first.set((old) => ({ items: apply(old?.items ?? []), more: old?.more ?? false }))
    setOlder((old) => old && { ...old, items: apply(old.items) })
  }
  const put = (asset: Asset) => first.set((old) => ({ items: [asset, ...(old?.items ?? []).filter((one) => one.id !== asset.id)], more: old?.more ?? false }))
  return { items, more, next, loading, ready: first.data !== undefined, error: first.data === undefined ? first.error : null, reload: first.reload, patch, put }
}

/** Waits until somebody stops typing. */
function useSlow(value: string) {
  const [slow, setSlow] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(value), value ? 220 : 0)
    return () => clearTimeout(timer)
  }, [value])
  return slow
}
export const useTags = () => {
  const at = useAt()
  return useApi<{ tag: string; n: number }[]>(at('/assets/tags')).data ?? []
}
