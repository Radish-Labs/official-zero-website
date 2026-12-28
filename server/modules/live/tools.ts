import type { App } from '../../core/app.ts'
import { fits, type Tool } from '../../core/tools.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { at, clockOf, dayOf } from '../../../shared/time.ts'
import { s } from '../../../shared/schema.ts'
import { LIVE_RULES, nextStep, PHASE_LABEL, phaseOf, RESULT_KEYS, type LiveCard, type LiveFull, type LiveResult } from '../../../shared/live.ts'
import { isTyped, METRICS } from '../../../shared/metrics.ts'
import { cut, fill } from '../../../shared/text.ts'
import * as lives from './service.ts'
import { resultValues } from './routes.ts'

/**
 * Lives for Claude and ChatGPT: they can plan, prepare, take back a plan and write down results. There is no tool that makes, starts or ends a live
 * at a platform, connects an account, ticks a personal check or reads a stream key, and the service functions refuse them as well.
 */
const moment = (ms: number | null) => (ms === null ? null : `${dayOf(ms)}T${clockOf(ms)}`)
const readMoment = (text: string) => {
  const [day, clock] = text.split('T')
  const ms = at(day, clock)
  check(moment(ms) === text, 'This date does not exist.')
  return ms
}

function card(live: LiveCard, now: number) {
  return {
    id: live.id,
    title: live.title,
    platform: live.platformName,
    account: live.handle,
    accountId: live.accountId,
    startsAt: moment(live.startsAt),
    minutes: live.minutes,
    status: PHASE_LABEL[phaseOf(live, now)],
    host: live.host,
    campaign: live.campaign ? `${live.campaign.code} ${live.campaign.name}` : null,
    privacy: live.privacy,
    checksDone: `${live.ready.done} of ${live.ready.all}`,
    version: live.version,
  }
}
function full(app: App, live: LiveFull) {
  const now = app.now()
  const step = nextStep(live, now)
  return {
    ...card(live, now),
    description: live.description,
    link: live.link,
    rundown: live.rundown.map((item) => ({ minute: item.at, what: item.what, product: item.sku || undefined })),
    checklist: [
      ...live.auto.map((c) => ({ text: fill(c.label, c.vars), done: c.ok, checkedBy: 'the dashboard', note: fill(c.note, c.vars) || undefined })),
      ...live.checks.map((c) => ({ text: c.text, done: !!c.done, checkedBy: 'a person' })),
    ],
    problem: live.problem ? fill(live.problem.text, live.problem.vars) : null,
    nextStep: fill(step.text, step.vars),
    howItRuns: LIVE_RULES[live.platform].mode === 'api' ? 'A person starts and ends it in the dashboard, with a picture from OBS. The stream key is only shown to approvers there.' : `A person goes live in the ${live.platformName} app. The dashboard cannot start, end or measure it.`,
    startedAt: moment(live.startedAt),
    endedAt: moment(live.endedAt),
    startedAccordingTo: live.clock === 'person' ? 'a person' : live.clock === 'platform' ? live.platformName : null,
    watchUrl: live.watchUrl || null,
    // Somebody changed it at the platform itself. Until a person decides in the dashboard which side counts, both are true.
    changedAtPlatform: live.differs && { ...live.differs, ...(live.differs.startsAt === undefined ? {} : { startsAt: moment(live.differs.startsAt) }) },
    results: Object.entries(live.results).map(([key, r]) => {
      const def = METRICS[key as keyof typeof METRICS]
      const plain = (value: number) => (key === 'live_minutes' ? Math.round(value / 60_000) : value)
      const source = (r: LiveResult) => (r.how === 'clock' ? 'the clock that a person started and stopped here' : r.how === 'seen' ? `the highest number seen while asking ${live.platformName} during the live; the real peak can be higher` : isTyped(r.source) ? `typed in by ${r.by ? nameOfStamp(r.by) : 'a person'}` : r.source)
      return { result: key, label: def.label, value: plain(r.value), unit: key === 'live_minutes' ? 'minutes' : def.unit, source: source(r), ...(r.said ? { reported_before: { value: plain(r.said.value), source: source(r.said) } } : {}), meaning: def.about }
    }),
    notes: live.notes,
  }
}

