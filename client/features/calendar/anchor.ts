import { useCallback, useLayoutEffect, useRef } from 'react'

/** The place that somebody looks at: a marked week or day, how far it is from the top, and how far the page was scrolled then. */
export type Anchor = { key: string; top: number; scroll?: number }

/**
 * Weeks are added above and below, and pictures and posts arrive later. Whatever changes, the week that somebody looks at stays under
 * their eyes, and coming back from another page finds the same one in the same spot. Works for an area that scrolls and for a page.
 * The browser's own version of this is switched off in the styles, because not every browser has it.
 */
export function useAnchor({ area, start, inset, onSeen, loose }: {
  area: () => HTMLElement | null
  /** Where to begin. A key that is not there leaves everything as it is. */
  start: Anchor
  /** How much of the top is covered by something that stays there. */
  inset: number
  onSeen: (first: string, last: string) => void
  /** Something else comes before the days, and at the very top that stays in sight. */
  loose?: boolean
}) {
  const anchor = useRef<Anchor>({ key: start.key, top: start.top })
  const aim = useRef<{ key: string; smooth: boolean } | null>(null)
  const begun = useRef(false)
  const seen = useRef(onSeen)
  seen.current = onSeen
  const marks = () => [...(area()?.querySelectorAll<HTMLElement>('[data-mark]') ?? [])]
  const isPage = () => {
    const box = area()
    return !box || getComputedStyle(box).overflowY === 'visible'
  }
  const base = () => (isPage() ? 0 : area()!.getBoundingClientRect().top)
  const height = () => (isPage() ? innerHeight : area()!.clientHeight)
  const scrolled = () => (isPage() ? scrollY : area()!.scrollTop)
  const by = (delta: number, smooth = false) => (isPage() ? window : area()!).scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'instant' })

  /** Remembers what is on top now. */
  const note = useCallback(() => {
    const list = marks()
    const zero = base()
    const first = list.find((el) => el.getBoundingClientRect().bottom - zero > inset + 24)
    if (!first) return
    anchor.current = { key: first.dataset.mark!, top: first.getBoundingClientRect().top - zero, scroll: scrolled() }
    const end = zero + height() - 60
    const last = list.filter((el) => el.getBoundingClientRect().top < end).at(-1) ?? first
    seen.current(first.dataset.mark!, last.dataset.mark!)
  }, [inset])

  useLayoutEffect(() => {
    const list = marks()
    if (!list.length) return
    if (aim.current) {
      const target = list.find((el) => el.dataset.mark === aim.current!.key)
      if (!target) return
      const delta = target.getBoundingClientRect().top - base() - inset
      const smooth = aim.current.smooth && Math.abs(delta) < height() * 2.5 && !matchMedia('(prefers-reduced-motion: reduce)').matches
      aim.current = null
      if (Math.abs(delta) > 1) by(delta, smooth)
      begun.current = true
      return note()
    }
    const { key, top, scroll } = anchor.current
    const here = list.find((el) => el.dataset.mark === key)
    if (here && !(loose && begun.current && scrollY < 8)) {
      // Where it would be if nothing had changed but the scrolling of the person.
      const expected = scroll === undefined ? top : top - (scrolled() - scroll)
      const delta = here.getBoundingClientRect().top - base() - expected
      if (Math.abs(delta) > 1) by(delta)
    }
    begun.current = true
    note()
  })

  return {
    note,
    /** Scrolls to a week or day after the next drawing, when it may just have been added. */
    jump: (key: string, smooth = true) => void (aim.current = { key, smooth }),
    /** For coming back later. */
    now: (): Anchor => ({ key: anchor.current.key, top: anchor.current.top }),
  }
}
