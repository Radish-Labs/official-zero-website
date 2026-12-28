import type { App } from '../../core/app.ts'
import { DAY } from '../../../shared/time.ts'
import { contextTools } from './context.ts'
import { sweepAgents } from './grants.ts'
import { agentRoutes } from './routes.ts'

/** The one connection for Claude and ChatGPT. It comes last, because it serves the tools that the other parts registered. */
export function install(app: App) {
  contextTools(app)
  agentRoutes(app)
  app.jobs.every(DAY, 'agents.sweep', () => sweepAgents(app))
}
