import type { Ctx } from '../../core/ctx.ts'
import { METRICS, REPORTED, isMetric, isTyped, ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { lengthOf, type Cell, type How, type Period } from '../../../shared/analytics.ts'
import { addDays, dayOf, daysBetween, daysFrom, type Day } from '../../../shared/time.ts'

/**
 * Numbers by account and by day, with the rules that keep them honest:
 *  – a day that nobody reported is null, never zero;
 *  – running totals become growth by taking the reading before away, and they may fall;
 *  – people are never added up;
 *  – a rate is worked out from sums of the same days and the same accounts.
 */
type Base = Pick<Ctx, 'db' | 'brand' | 'now'>

export type Line = {
  /** What happened on each day. null when nobody knows this day on its own. */
  values: (number | null)[]
  /** Which days are in the sum. Two readings some days apart cover the days between them only together. */
  covered: boolean[]
  /** Days whose number can still change. */
  open: boolean[]
  sum: number | null
  /** For levels: the newest reading. */
  last: number | null
  /** Days for which the account itself gave no such number, so this is what its posts collected. */
  posts: boolean[]
  /** Somebody typed at least one of the numbers in it. */
  typed: boolean
}
export type Grid = {
  period: Period
  days: Day[]
  lines: Map<string, Map<MetricKey, Line>>
  /** People that a network counted itself for the whole period. `until` differs from the end when the newest days are not in yet. */
  people: Map<string, { value: number; until: Day; exact: boolean; typed: boolean }>
  /** Clicks on the picture of a video, where a network counts them apart from clicks on a link. Only the click rate uses them. */
  shown: Map<string, Line>
  /** The highest value for numbers that cannot be added: of one day, or of `days` days in a row that a network counted as one. */
  best: Map<string, Map<MetricKey, { value: number; day: Day; days?: number; post?: string; typed?: boolean }>>
}

export type Reading = { day: Day; value: number; /** Somebody typed it. Only asked for where a sum starts from it. */ typed?: number }

/** The same as isTyped(), for a question to the database. */
const BY_HAND = "(source IN ('person','assistant'))"

/** What was already read for the same question. A question about twelve campaigns needs the same rows twelve times. */
export type Cache = Map<string, unknown>
export function once<T>(cache: Cache, key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make())
  return cache.get(key) as T
}

/**
 * Turns running totals into growth per day. `before` is the last reading before the period. Several days between two readings are
 * only known together: they count in the sum, but no single day gets a value. With `spread` they are shared out evenly, which is
 * right for old posts that are read once a week. `given` is what is known for single days already, so it does not count again in the sum.
 */
export function growthOf(readings: Reading[], before: Reading | null, period: Period, spread = false, given: (number | null)[] = []): Pick<Line, 'values' | 'covered' | 'sum'> {
  const size = lengthOf(period)
  const values: (number | null)[] = Array(size).fill(null)
  const covered: boolean[] = Array(size).fill(false)
  let sum: number | null = null
  const list = before ? [before, ...readings] : readings
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1], list[i]]
    const gap = daysBetween(a.day, b.day)
    if (gap < 1) continue
    const last = daysBetween(period.from, b.day)
    const first = last - gap + 1
    const grown = b.value - a.value
    if (gap === 1) {
      if (last < 0) continue
      values[last] = grown
      covered[last] = true
      sum = (sum ?? 0) + grown
    } else if (spread) {
      const from = Math.max(0, first)
      for (let d = from; d <= last; d++) {
        values[d] = (values[d] ?? 0) + grown / gap
        covered[d] = true
      }
      sum = (sum ?? 0) + (grown / gap) * (last - from + 1)
    } else if (first >= 0) {
      for (let d = first; d <= last; d++) covered[d] = true
      const inside = given.slice(first, last + 1).filter((v) => v !== null)
      if (inside.length < gap) sum = inside.reduce((s, v) => s - v, (sum ?? 0) + grown)
    }
    // A step that began before the period is left out: nobody knows how much of it belongs to these days.
  }
  return { values, covered, sum }
}

/** The numbers that a rate is worked out from, or the number itself. */
export const basics = (key: MetricKey): MetricKey[] => (METRICS[key].parts ? [...METRICS[key].parts!.top, METRICS[key].parts!.bottom] : [key])

/**
 * YouTube Studio says how often people opened a video after they saw its picture. That is a click rate over its impressions, and no
 * click on a link. The clicks behind it are kept under this name, and only the click rate is worked out from them.
 */
export const SHOWN_CLICKS = 'clicks:shown'
/** The numbers for one key. For the click rate, the clicks of an account are the ones that belong to its impressions. */
export function gridFor(grid: Grid, key: MetricKey): Grid {
  if (key !== 'ctr' || !grid.shown.size) return grid
  return { ...grid, lines: new Map([...grid.lines].map(([id, lines]) => [id, grid.shown.has(id) ? new Map(lines).set('clicks', grid.shown.get(id)!) : lines])) }
}

