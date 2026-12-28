import type { App } from '../../core/app.ts'
import { mediaRoutes } from './routes.ts'
import { mediaTools } from './tools.ts'

export function install(app: App) {
  mediaRoutes(app)
  mediaTools(app)
}
