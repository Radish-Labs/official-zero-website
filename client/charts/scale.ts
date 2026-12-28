import { useEffect, useRef, useState, type RefObject } from 'react'

/** Round steps for an axis, about `count` of them. */
export function ticks(min: number, max: number, count = 4): number[] {
  if (min === max) max = min + 1
  const raw = (max - min) / Math.max(1, count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw) ?? 10 * power
  const out: number[] = []
  for (let v = Math.floor(min / step) * step; ; v += step) {
    out.push(Math.abs(v) < step / 1e6 ? 0 : v)
    if (v >= max - step / 1e6) return out
  }
}

/** The width of a box, kept up to date. Zero until it is known, so nothing is drawn in the wrong size first. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const box = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!box.current) return
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    watcher.observe(box.current)
    return () => watcher.disconnect()
  }, [])
  return [box, width]
}

/** The series colours in their fixed order. A series keeps its place, and so its colour, when others are filtered away. */
export const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)']
export const REST = 'var(--c-rest)'

/**
 * Which labels of the bottom axis fit. The last one always shows, because that is the day people look for. `slot` is the way from one
 * point to the next, `long` the letters of the longest label. At both ends of a line a label begins or ends at its point instead of
 * standing under it, so the one next to it makes room where they would touch.
 */
export function labelled(count: number, slot: number, long: number, ends: boolean): Set<number> {
  const wide = long * 6.7
  const step = Math.max(1, Math.ceil(Math.max(64, wide + 14) / Math.max(slot, 0.01)))
  const out = new Set<number>()
  for (let i = count - 1; i >= 0; i -= step) out.add(i)
  const touch = (letters: number) => slot * step < wide * letters + 8
  if (ends && out.size > 1) {
    if (count - 1 - step === 0) touch(2) && out.delete(0)
    else {
      if (touch(1.5)) out.delete(count - 1 - step)
      if (out.has(0) && out.has(step) && touch(1.5)) out.delete(step)
    }
  }
  return out
}