export type AccountRef = { id: string; platform: string }
/**
 * Only some posts count, because a format or a campaign was chosen. `owners` are the accounts that have such posts: from `since` until
 * the day before `first` there was none, so nothing could be counted and zero is the truth.
 */
export type Choice = { ids: Set<string>; owners: Map<string, { since: Day; first: Day }> }
const blank = (size: number): Line => ({ values: Array(size).fill(null), covered: Array(size).fill(false), open: Array(size).fill(false), sum: null, last: null, posts: Array(size).fill(false), typed: false })
export const PARTS: MetricKey[] = ['likes', 'comments', 'shares', 'saves']

/** Does this network report the number at all? */
export const reports = (platform: string, key: MetricKey) => {
  const known = REPORTED[platform] ?? []
  if (known.includes(key)) return true
  const parts = METRICS[key].parts
  return !!parts && known.includes(parts.bottom) && parts.top.some((k) => known.includes(k))
}

/**
 * Loads the numbers of these accounts. With a choice, only those posts count, because the numbers of a whole account cannot be split
 * by format or campaign.
 */
export function loadGrid(ctx: Base, period: Period, accounts: AccountRef[], keys: MetricKey[], choice: Choice | null = null, cache: Cache = new Map()): Grid {
  const days = daysFrom(period.from, period.to)
  const size = days.length
  const today = dayOf(ctx.now)
  const index = new Map(days.map((d, i) => [d, i]))
  const grid: Grid = { period, days, lines: new Map(accounts.map((a) => [a.id, new Map()])), people: new Map(), shown: new Map(), best: new Map(accounts.map((a) => [a.id, new Map()])) }
  if (!accounts.length || !size) return grid
  const ids = new Set(accounts.map((a) => a.id))
  const open = once(cache, `open ${period.from} ${period.to}`, () => openDays(ctx, period, days, today))
  const wanted = new Set(keys)
  if (wanted.has('growth')) for (const k of ['follows', 'unfollows', 'followers'] as const) wanted.add(k)
  if (wanted.has('interactions')) for (const k of PARTS) wanted.add(k)
  const add = [...wanted].filter((k) => METRICS[k].sum === 'add')

  const daily = new Map<string, Map<MetricKey, (number | null)[]>>()
  const totals = new Map<string, Map<MetricKey, Reading[]>>()
  const typed = new Set<string>()
  const reported = new Set<string>()
  if (!choice) {
    // Clicks that belong to impressions are only read for the click rate, and never count as clicks on a link.
    const shown = wanted.has('clicks') && wanted.has('impressions') ? [SHOWN_CLICKS as MetricKey] : []
    for (const key of [...wanted, ...shown]) {
      if (METRICS[key]?.sum === 'ratio') continue
      for (const row of ctx.db.all<{ subject_id: string; kind: string; day: Day; value: number; source: string; run: number | null }>(
        "SELECT subject_id, kind, day, value, source, run FROM metric_points WHERE brand_id=? AND subject='account' AND metric=? AND day>=? AND day<=? ORDER BY day",
        ctx.brand, key, period.from, period.to,
      )) {
        if (!ids.has(row.subject_id)) continue
        if (row.run === null) reported.add(`${row.subject_id} ${key}`)
        if (isTyped(row.source)) {
          if (once(cache, `posts ${row.subject_id} ${key}`, () => addsUpPosts(ctx, row.subject_id, key))) continue
          typed.add(`${row.subject_id} ${key}`)
        }
        if (row.kind === 'day') put(daily, row.subject_id, key, () => Array<number | null>(size).fill(null))[index.get(row.day)!] = row.value
        else put(totals, row.subject_id, key, () => [] as Reading[]).push({ day: row.day, value: row.value })
      }
    }
  }
  const before = (subject: string, id: string, key: MetricKey): Reading | null =>
    ctx.db.get<Reading>(`SELECT day, value, ${BY_HAND} AS typed FROM metric_points WHERE subject=? AND subject_id=? AND metric=? AND kind=? AND day<? ORDER BY day DESC LIMIT 1`, subject, id, key, 'total', period.from) ?? null

  const needPosts = new Map<MetricKey, Set<string>>()
  for (const { id, platform } of accounts) {
    const lines = grid.lines.get(id)!
    const own = daily.get(id)
    const runs = totals.get(id)
    const stay = open.get(id) ?? days.map((d) => d >= today)
    const byHand = (...from: MetricKey[]) => ({ typed: from.some((k) => typed.has(`${id} ${k}`)) })
    const grown = (key: MetricKey, given?: (number | null)[]): Line => {
      const base = before('account', id, key)
      return make({ ...growthOf(runs!.get(key)!, base, period, false, given), typed: byHand(key).typed || !!base?.typed })
    }
    const make = (part: Partial<Line>): Line => ({ ...blank(size), open: stay, ...part })
    const fromDays = (values: (number | null)[], ...from: MetricKey[]): Line => make({ values, covered: values.map((v) => v !== null), sum: values.reduce<number | null>((s, v) => (v === null ? s : (s ?? 0) + v), null), ...byHand(...from) })
    for (const key of add) {
      const values = own?.get(key)
      if (values) lines.set(key, fromDays(values, key))
      else if (runs?.has(key)) lines.set(key, grown(key))
    }
    const shown = own?.get(SHOWN_CLICKS as MetricKey)
    if (shown) grid.shown.set(id, fromDays(shown, SHOWN_CLICKS as MetricKey))
    // All interactions and the growth also follow from other numbers. That is always worked out, and the days that were given lie on top.
    const under = (key: MetricKey, line: Line | null) => line && lines.set(key, onTop(lines.get(key), line))
    // Who came and who left says it best when the network gives both. Else its followers come before what a file says about a few days.
    const said = (...from: MetricKey[]) => from.every((k) => reported.has(`${id} ${k}`))
    if (wanted.has('interactions')) under('interactions', addParts(lines, stay, said))
    if (wanted.has('growth')) {
      const [won, lost] = [lines.get('follows'), lines.get('unfollows')]
      const moves = () => (won && lost ? fromDays(won.values.map((v, i) => (v === null || lost.values[i] === null ? null : v - lost.values[i]!)), 'follows', 'unfollows') : null)
      const level = () => (runs?.has('followers') ? grown('followers', lines.get('growth')?.values) : null)
      for (const from of said('follows', 'unfollows') ? [moves] : said('followers') ? [level, moves] : [moves, level]) under('growth', from())
    }
    if (runs?.has('followers')) {
      const values: (number | null)[] = Array(size).fill(null)
      for (const r of runs.get('followers')!) values[index.get(r.day)!] = r.value
      lines.set('followers', make({ values, covered: values.map((v) => v !== null), last: runs.get('followers')!.at(-1)!.value, ...byHand('followers') }))
    }
    for (const key of wanted) {
      if (METRICS[key].sum !== 'never') continue
      const values = own?.get(key)
      if (!values) continue
      lines.set(key, make({ values, covered: values.map((v) => v !== null), ...byHand(key) }))
      let top = -1
      values.forEach((v, i) => v !== null && (top < 0 || v > values[top]!) && (top = i))
      if (top >= 0) grid.best.get(id)!.set(key, { value: values[top]!, day: days[top], ...byHand(key) })
    }
    const whole = (key: MetricKey) => !!lines.get(key)?.covered.every(Boolean)
    for (const key of add) if (choice || (!whole(key) && reports(platform, key) && !once(cache, `own ${id} ${key}`, () => everOwn(ctx, id, key)))) put2(needPosts, key).add(id)
  }
  if (choice || needPosts.size) fillFromPosts(ctx, grid, accounts, open, today, needPosts, choice, wanted, cache)
  if (!choice && wanted.has('reach')) loadPeople(ctx, grid, ids, size)
  return grid
}

