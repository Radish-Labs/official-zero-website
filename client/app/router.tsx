import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { turned } from '../ui/press.ts'

const listeners = new Set<() => void>()
const tell = () => {
  turned()
  listeners.forEach((listener) => listener())
}
addEventListener('popstate', () => {
  blocker = null
  tell()
})

/** An editor with unsaved work asks before the page changes. Return true to stay. */
let blocker: (() => boolean) | null = null
export const holdPage = (ask: (() => boolean) | null) => {
  blocker = ask
}

export function navigate(to: string, { replace = false, smooth = false }: { replace?: boolean; smooth?: boolean } = {}) {
  if (to === location.pathname + location.search) return
  if (blocker?.()) return
  blocker = null
  const go = () => {
    history[replace ? 'replaceState' : 'pushState'](null, '', to)
    tell()
  }
  if (smooth && 'startViewTransition' in document && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(() => flushSync(go))
  else go()
}

/** The address now, for example '/zero/calendar?week=2026-12-28'. */
export const useAddress = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => location.pathname + location.search,
  )

/** 'account=instagram&q=kopi': what is set, for behind the question mark. */
export const queryOf = (values: Record<string, string>) => new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString()

export function useQuery(): [URLSearchParams, (changes: Record<string, string | null | undefined>, options?: { push?: boolean }) => void] {
  const address = useAddress()
  const query = new URLSearchParams(address.split('?')[1] ?? '')
  const change = (changes: Record<string, string | null | undefined>, { push = false } = {}) => {
    const next = new URLSearchParams(location.search)
    for (const [key, value] of Object.entries(changes)) value ? next.set(key, value) : next.delete(key)
    const text = next.toString()
    navigate(location.pathname + (text ? '?' + text : ''), { replace: !push })
  }
  return [query, change]
}

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={to}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event)
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target) return
        event.preventDefault()
        navigate(to)
      }}
      {...rest}
    />
  )
}
