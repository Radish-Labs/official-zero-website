import type { App } from '../../core/app.ts'
import { attention } from './attention.ts'
import { installCollectors } from './collect/run.ts'
import { metricRoutes } from './routes.ts'
import { metricTools } from './tools.ts'

export function install(app: App) {
  metricRoutes(app)
  metricTools(app)
  installCollectors(app)
  app.attention.push(attention)
}
