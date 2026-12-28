/** Presses that follow each other faster than this are one double press. Slow fingers need almost half a second for it. */
const SOON = 450
/** The second half of a double press lands this close to the first one, in pixels. */
const NEAR = 24

let turnedAt = -Infinity
/** Something opened, closed or gave way to another page, so other things lie under the finger now. */
export const turned = () => void (turnedAt = performance.now())

/** A button that asks once more on the same spot. The second half of a double press is no answer: nobody could read the question yet. */
export const tooSoon = (since: number) => performance.now() - since < SOON

/**
 * A double press counts once. Its first half opens or closes something, and the second one would hit whatever lies there now: “Approve”
 * under the sheet that just closed, or the ground behind the dialog that just opened, which closes it again. Nobody chose that, so it
 * does nothing. Pressing the same button again and again, for example to go on to the next month, still counts every time.
 */
export function watchPresses() {
  let first: { at: number; since: number; x: number; y: number; on: Element | null; keys: boolean } | null = null
  /** A click without a press of its own comes from a label or a program. */
  let pressed = false
  addEventListener('pointerdown', () => void (pressed = true), true)
  addEventListener(
    'keydown',
    (event) => {
      pressed = true
      // Whoever goes on with another key looks at what is there now.
      if (event.key !== 'Enter' && event.key !== ' ') first = null
    },
    true,
  )
  addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !pressed) return
      pressed = false
      const target = event.target instanceof Element ? event.target : null
      const press = { at: performance.now(), since: performance.now(), x: event.clientX, y: event.clientY, on: target?.closest('a,button,label,[role="button"]') ?? target, keys: event.detail === 0 }
      const again = !!first && press.at - first.at < SOON && turnedAt >= first.since && press.keys === first.keys && press.on !== first.on && (press.keys || Math.hypot(press.x - first.x, press.y - first.y) < NEAR)
      if (!again) return void (first = press)
      // A third press right after belongs to the same hurry.
      first!.at = press.at
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}
