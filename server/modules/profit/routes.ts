import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import * as profit from './service.ts'

export function profitRoutes(app: App) {
  const r = app.router
  const span = (query: URLSearchParams) => ({ from: query.get('from'), to: query.get('to') })

  // Everybody in the brand may read these. The service leaves out costs and margins for people without the profit permission.
  r.get('/api/b/:brand/profit', 'view', ({ ctx, query }) => profit.profitPage(ctx, span(query)))
  r.get('/api/b/:brand/profit/days', 'view', ({ ctx, query }) => profit.profitDays(ctx, { ...span(query), campaign: query.get('campaign') }))
  r.get('/api/b/:brand/profit/orders', 'view', ({ ctx, query }) =>
    profit.listOrders(ctx, { ...span(query), campaign: query.get('campaign'), kind: query.get('kind'), q: query.get('q'), limit: Number(query.get('limit')) || undefined, offset: Number(query.get('offset')) || undefined }),
  )
  r.get('/api/b/:brand/profit/order', 'view', ({ ctx, query }) => profit.getOrder(ctx, query.get('id') ?? ''))
  r.get('/api/b/:brand/profit/costs', 'view', ({ ctx, query }) => profit.listCosts(ctx, { ...span(query), kind: query.get('kind'), campaign: query.get('campaign') }))
  r.get('/api/b/:brand/profit/refunds', 'view', ({ ctx, query }) => profit.listRefunds(ctx, { ...span(query), kind: query.get('kind'), campaign: query.get('campaign') }))
  r.get('/api/b/:brand/profit/products', 'view', ({ ctx, query }) => profit.listProducts(ctx, { ...span(query), campaign: query.get('campaign') }))
  r.get('/api/b/:brand/profit/campaigns', 'view', ({ ctx }) => profit.campaignChoices(ctx))
  r.get('/api/b/:brand/profit/campaigns/:id', 'view', ({ ctx, params, query }) => profit.campaignProfit(ctx, params.id, span(query)))
  r.get('/api/b/:brand/profit/connection', 'view', ({ ctx }) => profit.executiveState(ctx))
  r.get('/api/b/:brand/profit/file/:kind', 'view', ({ ctx, params, query }) => {
    const file = profit.exportCsv(ctx, params.kind, span(query))
    return new Reply(file.text, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'no-store' })
  })

  r.post('/api/b/:brand/profit/refresh', 'profit', ({ ctx }) => profit.refreshNow(ctx))
  // The order number is in the body, because nobody promises that it has no slash in it.
  r.post('/api/b/:brand/profit/credit', 'create', async (call) => {
    const input = accept(s.object({ order: s.text(160), campaignId: s.orNull(s.text(40)), note: s.text(400) }, ['order', 'campaignId', 'note']), await call.body())
    return profit.assignOrder(call.ctx, input.order, { campaignId: input.campaignId, note: input.note })
  })
  r.post('/api/b/:brand/profit/credit/undo', 'create', async (call) => profit.releaseOrder(call.ctx, accept(s.object({ order: s.text(160) }, ['order']), await call.body()).order))
}
