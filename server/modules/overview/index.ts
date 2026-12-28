import type { App } from '../../core/app.ts'
import { say, todoVars } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import { METRICS, METRIC_KEYS } from '../../../shared/metrics.ts'
import type { CampaignResult } from '../../../shared/overview.ts'
import { sayCell } from '../metrics/facade.ts'
import { sayFilled, seesProfit } from '../profit/facade.ts'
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
      'Start here for “how are we doing” and “what should we do next”. Returns, for one brand and one period: every number with its change against the period before (as on the pages Overview and Analytics), what is missing in the money, sales and ads per day, what needs a person, the coming 7 days of the calendar, posts that did better than usual (compared with the median of the same account and format, with the sample size), and the campaigns that worked and that lost money, each with the recommendation of the Profit page. A number that is null or in not_reported is unknown: never read it as zero. typed_by_hand and typed mark numbers that somebody typed, at least in part. Take the change as it is: it only compares days that both periods know. Reach is left out on purpose, because people cannot be added over networks. When money.complete is false, a cost can be missing, so a contribution is an upper limit. Product cost, margins and contribution only appear when the person and this connection may see profit. Otherwise lost_money is called below_goal: campaigns are then judged by ROAS alone, and one that only misses the goal of the team may still have earned money.',
    scope: 'read',
    need: 'view',
    brand: 'one',
    input: s.object({ from: s.day('First day, Jakarta, YYYY-MM-DD. Without it: the last 28 days'), to: s.day('Last day, Jakarta, YYYY-MM-DD. Without it: today') }),
    readOnly: true,
    run: (ctx, args) => {
      const { now, from, to, before, numbers, money, days, todo, worked, lost, ...rest } = overview(ctx, args)
      const keys = METRIC_KEYS.filter((key) => numbers[key])
      const campaign = ({ advice, ...c }: CampaignResult) => ({ ...c, recommendation: sayFilled(advice.text, advice.vars) })
      return {
        now,
        period: { from, to },
        compared_with: before,
        numbers: keys.filter((key) => numbers[key]!.value !== null).map((key) => ({ key, label: METRICS[key].label, ...sayCell(key, numbers[key]!), ...(numbers[key]!.typed ? { typed_by_hand: true } : {}) })),
        not_reported: keys.filter((key) => numbers[key]!.value === null).map((key) => METRICS[key].label),
        money: { complete: money.complete, to_know: money.notes.map((n) => sayFilled(n.text, n.vars)) },
        sales_and_ads_per_day: days.map(({ day, values }) => ({ day, net_sales: values.net_sales ?? null, ad_spend: values.ad_spend ?? null })),
        todo: todo.map((item) => ({ ...item, title: say(item.title, todoVars(item)), note: item.note && say(item.note, todoVars(item)) })),
        worked: { posts: worked.posts, campaigns: worked.campaigns.map(campaign) },
        [seesProfit(ctx) ? 'lost_money' : 'below_goal']: lost.map(campaign),
        ...rest,
      }
    },
  })
}
