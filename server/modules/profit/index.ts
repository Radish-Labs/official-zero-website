import type { App } from '../../core/app.ts'
import { MINUTE } from '../../../shared/time.ts'
import { profitAttention } from './attention.ts'
import { linkOf } from './executive.ts'
import { profitRoutes } from './routes.ts'
import { EVERY, shareCampaigns, syncExecutive } from './sync.ts'
import { profitTools } from './tools.ts'

export function install(app: App) {
  profitRoutes(app)
  profitTools(app)
  app.attention.push(profitAttention)

  app.jobs.every(EVERY, 'executive.sync', async () => {
    if (!linkOf(app)) return
    const { state } = await syncExecutive(app)
    if (app.db.get('SELECT 1 FROM campaigns WHERE version > shared_version LIMIT 1')) app.jobs.add('campaigns.share', 'campaigns.share', app.now())
    // Nothing arrived at all: try again soon instead of in a quarter of an hour.
    if (state === 'failed') return app.now() + 5 * MINUTE
  })
  // The campaigns part adds this job whenever a campaign changes, so that Executive can offer it as a choice for a charge.
  app.jobs.on('campaigns.share', async () => void (await shareCampaigns(app)))
  // A new installation should not wait a quarter of an hour for its first numbers.
  if (linkOf(app) && !app.db.get("SELECT 1 FROM sync_runs WHERE source='executive' LIMIT 1")) app.jobs.add('executive.sync', 'executive.sync', app.now())
}
