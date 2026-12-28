import { useEffect, useReducer, useRef, useState } from 'react'
import { api, refresh, send, type ApiError } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import type { PageDoc, PageFull } from '../../../shared/pages.ts'

export type SaveState = 'saved' | 'waiting' | 'saving' | 'offline' | 'refused' | 'stale'

const same = (a: PageDoc, b: PageDoc) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The page that somebody is writing. Every change is saved by itself a moment later. While a save is on its way people go on typing;
 * what they typed goes with the next one. When somebody else changed the page in the meantime, nothing is overwritten: the person
 * decides which version stays. Who only reads gets the new version by itself, and `replaced` keeps what they had read until then.
 */
export function useWork(first: PageFull) {
  const at = useAt()
  const [page, setPage] = useState(first)
  const [doc, setDoc] = useState(first.doc)
  const [state, setState] = useState<SaveState>('saved')
  const [problem, setProblem] = useState('')
  const [replaced, setReplaced] = useState<PageDoc | null>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const now = useRef({ page: first, doc: first.doc, saved: first.doc, tries: 0, gone: false })
  const past = useRef<PageDoc[]>([])
  const future = useRef<PageDoc[]>([])
  const last = useRef({ key: '', at: 0 })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const running = useRef<Promise<boolean> | null>(null)
  const dirty = () => now.current.doc !== now.current.saved

  const later = (ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), ms)
  }
  const failed = (error: ApiError) => {
    if (error.code === 'stale') setState('stale')
    else if (error.status === 0 || error.status === 429 || error.status >= 500) {
      setState('offline')
      later(Math.min(30_000, 3000 * ++now.current.tries))
    } else {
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
    setState('saving')
    running.current = send<PageFull>('PATCH', at(`/pages/${page.id}`), { version: page.version, ...parts })
      .then((next) => {
        now.current = { ...now.current, page: next, saved: doc, tries: 0 }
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
  /** Somebody else's words take the place of the ones on the screen. */
  const notice = (next: PageFull) => {
    const before = now.current.page.doc
    setReplaced((read) => (same(read ?? before, next.doc) ? null : (read ?? before)))
  }
  /** An approval or somebody else's change shows up while the page is open. */
  const look = () => {
    if (document.hidden || dirty() || running.current) return
    load().then((next) => {
      const { version, check } = now.current.page
      if (dirty() || running.current || next.version < version || (next.version === version && next.check === check)) return
      notice(next)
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
      notice(next)
      past.current = [...past.current.slice(-99), now.current.doc]
      now.current = { ...now.current, page: next, doc: next.doc, saved: next.doc }
      setPage(next)
      setDoc(next.doc)
      setState('saved')
    },
    /** Or keep ours. Theirs stays in the history as its own version. */
    ours: async () => {
      const next = await load()
      now.current = { ...now.current, page: next, saved: next.doc }
      setPage(next)
      setState('waiting')
      return save()
    },
    look,
    /** What this person had read, when somebody else's version took its place since. */
    replaced,
    seen: () => setReplaced(null),
  }
}
export type Work = ReturnType<typeof useWork>
