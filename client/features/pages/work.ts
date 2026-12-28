import { useEffect, useReducer, useRef, useState } from 'react'
import { api, refresh, send, type ApiError } from '../../app/api.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useBrandId, useGo, useMe } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { dropToast, toast, toastError } from '../../ui/toast.tsx'
import { newBlockId, sameWords, type PageDoc, type PageFull } from '../../../shared/pages.ts'
import type { BrandId } from '../../../shared/brands.ts'
import { dropWords, keepWords, meeting, placeOf, unsaved, type Unsaved } from './keep.ts'

/** With `stale` somebody else changed words too, with `approved` a change would take the approval away. Both wait for an answer of the person. */
export type SaveState = 'saved' | 'waiting' | 'saving' | 'offline' | 'refused' | 'stale' | 'approved'

type Now = {
  /** The version that this screen goes on from, what stands on the screen, and what the server has of it. */
  page: PageFull
  doc: PageDoc
  saved: PageDoc
  /** On its way, or nobody knows whether it arrived. It goes once more before anything newer does. */
  sent: { doc: PageDoc; change: object } | null
  /** What went out before that without an answer. As long as nobody saved a newer version, it can still arrive. */
  early: PageDoc[]
  /** The version of somebody else, until the person has said which one stays. */
  other: PageFull | null
  state: SaveState
  /** Why it is not saved, and whether the page itself is gone. */
  problem: string
  gone: boolean
  tries: number
  /** The moment of the approval that this person wants to give up. */
  given?: number
  /** The next save starts a version of its own, so that the one before stays in the history. */
  apart: boolean
  /** Steps for Undo and Redo. They only ever hold what was written here. */
  past: PageDoc[]
  future: PageDoc[]
  /** Words from the last time, until they are saved. */
  back: Unsaved | null
  here: boolean
  /** Whether this device keeps words of this editor. */
  kept: boolean
}
/** The message about words of one page that are not saved yet, and the one that brings back words which another version took the place of. */
export const notYet = (page: string) => `unsaved:${page}`
const offer = (page: string) => `words-back:${page}`

function begin(page: PageFull, brand: BrandId, back: Unsaved | undefined): Now {
  const now: Now = { page, doc: page.doc, saved: page.doc, sent: null, early: [], other: null, state: 'saved', problem: '', gone: false, tries: 0, given: -1, apart: false, past: [], future: [], back: back ?? null, here: true, kept: false }
  const found = back && meeting(back, page.doc, page.kind, brand)
  if (found === 'mine') Object.assign(now, { doc: back!.doc, past: [page.doc], given: back!.given, apart: !!back!.apart, early: back!.sent ?? [] })
  if (found === 'both') Object.assign(now, { doc: back!.doc, saved: back!.base, other: page, early: back!.sent ?? [] })
  return now
}
/** The open editor of each page, for a message that brings words back after somebody left the page and came again. */
const desks = new Map<string, (doc: PageDoc, saved: PageDoc) => void>()

/** The last letters of a page that somebody just left. Who opens it again waits a moment for them, and reads what was written. */
const leaving = new Map<string, Promise<unknown>>()
export const lastWords = (id: string) => Promise.race([leaving.get(id), new Promise((done) => setTimeout(done, 5000))])
/** Whether words of this page wait on this device. The ones that are just on their way to the server do not count. */
export const wordsWait = (place: string, id: string) => !leaving.has(id) && unsaved(place).length > 0

/**
 * The page that somebody is writing. Every change is saved by itself a moment later, and until the server has it, it stays on this device
 * as well (keep.ts). While a save is on its way people go on typing; what they typed goes with the next one. A newer version of the page
 * is looked into: only when words were changed there and here, a person decides which ones stay. Who only reads gets it by itself.
 */
