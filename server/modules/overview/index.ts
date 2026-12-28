import type { App } from '../../core/app.ts'
import { say, todoVars } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import { contentChecks, firstSteps, overview, together } from './service.ts'

export function install(app: App) {
  const read = (query: URLSearchParams) => ({ from: query.get('from') ?? undefined, to: query.get('to') ?? undefined })
  app.attention.push(contentChecks, firstSteps)
  app.router.get('/api/b/:brand/overview', 'view', ({ ctx, query }) => overview(ctx, read(query)))
  app.router.get('/api/together', 'person', ({ actor, query }) => together(app, actor, read(query)))

  app.tools.add({
    name: 'overview_get',
    title: 'Overview of a brand',
    description:
      'Start here for “how are we doing” and “what should we do next”. Returns, for one brand and one period with the period before it: confirmed money from Executive, social and website numbers, what needs a person, the coming 7 days of the calendar, posts that did better than usual (compared with the median of the same account and format, with the sample size), campaigns that earned money and campaigns that lost money. A number that is missing or null was not reported: never read it as zero. Reach is left out on purpose, because people cannot be added over networks. `complete: false` means that a cost is missing, so a contribution is an upper limit. Product cost, margins and contribution only appear when the person and this connection may see profit.',
    scope: 'read',
    need: 'view',
    brand: 'one',
    input: s.object({ from: s.day(), to: s.day() }),
    readOnly: true,
    run: (ctx, args) => {
      const all = overview(ctx, args)
      return { ...all, todo: all.todo.map((item) => ({ ...item, title: say(item.title, todoVars(item)), note: item.note && say(item.note, todoVars(item)) })) }
    },
  })
}
