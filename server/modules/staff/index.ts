import type { App } from '../../core/app.ts'
import { staffRoutes } from './routes.ts'

export function install(app: App) {
  staffRoutes(app)
}
