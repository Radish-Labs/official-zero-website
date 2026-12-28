import { readFileSync } from 'node:fs'
import type { App } from '../../core/app.ts'
import { audit, guard, type Ctx } from '../../core/ctx.ts'
import { requirePerson } from '../../core/actor.ts'
import { Problem, check } from '../../core/errors.ts'
import type { Row } from '../../core/db.ts'
import { seal } from '../../core/seal.ts'
import type { BrandId } from '../../../shared/brands.ts'
import { LIVE_RULES, type LiveFull, type LivePlatform, type LivePrivacy } from '../../../shared/live.ts'
import { clockOf, DAY, dayOf, HOUR, MINUTE } from '../../../shared/time.ts'
import { assetFile } from '../media/service.ts'
import { ADAPTERS, type Made, type Plan, type Reading, type What } from './adapters/index.ts'
import { connectionOf, linkFor, markConnection } from './connections.ts'
import { Refused, Unclear } from './net.ts'
import { SOURCE, storeResults } from './results.ts'
import { coverFits, currentLive, externalOf, getLive, ingestOf, liveEvent, liveRow, saveResults, STALE, writeLive, type ResultInput } from './service.ts'
import { differences, settle, type External } from './state.ts'
import { troubleText } from './words.ts'

/**
 * Everything that talks to YouTube and Facebook about one live. The rules:
 *  - Making, starting and ending a public live is up to a signed-in approver. No agent, no job and no setting can do it.
 *  - What we ask for is written down before we ask, and what the platform confirmed right after. An interruption loses nothing.
 *  - A lost answer is never read as yes or as no. We look at the platform first and only then decide.
 *  - The key goes into a sealed column, and from there only to a person who asks for it.
 */
const JOB = 'live.watch'
const jobKey = (id: string) => 'live:' + id
const SOON = 60 * MINUTE
/** Long before a live, a look every two hours is enough to notice what somebody changed at the platform. */
const SELDOM = 2 * HOUR
/** New lives can take a moment to appear in the platform's list, so until then its “no” does not count. */
const LISTED = 4 * MINUTE
const nameOf = (live: Row) => LIVE_RULES[live.platform as LivePlatform].name

function planOf(ctx: Pick<Ctx, 'app' | 'db' | 'brand'>, live: Row, withCover: boolean): Plan {
  const asset = withCover && live.cover_asset_id ? ctx.db.get('SELECT * FROM assets WHERE id=? AND brand_id=?', live.cover_asset_id, ctx.brand) : null
  let cover: Plan['cover'] = null
  if (asset && coverFits(asset)) {
    try {
      cover = { type: asset.mime, body: readFileSync(assetFile(ctx.app, asset as any)) }
    } catch {
      // Without the file the live simply has no cover, and the checklist says so.
    }
  }
  return { id: live.id, title: live.title, description: live.description, startsAt: live.starts_at, privacy: live.privacy, cover }
}

/** The connection of an account, or a sentence that says what is missing. */
function linkOf(ctx: Pick<Ctx, 'app' | 'db' | 'brand'>, live: Row) {
  const row = connectionOf(ctx.db, ctx.brand, live.account_id)
  if (!row) throw new Problem(409, 'Connect {platform} first. A brand manager can do this on the live page.', { platform: nameOf(live) }, 'not-connected')
  return { row, link: linkFor(ctx.app, row) }
}
const adapterOf = (live: Row) => ADAPTERS[live.platform as LivePlatform]
const apiOnly = (live: Row) => check(adapterOf(live).rule.mode === 'api', '{platform} lives start and end in the app of {platform}. This dashboard cannot do it.', 409, { platform: nameOf(live) }, 'by-hand')

/** The platform's word for our code. A dead sign-in also marks the connection. */
function codeOf(app: App, live: Row, error: Refused): string {
  const connection = connectionOf(app.db, live.brand_id, live.account_id)
  if (error.code === 'auth') {
    if (connection) markConnection(app, connection.id, 'key')
    return 'connection'
  }
  if (['rights', 'live-off', 'blocked', 'young', 'followers'].includes(error.code) && connection) markConnection(app, connection.id, error.code)
  return error.code
}
function said(app: App, live: Row, error: unknown): Problem {
  if (error instanceof Refused) {
    const code = codeOf(app, live, error)
    app.log('info', `live ${live.id}: ${live.platform} refused (${error.reason || error.code})`)
    return new Problem(409, troubleText(code).text, { platform: nameOf(live) }, code)
  }
  throw error
}

