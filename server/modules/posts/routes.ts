import type { App } from '../../core/app.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import { BOARD } from '../../../shared/posts.ts'
import * as posts from './service.ts'

const version = s.int(1, 1e9)
const time = s.orNull({ type: 'integer' })
const media = s.list(s.object({ assetId: s.id(), alt: s.text(1000) }, ['assetId', 'alt']), 40)
const fields = {
  accountId: s.id(),
  format: s.text(20),
  title: s.text(200),
  caption: s.text(65_000),
  firstComment: s.text(5000),
  link: s.text(2000),
  media,
  scheduledAt: time,
}

/** What `options` may hold depends on the network, so the service sorts it out (see `tidyOptions`) instead of a list here. */
function split(body: any) {
  const { options: extra, ...rest } = body ?? {}
  return { extra: extra && typeof extra === 'object' && !Array.isArray(extra) ? extra : undefined, rest }
}

const filterOf = (query: URLSearchParams): posts.Narrow => ({
  board: BOARD.find((one) => one === query.get('board')),
  account: query.get('account') ?? undefined,
  campaign: query.get('campaign') ?? undefined,
  q: query.get('q') ?? undefined,
})

export function postRoutes(app: App) {
  const r = app.router

  r.get('/api/b/:brand/board', 'view', ({ ctx, query }) => posts.board(ctx, { from: query.get('from') ?? '', to: query.get('to') ?? '', ...filterOf(query) }))
  // The numbers beside the navigation. Small, because every open page asks for them.
  r.get('/api/b/:brand/counts', 'view', ({ ctx }) => posts.counts(ctx))
  r.get('/api/b/:brand/posts', 'view', ({ ctx, query }) =>
    posts.findPosts(ctx, {
      ...filterOf(query),
      order: (['new', 'near'] as const).find((order) => order === query.get('order')) ?? 'time',
      before: Number(query.get('before')) || undefined,
      limit: Number(query.get('limit')) || undefined,
    }),
  )
  r.post('/api/b/:brand/posts', 'create', async (call) => {
    const body = await call.body()
    const extras = Array.isArray(body?.posts) ? body.posts.map(split) : []
    const input = accept(
      s.object({ posts: s.list(s.object(fields, ['accountId']), 20), campaignId: s.orNull(s.text(40)), submit: s.bool(), note: s.text(2000), setId: s.id(), draft: s.text(64) }, ['posts']),
      { ...body, posts: extras.map((e: any) => e.rest) },
    )
    const pressed = Number(call.req.headers['x-zfm-at']) || 0
    return posts.createPosts(call.ctx, { ...input, pressed, posts: input.posts.map((p: any, i: number) => ({ ...p, options: extras[i].extra })) })
  })
  r.get('/api/b/:brand/posts/:id', 'view', ({ ctx, params }) => posts.getPost(ctx, params.id))
  r.get('/api/b/:brand/posts/:id/revisions/:n', 'view', ({ ctx, params }) => posts.getRevision(ctx, params.id, Number(params.n)))
  r.patch('/api/b/:brand/posts/:id', 'create', async (call) => {
    const { extra, rest } = split(await call.body())
    const input = accept(
      s.object({ version, ...fields, campaignId: s.orNull(s.text(40)), note: s.text(2000), submit: s.bool() }, ['version']),
      rest,
    )
    return posts.revisePost(call.ctx, call.params.id, { ...input, ...(extra ? { options: extra } : {}) })
  })
  r.delete('/api/b/:brand/posts/:id', 'create', (call) => posts.removePost(call.ctx, call.params.id, { version: Number(call.query.get('version')) }))
  r.post('/api/b/:brand/posts/:id/restore', 'create', ({ ctx, params }) => posts.restorePost(ctx, params.id))
  r.post('/api/b/:brand/posts/:id/copy', 'create', async (call) =>
    posts.copyPost(call.ctx, call.params.id, accept(s.object({ accountIds: s.list(s.id(), 20), scheduledAt: time, sameSet: s.bool() }, ['accountIds']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/submit', 'create', async (call) =>
    posts.submitPost(call.ctx, call.params.id, accept(s.object({ version, note: s.text(2000) }, ['version']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/move', 'create', async (call) =>
    posts.movePost(call.ctx, call.params.id, accept(s.object({ version, scheduledAt: time, undo: s.bool() }, ['version', 'scheduledAt']), await call.body())),
  )
  r.post('/api/b/:brand/posts/swap', 'create', async (call) => {
    const one = s.object({ id: s.id(), version }, ['id', 'version'])
    return posts.swapPosts(call.ctx, accept(s.object({ a: one, b: one }, ['a', 'b']), await call.body()))
  })
  r.post('/api/b/:brand/posts/:id/propose', 'create', async (call) =>
    posts.proposeTime(call.ctx, call.params.id, accept(s.object({ version, scheduledAt: { type: 'integer' }, note: s.text(500) }, ['version', 'scheduledAt']), await call.body())),
  )

  // Decisions. The service refuses anybody who is not a signed-in approver.
  r.post('/api/b/:brand/posts/:id/approve', 'approve', async (call) =>
    posts.approvePost(call.ctx, call.params.id, accept(s.object({ version, revision: s.int(1, 1e9) }, ['version', 'revision']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/send-back', 'approve', async (call) =>
    posts.sendBackPost(call.ctx, call.params.id, accept(s.object({ version, note: s.text(2000) }, ['version', 'note']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/hold', 'approve', async (call) =>
    posts.holdPost(call.ctx, call.params.id, accept(s.object({ version, note: s.text(2000) }, ['version']), await call.body())),
  )
  r.post('/api/b/:brand/posts/:id/release', 'approve', async (call) => posts.releasePost(call.ctx, call.params.id, accept(s.object({ version }, ['version']), await call.body())))
  r.post('/api/b/:brand/posts/:id/undo', 'approve', async (call) => posts.undoDecision(call.ctx, call.params.id, accept(s.object({ version }, ['version']), await call.body())))
  r.post('/api/b/:brand/posts/:id/proposal', 'approve', async (call) =>
    posts.answerProposal(call.ctx, call.params.id, accept(s.object({ version, accept: s.bool() }, ['version', 'accept']), await call.body())),
  )
}