/** Everything about a live. A long plan does not fit into one answer, so its two lists can also be read alone. */
const LISTS = ['rundown', 'checklist'] as const
function shown(app: App, live: LiveFull, only?: (typeof LISTS)[number]) {
  const all = full(app, live)
  if (only) return { id: live.id, title: live.title, version: live.version, [only]: all[only] }
  return fits(all) ? all : { ...all, there_is_more: 'This plan is long. Read its lists with live_get and only: "rundown" or only: "checklist" before you change them.' }
}
/** An app that saw only a part of a long list would delete the rest of it without a word. So it has to say how many points should go. */
function keepsPoints(app: App, live: LiveFull, { rundown, checks }: { rundown?: { minute: number; what: string }[]; checks?: string[] }, gone: number) {
  if (fits(full(app, live))) return
  const lost = [
    ...(rundown ? live.rundown.filter((old) => !rundown.some((one) => one.minute === old.at || one.what === old.what)).map((old) => `${old.at}′ ${cut(old.what, 40)}`) : []),
    ...(checks ? live.checks.filter((old) => !checks.includes(old.text)).map((old) => cut(old.text, 40)) : []),
  ]
  if (lost.length && lost.length !== gone) fail(409, 'This plan is long, and your list leaves out {n} of its points: {points}. Nothing was saved. Read all of them with live_get and only. When they should go, repeat this with remove_points: {n}.', { n: lost.length, points: lost.slice(0, 10).join('; ') + (lost.length > 10 ? '; …' : '') }, 'lost')
}

const when = s.moment('Start in Jakarta time, YYYY-MM-DDTHH:MM')
const words = {
  title: s.text(100, 'The public title. At most 100 characters, without < and >'),
  description: s.text(5000, 'The public text below the live. At most 5,000 characters, 200 on Shopee'),
  startsAt: when,
  minutes: s.int(5, 720, 'Planned length in minutes'),
  host: s.text(80, 'Who presents'),
  campaignId: s.orNull(s.text(40, 'The id or the code of a campaign, for example ZERO-0012')),
  rundown: s.list(s.object({ minute: s.int(0, 719, 'Minutes after the start'), what: s.text(200, 'What happens'), product: s.text(40, 'Product code, when one is shown') }, ['minute', 'what']), 60, 'The whole rundown in order. It replaces the old one'),
  checks: s.list(s.text(120), 30, 'The whole personal checklist, one short point each. Points with the same words keep their tick'),
}
const input = ({ startsAt, rundown, ...rest }: any) => ({
  ...rest,
  ...(startsAt === undefined ? {} : { startsAt: readMoment(startsAt) }),
  ...(rundown === undefined ? {} : { rundown: rundown.map((item: any) => ({ at: item.minute, what: item.what, sku: item.product ?? '' })) }),
})