function claim(ctx: Ctx, live: Row, asked: 'create' | 'start' | 'end', kind: string, action: string) {
  ctx.db.tx(() => {
    const now = liveRow(ctx, live.id)
    const ex = externalOf(now)
    check(now.version === live.version && now.state === live.state, STALE, 409, {}, 'stale')
    // A second “make” only comes after we know what became of the first one, see `resume`.
    check(ex.asked !== asked || (asked !== 'create' && ctx.now - (ex.askedAt ?? 0) > MINUTE), 'Somebody else is doing this right now.', 409, {}, 'busy-here')
    writeLive(ctx, now, { external: JSON.stringify({ ...ex, asked, askedAt: ctx.now }), trouble: '' }, true)
    liveEvent(ctx, live.id, kind)
    audit(ctx, action, { type: 'stream', id: live.id, name: live.title }, '', { platform: live.platform, account: live.handle, privacy: live.privacy })
    ctx.app.jobs.add(JOB, jobKey(live.id), ctx.now + 10_000)
  })
}
/** Writes after an answer. The row is read again, because time has passed. */
function put(ctx: Ctx, id: string, change: (live: Row, ex: External) => { columns?: Parameters<typeof writeLive>[2]; external?: External; event?: [kind: string, note?: string] }) {
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    const { columns = {}, external, event } = change(live, externalOf(live))
    writeLive(ctx, live, { ...columns, ...(external ? { external: JSON.stringify(external) } : {}) }, false)
    if (event) liveEvent(ctx, id, event[0], event[1] ?? '')
  })
}

/* ---- Making ---- */

export async function makeLive(ctx: Ctx, id: string, input: { version: number }): Promise<LiveFull> {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  const live = currentLive(ctx, id, input.version)
  apiOnly(live)
  const { rule } = adapterOf(live)
  check(['planned', 'failed'].includes(live.state), 'This live exists at {platform} already.', 409, { platform: rule.name })
  check(live.starts_at > ctx.now - 10 * MINUTE, 'This time has passed. Choose a new one first.', 409, {}, 'time')
  if (rule.opensHours !== null) check(live.starts_at - ctx.now <= rule.opensHours * HOUR, '{platform} makes a live at most {hours} hours before it starts.', 409, { platform: rule.name, hours: rule.opensHours }, 'early')
  linkOf(ctx, live)
  claim(ctx, live, 'create', 'make-asked', 'live.make')
  await build(ctx, id)
  return getLive(ctx, id)
}