export function useWork(first: PageFull, writes: boolean) {
  const at = useAt()
  const go = useGo()
  const brand = useBrandId()
  const place = placeOf(useMe().id, brand, first.id)
  const [id] = useState(newBlockId)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const held = useRef<Now>(undefined)
  const now = (held.current ??= begin(first, brand, writes ? unsaved(place)[0] : undefined))
  const last = useRef({ key: '', at: 0 })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const running = useRef<Promise<boolean> | null>(null)

  const same = (a: PageDoc, b: PageDoc) => sameWords(a, b, first.kind, brand)
  const load = () => api<PageFull>(at(`/pages/${first.id}`))
  const set = (patch: Partial<Now>) => Object.assign(now, patch)
  const show = (state: SaveState) => (set({ state }), redraw())
  const dirty = () => now.doc !== now.saved || !!now.sent
  const closed = () => now.page.status === 'approved' && now.given !== now.page.approved?.at
  /** Somebody left this editor, and the one that opened since then went on with its words. What is still on its way from here is old by now. */
  const passed = () => !now.here && now.kept && !unsaved(place).some((one) => one.id === id)
  const onTheWay = () => [...now.early, ...(now.sent ? [now.sent.doc] : [])]
  /** Keeps what the server does not have yet. The same words again, for example after Undo, are no change. */
  const store = () => {
    if (passed()) return
    if (!now.sent && now.doc !== now.saved && same(now.doc, now.saved)) now.saved = now.doc
    if (dirty()) keepWords(place, { id, at: Date.now(), base: now.saved, sent: onTheWay(), doc: now.doc, given: now.given, apart: now.apart })
    else dropWords(place, id)
    now.kept = dirty()
  }
  const later = (ms: number) => {
    clearTimeout(timer.current)
    if (now.here) timer.current = setTimeout(() => void save(), ms)
  }
  /** Says how it stands with the words on this screen, and sends them a moment later when nobody has to be asked. */
  const settle = (ms = 700) => {
    if (now.other) return show('stale')
    if (!dirty()) return show('saved')
    if (closed()) return show('approved')
    later(ms)
    // While it is tried again, it goes on saying why.
    show(now.state === 'offline' || now.state === 'refused' ? now.state : 'waiting')
  }

  /** The page has another version than the one on this screen. */
  const meet = (next: PageFull) => {
    if (next.version < now.page.version) return
    const found = meeting({ base: now.saved, sent: onTheWay(), doc: now.doc }, next.doc, first.kind, brand)
    set({ early: next.version > now.page.version ? [] : onTheWay(), sent: null })
    if (found === 'both') now.other = next
    else {
      // Undo would throw away what somebody else wrote.
      if (found === 'theirs') set({ doc: next.doc, past: [], future: [] })
      set({ page: next, other: null, saved: found === 'saved' ? now.doc : next.doc })
    }
    store()
  }

  /** Puts right what needs no person, and tells whether the words can go once more. */
  const mend = async (error: ApiError): Promise<boolean> => {
    const { status, code } = error
    if (passed()) return false
    if (code === 'running') return new Promise((done) => setTimeout(() => done(true), 1000))
    // An old version is no proof that somebody else changed words.
    if (code === 'stale' || code === 'unsure') return load().then((next) => (meet(next), true), mend)
    if (!status || status === 401 || status === 429 || status >= 500) {
      set({ tries: now.tries + 1, problem: status ? error.message : t('There is no connection. They are saved as soon as it is back.') })
      show('offline')
      later(Math.min(30_000, 3000 * now.tries))
      return false
    }
    now.sent = null
    // The words do not wait for an address. It goes back to what it was.
    const { slug, topic } = { ...now.doc, ...(code.startsWith('address') && { slug: now.saved.slug }), ...(code === 'address-fixed' && { topic: now.saved.topic }) }
    if (slug !== now.doc.slug || topic !== now.doc.topic) {
      set({ doc: { ...now.doc, slug, topic } })
      store()
      toastError(error)
      return true
    }
    set({
      gone: status === 404 && (await load().then(() => false, (problem: ApiError) => problem.status === 404)),
      problem: status === 413 ? t('This page is too large to save. Take out some text or some pictures.') : error.message,
    })
    show('refused')
    return false
  }
  const write = async (): Promise<boolean> => {
    for (let round = 0; round < 6; round++) {
      if (passed()) return false
      if (now.other || !dirty() || closed()) return (settle(), !now.other && !dirty())
      const parts = Object.entries(now.doc).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(now.saved[key as keyof PageDoc]))
      const sent = (now.sent ??= { doc: now.doc, change: { version: now.page.version, ...Object.fromEntries(parts), ...(now.apart ? { apart: true } : {}) } })
      store()
      if (now.state !== 'offline' && now.state !== 'refused') show('saving')
      const answer = await send<PageFull>('PATCH', at(`/pages/${first.id}`), sent.change).catch((error: ApiError) => ({ error }))
      if ('error' in answer) {
        if (await mend(answer.error)) continue
        return false
      }
      // When something newer was read in the meantime, it was compared with these words already.
      if (answer.version >= now.page.version) set({ page: answer, saved: sent.doc })
      set({ sent: null, early: [], state: 'saved', problem: '', gone: false, tries: 0, apart: false })
      store()
      settle()
      if (!dirty()) {
        dropToast(notYet(first.id))
        if (now.back) toast(t('Your last words from this device are saved now.'))
        now.back = null
      }
      return true
    }
    // Whoever changes the page this often in one moment gets a pause.
    show('offline')
    later(10_000)
    return false
  }
  const save = () => {
    clearTimeout(timer.current)
    return (running.current ??= write().finally(() => (running.current = null)))
  }
  /** Saves everything that stands here. False when it has to wait, and `state` says for what. */
  const flush = async () => {
    while (dirty()) if (!(await save())) return false
    return !now.other
  }

  const put = (doc: PageDoc) => {
    // Also the last letters of a form that closes together with the page.
    set({ doc, kept: false })
    store()
    settle(900)
  }
  /** Letters typed into one field are one step for Undo. */
  const change = (next: (doc: PageDoc) => PageDoc, key = '') => {
    const doc = next(now.doc)
    if (doc === now.doc) return
    // What is written now would be lost if the words from before came back.
    dropToast(offer(first.id))
    const again = !!key && last.current.key === key && Date.now() - last.current.at < 1500
    last.current = { key, at: Date.now() }
    set({ future: [], ...(again ? {} : { past: [...now.past.slice(-99), now.doc] }) })
    put(doc)
  }
  const step = (from: 'past' | 'future', to: 'past' | 'future') => {
    const next = now[from].at(-1)
    if (!next) return
    set({ [from]: now[from].slice(0, -1), [to]: [...now[to], now.doc] })
    last.current.key = ''
    put(next)
  }

  /**
   * Something else that changes the page: a decision, its campaign or a new preview link. `seen` is what somebody decides about. When only
   * its number moved on since then, it still is what they saw, and the server is asked once more. `done` knows a decision that arrived
   * before, while its answer got lost, and brings what was written with it up to date.
   */
  const beside = async (run: (page: PageFull) => Promise<PageFull>, seen?: PageFull, done?: (page: PageFull) => Promise<PageFull> | null): Promise<PageFull> => {
    const take = (next: PageFull) => (meet(next), settle(), next)
    try {
      return take(await run(seen ?? now.page))
    } catch (error) {
      if ((error as ApiError).code !== 'stale') throw error
      const next = take(await load())
      const other = seen && (next.revision !== seen.revision || !same(next.doc, seen.doc))
      const before = other ? null : done?.(next)
      if (before) return take(await before)
      if (other || (seen && next.status !== seen.status)) throw error
      return take(await run(next))
    }
  }
  /** Another version takes the place of these words. One press brings them back, and the question with them. */
  const give = (next: PageFull, title: string) => {
    const { doc, saved } = now
    set({ page: next, doc: next.doc, saved: next.doc, sent: null, early: [], other: null, past: [], future: [], back: null })
    store()
    settle()
    const run = () => {
      const open = desks.get(first.id)
      if (open) return open(doc, saved)
      again(doc, saved)
      navigate(go(`/editor/${first.id}`))
    }
    toast(title, { key: offer(first.id), tone: 'info', action: { label: t('Undo'), run } })
  }
  const again = (doc: PageDoc, saved: PageDoc) => {
    if (dirty()) now.past = [...now.past, now.doc]
    set({ doc, saved, sent: null, early: onTheWay() })
    meet(now.page)
    settle()
  }

  /** An approval or somebody else's change shows up while the page is open. A question goes away by itself when the page has these words by now. */
  const look = () => {
    const busy = () => (dirty() && !now.other) || !!running.current
    if (document.hidden || busy()) return
    load().then((next) => {
      const { version, check } = now.other ?? now.page
      if (busy() || next.version < version || (next.version === version && next.check === check)) return
      meet(next)
      settle()
    }, () => {})
  }

  useEffect(() => {
    desks.set(first.id, again)
    // From here on the page itself says how it stands with its words.
    dropToast(notYet(first.id))
    if (now.back) {
      // Words from the last time belong to this tab now.
      store()
      dropWords(place, now.back.id)
      if (!dirty()) now.back = null
      settle(0)
    }
    const every = setInterval(look, 20_000)
    const online = () => now.state === 'offline' && void save()
    const close = (event: BeforeUnloadEvent) => dirty() && event.preventDefault()
    window.addEventListener('focus', look)
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', close)
    return () => {
      clearInterval(every)
      clearTimeout(timer.current)
      window.removeEventListener('focus', look)
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', close)
      now.here = false
      if (desks.get(first.id) === again) desks.delete(first.id)
      // Nobody is held back. The last letters go out once more, and what does not arrive waits here for the next time.
      const elsewhere = !location.pathname.endsWith(first.id)
      const tell = () => {
        if (passed()) return
        const note = t('They wait on this device until you open “{title}” again.', { title: now.doc.title || now.page.title || t('Untitled') })
        toast(t('Your last words are not saved yet.'), { key: notYet(first.id), tone: 'info', note, ...(elsewhere && { action: { label: t('Open'), run: () => navigate(go(`/editor/${first.id}`)) } }) })
      }
      const hopeful = !dirty() || now.state === 'waiting' || now.state === 'saving'
      if (!hopeful) tell()
      // A form that closes together with the page hands over its last letters in this very moment.
      const end = Promise.resolve().then(flush).then((ok) => {
        if (leaving.get(first.id) === end) leaving.delete(first.id)
        if (!ok && hopeful) tell()
        refresh(at('/pages'))
      })
      if (hopeful) leaving.set(first.id, end)
    }
  }, [])

  return {
    page: now.page,
    doc: now.doc,
    state: now.state,
    problem: now.problem,
    gone: now.gone,
    /** Without a connection for more than a moment. */
    cut: now.state === 'offline' && now.tries > 1,
    /** What somebody else made of the page, and from where on, while the person has to choose. */
    other: now.other && { page: now.other, from: now.saved },
    /** This version is approved, and this person has not said yet that it should change. */
    locked: closed(),
    canUndo: now.past.length > 0,
    canRedo: now.future.length > 0,
    change,
    undo: () => step('past', 'future'),
    redo: () => step('future', 'past'),
    flush,
    beside,
    /** How it stands now, for whoever waited for something. */
    latest: () => now as Readonly<Now>,
    /** The server knows something newer than this screen. */
    catchUp: async () => {
      meet(await load())
      settle()
    },
    theirs: async () => give(await load(), t('The other version is on your screen now.')),
    /** The other version stays in the history. */
    ours: async () => {
      const page = await load()
      set({ page, saved: page.doc, early: [], other: null, apart: true })
      store()
      return flush()
    },
    /** The person wants to change an approved page. */
    unlock: () => {
      now.given = now.page.approved?.at
      settle(0)
    },
    /** Or leaves it as it was approved. */
    revert: () => give(now.page, t('The page stays as it was approved.')),
    /** Somebody deleted the page. It comes back, and the words that wait here go into it. */
    restore: async () => {
      meet(await send<PageFull>('POST', at(`/pages/${first.id}/restore`)))
      now.gone = false
      settle(0)
    },
  }
}
export type Work = ReturnType<typeof useWork>
