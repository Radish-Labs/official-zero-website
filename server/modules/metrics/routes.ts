import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'
import { Problem } from '../../core/errors.ts'
import { accept } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import { AD_NETWORKS } from '../../../shared/ads.ts'
import { COMPARE, POSTS_SHOWN, type Compare } from '../../../shared/analytics.ts'
import type { ImportSettings } from '../../../shared/imports.ts'
import type { Lang } from '../../../shared/time.ts'
import * as service from './service.ts'
import { addCustom, changeCustom, listCustom, testFormula } from './custom.ts'
import { content, lives, postReport, works } from './content.ts'
import { GROUP_BY, ask, definitions, type GroupBy } from './question.ts'
import { EXPORTS, exportCsv, type ExportWhat } from './export.ts'
import { listImports, previewImport, saveImport, template, undoImport } from './import.ts'
import { LARGEST } from './table.ts'
import { addNumbers } from './manual.ts'
import { readNow, sources } from './collect/run.ts'
import type { Ask } from './scope.ts'

const list = (value: string | null) => (value ? value.split(',').filter(Boolean).slice(0, 40) : undefined)
export function askOf(query: URLSearchParams): Ask {
  const compare = query.get('compare') as Compare
  return {
    from: query.get('from') ?? undefined,
    to: query.get('to') ?? undefined,
    compare: COMPARE.includes(compare) ? compare : 'before',
    accounts: list(query.get('accounts')),
    formats: list(query.get('formats')),
    campaign: query.get('campaign') ?? undefined,
  }
}
const langOf = (query: URLSearchParams): Lang => (query.get('lang') === 'id' ? 'id' : 'en')
const file = (name: string, csv: string) =>
  new Reply(csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
const askFields = { from: s.text(10), to: s.text(10), compare: s.pick(COMPARE), accounts: s.list(s.text(40), 40), formats: s.list(s.text(20), 10), campaign: s.text(40) }
const fields = { name: s.text(200), formula: s.text(300), unit: s.pick(['number', 'percent', 'idr', 'ms', 'times']), good: s.pick(['', 'up', 'down']), note: s.text(300) }
/** The browser sends the file itself, so what to do with it travels in the address. */
function wish(query: URLSearchParams): Partial<ImportSettings> {
  try {
    const value = JSON.parse(query.get('settings') || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('settings')
    return accept(
      s.object({ accountId: s.text(40), kind: s.pick(['days', 'posts', 'ads']), network: s.pick(['', ...AD_NETWORKS]), campaignId: s.text(40), sheet: s.text(100), header: s.int(0, 20_000), order: s.pick(['dmy', 'mdy', 'ymd']), zone: s.pick(['Asia/Jakarta', 'UTC', 'America/Los_Angeles']), decimal: s.pick(['.', ',', '']), asOf: s.text(10) }, []),
      Object.fromEntries(Object.entries(value).filter(([k]) => !['roles', 'units', 'chosen'].includes(k))),
    ) && (value as Partial<ImportSettings>)
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem(400, 'The browser sent something that cannot be read. Reload the page.', {}, 'invalid')
  }
}

export function metricRoutes(app: App) {
  const r = app.router
  const a = '/api/b/:brand/analytics'
  r.get(a, 'view', ({ ctx, query }) => service.report(ctx, askOf(query)))
  r.get(`${a}/series`, 'view', ({ ctx, query }) => service.series(ctx, askOf(query), query.get('metric') ?? 'views'))
  r.get(`${a}/content`, 'view', ({ ctx, query }) =>
    content(ctx, { ...askOf(query), sort: query.get('sort') ?? 'views', order: query.get('order') === 'up' ? 'up' : 'down', q: query.get('q') ?? undefined, limit: Math.min(Number(query.get('limit')) || 100, POSTS_SHOWN) }),
  )
  // Several numbers side by side, for example by campaign.
  r.get(`${a}/table`, 'view', ({ ctx, query }) => {
    const by = query.get('by') as GroupBy
    return ask(ctx, { ...askOf(query), measures: list(query.get('measures')) ?? ['views'], by: GROUP_BY.includes(by) ? by : 'account' })
  })
  r.get(`${a}/works`, 'view', ({ ctx, query }) => works(ctx, { ...askOf(query), metric: query.get('metric') ?? undefined }))
  r.get(`${a}/lives`, 'view', ({ ctx, query }) => lives(ctx, askOf(query)))
  r.get(`${a}/post/:id`, 'view', ({ ctx, params }) => postReport(ctx, params.id))
  r.get(`${a}/definitions`, 'view', ({ ctx }) => definitions(ctx))
  r.get(`${a}/sources`, 'view', ({ ctx }) => sources(ctx))
  r.post(`${a}/read`, 'create', async ({ ctx, body }) => readNow(ctx, accept(s.object({ accountId: s.text(40) }), await body()).accountId))
  r.put(`${a}/strip`, 'view', async ({ ctx, body }) => service.saveStrip(ctx, accept(s.object({ keys: s.list(s.text(40), 40) }, ['keys']), await body()).keys))
  r.get(`${a}/export`, 'view', ({ ctx, query }) => {
    const what = query.get('what') as ExportWhat
    const { name, csv } = exportCsv(ctx, askOf(query), EXPORTS.includes(what) ? what : 'overview', langOf(query))
    return file(name, csv)
  })
  r.get(`${a}/template`, 'view', ({ ctx, query }) => {
    const { name, csv } = template(ctx, { accountId: query.get('account') ?? '', kind: query.get('kind') === 'posts' ? 'posts' : 'days', lang: langOf(query) })
    return file(name, csv)
  })
  r.get(`${a}/imports`, 'view', ({ ctx }) => listImports(ctx))
  r.post(`${a}/imports/look`, 'create', async ({ ctx, query, bytes }) => previewImport(ctx, await bytes(LARGEST), query.get('name') ?? '', wish(query)))
  r.post(`${a}/imports`, 'create', async ({ ctx, query, bytes }) => saveImport(ctx, await bytes(LARGEST), query.get('name') ?? '', wish(query) as ImportSettings))
  r.delete(`${a}/imports/:id`, 'create', ({ ctx, params }) => undoImport(ctx, Number(params.id)))
  r.post(`${a}/numbers`, 'create', async ({ ctx, body }) => {
    const input = await body()
    const { values, ...rest } = input ?? {}
    const clean = accept(s.object({ accountId: s.text(40), postId: s.text(40), campaignId: s.text(40), network: s.pick(AD_NETWORKS), day: s.text(10), reachDays: s.int(1, 28) }), rest)
    return addNumbers(ctx, { ...clean, values: numbersOf(values) })
  })

  const m = '/api/b/:brand/metrics'
  r.get(m, 'view', ({ ctx }) => listCustom(ctx))
  r.post(m, 'create', async ({ ctx, body }) => addCustom(ctx, accept(s.object(fields, ['name', 'formula']), await body())))
  r.post(`${m}/test`, 'view', async ({ ctx, body }) => testFormula(ctx, accept(s.object({ formula: s.text(300), ...askFields }, ['formula']), await body())))
  r.patch(`${m}/:id`, 'create', async ({ ctx, params, body }) => changeCustom(ctx, params.id, accept(s.object({ ...fields, version: s.int(1, 1e9), archived: s.bool() }, ['version']), await body())))
}

/** Free names on the left, numbers on the right. Which names are allowed is decided where they are saved. */
export function numbersOf(values: unknown): Record<string, number> {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Problem(400, 'There is no number to save.', {}, 'invalid')
  const entries = Object.entries(values)
  if (entries.length > 40 || entries.some(([, v]) => typeof v !== 'number')) throw new Problem(400, 'This is not a number.', {}, 'invalid')
  return Object.fromEntries(entries) as Record<string, number>
}
