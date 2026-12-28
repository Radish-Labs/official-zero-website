import type { App } from '../../core/app.ts'
import { installWatch } from './control.ts'
import { liveRoutes } from './routes.ts'
import { liveAttention } from './service.ts'
import { liveTools } from './tools.ts'

export function install(app: App) {
  liveRoutes(app)
  installWatch(app)
  liveTools(app)
  app.attention.push(liveAttention)
}