/** The steps at the platform. It can be called again at any time and continues where the platform's last confirmation was. */
async function build(ctx: Ctx, id: string): Promise<void> {
  const live = liveRow(ctx, id)
  const adapter = adapterOf(live)
  const { link } = linkOf(ctx, live)
  const plan = planOf(ctx, live, true)
  const ex = externalOf(live)
  // A live that failed before is made anew. What is left of the old one is cleared away, as far as it is still there.
  if (live.state === 'failed' && ex.made?.externalId) {
    if (['expired', 'never-live'].includes(live.trouble) || !live.trouble) await adapter.remove(link, ex.made).catch(() => {})
    put(ctx, id, (_, now) => ({ columns: { external_id: null, ingest: null, watch_url: '' }, external: { asked: now.asked, askedAt: now.askedAt } }))
  }
  let made: Made = { ...externalOf(liveRow(ctx, id)).made, ...(live.state !== 'failed' && live.ingest ? ingestOf(ctx, live) : {}) }
  const save = (next: Made) => {
    made = next
    const { server, key, ...open } = next
    put(ctx, id, (row, now) => ({
      columns: {
        external_id: next.externalId ?? null,
        watch_url: next.watchUrl ?? row.watch_url,
        ...(key ? { ingest: seal(ctx.app.config.key, JSON.stringify({ server, key }), 'stream:' + id) } : {}),
      },
      external: { ...now, made: open },
    }))
  }
  try {
    // A live that we sent and never heard of again may exist. It is looked up before another one is made.
    if (made.shown && !made.externalId) {
      const found = await adapter.find(link, made)
      if (typeof found === 'object') save(found)
      // Somebody may have changed the plan since it was sent.
      const off = differences(live, made.shown)
      if (made.externalId && Object.keys(off).length) save(await adapter.change(link, plan, made, { title: 'title' in off, description: 'description' in off, time: 'startsAt' in off, privacy: 'privacy' in off, cover: false }))
    }
    await adapter.make(link, plan, made, save)
    put(ctx, id, (row, now) => ({
      columns: { state: row.state === 'planned' || row.state === 'failed' ? 'created' : row.state, trouble: '' },
      external: { ...now, asked: '', signal: false },
      event: ['created'],
    }))
    watch(ctx, liveRow(ctx, id))
  } catch (error) {
    if (error instanceof Unclear) {
      ctx.app.log('info', `live ${id}: ${error.message}`)
      const known = !!made.externalId
      put(ctx, id, (row, now) => ({
        // Facebook has no list of hidden previews, so there is nothing to look up and nothing that could go public by itself.
        columns: { trouble: known || live.platform === 'youtube' ? 'unsure-create' : 'maybe-hidden' },
        external: { ...now, asked: known || live.platform === 'youtube' ? 'create' : '' },
        event: ['unsure', 'create'],
      }))
      ctx.app.jobs.add(JOB, jobKey(id), ctx.app.now() + MINUTE)
      return
    }
    if (error instanceof Refused) {
      const problem = said(ctx.app, live, error)
      // A clear no: what was sent does not exist, so nobody has to look for it later.
      put(ctx, id, (_, now) => ({ columns: { trouble: '' }, external: { ...now, asked: '', made: made.externalId ? now.made : { ...now.made, shown: undefined } }, event: ['refused', problem.message] }))
      throw problem
    }
    throw error
  }
}

/** After a lost answer: find out whether the live exists, and finish it. This never makes a second one. */
async function resume(ctx: Ctx, id: string) {
  const live = liveRow(ctx, id)
  const ex = externalOf(live)
  const adapter = adapterOf(live)
  const { link } = linkOf(ctx, live)
  if (ex.made?.externalId) return build(ctx, id)
  const found = await adapter.find(link, { ...ex.made })
  if (typeof found === 'object') {
    put(ctx, id, (_, now) => ({ columns: { external_id: found.externalId ?? null, watch_url: found.watchUrl ?? '' }, external: { ...now, made: { ...now.made, externalId: found.externalId, watchUrl: found.watchUrl } } }))
    return build(ctx, id)
  }
  if (ctx.app.now() - (ex.askedAt ?? 0) < LISTED) return
  put(ctx, id, (_, now) => ({ columns: { trouble: found === 'none' ? 'not-made' : 'maybe-hidden' }, external: { ...now, asked: '' }, event: ['not-made'] }))
}

/* ---- Looking ---- */

const system = (app: App, brand: BrandId) => app.ctx({ type: 'system', id: 'system', name: 'Marketing' }, brand)

