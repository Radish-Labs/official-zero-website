import type { App } from '../../core/app.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import * as connections from './connections.ts'
import * as posts from './service.ts'

export function publishRoutes(app: App) {
  const r = app.router
  const only = s.object({ version: s.int(1, 1e9) }, ['version'])

  // What a person does with an approved post. The service refuses everybody else.
  r.post('/api/b/:brand/posts/:id/schedule', 'approve', async (call) => posts.schedulePost(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/schedule', 'approve', async (call) =>
    posts.schedulePosts(call.ctx, accept<{ posts: { id: string; version: number }[] }>(s.object({ posts: s.list(s.object({ id: s.id(), version: s.int(1, 1e9) }, ['id', 'version']), 200) }, ['posts']), await call.body()).posts),
  )
  r.post('/api/b/:brand/posts/:id/publish-now', 'approve', async (call) => posts.publishNow(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/:id/retry', 'approve', async (call) => posts.retryPost(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/:id/take-back', 'approve', async (call) => posts.takeBackPost(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/:id/mark-posted', 'approve', async (call) =>
    posts.markPosted(call.ctx, call.params.id, accept(s.object({ version: s.int(1, 1e9), url: s.text(2000), at: { type: 'integer' } }, ['version']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/unmark', 'approve', async (call) => posts.unmarkPosted(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/:id/saw-words', 'approve', async (call) => posts.sawWords(call.ctx, call.params.id, accept(only, await call.body())))
  r.post('/api/b/:brand/posts/:id/let-go', 'approve', async (call) => posts.letGo(call.ctx, call.params.id, accept(only, await call.body())))

  const key = s.text(4200)
  const expiresOn = s.orNull(s.day())
  r.get('/api/b/:brand/connections', 'view', ({ ctx }) => connections.page(ctx))
  r.post('/api/b/:brand/connections', 'manage', async (call) =>
    connections.connect(call.ctx, accept(s.object({ key, expiresOn, shared: s.bool() }, ['key']), await call.body(8000))),
  )
  r.patch('/api/b/:brand/connections/:id', 'manage', async (call) =>
    connections.changeConnection(call.ctx, call.params.id, accept(s.object({ key, expiresOn, shared: s.bool() }), await call.body(8000))),
  )
  r.post('/api/b/:brand/connections/:id/test', 'manage', ({ ctx, params }) => connections.testConnection(ctx, params.id))
  r.delete('/api/b/:brand/connections/:id', 'manage', ({ ctx, params, query }) => connections.disconnect(ctx, params.id, { leave: query.get('leave') === '1' }))
  r.put('/api/b/:brand/connections/:id/channels', 'manage', async (call) =>
    connections.setChannels(
      call.ctx,
      call.params.id,
      accept(s.object({ links: s.list(s.object({ channelId: s.text(200), accountId: s.orNull(s.text(40)) }, ['channelId', 'accountId']), 200), add: s.list(s.text(200), 50) }, ['links']), await call.body()),
    ),
  )
  r.post('/api/b/:brand/accounts/:id/auto-publish', 'manage', async (call) =>
    connections.setAuto(call.ctx, call.params.id, accept<{ on: boolean }>(s.object({ on: s.bool() }, ['on']), await call.body()).on),
  )
}
