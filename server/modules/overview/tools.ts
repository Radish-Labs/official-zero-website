import type { App } from '../../core/app.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { wib } from '../../core/tools.ts'
import { METRICS, METRIC_KEYS, type MetricKey, type Values } from '../../../shared/metrics.ts'
import type { CampaignResult, MoneyState, PostResult } from '../../../shared/overview.ts'
import { s } from '../../../shared/schema.ts'
import { say, sayCell } from '../metrics/facade.ts'
import { sayFilled, seesProfit } from '../profit/facade.ts'
import { sayPost, sayTodo, sayWeek } from './say.ts'
import { overview, together } from './service.ts'

/** The numbers of the start page come first, because an answer that is too long loses its end. */
const KEYS = [...new Set<MetricKey>(['net_sales', 'contribution', 'ad_spend', 'roas', 'orders', 'new_customers', 'visits', 'views', 'interactions', 'growth', ...METRIC_KEYS])]
const period = { from: s.day('First day, Jakarta, YYYY-MM-DD. Without it: the last 28 days'), to: s.day('Last day, Jakarta, YYYY-MM-DD. Without it: today') }
const sayMoney = (money: MoneyState) => ({ complete: money.complete, to_know: money.notes.map((n) => sayFilled(n.text, n.vars)) })
const sayCampaign = ({ advice, ...c }: CampaignResult) => ({ ...c, recommendation: sayFilled(advice.text, advice.vars) })
const sayBest = ({ post, value, typed, times, usual, sample }: PostResult) => ({
  post_id: post.id, title: post.title, account: sayPost(post).platform + ' ' + post.handle, live: wib(post.liveAt), views: value, ...(typed ? { typed_by: nameOfStamp(typed) } : {}), times_the_usual_post: times, usual_views: usual, compared_with_posts: sample,
})

export function overviewTools(app: App) {
  app.tools.add(
    {
      name: 'overview_get',
      title: 'Overview of a brand',
      description:
        'Start here for “how are we doing” and “what should we do next” in one brand. Returns for a period: every number with its change against the period before, what is missing in the money, sales and ads per day, what needs a person, the posts and lives of the next 7 days, posts that did better than usual (against the median of the same account and format), and the campaigns that worked or lost money, each with the recommendation of the Profit page. Numbers in not_reported are unknown: never read them as zero. typed_by_hand and typed_by mark what somebody typed. Take the change as it is: it only compares days that both periods know. Reach is left out, because people cannot be added over networks. When money.complete is false, a cost can be missing, so a contribution is an upper limit. Without the right to see profit there are no costs and margins, and lost_money is called below_goal: judged by ROAS alone, such a campaign may still have earned money. For all brands at once use overview_all_brands.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object(period),
      readOnly: true,
      run: (ctx, args) => {
        const { from, to, before, numbers, money, days, todo, review, week, worked, lost, fresh } = overview(ctx, args)
        const keys = KEYS.filter((key) => numbers[key])
        return {
          now: wib(ctx.now),
          period: { from, to },
          compared_with: before,
          numbers: keys.filter((key) => numbers[key]!.value !== null).map((key) => ({ key, label: METRICS[key].label, ...sayCell(key, numbers[key]!), ...(numbers[key]!.typed ? { typed_by_hand: true } : {}) })),
          not_reported: keys.filter((key) => numbers[key]!.value === null).map((key) => METRICS[key].label),
          money: sayMoney(money),
          money_from_executive: { last_read: wib(fresh.at), state: fresh.state, ...(fresh.note ? { note: fresh.note } : {}) },
          needs_attention: sayTodo(ctx, todo),
          to_review: { posts: review.count, first_post_id: review.first },
          next_7_days: sayWeek(ctx, week.flatMap((day) => day.posts)),
          lives_next_7_days: week.flatMap((day) => day.lives).filter((live) => live.at >= ctx.now).map((live) => ({ live_id: live.id, title: live.title, starts_at: wib(live.at) })),
          worked: { posts: worked.posts.map(sayBest), campaigns: worked.campaigns.map(sayCampaign) },
          [seesProfit(ctx) ? 'lost_money' : 'below_goal']: lost.map(sayCampaign),
          sales_and_ads_per_day: days.map(({ day, values }) => ({ day, net_sales: values.net_sales ?? null, ad_spend: values.ad_spend ?? null })),
        }
      },
    },
    {
      name: 'overview_all_brands',
      title: 'All brands together',
      description:
        'All brands of this connection side by side and together, for one period, as on the start page. Use it for “how is the whole company doing” and to compare brands. Never add up the numbers of brands yourself: an order with products of two brands counts for both of them, but once in `together`, so the sum would be too high. `together` is null when brands cannot be added, as with reach, or when one of them has no number; null is unknown, never zero. The change of a brand only compares days that both periods know. without_a_brand is money that belongs to no brand and is part of together. When money.complete is false, a cost can be missing, so a contribution is an upper limit. Product cost, margins and contribution only appear for brands in which the person and this connection may see profit, and together only when that is all of them. Then come, for each brand, what is missing in its money, what waits for a review, the most urgent things and the next post. overview_get tells more about one brand.',
      scope: 'read',
      need: 'view',
      brand: 'none',
      input: s.object(period),
      readOnly: true,
      run: (ctx, args) => {
        const { from, to, before, brands, all, nobody } = together(ctx.app, ctx.actor, args)
        const some = (values: Values) => Object.fromEntries((Object.entries(values) as [MetricKey, number | null][]).filter(([, value]) => value).map(([key, value]) => [key, say(key, value)]))
        return {
          now: wib(ctx.now),
          period: { from, to },
          compared_with: before,
          do_not_add_up: 'An order with products of two brands counts for both of them, and once in together.',
          numbers: KEYS.filter((key) => brands.some((b) => b.numbers[key]?.value != null)).map((key) => ({
            key,
            label: METRICS[key].label,
            together: all[key] ?? null,
            ...(all[key] == null ? {} : { together_text: say(key, all[key]) }),
            brands: Object.fromEntries(brands.flatMap((b) => {
              const cell = b.numbers[key]
              if (!cell) return []
              const { value, text, change } = sayCell(key, cell)
              return [[b.id, value === null ? { value } : { value, text, ...(change ? { change } : {}), ...(cell.typed ? { typed_by_hand: true } : {}) }]]
            })),
          })),
          ...(nobody ? { without_a_brand: some(nobody) } : {}),
          brands: brands.map((b) => ({
            brand: b.id,
            name: b.name,
            sees_profit: b.profit,
            money: sayMoney(b.money),
            posts_to_review: b.review.count,
            urgent: b.red,
            needs_attention: sayTodo(ctx.app.ctx(ctx.actor, b.id), b.todo),
            posts_planned_in_the_next_7_days: b.planned,
            next_post: b.nextPost && sayPost(b.nextPost),
          })),
        }
      },
    },
  )
}
