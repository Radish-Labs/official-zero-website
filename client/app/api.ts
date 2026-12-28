import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t, type Vars } from './i18n.ts'
import { answered, keyFor } from './once.ts'

/** What the server said, in the language of the reader. `code` is for the few cases that a screen handles itself. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly vars: Vars
  constructor(message: string, status: number, code = '', vars: Vars = {}) {
    super(message)
    this.status = status
    this.code = code
    this.vars = vars
  }
}

type Options = {
  method?: string
  body?: unknown
  signal?: AbortSignal
  raw?: BodyInit
  headers?: Record<string, string>
  /** For what a person sends. `content` is for what must never be done twice, and `thing` says which of those that share this address it is. */
  once?: { content?: string; thing?: string }
}

export async function api<T = any>(path: string, { method, body, signal, raw, headers, once }: Options = {}): Promise<T> {
  const verb = method ?? (body === undefined && raw === undefined ? 'GET' : 'POST')
  const key = once?.content === undefined ? null : keyFor(verb, path, once.content, once.thing)
  let response: Response
  let text: string
  try {
    response = await fetch(path, {
      method: verb,
      headers: { 'X-ZFM': '1', ...(key ? { 'X-ZFM-Once': key, 'X-ZFM-At': String(Date.now()) } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
      credentials: 'same-origin',
    })
    text = await response.text()
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError(t('No connection. Check your internet and try again.'), 0, 'offline')
  }
  if (response.status === 204) return undefined as T
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {}
  // A proxy that waited too long, a fault and the question to sign in say nothing about what became of it, so the key stays for the next try.
  if (once && data && response.status < 500 && response.status !== 401 && data.code !== 'running') answered(verb, path, once.thing)
  if (response.ok) return data as T
  if (response.status === 401 && !path.startsWith('/api/sign-in')) window.dispatchEvent(new Event('zfm:signed-out'))
  throw new ApiError(data?.error ? t(data.error, data.vars as Vars) : t('Something went wrong. Try again in a moment.'), response.status, data?.code ?? '', data?.vars)
}

/** Sends a change. One that names the version it starts from can only be meant once, so sending it again after a lost answer is no second change. */
export const send = <T = any>(method: string, path: string, body: unknown = {}) =>
  api<T>(path, { method, body, once: { content: (body as { version?: number }).version !== undefined || /[?&]version=/.test(path) ? JSON.stringify(body) : undefined } })

/**
 * Makes something new, such as a post, a page or an invitation. Pressing again because the answer got lost never makes a second one.
 * `thing` tells apart what goes to the same address, such as the drafts that wait in this browser.
 */
export const make = <T = any>(path: string, body: object, thing?: string) => api<T>(path, { method: 'POST', body, once: { content: JSON.stringify(body), thing } })

/* ---- A small cache, so going back to a page shows it at once ---- */

type Entry = { data: unknown; at: number; error: ApiError | null; loading: Promise<void> | null; /** Something changed while the answer was on its way. */ late: boolean; listeners: Set<() => void>; version: number }
const cache = new Map<string, Entry>()
const entryOf = (key: string): Entry => {
  let entry = cache.get(key)
  if (!entry) cache.set(key, (entry = { data: undefined, at: 0, error: null, loading: null, late: false, listeners: new Set(), version: 0 }))
  return entry
}
const tell = (entry: Entry) => {
  entry.version++
  for (const listener of [...entry.listeners]) listener()
}

function load(key: string): Promise<void> {
  const entry = entryOf(key)
  if (entry.loading) return entry.loading
  const ask = async (): Promise<void> => {
    entry.late = false
    try {
      const data = await api(key)
      if (entry.late) return ask()
      entry.data = data
      entry.error = null
      entry.at = Date.now()
    } catch (error) {
      if (entry.late) return ask()
      entry.error = error instanceof ApiError ? error : new ApiError(t('Something went wrong. Try again in a moment.'), 0)
    }
  }
  entry.loading = ask().finally(() => {
    entry.loading = null
    tell(entry)
  })
  tell(entry)
  return entry.loading
}

// What could not be loaded without a connection comes by itself once there is one.
window.addEventListener('online', () => {
  for (const [key, entry] of cache) if (entry.error?.code === 'offline' && entry.listeners.size) void load(key)
})

export type Loaded<T> = {
  data: T | undefined
  /** The data still is the answer of the address before. */
  kept: boolean
  error: ApiError | null
  loading: boolean
  reload: () => Promise<void>
  /** Changes what is on screen before the server is asked again. */
  set: (change: T | ((old: T) => T)) => void
}

/** Reads an address and keeps it fresh. Pass null to wait. The last answer stays on screen while a new one loads. */
export function useApi<T = any>(path: string | null, { keep = false }: { keep?: boolean } = {}): Loaded<T> {
  const key = path ?? ''
  const entry = path ? entryOf(path) : null
  const last = useRef<T | undefined>(undefined)
  useSyncExternalStore(
    useCallback(
      (listener) => {
        if (!path) return () => {}
        const found = entryOf(path)
        found.listeners.add(listener)
        return () => found.listeners.delete(listener)
      },
      [path],
    ),
    () => (path ? entryOf(path).version : 0),
  )
  useEffect(() => {
    if (path && Date.now() - entryOf(path).at > 4000) void load(path)
  }, [path])
  const data = entry?.data as T | undefined
  if (data !== undefined) last.current = data
  return {
    data: data ?? (keep ? last.current : undefined),
    kept: keep && data === undefined && last.current !== undefined,
    error: entry?.error ?? null,
    loading: !!entry && (!!entry.loading || (entry.data === undefined && !entry.error)),
    reload: () => (path ? load(path) : Promise.resolve()),
    set: (change) => {
      const target = entryOf(key)
      if (typeof change !== 'function') target.data = change
      else if (target.data !== undefined) target.data = (change as (old: T) => T)(target.data as T)
      // This address has no answer yet, so the page still shows the one before. That one changes, and the answer brings the rest.
      else if (last.current !== undefined) last.current = (change as (old: T) => T)(last.current)
      if (target.data !== undefined) target.at = Date.now()
      tell(target)
    },
  }
}

/** Marks everything that starts with this address as old. What is on screen loads again at once. */
export function refresh(prefix: string) {
  for (const [key, entry] of cache) {
    if (!key.startsWith(prefix)) continue
    entry.at = 0
    // An answer that is already on its way may be older than the change, so it does not count.
    entry.late = !!entry.loading
    if (entry.listeners.size) void load(key)
  }
}
export const forgetAll = () => cache.clear()

/** Runs one action at a time and says whether it is busy. Errors go to `failed`. */
export function useAction<A extends unknown[], R>(action: (...args: A) => Promise<R>, failed?: (error: ApiError) => void) {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const run = async (...args: A): Promise<R | undefined> => {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    try {
      return await action(...args)
    } catch (error) {
      if ((error as Error).name === 'AbortError') return undefined
      const problem = error instanceof ApiError ? error : new ApiError(t('Something went wrong. Try again in a moment.'), 0)
      if (!(error instanceof ApiError)) console.error(error)
      if (failed) failed(problem)
      else throw problem
      return undefined
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return [run, busy] as const
}
