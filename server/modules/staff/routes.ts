import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'
import { cookie, cookieValue, openSession } from '../../core/sessions.ts'

/** Only a page of this dashboard, never another address. */
export const localPage = (to: string | null): string =>
  to && /^\/(?![/\\])[^\\\s\x00-\x1f]*$/.test(to) && to.length < 2000 && !/^\/(api|join|signed-out)(\/|\?|$)/.test(to) ? to : '/'

const goTo = (address: string, cookies: string[] = []) =>
  // Claude and ChatGPT open the sign-in in a window of theirs. It has to stay connected to them on the whole way.
  new Reply(null, { Location: address, 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'unsafe-none', 'Referrer-Policy': 'same-origin', ...(cookies.length ? { 'Set-Cookie': cookies } : {}) }, 303)

export function staffRoutes(app: App) {
  const r = app.router
  // One note for each start, so that two tabs do not take it from each other.
  const noteName = (state: string) => `-door-${state.slice(0, 8)}`

  /** The way to the sign-in page. Whoever is signed in there comes straight back. */
  r.get('/api/staff/start', 'public', async ({ query }) => {
    await app.staff.look()
    const to = localPage(query.get('to'))
    if (!app.staff.on) return goTo(to)
    const { address, state, note } = app.staff.begin(to)
    return goTo(address, [cookie(app, noteName(state), note, 900)])
  })

  r.get('/api/staff/return', 'public', async ({ req, query }) => {
    const state = String(query.get('state') ?? '')
    if (!/^[a-f0-9]{32}$/.test(state)) return goTo('/signed-out?why=old')
    const name = noteName(state)
    const done = await app.staff.finish(state, String(query.get('code') ?? '').slice(0, 300), cookieValue(app, req, name))
    if (typeof done === 'string') {
      // An old address in a second tab. Whoever is in already sees the start page, all others the button to try again.
      return goTo(`/signed-out?why=${done}`, [cookie(app, name, '', 0)])
    }
    return goTo(localPage(done.to), [...openSession(app, req, done.user, { pass: done.pass, until: done.until }), cookie(app, name, '', 0)])
  })
}
