import type { App } from '../../core/app.ts'
import { renewWith } from '../metrics/collect/keys.ts'
import { linkFor } from './connections.ts'
import { installWatch } from './control.ts'
import { liveRoutes } from './routes.ts'
import { liveAttention } from './service.ts'
import { liveTools } from './tools.ts'

export function install(app: App) {
  liveRoutes(app)
  installWatch(app)
  liveTools(app)
  app.attention.push(liveAttention)
  // Analytics reads YouTube with the same sign-in, and only this part can renew its key.
  renewWith('youtube', (a, row) => linkFor(a, row).token())
}
