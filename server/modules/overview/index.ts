import type { App } from '../../core/app.ts'
import { contentChecks, firstSteps, overview, together } from './service.ts'
import { overviewTools } from './tools.ts'

export function install(app: App) {
  const read = (query: URLSearchParams) => ({ from: query.get('from') ?? undefined, to: query.get('to') ?? undefined })
  app.attention.push(contentChecks, firstSteps)
  app.router.get('/api/b/:brand/overview', 'view', ({ ctx, query }) => overview(ctx, read(query)))
  app.router.get('/api/together', 'person', ({ actor, query }) => together(app, actor, read(query)))
  overviewTools(app)
}
