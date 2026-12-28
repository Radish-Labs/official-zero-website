import { shell } from './shell.ts'
import { server } from './server.ts'
import { metrics } from './metrics.ts'
import { overview } from './overview.ts'
import { agents } from './agents.ts'
import { analytics } from './analytics.ts'
import { calendar } from './calendar.ts'
import { campaigns } from './campaigns.ts'
import { composer } from './composer.ts'
import { live } from './live.ts'
import { pages } from './pages.ts'
import { profit } from './profit.ts'
import { publish } from './publish.ts'
import { review } from './review.ts'
import { services } from './services.ts'

/** Each part of the dashboard has its own file, so that two people never edit the same one. */
export const indonesian: Record<string, string> = Object.assign({}, shell, server, metrics, overview, agents, analytics, calendar, campaigns, composer, live, pages, profit, publish, review, services)
