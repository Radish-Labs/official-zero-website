import type { App } from '../../core/app.ts'
import { feedRoutes } from './feed.ts'
import { collectRoutes } from './collect.ts'

/** The door between this dashboard and the two websites: published pages, short links and their pictures out, daily totals in. */
export function install(app: App) {
  feedRoutes(app)
  collectRoutes(app)
}
