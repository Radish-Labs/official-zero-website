import type { App } from '../core/app.ts'
import * as staff from './staff/index.ts'
import * as people from './people/index.ts'
import * as media from './media/index.ts'
import * as accounts from './accounts/index.ts'
import * as posts from './posts/index.ts'
import * as publish from './publish/index.ts'
import * as campaigns from './campaigns/index.ts'
import * as pages from './pages/index.ts'
import * as live from './live/index.ts'
import * as metrics from './metrics/index.ts'
import * as profit from './profit/index.ts'
import * as site from './site/index.ts'
import * as upkeep from './upkeep/index.ts'
import * as overview from './overview/index.ts'
import * as agents from './agents/index.ts'

/**
 * Each folder is one part of the dashboard. Its install() adds the routes, the tools for Claude and ChatGPT, and the background
 * jobs. `agents` comes last, because it serves the tools that the others registered.
 */
export function install(app: App) {
  for (const part of [staff, people, media, accounts, posts, publish, campaigns, pages, live, metrics, profit, site, upkeep, overview, agents]) part.install(app)
}
