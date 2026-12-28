import { useEffect, useRef, useState, type PointerEvent as Press, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { cx } from '../../ui/controls.tsx'
import { Thumb } from '../../ui/media.tsx'
import { t } from '../../app/i18n.ts'
import { clockOf, type Day } from '../../../shared/time.ts'
import type { PostCard } from '../../../shared/posts.ts'
import { isSettled, momentOf, type Goal } from './plan.ts'
import { momentWords, whenWords } from './words.ts'

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A post in somebody's hand. `day` is the one under it: empty for the tray, nothing when it is over none. */
export type Held = { post: PostCard; width: number; height: number; day?: Day | ''; goal?: Goal }

type Options = {
  find: (id: string) => PostCard | undefined
  aim: (post: PostCard, day: Day | '', upon: string) => Goal
  drop: (post: PostCard, from: DOMRect | null, goal?: Goal) => void
  /** The part of the page that moves by when a post is held near its edge. */
  scroller: () => HTMLElement | null
  lifted?: () => void
}

/**
 * Picks up a post and puts it down on another day. A mouse picks it up by moving five pixels, a finger by resting on it for a third of
 * a second, so that the page still scrolls and a click stays a click. Escape puts it back.
 */
export function useCarry(options: Options) {
  const [held, hold] = useState<Held | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const up = useRef(false)
  const end = useRef(() => {})
  const latest = useRef(options)
  latest.current = options

  useEffect(() => {
    // The page stays put under a finger that carries a post. Browsers only listen to this when it is here before the finger is.
    const still = (event: TouchEvent) => {
      if (up.current && event.cancelable) event.preventDefault()
    }
    window.addEventListener('touchmove', still, { passive: false })
    return () => {
      window.removeEventListener('touchmove', still)
      end.current()
    }
  }, [])

  const press = (event: Press) => {
    const target = event.target as Element
    const el = target.closest<HTMLElement>('[data-post]')
    const post = el && latest.current.find(el.dataset.post!)
    if (!post || event.button || event.ctrlKey || event.metaKey || !event.isPrimary || target.closest('[data-still]')) return
    end.current()
    const picture = el.querySelector<HTMLElement>('.thumb') ?? el
    const box = picture.getBoundingClientRect()
    const finger = event.pointerType !== 'mouse'
    const from = { x: event.clientX, y: event.clientY }
    const width = Math.max(54, Math.min(box.width, 96))
    const height = (width * box.height) / box.width
    // The picture stays under the pointer where somebody took hold of it. Beside the picture, it comes to the pointer.
    const part = (n: number) => Math.max(0.15, Math.min(0.85, n))
    const grip = [part((from.x - box.left) / box.width), part((from.y - box.top) / box.height)]
    let { x, y } = from
    let day: Day | '' | undefined
    let upon = ''
    let goal: Goal | undefined
    let frame = 0
    let last = 0
    let rest = 0
    let due = 0
    let since = 0
    let rolling = false
    let mark = from
    let still = false

    const paint = () => {
      const card = ghost.current
      if (!card) return
      const left = x - grip[0] * width
      const top = y - grip[1] * height
      const middle = left + width / 2
      card.style.translate = `${left}px ${top}px`
      // The new time stays inside the window, and out from under the finger.
      card.style.setProperty('--nudge', Math.max(0, 120 - middle) - Math.max(0, middle - innerWidth + 120) + 'px')
      card.classList.toggle('is-up', finger ? top > 80 : top + height > innerHeight - 70)
      const under = document.elementFromPoint(x, y)
      still = !!under?.closest('[data-calm]')
      const over = under?.closest<HTMLElement>('[data-day]')?.dataset.day
      const on = under?.closest<HTMLElement>('[data-post]')?.dataset.post ?? ''
      if (over === day && on === upon) return
      day = over
      upon = on
      goal = day === undefined ? undefined : latest.current.aim(post, day, upon)
      hold({ post, width, height, day, goal })
    }
    // Weeks come by while a post is held near an edge, faster the closer it gets.
    const roll = (time: number) => {
      const area = latest.current.scroller()
      const page = !area || area === document.scrollingElement
      const edges = page ? { top: 150, bottom: innerHeight - 110 } : area.getBoundingClientRect()
      const zone = page ? 70 : 64
      // Somebody who carries a post to another part of the page passes the edge, and the weeks stay where they are.
      const away = still || (!page && (x < area.getBoundingClientRect().left || y < edges.top - 64))
      const pull = away ? 0 : y < edges.top + zone && y < from.y - 12 ? -(edges.top + zone - y) / zone : y > edges.bottom - zone && y > from.y + 12 ? (y - edges.bottom + zone) / zone : 0
      // Only a post that rests at the edge does this. Passing it on the way to something else moves nothing, however slow the hand is.
      since = pull ? since || time : 0
      rolling = since > 0 && time - since > 220
      const speed = rolling ? Math.max(-1.4, Math.min(1.4, pull)) : 0
      due = speed && last ? due + ((speed * Math.abs(speed) * 900) / 1000) * Math.min(50, time - last) : 0
      const step = Math.trunc(due)
      if (step) {
        due -= step
        ;(page ? window : area).scrollBy(0, step)
        paint()
      }
      last = time
      frame = requestAnimationFrame(roll)
    }
    const lift = () => {
      if (isSettled(post)) {
        stop()
        swallow()
        return latest.current.drop(post, null)
      }
      up.current = true
      flushSync(() => hold({ post, width, height }))
      latest.current.lifted?.()
      document.documentElement.classList.add('pl-carrying')
      if (finger) navigator.vibrate?.(12)
      paint()
      frame = requestAnimationFrame(roll)
    }
    const stop = () => {
      clearTimeout(rest)
      cancelAnimationFrame(frame)
      end.current = () => {}
      for (const [name, act] of listeners) window.removeEventListener(name, act as EventListener, true)
    }
    const leave = (there?: Goal) => {
      const carried = up.current
      const box = ghost.current?.querySelector('.thumb')?.getBoundingClientRect() ?? null
      stop()
      if (!carried) return
      up.current = false
      document.documentElement.classList.remove('pl-carrying')
      swallow()
      flushSync(() => {
        hold(null)
        latest.current.drop(post, box, there)
      })
    }
    const listeners: [string, (event: any) => void][] = [
      [
        'pointermove',
        (e: PointerEvent) => {
          if (!e.isPrimary) return
          x = e.clientX
          y = e.clientY
          if (!rolling && Math.hypot(x - mark.x, y - mark.y) > 6) {
            mark = { x, y }
            since = 0
          }
          if (up.current) return !finger && !e.buttons ? leave() : paint()
          const far = Math.hypot(x - from.x, y - from.y)
          if (finger) {
            if (far > 10) stop()
          } else if (far > 5) lift()
        },
      ],
      ['pointerup', () => leave(goal)],
      ['pointercancel', () => leave()],
      ['blur', (e: Event) => e.target === window && leave()],
      ['contextmenu', (e: Event) => finger && e.preventDefault()],
      [
        'keydown',
        (e: KeyboardEvent) => {
          if (!up.current || e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          leave()
        },
      ],
    ]
    if (finger) rest = window.setTimeout(lift, 340)
    for (const [name, act] of listeners) window.addEventListener(name, act as EventListener, true)
    end.current = () => leave()
  }
  return { held, ghost, press }
}

/** Letting go sends a click as well, and that one opens nothing. */
function swallow() {
  const eat = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', eat, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', eat, true), 60)
}