export function liveTools(app: App) {
  const tools: Tool[] = [
    {
      name: 'live_list',
      title: 'List live streams',
      description: 'Upcoming and recent live streams of a brand with account, time, status and how much of the checklist is done. Use live_get for the rundown, the checklist and the results of one live.',
      scope: 'read', need: 'view', brand: 'one', readOnly: true,
      input: s.object({}),
      run(ctx) {
        const { upcoming, past } = lives.listLives(ctx)
        const options = lives.planOptions(ctx)
        return {
          upcoming: upcoming.map((live) => card(live, ctx.now)),
          past: past.map((live) => card(live, ctx.now)),
          accounts: options.accounts.map((a) => ({ accountId: a.id, platform: LIVE_RULES[a.platform].name, handle: a.handle, howItRuns: a.mode === 'api' ? (a.connected ? 'From the dashboard, with OBS' : 'From the dashboard, but not connected yet') : 'By a person in the app of the platform' })),
          accountsWithoutLive: options.without,
        }
      },
    },
    {
      name: 'live_get',
      title: 'Read one live stream',
      description: 'Everything about one live stream: words, rundown, checklist, what to do next, and the results with their source. A result that is missing was not reported; do not treat it as zero. It never contains the stream key.',
      scope: 'read', need: 'view', brand: 'one', readOnly: true,
      input: s.object({ id: s.id('The id from live_list'), only: s.pick(LISTS, 'One list alone and whole, when there_is_more says that the plan is long') }, ['id']),
      run: (ctx, args) => shown(app, lives.getLive(ctx, args.id), args.only),
    },
    {
      name: 'live_plan',
      title: 'Plan a live stream',
      description: 'Adds a live stream to the plan. It stays a plan: a person makes it at the platform, goes live and ends it. Take the accountId from live_list.',
      scope: 'live.write', need: 'create', brand: 'one', readOnly: false,
      input: s.object({ accountId: s.text(40, 'From live_list'), ...words }, ['accountId', 'title', 'startsAt', 'minutes']),
      run: (ctx, args) => shown(app, lives.planLive(ctx, input(args))),
    },
    {
      name: 'live_change',
      title: 'Change a planned live stream',
      description: 'Changes the plan, the words, the rundown or the points of the checklist. Send only what changes, with the version that you read. Once a live exists at YouTube or Facebook, only a person can change its title, description or time. This tool cannot tick points, start or end a live. To take one off the plan use live_cancel.',
      scope: 'live.write', need: 'create', brand: 'one', readOnly: false, destructive: true,
      input: s.object({ id: s.id('The id from live_list'), version: s.int(1, 1e9, 'The version from live_get'), ...words, remove_points: s.int(1, 90, 'Only when an answer asks for it: how many points of a long plan should go') }, ['id', 'version']),
      run: async (ctx, { id, remove_points: gone = 0, ...args }) => {
        const live = lives.getLive(ctx, id)
        // With another version, the change is refused anyway and says so.
        if (live.version === args.version) keepsPoints(app, live, args, gone)
        return shown(app, await lives.changeLive(ctx, id, input(args)))
      },
    },
    {
      name: 'live_cancel',
      title: 'Cancel a planned live stream',
      description: 'Takes a live stream off the plan, when the person asks for it or when you planned it by mistake. It stays in the list as cancelled and cannot come back, so use live_change for another time or other words. Once a live exists at YouTube or Facebook, or its time has come, only a person can cancel it, in the dashboard.',
      scope: 'live.write', need: 'create', brand: 'one', readOnly: false, destructive: true,
      input: s.object({ id: s.id('The id from live_list'), version: s.int(1, 1e9, 'The version from live_get') }, ['id', 'version']),
      run: async (ctx, { id, version }) => shown(app, await lives.cancelLive(ctx, id, { version })),
    },
    {
      name: 'live_results_add',
      title: 'Write down results of a live stream',
      description: 'Saves results that a person gave you or that you read in a report. Never guess: leave out what you do not know, and use 0 only when it was really counted as zero. live_minutes is in minutes, est_sales in rupiah. Orders and sales are what the platform claims, not confirmed money. When a live was only planned, a person says in the dashboard first that it took place. A result that the platform reported or that a person typed stays, and the answer lists those under not_saved. What you save is shown as typed by you.',
      scope: 'live.write', need: 'create', brand: 'one', readOnly: false,
      input: s.object({ id: s.id('The id from live_list'), values: resultValues, notes: s.text(4000, 'What worked and what did not. It replaces the old notes') }, ['id']),
      run(ctx, { id, values, notes }) {
        const own = values && { ...values, ...(typeof values.live_minutes === 'number' ? { live_minutes: values.live_minutes * 60_000 } : {}) }
        const live = lives.saveResults(ctx, id, { values: own, notes })
        const kept = RESULT_KEYS.filter((key) => own?.[key] !== undefined && (live.results[key]?.value ?? null) !== own[key])
        return { ...shown(app, live), ...(kept.length ? { not_saved: kept } : {}) }
      },
    },
  ]
  app.tools.add(...tools)
}