/** Asks the platform how the live is doing and takes over what it says. */
async function look(ctx: Ctx, id: string): Promise<Reading | null> {
  const live = liveRow(ctx, id)
  if (!live.external_id || !['created', 'ready', 'live'].includes(live.state)) return null
  const made = externalOf(live).made ?? {}
  const { row: connection, link } = linkOf(ctx, live)
  const reading = await adapterOf(live).read(link, made)
  if (connection.trouble) markConnection(ctx.app, connection.id, '')
  const now = ctx.app.now()
  const later = { ...ctx, now }
  later.db.tx(() => {
    const fresh = liveRow(ctx, id)
    // The live was cancelled or made anew while the platform was answering.
    if (fresh.external_id !== live.external_id || !['created', 'ready', 'live'].includes(fresh.state)) return
    const before = externalOf(fresh)
    const next = settle({ state: fresh.state, trouble: fresh.trouble, startedAt: fresh.started_at, endedAt: fresh.ended_at, external: before }, reading, now, fresh.platform)
    // An address that has run out does not come back.
    if (next.state !== 'live' && next.state !== 'ended' && made.until && now > made.until && next.state !== 'failed') {
      Object.assign(next, { state: 'failed', trouble: 'expired', external: { ...next.external, asked: '', signal: null, health: null } })
      next.happened.push({ kind: 'failed', note: 'expired' })
    }
    next.external.made = {
      ...next.external.made,
      ...(reading.videoId ? { videoId: reading.videoId } : {}),
      // When a person changed the live here while the platform was answering, this answer is older than that.
      ...(reading.shown && fresh.version === live.version ? { shown: reading.shown } : {}),
    }
    const over = ['ended', 'failed'].includes(next.state)
    writeLive(
      later, fresh,
      {
        state: next.state, trouble: next.trouble, started_at: next.startedAt, ended_at: next.endedAt, external: JSON.stringify(over ? { ...next.external, step: null } : next.external),
        watch_url: reading.watchUrl ?? fresh.watch_url,
        // A key that no longer opens anything has no reason to stay.
        ...(over ? { ingest: null } : {}),
      },
      false,
    )
    const by = { ...later, actor: system(ctx.app, ctx.brand).actor }
    for (const one of next.happened) {
      liveEvent(by, id, one.kind, one.note ?? '')
      if (one.kind === 'live' || one.kind === 'ended') audit(by, one.kind === 'live' ? 'live.on-air' : 'live.over', { type: 'stream', id, name: fresh.title }, '', { platform: fresh.platform, account: fresh.handle })
    }
    if (next.state === 'ended' && fresh.state !== 'ended') {
      const row = liveRow(ctx, id)
      const source = SOURCE[row.platform]
      const length = row.started_at && row.ended_at && !next.external.rough ? row.ended_at - row.started_at : undefined
      storeResults(by, row, source, { ...(next.external.peak != null ? { live_peak: next.external.peak } : {}), ...(length !== undefined ? { live_minutes: length } : {}) }, { how: { live_peak: 'seen' } })
    }
  })
  return reading
}

/**
 * The button “Ask now”. While a live is starting or ending, an open page asks by itself with `auto`. Ten open pages then still ask the
 * platform only once every few seconds.
 */
export async function lookNow(ctx: Ctx, id: string, { auto = false }: { auto?: boolean } = {}): Promise<LiveFull> {
  guard(ctx, 'view')
  requirePerson(ctx.actor)
  const live = liveRow(ctx, id)
  apiOnly(live)
  const before = externalOf(live)
  if (auto && (!before.asked || ctx.now - (before.checkedAt ?? 0) < 3000)) return getLive(ctx, id)
  try {
    if (externalOf(live).asked === 'create') await resume(ctx, id)
    else await look(ctx, id)
  } catch (error) {
    if (error instanceof Unclear) throw new Problem(502, '{platform} did not answer. Try again in a moment.', { platform: nameOf(live) }, 'unclear')
    if (error instanceof Refused) throw said(ctx.app, live, error)
    throw error
  }
  watch(ctx, liveRow(ctx, id))
  return getLive(ctx, id)
}

/* ---- Going live and ending ---- */

/**
 * Puts a live on air. The person sends back the title, the account and the audience that the question showed, so nobody starts
 * something other than what they read. What people will see counts, and that is what the platform shows at this moment.
 * The answer of the platform decides what the page says: after this call the live may still be starting.
 */
export async function goLive(ctx: Ctx, id: string, input: { title: string; accountId: string; privacy?: LivePrivacy }): Promise<LiveFull> {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  const live = liveRow(ctx, id)
  apiOnly(live)
  const platform = nameOf(live)
  check(live.state !== 'live', 'This live is on air already.', 409)
  check(['created', 'ready'].includes(live.state), 'This live does not exist at {platform} yet.', 409, { platform })
  check(input.accountId === live.account_id, STALE, 409, {}, 'stale')
  const { link } = linkOf(ctx, live)
  const adapter = adapterOf(live)
  const made = externalOf(live).made ?? {}
  try {
    // What the platform sees at this moment counts, not what it said half a minute ago.
    const reading = await look(ctx, id)
    if (reading?.broadcast === 'live' || reading?.broadcast === 'starting') return getLive(ctx, id)
    const fresh = liveRow(ctx, id)
    check(['created', 'ready'].includes(fresh.state), 'This live cannot start any more. Look at it again.', 409, {}, 'stale')
    const shown = { title: fresh.title, privacy: fresh.privacy, ...differences(fresh, externalOf(fresh).made?.shown) }
    check(input.title === shown.title && (input.privacy ?? shown.privacy) === shown.privacy, STALE, 409, {}, 'stale')
    check(reading?.signal, '{platform} does not receive a picture yet. Start the stream in OBS first.', 409, { platform }, 'no-signal')
    claim(ctx, fresh, 'start', 'start-asked', 'live.start')
  } catch (error) {
    if (error instanceof Unclear) throw new Problem(502, '{platform} did not answer, so nothing was started. Try again in a moment.', { platform }, 'unclear')
    if (error instanceof Refused) throw said(ctx.app, live, error)
    throw error
  }
  const undo = () => put(ctx, id, (_, now) => ({ external: { ...now, asked: now.asked === 'start' ? '' : now.asked } }))
  try {
    await adapter.start(link, made)
  } catch (error) {
    if (error instanceof Unclear) {
      put(ctx, id, () => ({ columns: { trouble: 'unsure-start' }, event: ['unsure', 'start'] }))
    } else if (error instanceof Refused && error.code === 'no-signal') {
      undo()
      throw new Problem(409, '{platform} does not receive a picture yet. Start the stream in OBS first.', { platform }, 'no-signal')
    } else if (error instanceof Refused && (error.code === 'again' || error.code === 'wrong-state')) {
      // Somebody was faster, here or in the studio of the platform. The next look shows it.
    } else {
      undo()
      if (error instanceof Refused) throw said(ctx.app, live, error)
      throw error
    }
  }
  await afterAsking(ctx, id)
  return getLive(ctx, id)
}