/**
 * Did the network itself ever report this number for the whole account? Then a gap is a gap, and the posts do not fill it. A file with a
 * few days counts for its own days only: it must not take away what the posts collected on the others.
 */
const everOwn = (ctx: Pick<Base, 'db'>, id: string, key: MetricKey) =>
  [key, ...(key === 'growth' ? ['followers'] : key === 'interactions' ? ['likes'] : [])].some((metric) =>
    ctx.db.get("SELECT 1 FROM metric_points WHERE subject='account' AND subject_id=? AND metric=? AND run IS NULL LIMIT 1", id, metric))
/**
 * Some networks report a number only for each post, so the account adds them up. A number that somebody typed for a whole day of the
 * account would push that aside, so it does not count then.
 */
export const addsUpPosts = (ctx: Pick<Base, 'db' | 'brand'>, id: string, key: string): boolean =>
  isMetric(key) &&
  METRICS[key].sum === 'add' &&
  !everOwn(ctx, id, key) &&
  !!ctx.db.get(
    `SELECT 1 FROM metric_points WHERE brand_id=? AND subject='post' AND account_id=? AND metric IN (?, ?) AND NOT ${BY_HAND} LIMIT 1`,
    ctx.brand, id, key, key === 'interactions' ? 'likes' : key,
  )

function put<K, T>(map: Map<string, Map<K, T>>, id: string, key: K, make: () => T): T {
  let inner = map.get(id)
  if (!inner) map.set(id, (inner = new Map()))
  let found = inner.get(key)
  if (found === undefined) inner.set(key, (found = make()))
  return found
}
function put2(map: Map<MetricKey, Set<string>>, key: MetricKey): Set<string> {
  let found = map.get(key)
  if (!found) map.set(key, (found = new Set()))
  return found
}

/**
 * All interactions of an account from their kinds. Likes alone are not enough. The kinds that the network reports as regularly as the likes
 * decide on which days this is known: a day on which one of them is missing would look like a drop. What came by hand never decides. It
 * is added on its own days, so nobody makes the other days unknown by giving one more number.
 */
