import type { App } from '../../core/app.ts'
import { accept } from '../../core/tools.ts'
import { fail } from '../../core/errors.ts'
import { Reply } from '../../core/http.ts'
import { maybeActor } from '../../core/sessions.ts'
import { s } from '../../../shared/schema.ts'
import { RESULT_KEYS } from '../../../shared/live.ts'
import * as connections from './connections.ts'
import * as control from './control.ts'
import * as lives from './service.ts'

const version = s.int(1, 1e9)
// Not s.id(): accounts that came with the first setup have shorter ids.
const id = s.text(40)
export const planFields = {
  accountId: id,
  title: s.text(200),
  description: s.text(6000),
  startsAt: { type: 'integer' as const },
  minutes: s.int(5, 720),
  host: s.text(80),
  campaignId: s.orNull(id),
  linkId: s.orNull(id),
  rundown: s.list(s.object({ at: s.int(0, 719), what: s.text(200), sku: s.text(40) }, ['at', 'what']), 60),
  coverId: s.orNull(id),
  privacy: s.pick(['public', 'unlisted', 'private']),
  checks: s.list(s.text(120), 30),
}
export const resultValues = s.object(Object.fromEntries(RESULT_KEYS.map((key) => [key, s.orNull(s.int(0, 1e12))])))

export function liveRoutes(app: App) {
  const r = app.router

  r.get('/api/b/:brand/streams', 'view', ({ ctx, query }) => lives.listStreams(ctx, { from: query.get('from') ?? '', to: query.get('to') ?? '' }))

  r.get('/api/b/:brand/live', 'view', ({ ctx }) => lives.listLives(ctx))
  r.get('/api/b/:brand/live/past', 'view', ({ ctx, query }) => lives.pastLives(ctx, query.get('before') || undefined))
  r.get('/api/b/:brand/live/options', 'view', ({ ctx }) => lives.planOptions(ctx))
  r.post('/api/b/:brand/live', 'create', async (call) => lives.planLive(call.ctx, accept(s.object(planFields, ['accountId', 'title', 'startsAt', 'minutes']), await call.body())))

  r.get('/api/b/:brand/live/connections', 'view', ({ ctx }) => connections.listServices(ctx))
  r.post('/api/b/:brand/live/connections', 'manage', async (call) =>
    connections.beginConnect(call.ctx, accept(s.object({ provider: s.pick(['youtube', 'facebook']), accountId: s.orNull(id), back: s.text(200) }, ['provider']), await call.body())),
  )
  r.post('/api/b/:brand/live/connections/:id/choose', 'manage', async (call) => {
    const done = await connections.choosePage(call.ctx, call.params.id, accept(s.object({ page: s.text(80) }, ['page']), await call.body()))
    if (done.accountId) control.wakeLives(call.ctx, done.accountId)
    return done
  })
  r.post('/api/b/:brand/live/connections/:id/check', 'manage', ({ ctx, params }) => connections.checkNow(ctx, params.id))
  r.delete('/api/b/:brand/live/connections/:id', 'manage', ({ ctx, params }) => connections.disconnect(ctx, params.id))
  // Google and Facebook send people back to one address for all brands. The state that travels along says which visit this was.
  // It is open, so that somebody whose sign-in has run out lands on our sign-in page and not on an error. Without the same person and
  // the same session as before nothing is connected.
  r.get('/api/live/callback/:provider', 'public', async ({ req, params, query }) => {
    const actor = maybeActor(app, req)
    const provider = connections.isProvider(params.provider) ? params.provider : fail(404, 'There is nothing at this address.')
    const to = await connections.finishConnect(app, actor, provider, query)
    const connected = new URL(to, 'http://x').searchParams.get('id')
    const row = connected ? app.db.get('SELECT brand_id, info FROM connections WHERE id=?', connected) : null
    if (row && actor) control.wakeLives(app.ctx(actor, row.brand_id), JSON.parse(row.info).accountId ?? '')
    return new Reply(null, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, 303)
  })

  r.get('/api/b/:brand/live/:id', 'view', ({ ctx, params }) => lives.getLive(ctx, params.id))
  r.patch('/api/b/:brand/live/:id', 'create', async (call) => lives.changeLive(call.ctx, call.params.id, accept(s.object({ version, ...planFields }, ['version']), await call.body())))
  r.post('/api/b/:brand/live/:id/tick', 'create', async (call) => lives.tickCheck(call.ctx, call.params.id, accept(s.object({ item: id, done: s.bool() }, ['item', 'done']), await call.body())))
  r.post('/api/b/:brand/live/:id/step', 'create', async (call) => lives.setStep(call.ctx, call.params.id, accept(s.object({ step: s.orNull(s.int(0, 59)) }, ['step']), await call.body())))
  r.post('/api/b/:brand/live/:id/clock', 'create', async (call) => lives.setClock(call.ctx, call.params.id, accept(s.object({ on: s.bool(), endedAt: { type: 'integer' as const } }, ['on']), await call.body())))
  r.post('/api/b/:brand/live/:id/clock/reset', 'create', ({ ctx, params }) => lives.resetClock(ctx, params.id))
  r.post('/api/b/:brand/live/:id/cancel', 'create', async (call) => lives.cancelLive(call.ctx, call.params.id, accept(s.object({ version }, ['version']), await call.body())))
  r.post('/api/b/:brand/live/:id/results', 'create', async (call) => control.writeResults(call.ctx, call.params.id, accept(s.object({ values: resultValues, notes: s.text(4000), tookPlace: s.bool() }), await call.body())))
  r.post('/api/b/:brand/live/:id/results/read', 'create', ({ ctx, params }) => control.resultsNow(ctx, params.id))

  // What reaches a platform.
  r.post('/api/b/:brand/live/:id/make', 'approve', async (call) => control.makeLive(call.ctx, call.params.id, accept(s.object({ version }, ['version']), await call.body())))
  r.post('/api/b/:brand/live/:id/look', 'view', async (call) => control.lookNow(call.ctx, call.params.id, accept(s.object({ auto: s.bool() }), await call.body())))
  r.post('/api/b/:brand/live/:id/start', 'approve', async (call) => control.goLive(call.ctx, call.params.id, accept(s.object({ title: s.text(200), accountId: id, privacy: s.pick(['public', 'unlisted', 'private']) }, ['title', 'accountId']), await call.body())))
  r.post('/api/b/:brand/live/:id/end', 'approve', ({ ctx, params }) => control.endLive(ctx, params.id))
  r.post('/api/b/:brand/live/:id/key', 'approve', ({ ctx, params }) => control.revealKey(ctx, params.id))
}
