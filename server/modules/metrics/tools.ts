import type { App } from '../../core/app.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { wib } from '../../core/tools.ts'
import { s, type Schema } from '../../../shared/schema.ts'
import { METRICS, METRIC_KEYS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { AD_NETWORKS } from '../../../shared/ads.ts'
import { COMPARE, DEFAULT_STRIP, GROUPS, POST_KEYS, POST_RATES, isProfitKey } from '../../../shared/analytics.ts'
import { counted } from '../../../shared/formula.ts'
import { decimal } from '../../../shared/money.ts'
import { fill } from '../../../shared/text.ts'
import { dayOf } from '../../../shared/time.ts'
import { formatName, content, lives, works } from './content.ts'
import { GROUP_BY, ask, definitions, type AnswerCell } from './question.ts'
import { nameOf, report } from './service.ts'
import { addNumbers } from './manual.ts'
import { addCustom, changeCustom, listCustom, testFormula } from './custom.ts'
import { numbersOf } from './routes.ts'
import { say, sayCell } from './say.ts'
import { sources } from './collect/run.ts'

const day = (what: string) => s.text(10, `${what} day, YYYY-MM-DD in Jakarta. Leave it out for the last 28 days.`)
const filters: Record<string, Schema> = {
  from: day('First'),
  to: day('Last'),
  compare: s.pick(COMPARE, 'before: the period just before it (default). year: the same days one year earlier. none: no comparison.'),
  accounts: s.list(s.text(40), 20, 'Account ids. Leave it out for all accounts. analytics_overview lists them.'),
  formats: s.list(s.pick(['feed', 'carousel', 'reel', 'story', 'short', 'video', 'text']), 7, 'Only posts of these formats. Then numbers of whole accounts, visits and money are not available.'),
  campaign: s.text(40, 'Id or code of one campaign, for example ZERO-0002. none: everything that belongs to no campaign.'),
}
const RULES = 'Unknown is not zero: a number without a value was not reported. Reach counts people and is never added up. Always mention coverage when days or accounts are missing.'

export function metricTools(app: App) {
  app.tools.add(
    {
      name: 'analytics_overview',
      title: 'Results of a period',
      description: `The main numbers of a brand for a period with the change against the period before, how many days each account covers, the best posts, what works by format and time, and results of lives. Start here for "how are we doing?". ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object(filters),
      readOnly: true,
      run: (ctx, args) => {
        const shown = report(ctx, args)
        const keys = [...new Set([...shown.strip, ...DEFAULT_STRIP, ...GROUPS.flatMap((g) => g.keys)])].filter((k) => shown.totals[k] && shown.totals[k].value !== null)
        const name = (id: string) => {
          const a = shown.accounts.find((x) => x.id === id)
          return a ? `${nameOf(a.platform)} ${a.handle}` : id
        }
        const top = content(ctx, { ...args, sort: 'views', limit: 5 })
        const best = works(ctx, args)
        const since = best.sameAge ? 'one week after it went live' : 'with everything it collected until now, so older posts had more time'
        const live = lives(ctx, args)
        return {
          period: shown.period,
          compared_with: shown.before,
          numbers: keys.map((key) => {
            const c = shown.totals[key]
            const own = shown.custom.find((m) => m.id === key)
            const about = c.best && c.how === 'best' ? `At least this many people: ${c.best.days ? `${name(c.best.account)} counted them in ${c.best.days} days until ${c.best.day}` : `best single day ${c.best.day} on ${name(c.best.account)}`}.` : c.best && c.how === 'period' ? `People counted by ${name(c.best.account)} for the whole period.` : ''
            return {
              key,
              label: own?.name ?? METRICS[key as MetricKey].label,
              ...sayCell(key, c, own?.unit),
              ...(about || own?.notes.length ? { note: [about, ...(own?.notes ?? [])].filter(Boolean).join(' ') } : {}),
              ...(c.typed ? { typed_by_hand: c.typed.map(name) } : {}),
            }
          }),
          not_reported: METRIC_KEYS.filter((k) => shown.totals[k] && shown.totals[k].value === null).map((k) => METRICS[k].label),
          accounts: shown.accounts.map((a) => ({ id: a.id, name: name(a.id), days_with_numbers: `${a.known} of ${a.of}`, newest_day: a.newest, last_read: wib(a.readAt), posts: a.posts })),
          best_posts: top.rows.map((r) => ({ id: r.id, title: r.title, account: `${nameOf(r.platform)} ${r.handle}`, format: formatName(r.platform, r.format), live: dayOf(r.liveAt), views: r.values.views ?? null, interactions: r.values.interactions ?? null, compared_with_usual: r.usual ? `${decimal(r.usual.times, 1)}× the usual post of this account and format after ${r.usual.age} days (n=${r.usual.n})` : null })),
          what_works: {
            posts: best.posts,
            period: best.period,
            about: `Each post ${since}, divided by the usual post of its own account. Fewer than 5 posts in a group say nothing.`,
            sets: best.sets.map((set) => ({ by: set.title, best: set.groups.find((g) => g.key === set.best)?.label ?? 'no clear winner', groups: set.groups.map((g) => ({ name: g.label, posts: g.n, times_the_usual_post: g.times === null ? 'too few posts' : Math.round(g.times * 100) / 100 })) })),
          },
          lives: { count: live.rows.length, most_viewers_at_once: live.totals.live_peak ?? null, platform_orders_not_confirmed: live.totals.est_orders ?? null },
          warnings: [...shown.notes, ...shown.money.notes].map((n) => fill(n.text, n.vars)),
          money_from_executive: wib(shown.money.at) ?? 'not connected yet',
        }
      },
    },
    {
      name: 'analytics_content',
      title: 'Results of posts',
      description: `Posts that went live in a period with everything they collected until today, sorted by one of the numbers of posts. Visits, orders and money belong to campaigns, so ask analytics_question or campaigns_list for those. Use sort "usual" to find posts that do better than the usual post of the same account and format at the same age. ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({ ...filters, sort: s.text(30, `One of ${[...POST_KEYS, ...POST_RATES].join(', ')}; "usual"; or "live" for the newest first. views when left out.`), order: s.pick(['down', 'up']), search: s.text(100, 'Words in the title or caption.'), limit: s.int(1, 100, 'How many posts. 20 when left out.') }),
      readOnly: true,
      run: (ctx, { search, ...args }) => {
        const { rows, total } = content(ctx, { ...args, q: search, limit: args.limit ?? 20 })
        const { sort } = args
        return {
          total,
          ...(sort && isMetric(sort) && rows.length && rows.every((r) => r.values[sort] == null) ? { not_sorted: `None of these posts has the number ${sort}, so the newest come first.` } : {}),
          posts: rows.map((r) => ({
            id: r.id,
            title: r.title,
            caption: r.excerpt,
            account: `${nameOf(r.platform)} ${r.handle}`,
            format: formatName(r.platform, r.format),
            live: wib(r.liveAt),
            url: r.liveUrl,
            campaign: r.campaign?.code ?? null,
            values: Object.fromEntries(Object.entries(r.values).filter(([k]) => !isProfitKey(k)).map(([k, v]) => [k, { value: v, text: say(k, v), ...(r.typed[k] ? { typed_by: nameOfStamp(r.typed[k]) } : {}) }])),
            usual: r.usual ? { times: Math.round(r.usual.times * 100) / 100, after_days: r.usual.age, compared_with_posts: r.usual.n } : null,
            numbers_read: wib(r.readAt),
          })),
          note: 'Values are totals since the post went live. Older posts had more time. A value with typed_by was typed by somebody; the network did not report it.',
        }
      },
    },
    {
      name: 'analytics_question',
      title: 'Ask for exact numbers',
      description: `Answers one precise question: up to 8 numbers, grouped by day, week, month, account, platform, format, campaign, post, weekday or hour, for a period with filters. Every value comes with its unit, days covered and what is missing. ${RULES} Profit numbers need the profit permission.`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({ measures: s.list(s.text(60), 8, `Metric keys, or the name of an own number. Keys: ${METRIC_KEYS.join(', ')}.`), by: s.pick(GROUP_BY, 'How to group. none gives one total.'), ...filters, order: s.pick(['down', 'up'], 'Sort by the first number.'), limit: s.int(1, 400) }, ['measures']),
      readOnly: true,
      run: (ctx, args) => {
        const answer = ask(ctx, args)
        const unit = new Map(answer.measures.map((m) => [m.key, m.unit]))
        const tell = (key: string, c: AnswerCell) => ({ ...c, text: say(key, c.value, unit.get(key)) })
        return {
          ...answer,
          rows: answer.rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, c]) => [k, tell(k, c)])) })),
          warnings: answer.warnings.map((n) => fill(n.text, n.vars)),
        }
      },
    },
    {
      name: 'analytics_definitions',
      title: 'What the numbers mean',
      description: 'The meaning, unit and adding rule of every number, the own formulas of the brand, and how the numbers of each account arrive. The unit ms is milliseconds; only inside an own formula a time counts in minutes. Read this before explaining a number to somebody.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({}),
      readOnly: true,
      run: (ctx) => ({ ...definitions(ctx), sources: sources(ctx).map((x) => ({ account_id: x.accountId, account: `${nameOf(x.platform)} ${x.handle}`, arrives_through: x.via === 'network' ? 'the network itself' : x.via === 'buffer' ? 'Buffer, posts only' : 'nothing yet: connect the account or import a file', last_visit: x.state, note: x.note.replace('{platform}', x.vars.platform) })) }),
    },
    {
      name: 'metrics_formula',
      title: 'Try or save an own formula',
      description: 'Works out a formula of your own over the real numbers of a period, for example (shares + saves) / views * 1000, and keeps it for the whole team with save: true. Use it when no number in analytics_definitions answers the question. Every name is added up for the period first and the formula runs once, so a rate is never an average of rates. Inside a formula a time counts in minutes: est_sales / live_minutes * 60 is what the lives sell in an hour. When a part is unknown, so is the result. Try it without save, show the person the result, used (the numbers as the formula counted them) and careful, and save it only when they want to keep it. It then stands on the Analytics page, and analytics_question answers with its name for other periods, accounts and groups. To change a saved one, send its key as id and its version, both from analytics_definitions. Profit numbers need the profit permission.',
      scope: 'metrics.write',
      need: 'create',
      brand: 'one',
      input: s.object(
        {
          formula: s.text(300, 'Metric keys, amounts, + - * / and brackets. 0.5 and 0,5 are a half, 1.000 is a thousand.'),
          from: filters.from,
          to: filters.to,
          unit: s.pick(['number', 'percent', 'idr', 'ms', 'times'], 'How the result is shown: percent shows 0.12 as 12%, idr is rupiah, times shows 2,4×, ms is a length of time: the formula gives minutes then, and value is in milliseconds, like every time outside a formula. number when left out.'),
          save: s.bool('true keeps it for the team. Left out, nothing is saved.'),
          name: s.text(60, 'What people read on the page. A new formula needs one.'),
          good: s.pick(['up', 'down'], 'Which way is good, when that is clear.'),
          note: s.text(300, 'What it says and when to use it, for the team.'),
          id: s.text(40, 'Only to change a saved formula: its key from analytics_definitions.'),
          version: s.int(1, 1e9, 'Needed with id.'),
        },
        ['formula'],
      ),
      readOnly: false,
      destructive: true,
      run: (ctx, { from, to, save, id, version, ...fields }) => {
        const unit = fields.unit ?? listCustom(ctx).find((m) => m.id === id)?.unit ?? 'number'
        const { period, parts, silent, notes, ...result } = testFormula(ctx, { formula: fields.formula, unit, from, to })
        const kept = !save ? null : id ? changeCustom(ctx, id, { version, ...fields }) : addCustom(ctx, { name: '', ...fields })
        const { value, text, before, change, change_compares } = sayCell('', result, unit)
        return {
          formula: fields.formula,
          period,
          value,
          text,
          before,
          change,
          ...(change_compares ? { change_compares } : {}),
          used: parts.map((p) => ({ key: p.key, label: METRICS[p.key].label, value: counted(p.key, p.value), text: say(p.key, p.value) })),
          accounts_without_a_number: silent.map((one) => ({ account: one.account, lacks: one.lacks.map((key) => METRICS[key].label) })),
          careful: notes,
          saved: kept && { id: kept.id, name: kept.name, version: kept.version },
        }
      },
    },
    {
      name: 'metrics_add',
      title: 'Add numbers by hand',
      description: 'Saves numbers that a person gives you, for example from a screenshot of TikTok Studio. Say exactly one of account_id, post_id or campaign_id. With campaign_id go the results of ads for one day: impressions, clicks, est_orders and est_sales as the ads manager shows them, and ads_on. Add up all ads of the campaign there on that day, because a second time replaces the first and is not added to it. They stay estimates and never become orders; ad spend is not saved here, it comes from Executive. The results of a live go through live_results_add. Only save numbers that the person gave or showed you in this chat, never an estimate of your own. Leave out what is not shown; do not write 0 for it. This only fills gaps: a number that the network reported, or that a person typed, stays, and the answer lists those under not_saved. Everything that you save is shown as typed by you, and people can take it back under Analytics, Where the numbers come from.',
      scope: 'metrics.write',
      need: 'create',
      brand: 'one',
      input: s.object(
        {
          account_id: s.text(40, 'For numbers of a whole account on one day.'),
          post_id: s.text(40, 'For everything a post collected until that day.'),
          campaign_id: s.text(40, 'Id or code of a campaign, for example ZERO-0002. For what its ads brought on one day.'),
          ads_on: s.pick(AD_NETWORKS, 'Where the ads of campaign_id ran. meta is Facebook and Instagram together. Ask the person when it is not clear.'),
          day: s.text(10, 'The day the numbers belong to, YYYY-MM-DD. Today when left out.'),
          reach_days: s.int(1, 28, 'For reach of an account: 7 or 28 when the network shows the people of 7 or 28 days together.'),
          numbers: s.list(s.object({ metric: s.text(30, 'A metric key, for example views.'), value: s.number(-1e12, 1e12, 'Times in milliseconds, shares as a fraction (0.45 is 45%), money in whole rupiah.') }, ['metric', 'value']), 30),
        },
        ['numbers'],
      ),
      readOnly: false,
      run: (ctx, args) => {
        const done = addNumbers(ctx, { accountId: args.account_id, postId: args.post_id, campaignId: args.campaign_id, network: args.ads_on, day: args.day, reachDays: args.reach_days, values: numbersOf(Object.fromEntries(args.numbers.map((n: { metric: string; value: number }) => [n.metric, n.value]))) })
        return { saved: done.saved, replaced: done.replaced, about: done.about, ...(done.kept.length ? { not_saved: done.kept, why: `${done.platform} or a person already gave these numbers, so they stay.` } : {}) }
      },
    },
  )
}