function addParts(lines: Map<MetricKey, Line>, open: boolean[], said: (key: MetricKey) => boolean): Line | null {
  const likes = lines.get('likes')
  if (!likes) return null
  const often = (l: Line) => count(l.covered.map((v, i) => v && likes.covered[i])) * 2 >= count(likes.covered)
  const others = PARTS.slice(1).flatMap((key) => (lines.has(key) ? [{ line: lines.get(key)!, said: said(key) }] : []))
  const parts = [likes, ...others.flatMap((o) => (o.said && often(o.line) ? [o.line] : []))]
  const extra = others.flatMap((o) => (o.said ? [] : [o.line]))
  // Two readings some days apart are only known together. That works when all kinds were read on the same days.
  const same = parts.length > 1 && parts.every((p) => p.sum !== null && p.covered.every((v, i) => v === likes.covered[i]))
  const more = open.map((_, i) => extra.flatMap((l) => l.values[i] ?? []))
  const values = open.map((_, i) => (parts.length > 1 || more[i].length ? [...parts.map((p) => p.values[i]), ...more[i]].reduce<number | null>((s, v) => (s === null || v === null ? null : s + v), 0) : null))
  const covered = same ? likes.covered : values.map((v) => v !== null)
  if (!covered.some(Boolean)) return null
  const top = more.flatMap((list, i) => (covered[i] ? list : []))
  const sum = [...(same ? parts.map((p) => p.sum!) : values.flatMap((v, i) => (v === null ? [] : more[i].reduce((s, m) => s - m, v)))), ...top].reduce((s, v) => s + v, 0)
  return { values, covered, open, sum, last: null, posts: open.map(() => false), typed: parts.some((p) => p.typed) || (top.length > 0 && extra.some((l) => l.typed && l.values.some((v, i) => v !== null && covered[i]))) }
}

function openDays(ctx: Base, period: Period, days: Day[], today: Day): Map<string, boolean[]> {
  const out = new Map<string, boolean[]>()
  for (const row of ctx.db.all<{ account_id: string; day: Day; part: number }>(
    'SELECT account_id, day, min(part) AS part FROM metric_coverage WHERE brand_id=? AND day>=? AND day<=? GROUP BY account_id, day',
    ctx.brand, period.from, period.to,
  )) {
    let list = out.get(row.account_id)
    if (!list) out.set(row.account_id, (list = days.map((d) => d >= today)))
    if (row.part) list[daysBetween(period.from, row.day)] = true
  }
  return out
}

/** What was read for one post in the period. */
type Track = {
  account: string
  list: Reading[]
  /** Where its growth begins: nothing on the day before it went live, or for an older post the newest reading before the period. */
  base: () => Reading | null
  typed: boolean
  /** The newest reading is of a file or a person. */
  hand?: boolean
  /** The network itself gave at least one of them. */
  said?: boolean
}

