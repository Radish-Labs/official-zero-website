// The page has no address of its own while it is only a file, so the dashboard gets one that lives in memory.
const start = new URL('http://localhost:4300/')
const steps = [start]
let at = 0

const real = window.history
const tell = () => window.dispatchEvent(new PopStateEvent('popstate'))
const quietly = (work) => {
  try {
    work()
  } catch {}
}
quietly(() => real.replaceState({ step: 0 }, ''))
// The real Back button of the browser walks through our own list.
window.addEventListener('popstate', (event) => {
  if (event.state && Number.isInteger(event.state.step)) at = Math.min(steps.length - 1, event.state.step)
})

/** Stands where the code says `location`. */
export const place = {
  get href() {
    return steps[at].href
  },
  get origin() {
    return start.origin
  },
  get host() {
    return start.host
  },
  get hostname() {
    return start.hostname
  },
  get protocol() {
    return start.protocol
  },
  get pathname() {
    return steps[at].pathname
  },
  get search() {
    return steps[at].search
  },
  get hash() {
    return steps[at].hash
  },
  assign: (to) => place.leave(new URL(to, steps[at])),
  replace: (to) => place.leave(new URL(to, steps[at])),
  reload: () => window.dispatchEvent(new Event('in-page:reload')),
  /** Set by start.mjs: what happens with an address that is no page of the dashboard. */
  leave: () => {},
}

/** Stands where the code says `history`. */
export const past = {
  get length() {
    return steps.length
  },
  get state() {
    return null
  },
  scrollRestoration: 'auto',
  pushState(_state, _title, to) {
    steps.length = at + 1
    steps.push(new URL(to ?? '', steps[at]))
    at++
    quietly(() => real.pushState({ step: at }, ''))
  },
  replaceState(_state, _title, to) {
    steps[at] = new URL(to ?? '', steps[at])
  },
  go(by) {
    const next = at + by
    if (next < 0 || next >= steps.length) return
    at = next
    tell()
  },
  back: () => past.go(-1),
  forward: () => past.go(1),
}

/** Browsers refuse storage to a page that is shown inside another one, so everybody here gets a drawer in memory. */
const kept = new Map()
const drawer = {
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => void kept.set(key, String(value)),
  removeItem: (key) => void kept.delete(key),
  clear: () => kept.clear(),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() {
    return kept.size
  },
}
for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, value: drawer })