export async function endLive(ctx: Ctx, id: string): Promise<LiveFull> {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  const live = liveRow(ctx, id)
  apiOnly(live)
  check(live.state === 'live', 'This live is not on air.', 409)
  const { link } = linkOf(ctx, live)
  const made = externalOf(live).made ?? {}
  claim(ctx, live, 'end', 'end-asked', 'live.end')
  try {
    await adapterOf(live).end(link, made)
  } catch (error) {
    if (error instanceof Unclear) put(ctx, id, () => ({ columns: { trouble: 'unsure-end' }, event: ['unsure', 'end'] }))
    else if (!(error instanceof Refused && ['again', 'wrong-state', 'gone'].includes(error.code))) {
      put(ctx, id, (_, now) => ({ external: { ...now, asked: '' } }))
      if (error instanceof Refused) throw said(ctx.app, live, error)
      throw error
    }
  }
  await afterAsking(ctx, id)
  return getLive(ctx, id)
}

/** One look right away, and the job keeps looking until the platform has confirmed it. */
async function afterAsking(ctx: Ctx, id: string) {
  try {
    await look(ctx, id)
  } catch (error) {
    if (!(error instanceof Refused || error instanceof Unclear)) throw error
  }
  const live = liveRow(ctx, id)
  ctx.app.jobs.add(JOB, jobKey(id), ctx.app.now() + (externalOf(live).asked ? 5_000 : 30_000))
}

/* ---- The key ---- */

/** Whoever has the key can send a picture into this live, so it opens for approvers only, one at a time and with a line in the log. */
export function revealKey(ctx: Ctx, id: string): { server: string; key: string; until: number | null } {
  guard(ctx, 'approve')
  requirePerson(ctx.actor)
  const live = liveRow(ctx, id)
  apiOnly(live)
  check(live.ingest && ['created', 'ready', 'live'].includes(live.state), 'There is no key for this live. Make the live at {platform} first.', 409, { platform: nameOf(live) })
  const { server, key } = ingestOf(ctx, live)
  check(key, 'The key of this live cannot be opened any more. Cancel the live and make it again.', 409)
  ctx.db.tx(() => {
    liveEvent(ctx, id, 'key-shown')
    audit(ctx, 'live.key-shown', { type: 'stream', id, name: live.title })
  })
  return { server, key, until: externalOf(live).made?.until ?? null }
}

/* ---- Changes and cancelling at the platform ---- */

export async function sendChanges(ctx: Ctx, live: Row, merged: Row, what: What): Promise<External> {
  const { rule } = adapterOf(live)
  const ex = externalOf(live)
  const made = ex.made ?? {}
  if (what.time && made.until) {
    check(merged.starts_at < made.until, 'The address from {platform} only works until {time}. Cancel this live and plan a new one.', 409, { platform: rule.name, time: `${dayOf(made.until)} ${clockOf(made.until)}` })
  }
  const { link } = linkOf(ctx, live)
  try {
    return { made: await adapterOf(live).change(link, planOf(ctx, merged, what.cover), made, what) }
  } catch (error) {
    if (error instanceof Unclear) {
      // The platform may have done it. The next look tells, and the page then shows both sides.
      ctx.app.jobs.add(JOB, jobKey(live.id), ctx.app.now() + MINUTE)
      throw new Problem(502, '{platform} did not answer, so nothing was changed here. Try again in a moment.', { platform: rule.name }, 'unclear')
    }
    if (error instanceof Refused) throw said(ctx.app, live, error)
    throw error
  }
}

