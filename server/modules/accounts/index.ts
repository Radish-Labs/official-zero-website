import type { App } from '../../core/app.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import * as accounts from './service.ts'
import { accountTools } from './tools.ts'

const fields = { handle: s.text(80), name: s.text(80), url: s.text(300), slots: s.list(s.text(5), 12) }

export function install(app: App) {
  accountTools(app)
  const r = app.router
  r.get('/api/b/:brand/accounts', 'view', ({ ctx, query }) => accounts.listAccounts(ctx, query.get('archived') === '1'))
  r.post('/api/b/:brand/accounts', 'manage', async (call) => accounts.addAccount(call.ctx, accept(s.object({ platform: s.text(20), ...fields }, ['platform', 'handle']), await call.body())))
  // Auto-publish has its own address, because it also puts posts in line or takes them out.
  r.patch('/api/b/:brand/accounts/:id', 'manage', async (call) => accounts.changeAccount(call.ctx, call.params.id, accept(s.object({ ...fields, archived: s.bool() }), await call.body())))
}