/** Adds up what the posts of an account collected on each day. */
function fillFromPosts(ctx: Base, grid: Grid, all: AccountRef[], open: Map<string, boolean[]>, today: Day, need: Map<MetricKey, Set<string>>, choice: Choice | null, wanted: Set<MetricKey>, cache: Cache) {
  const { period, days } = grid
  const size = days.length
  const only = choice?.ids
  const live = once(cache, 'live', () => new Map(ctx.db.all<{ id: string; live_at: number }>("SELECT id, live_at FROM posts WHERE brand_id=? AND delivery='live' AND live_at IS NOT NULL AND deleted_at IS NULL", ctx.brand).map((p) => [p.id, dayOf(p.live_at)])))
  const read = (key: MetricKey): Map<string, Track> =>
    once(cache, `${key} ${period.from} ${period.to}`, () => {
      const found = new Map<string, Track>()
      for (const row of ctx.db.all<{ subject_id: string; account_id: string | null; day: Day; value: number; source: string; run: number | null }>(
        "SELECT subject_id, account_id, day, value, source, run FROM metric_points WHERE brand_id=? AND subject='post' AND metric=? AND day>=? AND day<=? AND kind='total' ORDER BY day",
        ctx.brand, key, period.from, period.to,
      )) {
        const post = row.subject_id
        if (!row.account_id || !live.has(post)) continue
        let entry = found.get(post)
        if (!entry) found.set(post, (entry = { account: row.account_id, list: [], base: () => before(post, [key]), typed: false }))
        entry.list.push({ day: row.day, value: row.value })
        entry.hand = row.run !== null
        if (row.run === null) entry.said = true
        if (isTyped(row.source)) entry.typed = true
      }
      if (key === 'interactions')
        for (const [post, parts] of partsOf(read, before)) {
          const own = found.get(post)
          // Where the network counts all of them itself, only that counts. A number that came by hand only stands for its own day.
          if (own && !own.hand) continue
          if (!own) {
            found.set(post, parts)
            continue
          }
          const list = [...new Map([...parts.list, ...own.list].map((r) => [r.day, r])).values()].sort((a, b) => a.day.localeCompare(b.day))
          const base = () => [own.base(), parts.base()].reduce((a, b) => (a && (!b || b.day <= a.day) ? a : b), null)
          found.set(post, { account: own.account, list, base, typed: parts.typed || own.typed })
        }
      return found
    })
  /** For a sum of several numbers, the newest day before the period on which all of them were read. */
  const before = (post: string, kinds: MetricKey[]): Reading | null =>
    once(cache, `${kinds.join('+')} ${post} ${period.from}`, () => {
      const born = live.get(post)!
      if (born >= period.from) return { day: addDays(born, -1), value: 0 }
      return ctx.db.get<Reading>(
        `SELECT day, sum(value) AS value, max(${BY_HAND}) AS typed FROM metric_points WHERE subject='post' AND subject_id=? AND kind='total' AND metric IN (${kinds.map(() => '?').join(',')}) AND day<? GROUP BY day HAVING count(*)=? ORDER BY day DESC LIMIT 1`,
        post, ...kinds, period.from, kinds.length,
      ) ?? null
    })
  for (const [key, accounts] of need) {
    const lines = new Map<string, Line>()
    for (const [post, { account, list, base: baseOf, typed }] of read(key)) {
      if (!accounts.has(account) || (only && !only.has(post))) continue
      const base = baseOf()
      const grown = growthOf(list, base, period, true)
      let line = lines.get(account)
      if (!line) lines.set(account, (line = { ...blank(size), open: open.get(account) ?? days.map((d) => d >= today), posts: Array(size).fill(true) }))
      if (typed || base?.typed) line.typed = true
      grown.values.forEach((v, i) => v !== null && (line.values[i] = (line.values[i] ?? 0) + v))
      for (const r of list) line.covered[daysBetween(period.from, r.day)] = true
    }
    for (const [id, line] of lines) grid.lines.get(id)!.set(key, onTop(grid.lines.get(id)!.get(key), line))
  }
  if (!choice || !only) return
  for (const { id, platform } of all) {
    const own = choice.owners.get(id)
    if (!own || own.first <= period.from) continue
    const [from, until] = [Math.max(0, own.since ? daysBetween(period.from, own.since) : 0), Math.min(size, daysBetween(period.from, own.first))]
    if (from >= until) continue
    for (const [key, accounts] of need) {
      if (!accounts.has(id)) continue
      const lines = grid.lines.get(id)!
      if (own.first > period.to && reports(platform, key)) lines.set(key, { ...blank(size), sum: 0, posts: Array(size).fill(true) })
      const line = lines.get(key)
      // Posts that went live and were never read stay unknown, also before they went live.
      if (line?.sum == null) continue
      for (let i = from; i < until; i++) (line.values[i] = 0), (line.covered[i] = true)
    }
  }
  if (!wanted.has('reach')) return
  // One post counts its people once. Two posts share people, so the best post is what can be said.
  for (const row of ctx.db.all<{ subject_id: string; account_id: string | null; value: number; day: Day; source: string }>(
    "SELECT subject_id, account_id, value, source, max(day) AS day FROM metric_points WHERE brand_id=? AND subject='post' AND metric='reach' AND kind='total' AND day<=? GROUP BY subject_id",
    ctx.brand, period.to,
  )) {
    const born = live.get(row.subject_id)
    if (!born || born < period.from || !row.account_id || !only.has(row.subject_id)) continue
    const best = grid.best.get(row.account_id)
    if (best && (best.get('reach')?.value ?? -1) < row.value) best.set('reach', { value: row.value, day: born, post: row.subject_id, typed: isTyped(row.source) })
  }
}

/** What was given on its days, and on the others what follows from other numbers, or what the posts of the account collected. */
function onTop(own: Line | undefined, rest: Line): Line {
  const free = rest.covered.map((_, i) => !own?.covered[i])
  // Several days that are only known together are in the sum of a line and in none of its days.
  const steps = rest.sum === null ? null : rest.values.reduce<number>((s, v) => s - (v ?? 0), rest.sum)
  return {
    ...rest,
    // On a day on which nothing was read, an even share would look like a real number. In the sum it counts.
    values: rest.values.map((v, i) => (free[i] ? (rest.covered[i] ? v : null) : own!.values[i])),
    covered: rest.covered.map((v, i) => v || !free[i]),
    sum: rest.values.reduce((s, v, i) => (v === null || !free[i] ? s : (s ?? 0) + v), steps === null ? (own?.sum ?? null) : (own?.sum ?? 0) + steps),
    posts: free.map((v, i) => v && rest.posts[i]),
    typed: !!own?.typed || (rest.typed && free.some((v, i) => v && (rest.covered[i] || rest.values[i] !== null))),
  }
}

/**
 * Likes, comments, shares and saves of each post together, for the days without one number for all of them. Likes alone are not enough.
 * The kinds that the network reports decide on which days this is known: a day on which one of them is missing would look like a drop.
 * What came by hand never decides. It lies on top, shared out evenly between two readings like every number of a post, and its first
 * reading of an older post is no growth. So one typed kind takes no other day away.
 */
