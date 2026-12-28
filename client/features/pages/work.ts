import { useEffect, useReducer, useRef, useState } from 'react'
import { api, refresh, send, type ApiError } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import type { PageDoc, PageFull } from '../../../shared/pages.ts'

export type SaveState = 'saved' | 'waiting' | 'saving' | 'offline' | 'refused' | 'stale'

/**
 * The page that somebody is writing. Every change is saved by itself a moment later. While a save is on its way people go on typing;
 * what they typed goes with the next one. When somebody else changed the page in the meantime, nothing is overwritten: the person
 * decides which version stays. Who only reads gets the new version by itself.
 */
export function useWork(first: PageFull) {
  const at = useAt()
  const [page, setPage] = useState(first)
  const [doc, setDoc] = useState(first.doc)
  const [state, setState] = useState<SaveState>('saved')
  const [problem, setProblem] = useState('')
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  // `sent` is on its way, or nobody knows whether it arrived. It goes once more before anything new does. Otherwise the page would take its
  // own words for somebody else's.
  const now = useRef({ page: first, doc: first.doc, saved: first.doc, tries: 0, sent: null as { doc: PageDoc; change: object } | null })
  const past = useRef<PageDoc[]>([])
  const future = useRef<PageDoc[]>([])
  const last = useRef({ key: '', at: 0 })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const running = useRef<Promise<boolean> | null>(null)
  const dirty = () => now.current.doc !== now.current.saved || !!now.current.sent

  const later = (ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), ms)
  }
  const failed = (error: ApiError) => {
    if (error.status === 0 || error.status === 429 || error.status >= 500 || error.code === 'running') {
      setState('offline')
      later(Math.min(30_000, 3000 * ++now.current.tries))
      return false
    }
    now.current.sent = null
    if (error.code === 'stale') setState('stale')
    else {
      setState('refused')
      setProblem(error.message)
    }
    return false
  }
  const save = (): Promise<boolean> => {
    clearTimeout(timer.current)
    if (running.current) return running.current.then((ok) => (ok && dirty() ? save() : ok))
    if (!dirty()) return Promise.resolve(true)
    const { page, doc, saved } = now.current
    const parts = Object.fromEntries(Object.entries(doc).filter(([key, value]) => value !== saved[key as keyof PageDoc]))
    const sent = (now.current.sent ??= { doc, change: { version: page.version, ...parts } })
    setState('saving')
    running.current = send<PageFull>('PATCH', at(`/pages/${page.id}`), sent.change)
      .then((next) => {
        now.current = { ...now.current, page: next, saved: sent.doc, tries: 0, sent: null }
        setPage(next)
        if (dirty()) (setState('waiting'), later(700))
        else setState('saved')
        return true
      }, failed)
      .finally(() => (running.current = null))
    return running.current
  }

  const put = (next: PageDoc) => {
    now.current.doc = next
    setDoc(next)
    setState((old) => (old === 'stale' ? old : 'waiting'))
    later(900)
  }
  /** Letters typed into one field are one step for Undo. */
  const change = (next: (doc: PageDoc) => PageDoc, key = '') => {
    const before = now.current.doc
    const after = next(before)
    if (after === before) return
    const same = !!key && last.current.key === key && Date.now() - last.current.at < 1500
    if (!same) past.current = [...past.current.slice(-99), before]
    last.current = { key, at: Date.now() }
    future.current = []
    put(after)
  }
  const step = (from: typeof past, to: typeof past) => {
    const next = from.current.at(-1)
    if (!next) return
    from.current = from.current.slice(0, -1)
    to.current = [...to.current, now.current.doc]
    last.current.key = ''
    put(next)
    redraw()
  }

  /** Takes over what the server answered. What somebody typed meanwhile stays. */
  const adopt = (next: PageFull) => {
    const clean = !dirty()
    now.current.page = next
    setPage(next)
    if (clean) {
      now.current.doc = now.current.saved = next.doc
      setDoc(next.doc)
      setState('saved')
    }
  }
  const load = () => api<PageFull>(at(`/pages/${first.id}`))
  /** An approval or somebody else's change shows up while the page is open. */
  const look = () => {
    if (document.hidden || dirty() || running.current) return
    load().then((next) => {
      const { version, check } = now.current.page
      if (dirty() || running.current || next.version < version || (next.version === version && next.check === check)) return
      adopt(next)
    }, () => {})
  }

  useEffect(() => {
    const every = setInterval(look, 20_000)
    window.addEventListener('focus', look)
    const leave = (event: BeforeUnloadEvent) => dirty() && event.preventDefault()
    window.addEventListener('beforeunload', leave)
    return () => {
      clearInterval(every)
      window.removeEventListener('focus', look)
      window.removeEventListener('beforeunload', leave)
      // Leaving saves the last letters too.
      void save().then(() => refresh(at('/pages')))
      clearTimeout(timer.current)
    }
  }, [])

  return {
    page,
    doc,
    state,
    problem,
    change,
    flush: save,
    adopt,
    latest: () => now.current.page,
    undo: () => step(past, future),
    redo: () => step(future, past),
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    /** Somebody else was faster: take theirs. */
    theirs: async () => {
      const next = await load()
      past.current = [...past.current.slice(-99), now.current.doc]
      now.current = { ...now.current, page: next, doc: next.doc, saved: next.doc, sent: null }
      setPage(next)
      setDoc(next.doc)
      setState('saved')
    },
    /** Or keep ours. Theirs stays in the history as its own version. */
    ours: async () => {
      const next = await load()
      now.current = { ...now.current, page: next, saved: next.doc, sent: null }
      setState('waiting')
      return save()
    },
    /** The server knows a newer version. Whoever is writing chooses, everybody else gets to see it. */
    catchUp: async () => (dirty() ? setState('stale') : adopt(await load())),
  }
}
export type Work = ReturnType<typeof useWork>
