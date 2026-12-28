import type { App } from '../../core/app.ts'
import { campaignAttention } from './attention.ts'
import { campaignRoutes } from './routes.ts'
import { campaignTools } from './tools.ts'

export function install(app: App) {
  campaignRoutes(app)
  campaignTools(app)
  app.attention.push(campaignAttention)
}