function partsOf(read: (key: MetricKey) => Map<string, Track>, before: (post: string, kinds: MetricKey[]) => Reading | null): Map<string, Track> {
  const out = new Map<string, Track>()
  const all = PARTS.map((key) => ({ key, of: read(key) }))
  for (const [post, { account }] of all[0].of) {
    const kinds = all.flatMap(({ key, of }) => (of.has(post) ? [{ key, ...of.get(post)! }] : []))
    const ruling = kinds.filter((k) => (kinds.some((x) => x.said) ? k.said : k.key === 'likes'))
    const extra = kinds.filter((k) => !ruling.includes(k)).map((k) => ({ ...k, points: [k.base() ?? [], k.list].flat() }))
    const top = (day: Day) => extra.reduce((sum, k) => sum + along(k.points, day), 0)
    const known = (day: Day) => {
      const there = [...ruling, ...extra.filter((k) => k.points[0].day <= day && day <= k.points.at(-1)!.day)]
      return there.length > 1 && there.some((k) => k.key === 'likes')
    }
    const on = ruling.map((k) => new Map(k.list.map((r) => [r.day, r.value])))
    const list = ruling[0].list.filter((r) => known(r.day) && on.every((m) => m.has(r.day))).map(({ day }) => ({ day, value: on.reduce((sum, m) => sum + m.get(day)!, top(day)) }))
    if (!list.length) continue
    const hand = extra.some((k) => k.typed && k.points.length > 1)
    const base = () => {
      const first = before(post, ruling.map((k) => k.key))
      return first && known(first.day) ? { ...first, value: first.value + top(first.day) } : null
    }
    out.set(post, { account, list, base, typed: hand || ruling.some((k) => k.typed) })
  }
  return out
}
/** What a running total was on this day: shared out evenly between two readings, and the nearest one outside of them. */
function along(points: Reading[], day: Day): number {
  const next = points.findIndex((p) => p.day >= day)
  const [a, b] = [points[next - 1], points.at(next)!]
  return next < 1 || b.day === day ? b.value : a.value + ((b.value - a.value) * daysBetween(a.day, day)) / daysBetween(a.day, b.day)
}

/**
 * Networks give the people of 7 and of 28 days as one number. It is stored as reach:7 and reach:28 on the last of those days. For a period
 * of that length it is the answer. A longer period holds such days and reached at least as many people, so there it is the highest value.
 */
function loadPeople(ctx: Base, grid: Grid, ids: Set<string>, size: number) {
  for (const length of [7, 28]) {
    if (length > size) continue
    for (const row of ctx.db.all<{ subject_id: string; day: Day; value: number; source: string }>(
      "SELECT subject_id, day, value, source FROM metric_points WHERE brand_id=? AND subject='account' AND metric=? AND day>=? AND day<=? AND kind='day' ORDER BY day",
      ctx.brand, `reach:${length}`, addDays(grid.period.from, length - 1), grid.period.to,
    )) {
      const best = ids.has(row.subject_id) ? grid.best.get(row.subject_id)! : null
      if (best && row.value > (best.get('reach')?.value ?? -1)) best.set('reach', { value: row.value, day: row.day, days: length, typed: isTyped(row.source) })
    }
  }
  for (const row of ctx.db.all<{ subject_id: string; day: Day; value: number; source: string }>(
    "SELECT subject_id, day, value, source FROM metric_points WHERE brand_id=? AND subject='account' AND metric=? AND day>=? AND day<=? AND kind='day' ORDER BY day",
    ctx.brand, `reach:${size}`, addDays(grid.period.to, -4), grid.period.to,
  ))
    if (ids.has(row.subject_id)) grid.people.set(row.subject_id, { value: row.value, until: row.day, exact: row.day === grid.period.to, typed: isTyped(row.source) })
}

/* ---- From lines to one number ---- */

const count = (list: boolean[]) => list.reduce((n, v) => n + (v ? 1 : 0), 0)
const complete = (line: Line) => line.covered.every((v, i) => v && !line.open[i])

/** One number over the chosen accounts, with the period before, what is missing and whose numbers were typed. */
export function cellOf(key: MetricKey, all: Grid, old: Grid | null, accounts: AccountRef[]): Cell {
  const [now, before] = [gridFor(all, key), old && gridFor(old, key)]
  const cell = countCell(key, now, before, accounts)
  const one = cell.best && (cell.how === 'period' ? now.people.get(cell.best.account) : now.best.get(cell.best.account)?.get(key))
  const typed = cell.best ? (one?.typed ? [cell.best.account] : []) : typedIn(now, cell.from, basics(key))
  return typed.length ? { ...cell, typed } : cell
}
/** The accounts of which somebody typed at least one of these numbers. */
export const typedIn = (grid: Grid, ids: string[], keys: MetricKey[]) => ids.filter((id) => keys.some((k) => grid.lines.get(id)?.get(k)?.typed || (k === 'reach' && grid.people.get(id)?.typed)))