/** Takes a live away that was never on air. Only when it is gone there, it is cancelled here. */
export async function removeAtPlatform(ctx: Ctx, live: Row): Promise<void> {
  const adapter = adapterOf(live)
  if (adapter.rule.mode !== 'api') return
  const platform = nameOf(live)
  const { link } = linkOf(ctx, live)
  const ex = externalOf(live)
  let made: Made = { ...ex.made }
  try {
    if (!made.externalId) {
      const found = await adapter.find(link, made)
      if (typeof found !== 'object') {
        check(found !== 'none' || ex.asked !== 'create' || ctx.now - (ex.askedAt ?? 0) >= LISTED, 'We do not know yet whether {platform} made this live. Try again in a few minutes.', 409, { platform }, 'unclear')
        return
      }
      made = found
    }
    const reading = await adapter.read(link, made)
    if (reading.broadcast === 'gone' || reading.broadcast === 'ended' || reading.broadcast === 'revoked') return
    check(reading.broadcast !== 'live' && reading.broadcast !== 'starting', 'This live is on air at {platform}. End it there first.', 409, { platform })
    await adapter.remove(link, made)
  } catch (error) {
    if (error instanceof Refused && error.code === 'gone') return
    if (error instanceof Unclear) {
      // It may be gone all the same. The next look tells.
      ctx.app.jobs.add(JOB, jobKey(live.id), ctx.app.now() + MINUTE)
      throw new Problem(502, '{platform} did not answer, so the live was not cancelled. Try again in a moment.', { platform }, 'unclear')
    }
    if (error instanceof Refused) throw said(ctx.app, live, error)
    throw error
  }
}

/* ---- Results from the platform ---- */

/** The one that the platform had on air. When a person said that the live took place, it ran somewhere else, and these numbers would be wrong. */
const aired = (live: Row) => live.state === 'ended' && !!live.external_id && externalOf(live).clock !== 'person'

async function readResults(ctx: Ctx, id: string) {
  const live = liveRow(ctx, id)
  const adapter = adapterOf(live)
  if (adapter.rule.mode !== 'api' || !aired(live)) return
  const { link } = linkOf(ctx, live)
  const now = ctx.app.now()
  const values = await adapter.results(link, externalOf(live).made ?? {}, { startedAt: live.started_at ?? live.starts_at, endedAt: live.ended_at ?? live.starts_at + live.minutes * MINUTE, now })
  storeResults({ ...ctx, now, actor: system(ctx.app, ctx.brand).actor }, liveRow(ctx, id), SOURCE[live.platform], values)
}
export async function resultsNow(ctx: Ctx, id: string): Promise<LiveFull> {
  guard(ctx, 'create')
  requirePerson(ctx.actor)
  const live = liveRow(ctx, id)
  apiOnly(live)
  check(live.state === 'ended', 'Results come after the live.', 409)
  check(aired(live), 'This live did not run through the dashboard, so {platform} has no numbers for it here. Type them in.', 409, { platform: nameOf(live) })
  try {
    await readResults(ctx, id)
  } catch (error) {
    if (error instanceof Unclear) throw new Problem(502, '{platform} did not answer. Try again in a moment.', { platform: nameOf(live) }, 'unclear')
    if (error instanceof Refused) throw said(ctx.app, live, error)
    throw error
  }
  return getLive(ctx, id)
}

/**
 * What a person wrote down after the live. “Yes, it took place” also counts for a live that the platform never put on air, for example
 * because the team went live from a phone. The platform is asked first, because it may know better or have the live on air right now.
 */
