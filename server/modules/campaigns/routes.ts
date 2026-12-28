import type { App } from '../../core/app.ts'
import { accept } from '../../core/tools.ts'
import { s, type Schema } from '../../../shared/schema.ts'
import { GOALS, PLACEMENTS } from '../../../shared/campaigns.ts'
import * as campaigns from './service.ts'

const version = s.int(1, 1e9)
const id: Schema = { type: 'string', pattern: '^[a-z]{2,3}_[0-9a-z_]{3,40}$' }
const day = s.orNull(s.day())
const money = s.orNull(s.int(0, 1e11))
const place = s.object({ kind: s.pick(['page', 'url', 'marketplace', 'whatsapp']), pageId: s.orNull(id), url: s.text(2000), phone: s.text(40), message: s.text(1000) }, ['kind'])
const utm = s.object({ source: s.text(80), medium: s.text(80), content: s.text(80), term: s.text(80) })
const link = s.object({ label: s.text(120), placement: s.pick(PLACEMENTS), platform: s.text(20), accountId: s.orNull(id), assetId: s.orNull(id), to: s.orNull(place), utm, budget: money }, ['placement'])
const fields = { name: s.text(200), goal: s.pick(GOALS), startsOn: day, endsOn: day, budget: money, targetRoas: s.orNull(s.number(0.1, 100)), brief: s.text(6000), landing: s.orNull(place) }

export function campaignRoutes(app: App) {
  const r = app.router
  const period = (query: URLSearchParams) => ({ from: query.get('from') ?? undefined, to: query.get('to') ?? undefined })

  r.get('/api/b/:brand/campaigns', 'view', ({ ctx, query }) => campaigns.listCampaigns(ctx, { ...period(query), archived: query.get('archived') === '1' }))
  r.post('/api/b/:brand/campaigns', 'create', async (call) =>
    campaigns.createCampaign(call.ctx, accept(s.object({ ...fields, start: s.bool(), links: s.list(link, 60) }, ['name']), await call.body())),
  )
  r.get('/api/b/:brand/campaigns/:id', 'view', ({ ctx, params, query }) => campaigns.getCampaign(ctx, params.id, period(query)))
  r.patch('/api/b/:brand/campaigns/:id', 'create', async (call) => campaigns.changeCampaign(call.ctx, call.params.id, accept(s.object({ version, ...fields }, ['version']), await call.body())))
  r.post('/api/b/:brand/campaigns/:id/status', 'create', async (call) =>
    campaigns.setStatus(call.ctx, call.params.id, accept(s.object({ version, status: s.pick(['active', 'paused', 'ended']) }, ['version', 'status']), await call.body())),
  )
  r.post('/api/b/:brand/campaigns/:id/archive', 'create', async (call) =>
    campaigns.archiveCampaign(call.ctx, call.params.id, accept(s.object({ version, archived: s.bool() }, ['version', 'archived']), await call.body())),
  )
  r.post('/api/b/:brand/campaigns/:id/links', 'create', async (call) => campaigns.createLinks(call.ctx, call.params.id, accept(s.object({ links: s.list(link, 60) }, ['links']), await call.body())))

  r.get('/api/b/:brand/links', 'view', ({ ctx, query }) =>
    campaigns.listLinks(ctx, { campaignId: query.get('campaign') ?? undefined, accountId: query.get('account') ?? undefined, q: query.get('q') ?? undefined, off: query.get('off') === '1' }),
  )
  r.get('/api/b/:brand/links/places', 'view', ({ ctx }) => campaigns.destinations(ctx))
  r.patch('/api/b/:brand/links/:id', 'create', async (call) =>
    campaigns.changeLink(
      call.ctx,
      call.params.id,
      accept(s.object({ version, label: s.text(120), placement: s.pick(PLACEMENTS), platform: s.text(20), accountId: s.orNull(id), assetId: s.orNull(id), to: place, utm, budget: money, active: s.bool() }, ['version']), await call.body()),
    ),
  )
  r.delete('/api/b/:brand/links/:id', 'create', (call) => campaigns.removeLink(call.ctx, call.params.id, { version: Number(call.query.get('version')) }))
}