function countCell(key: MetricKey, now: Grid, before: Grid | null, accounts: AccountRef[]): Cell {
  const def = METRICS[key]
  const size = now.days.length
  const cell: Cell = { value: null, how: def.sum === 'add' ? 'sum' : def.sum === 'last' ? 'last' : def.sum === 'ratio' ? 'ratio' : 'best', before: null, fair: null, days: 0, of: 0, from: [], silent: [] }
  const talk = accounts.filter((a) => {
    const ok = reports(a.platform, key) || hasData(now, a.id, key)
    if (!ok) cell.silent.push(a.id)
    return ok
  })
  cell.of = talk.length * size
  if (def.sum === 'ratio') return ratioCell(cell, key, now, before, talk)
  if (def.sum === 'never') return peopleCell(cell, key, now, before, talk)
  for (const { id } of talk) {
    const line = now.lines.get(id)?.get(key)
    const last = before?.lines.get(id)?.get(key)
    const value = def.sum === 'last' ? line?.last : line?.sum
    const past = def.sum === 'last' ? last?.last : last?.sum
    if (past != null) cell.before = (cell.before ?? 0) + past
    if (line) cell.days += count(line.covered)
    if (value == null) continue
    cell.value = (cell.value ?? 0) + value
    cell.from.push(id)
    if (line!.posts.some(Boolean)) cell.posts = true
  }
  const pair = before && pairSums(now, before, talk, [key])
  if (pair) cell.fair = { now: pair.now[key]!, before: pair.before[key]!, days: pair.days, all: pair.all }
  return cell
}

/**
 * The sums of two periods over the same accounts and days: like with like. When every account reported everything in both, the whole
 * periods are compared. Otherwise only the days that both know for good are added up, and fewer than half of the days say too little to
 * call it a change. The numbers of the page, its rates and the own formulas all get their change here.
 */
export function pairSums(now: Grid, before: Grid, accounts: AccountRef[], keys: MetricKey[]): { now: Values; before: Values; days: number; all: boolean } | null {
  const flows = keys.filter((k) => METRICS[k].sum === 'add')
  const levels = keys.filter((k) => METRICS[k].sum !== 'add')
  const read = (grid: Grid, id: string) => {
    const lines = flows.map((k) => grid.lines.get(id)?.get(k))
    const level = levels.map((k) => levelOf(grid, id, k))
    return lines.every((l): l is Line => !!l && l.sum !== null) && level.every((v): v is number => v !== null) ? { lines, level } : null
  }
  const sides = accounts.map(({ id }) => ({ a: read(now, id), b: read(before, id) }))
  // What an account says about itself and what its posts collected are two different numbers, so one is never compared with the other.
  const alike = (a: Line, b: Line) => [...a.posts, ...b.posts].every((v) => v === a.posts[0])
  const all = sides.every(({ a, b }) => (!a && !b) || (a && b && [...a.lines, ...b.lines].every(complete) && a.lines.every((l, k) => alike(l, b.lines[k]))))
  const out = { now: {} as Values, before: {} as Values, days: 0, all }
  let known = 0
  let both = 0
  for (const { a, b } of sides) {
    const mine = a ? now.days.map((_, i) => a.lines.every((l) => l.values[i] !== null && !l.open[i])) : []
    known += count(mine)
    if (!a || !b) continue
    both++
    const shared = mine.map((ok, i) => ok && b.lines.every((l, k) => l.values[i] != null && !l.open[i] && l.posts[i] === a.lines[k].posts[i]))
    out.days += count(shared)
    const sum = (l: Line) => (all ? l.sum! : l.values.reduce<number>((s, v, i) => s + (shared[i] ? v! : 0), 0))
    for (const [side, { lines, level }] of [[out.now, a], [out.before, b]] as const) {
      flows.forEach((k, i) => (side[k] = (side[k] ?? 0) + sum(lines[i])))
      levels.forEach((k, i) => (side[k] = (side[k] ?? 0) + level[i]))
    }
  }
  if (!both || (flows.length && !all && (!out.days || out.days * 2 < known))) return null
  // The people of two accounts overlap, so there is no number for both together.
  if (both > 1) for (const k of levels) if (METRICS[k].sum === 'never') out.now[k] = out.before[k] = null
  return { ...out, days: !flows.length ? both : all ? now.days.length : out.days }
}

/** A level such as followers, or the people that a network counted itself for exactly this period. */
const levelOf = (grid: Grid, id: string, key: MetricKey): number | null => {
  if (METRICS[key].sum === 'last') return grid.lines.get(id)?.get(key)?.last ?? null
  const people = key === 'reach' ? grid.people.get(id) : undefined
  return people?.exact ? people.value : null
}

/** The last day for which these accounts know all of these numbers for good. Networks are late by a day or two, our own website is not. */
export function closedOn(grid: Grid, accounts: AccountRef[], keys: MetricKey[]): Day | null {
  const known = accounts
    .map(({ id }) => keys.map((k) => grid.lines.get(id)?.get(k)))
    .filter((lines): lines is Line[] => lines.every(Boolean))
    .map((lines) => grid.days.map((_, i) => lines.every((l) => l.covered[i] && !l.open[i])))
  // An account that stopped weeks ago must not take the others with it. Its days are missing in the sum anyway, and that is shown.
  const regular = known.filter((days) => count(days) * 2 >= grid.days.length)
  const last = grid.days.findLastIndex((_, i) => (regular.length ? regular : known).every((days) => days[i]))
  return known.length && last >= 0 ? grid.days[last] : null
}

