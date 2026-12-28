import type { App } from '../../core/app.ts'
import { postRoutes } from './routes.ts'
import { postTools } from './tools.ts'

export function install(app: App) {
  postRoutes(app)
  postTools(app)
}
