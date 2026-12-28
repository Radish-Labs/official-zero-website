import { useEffect, useLayoutEffect, useRef } from 'react'

/** The place that somebody looks at: a marked week or day and how far it is from the top, how far the page was scrolled then, and how wide it was. */
export type Anchor = { key: string; top: number; scroll?: number; wide?: number }
/** On the way to a week or day: when it began, how long it takes, the part that was left at the last step, and how far the page was scrolled by it. */
type Way = { key: string; smooth: boolean; since: number; time: number; left: number; put: number }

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
  /** Where somebody is going. It stays until that place is on top, however much arrives above it on the way. */
  const way = useRef<Way | null>(null)
  const frame = useRef(0)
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
  const width = () => area()?.clientWidth
  const scrolled = () => (isPage() ? scrollY : area()!.scrollTop)
  const by = (delta: number) => (isPage() ? window : area()!).scrollBy({ top: delta, behavior: 'instant' })
  const goalIn = (list: HTMLElement[]) => list.find((el) => el.dataset.mark === way.current?.key)
  const away = (el: HTMLElement) => el.getBoundingClientRect().top - base() - inset

  /** Puts the place that somebody looks at back where it would be if nothing had changed but their own scrolling. */
  const hold = (list: HTMLElement[]) => {
    const { key, top, scroll = 0, wide } = anchor.current
    const here = list.find((el) => el.dataset.mark === key)
    if (!here || (loose && begun.current && scrollY < 8)) return
    const before = scrolled()
    // With another width all days have another height, and the page moves by itself. That was nobody's scrolling.
    const expected = wide === width() ? top - (before - scroll) : top
    const delta = here.getBoundingClientRect().top - base() - expected
    if (Math.abs(delta) > 1) by(delta)
    if (way.current) way.current.put += scrolled() - before
    anchor.current = { key, top: expected, scroll: scrolled(), wide: width() }
  }

  /** Remembers what is on top now. */
  const note = () => {
    const list = marks()
    if (anchor.current.wide !== width()) hold(list)
    const zero = base()
    const first = list.find((el) => el.getBoundingClientRect().bottom - zero > inset + 24)
    if (!first) return
    anchor.current = { key: first.dataset.mark!, top: first.getBoundingClientRect().top - zero, scroll: scrolled(), wide: width() }
    // On the way it is the goal that counts already: for the name of the month, and for whoever presses the arrow once more.
    const goal = way.current ? goalIn(list) : first
    if (!goal) return
    const end = zero + height() - 60 + (way.current ? away(goal) : 0)
    const last = list.filter((el) => el.getBoundingClientRect().top < end).at(-1) ?? goal
    seen.current(goal.dataset.mark!, last.dataset.mark!)
  }

  /** One step of the way. The rest of it is measured again each time, because weeks can arrive above meanwhile. */
  const step = () => {
    cancelAnimationFrame(frame.current)
    const now = performance.now()
    const goal = way.current
    const target = goalIn(marks())
    if (goal && target) {
      if (!goal.since) {
        const far = Math.abs(away(target))
        const calm = !goal.smooth || far > height() * 2.5 || matchMedia('(prefers-reduced-motion: reduce)').matches
        Object.assign(goal, { since: now, time: calm ? 0 : Math.min(620, 260 + far / 4) })
      } else if (Math.abs(scrolled() - goal.put) > 1) {
        // Somebody scrolls on their own meanwhile, and that counts more.
        way.current = null
        return note()
      }
      const left = goal.time ? Math.max(0, 1 - (now - goal.since) / goal.time) ** 3 : 0
      by(away(target) * (1 - left / goal.left))
      goal.left = left
      goal.put = scrolled()
      if (left) frame.current = requestAnimationFrame(step)
      else way.current = null
    }
    note()
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  useLayoutEffect(() => {
    const list = marks()
    if (!list.length) return
    hold(list)
    begun.current = true
    step()
  })

  return {
    note,
    /** Goes to a week or day after the next drawing, when it may just have been added. */
    jump: (key: string, smooth = true) => void (way.current = { key, smooth, since: 0, time: 0, left: 1, put: 0 }),
    /** For coming back later. */
    now: (): Anchor => (way.current ? { key: way.current.key, top: inset } : { key: anchor.current.key, top: anchor.current.top }),
  }
}