export async function writeResults(ctx: Ctx, id: string, input: ResultInput): Promise<LiveFull> {
  guard(ctx, 'create')
  const live = liveRow(ctx, id)
  if (['created', 'ready'].includes(live.state)) {
    try {
      await look(ctx, id)
    } catch (error) {
      if (error instanceof Unclear) throw new Problem(502, '{platform} did not answer. Try again in a moment.', { platform: nameOf(live) }, 'unclear')
      // Without a connection nobody can ask, so the word of the person counts.
      if (!(error instanceof Refused || (error instanceof Problem && error.code === 'not-connected'))) throw error
    }
  }
  return saveResults(ctx, id, input)
}

/* ---- Watching ---- */

/** Around the time of a live we look every half minute, and before that a few times a day, because each question costs quota. */
function nextLook(live: Row, now: number): number | null {
  const ex = externalOf(live)
  const slow = Math.min(5 * MINUTE, 30_000 * 2 ** Math.min(ex.misses ?? 0, 4))
  if (live.state === 'planned' || live.state === 'failed') return ex.asked === 'create' ? now + Math.max(MINUTE, slow) : null
  if (live.state === 'live') return now + (ex.asked === 'end' && !ex.misses ? 10_000 : now - (live.started_at ?? now) > 13 * HOUR ? 10 * MINUTE : slow)
  if (live.state === 'created' || live.state === 'ready') {
    if (ex.asked) return now + (ex.misses ? slow : 10_000)
    if (now < live.starts_at - SOON) return Math.min(live.starts_at - SOON, now + SELDOM)
    // Three hours late and still nothing: the page asks whether the live took place.
    return now < live.starts_at + 3 * HOUR || live.state === 'ready' ? now + slow : null
  }
  if (aired(live)) {
    const end = live.ended_at ?? live.starts_at + live.minutes * MINUTE
    return [10 * MINUTE, DAY, 3 * DAY + 2 * HOUR].map((after) => end + after).find((time) => time > now) ?? null
  }
  return null
}
export function watch(ctx: Pick<Ctx, 'app'>, live: Row) {
  const now = ctx.app.now()
  const next = nextLook(live, now)
  ctx.app.jobs.remove(jobKey(live.id))
  if (next !== null) ctx.app.jobs.add(JOB, jobKey(live.id), next)
}

export function installWatch(app: App) {
  app.jobs.on(JOB, async (_, job) => {
    const id = job.key.slice('live:'.length)
    const brand = app.db.get<{ brand_id: BrandId }>('SELECT brand_id FROM streams WHERE id=?', id)?.brand_id
    if (!brand) return
    const ctx = system(app, brand)
    const live = liveRow(ctx, id)
    if (live.state === 'cancelled' || adapterOf(live).rule.mode !== 'api') return
    let wait: number | null = null
    try {
      if (live.state === 'ended') await readResults(ctx, id)
      else if (externalOf(live).asked === 'create') await resume(ctx, id)
      else await look(ctx, id)
    } catch (error) {
      // Not reaching a platform says nothing about the live, so its state stays as it is and the page shows since when we know no more.
      if (error instanceof Unclear) put(ctx, id, (_, ex) => ({ external: { ...ex, misses: (ex.misses ?? 0) + 1 } }))
      else if (error instanceof Refused) {
        const code = codeOf(app, live, error)
        if (live.state !== 'ended') put(ctx, id, (_, ex) => ({ columns: { trouble: ['connection', 'quota', 'busy', 'rights'].includes(code) ? code : 'other' }, external: { ...ex, misses: (ex.misses ?? 0) + 1 } }))
        wait = code === 'quota' ? 30 * MINUTE : code === 'connection' ? 5 * MINUTE : null
      } else if (error instanceof Problem && error.code === 'not-connected') {
        if (live.state !== 'ended') put(ctx, id, () => ({ columns: { trouble: 'connection' } }))
        wait = 5 * MINUTE
      } else throw error
    }
    const now = app.now()
    const next = nextLook(liveRow(ctx, id), now)
    if (next === null) return
    return wait ? Math.max(next, now + wait) : next
  })
}

/** After somebody connected an account again, its open lives are looked at right away. */
export function wakeLives(ctx: Pick<Ctx, 'app' | 'db' | 'brand'>, accountId: string) {
  for (const live of ctx.db.all("SELECT id FROM streams WHERE brand_id=? AND account_id=? AND state IN ('created','ready','live')", ctx.brand, accountId)) ctx.app.jobs.add(JOB, jobKey(live.id), ctx.app.now() + 1000)
}