function goalWords(goal: Goal, post: PostCard): string {
  if (goal.kind === 'no') return t(goal.why)
  if (goal.kind === 'stay') return post.scheduledAt === null ? t('No date yet') : momentWords(momentOf(post))
  if (goal.kind === 'suggest') return t('Suggest {when}', { when: whenWords(goal.at) })
  if (goal.kind === 'trade') return t('Trade times with {time}', { time: clockOf(goal.other.scheduledAt!) })
  return goal.at === null ? t('No date yet') : momentWords(goal.at)
}

export function Ghost({ held, ghost }: { held: Held | null; ghost: RefObject<HTMLDivElement | null> }) {
  if (!held) return null
  const { post, goal, width, height } = held
  return createPortal(
    <div className="pl-ghost" ref={ghost} style={{ width }} aria-hidden="true">
      <Thumb media={post.cover} style={{ width, height }} />
      {goal && (
        <b className={cx(goal.kind === 'no' && 'is-no')} key={goalWords(goal, post)}>
          {goalWords(goal, post)}
        </b>
      )}
    </div>,
    document.body,
  )
}

/** Posts slide from where they were to where they are now, so nobody loses sight of the one that moved. */
export function useGlide(root: RefObject<HTMLElement | null>) {
  const was = useRef<Map<string, DOMRect> | null>(null)
  const pictures = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-post]') ?? [])].map((el) => [el.dataset.post!, el] as const)
  /** Remembers where everything is, before something changes. */
  const note = () => {
    was.current ??= new Map(pictures().map(([id, el]) => [id, el.getBoundingClientRect()]))
  }
  const glide = () => {
    const from = was.current
    was.current = null
    if (!from || calm()) return
    for (const [id, el] of pictures()) {
      const a = from.get(id)
      const b = el.getBoundingClientRect()
      if (!a || !b.width || b.bottom < -200 || b.top > innerHeight + 200) continue
      const x = a.left - b.left
      const y = a.top - b.top
      if (Math.abs(x) + Math.abs(y) < 3) continue
      el.animate([{ transform: `translate(${x}px, ${y}px)`, zIndex: 4 }, { transform: 'none', zIndex: 4 }], { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
  }
  return { note, glide, put: (id: string, box: DOMRect) => (note(), was.current!.set(id, box)) }
}
