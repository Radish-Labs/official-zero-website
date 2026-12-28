import type { App } from '../../core/app.ts'
import { Reply, sameOrigin } from '../../core/http.ts'
import { closedCookie, knownBrowser, maybeActor, openSession } from '../../core/sessions.ts'
import { sameText } from '../../core/ids.ts'
import * as people from './service.ts'

const withCookie = (cookie: string | string[], body: unknown = { ok: true }) =>
  new Reply(JSON.stringify(body), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': cookie })

export function peopleRoutes(app: App) {
  const r = app.router

  // The first request of every visit: who is this, and does the dashboard still need an owner?
  r.get('/api/me', 'public', ({ req }) => {
    const actor = maybeActor(app, req)
    return { me: actor ? people.profile(app, actor) : null, setup: !actor && people.needsSetup(app), mode: app.config.mode, build: app.config.build }
  })
  r.post('/api/sign-in', 'public', async (call) => {
    sameOrigin(app, call.req)
    const id = await people.signIn(app, call.ip, await call.body(4000), knownBrowser(app, call.req))
    return withCookie(openSession(app, call.req, id))
  })
  r.post('/api/set-up', 'public', async (call) => {
    sameOrigin(app, call.req)
    const id = await people.setUp(app, call.ip, await call.body(4000))
    return withCookie(openSession(app, call.req, id))
  })
  r.post('/api/recover', 'public', async (call) => {
    sameOrigin(app, call.req)
    const owner = await people.recover(app, call.ip, await call.body(4000))
    return withCookie(openSession(app, call.req, owner.id), { login: owner.login })
  })
  r.post('/api/sign-out', 'public', (call) => {
    sameOrigin(app, call.req)
    const actor = maybeActor(app, call.req)
    if (actor) app.db.run('DELETE FROM sessions WHERE id=?', actor.sessionId)
    return withCookie(closedCookie(app))
  })
  r.get('/api/join/:token', 'public', ({ ip, params }) => people.readInvite(app, ip, params.token))
  r.post('/api/join/:token', 'public', async (call) => {
    sameOrigin(app, call.req)
    const id = await people.useInvite(app, call.ip, call.params.token, await call.body(4000))
    return withCookie(openSession(app, call.req, id))
  })

  r.patch('/api/me', 'person', async (call) => people.changeProfile(app, call.actor, await call.body(4000)))
  r.get('/api/me/devices', 'person', ({ actor }) => people.devices(app, actor))
  r.delete('/api/me/devices/:ref', 'person', ({ actor, params }) => people.signOutDevice(app, actor, params.ref))

  r.get('/api/b/:brand/team', 'view', ({ ctx }) => people.team(ctx))
  r.post('/api/b/:brand/team', 'manage', async (call) => people.invite(call.ctx, await call.body(4000)))
  r.patch('/api/b/:brand/team/:id', 'manage', async (call) => people.changeMember(call.ctx, call.params.id, await call.body(4000)))
  r.delete('/api/b/:brand/team/:id', 'manage', ({ ctx, params }) => people.removeMember(ctx, params.id))
  r.post('/api/b/:brand/team/:id/link', 'manage', ({ ctx, params }) => people.newLink(ctx, params.id))

  // Open pages ask this every half minute. Only small numbers travel, so nothing reloads unless something changed.
  r.get('/api/b/:brand/pulse', 'view', ({ ctx }) =>
    Object.fromEntries(app.db.all<{ area: string; version: number }>('SELECT area, version FROM pulses WHERE brand_id=?', ctx.brand).map((row) => [row.area, row.version])),
  )

  // The host's cron job calls this every few minutes, so scheduled work also runs while nobody has the dashboard open.
  r.post('/api/tick', 'public', async (call) => {
    const given = String(call.req.headers.authorization || '').replace(/^Bearer /, '')
    if (!app.config.tickToken || !sameText(given, app.config.tickToken)) return new Reply('{"error":"No"}', { 'Content-Type': 'application/json' }, 403)
    app.jobs.wake()
    await app.jobs.run()
    return { ok: true }
  })
}