/** Does this account have the number, or for a rate everything that it is worked out from? A file can hold more than its network reports by itself. */
const hasData = (grid: Grid, id: string, key: MetricKey) =>
  basics(key).every((part) => {
    const line = grid.lines.get(id)?.get(part)
    return !!line && (line.sum !== null || line.last !== null || line.covered.some(Boolean))
  })

function peopleCell(cell: Cell, key: MetricKey, now: Grid, before: Grid | null, accounts: AccountRef[]): Cell {
  const pick = (grid: Grid, how: How) => {
    let best: { value: number; account: string; day: Day; days?: number; until?: Day; post?: string } | null = null
    for (const { id } of accounts) {
      if (how === 'period') {
        const own = grid.people.get(id)
        if (own && (!best || own.value > best.value)) best = { value: own.value, account: id, day: own.until, ...(own.exact ? {} : { until: own.until }) }
      } else {
        const own = grid.best.get(id)?.get(key)
        if (own && (!best || own.value > best.value)) best = { ...own, account: id }
      }
    }
    return best
  }
  for (const { id } of accounts) {
    const line = now.lines.get(id)?.get(key)
    if (line) (cell.days += count(line.covered)), cell.from.push(id)
    else if (now.best.get(id)?.has(key)) cell.from.push(id)
  }
  // The network's own number for the whole period when there is one. Without it, the highest that is known; the two are never compared.
  const whole = key === 'reach' ? pick(now, 'period') : null
  const how: How = whole ? 'period' : 'best'
  const found = whole ?? pick(now, 'best')
  if (!found) return cell
  cell.how = how
  cell.value = found.value
  cell.best = { account: found.account, day: found.day, ...(found.days ? { days: found.days } : {}), ...(found.until ? { until: found.until } : {}) }
  const past = before && pick(before, how)
  if (past) {
    cell.before = past.value
    // The same account and as many days in both periods; otherwise this would compare two networks, or a day with a month.
    if (past.account === found.account && past.days === found.days) cell.fair = { now: found.value, before: past.value, days: 1, all: true }
  }
  return cell
}

/**
 * Sums of several numbers over the same accounts and the same days. An account that lacks one of them is left out completely:
 * otherwise clicks of one network would be divided by the impressions of another.
 */
export function together(grid: Grid, accounts: AccountRef[], keys: MetricKey[]): { values: Values; from: string[]; days: number } {
  const values: Values = {}
  const from: string[] = []
  let days = 0
  for (const { id } of accounts) {
    const lines = keys.map((k) => grid.lines.get(id)?.get(k))
    const people = keys.map((k) => (METRICS[k].sum === 'never' ? levelOf(grid, id, k) : undefined))
    if (keys.some((_, i) => (people[i] === undefined ? !lines[i] || (lines[i]!.sum === null && lines[i]!.last === null) : people[i] === null))) continue
    const flows = lines.filter((l, i): l is Line => !!l && METRICS[keys[i]].sum === 'add')
    const same = flows.every((l) => l.covered.every((v, i) => v === flows[0].covered[i]))
    const shared = grid.days.map((_, i) => flows.every((l) => l.values[i] !== null))
    if (!same && !shared.some(Boolean)) continue
    keys.forEach((k, i) => {
      const line = lines[i]
      const value = people[i] ?? (METRICS[k].sum === 'last' ? line!.last! : same ? line!.sum! : line!.values.reduce<number>((s, v, d) => s + (shared[d] ? v! : 0), 0))
      values[k] = (values[k] ?? 0) + value
    })
    from.push(id)
    days += flows.length ? count(same ? flows[0].covered : shared) : grid.days.length
  }
  // The people of two accounts overlap, so there is no number for both together.
  if (from.length > 1) for (const k of keys) if (METRICS[k].sum === 'never') values[k] = null
  return { values, from, days }
}

function ratioCell(cell: Cell, key: MetricKey, now: Grid, before: Grid | null, accounts: AccountRef[]): Cell {
  const { top, bottom } = METRICS[key].parts!
  const work = (grid: Grid) => {
    const { values, from, days } = together(grid, accounts, [...top, bottom])
    const under = values[bottom]
    return { value: under ? top.reduce((s, k) => s + (values[k] ?? 0), 0) / under : null, from, days }
  }
  const mine = work(now)
  cell.value = mine.value
  cell.from = mine.from
  cell.days = mine.days
  if (before && mine.value !== null) {
    cell.before = work(before).value
    const pair = pairSums(now, before, accounts, [...top, bottom])
    const [a, b] = pair ? [ratio(key, pair.now), ratio(key, pair.before)] : [null, null]
    if (a !== null && b !== null) cell.fair = { now: a, before: b, days: pair!.days, all: pair!.all }
  }
  return cell
}
