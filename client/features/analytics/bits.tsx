import type { ReactNode } from 'react'
import { useQuery } from '../../app/router.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { periodOf, today } from '../../ui/dates.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Popover } from '../../ui/overlay.tsx'
import { Delta } from '../../ui/data.tsx'
import { cx } from '../../ui/controls.tsx'
import { COLORS } from '../../charts/scale.ts'
import { METRICS, isMetric, type Unit } from '../../../shared/metrics.ts'
import { MISSING, decimal, duration, idr, idrShort, num, numShort, percent, plain, times } from '../../../shared/money.ts'
import { amountOf, partsOf } from '../../../shared/formula.ts'
import { dayLabel, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { COMPARE, COST_KEYS, comparison, isStreamKey, type Cell, type Compare, type CustomMetric, type Period, type Report, type ReportAccount } from '../../../shared/analytics.ts'

/** A number in the words of its unit. `short` is for axes and small places. */
export function say(value: number | null | undefined, unit: Unit, short = false): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  if (unit === 'idr') return short ? idrShort(value) : idr(value)
  if (unit === 'percent') return percent(value)
  if (unit === 'times') return times(value)
  if (unit === 'ms') return Math.abs(value) >= 10 * 3600_000 ? t('{n} h', { n: (short ? numShort : num)(value / 3600_000) }) : duration(value)
  if (short) return numShort(value)
  return plain(value)
}
/** Growth can go both ways, so it carries its sign. */
export const signed = (key: string, value: number | null | undefined, unit: Unit, short = false) => (key === 'growth' && value != null && value > 0 ? '+' : '') + say(value, unit, short)

export type Word = { key: string; label: string; about: string; unit: Unit; good?: 'up' | 'down'; custom?: CustomMetric }
/** What a number is called and what it means, for the built-in ones and for our own. */
export function wordOf(key: string, custom: CustomMetric[] = []): Word {
  if (isMetric(key)) return { key, label: t(METRICS[key].label), about: t(METRICS[key].about), unit: METRICS[key].unit, good: METRICS[key].good }
  const own = custom.find((m) => m.id === key)
  return own ? { key, label: own.name, about: own.note || inWords(own.formula), unit: own.unit, good: own.good || undefined, custom: own } : { key, label: MISSING, about: '', unit: 'number' }
}
/** 'saves / views * 1000' becomes 'Saves ÷ Views × 1.000'. */
export const inWords = (formula: string) =>
  partsOf(formula)
    .map((part) => {
      const [name, amount] = [part.toLowerCase(), amountOf(part)]
      return isMetric(name) ? t(METRICS[name].label) : amount !== null ? decimal(amount, 2) : part === '*' ? '×' : part === '/' ? '÷' : part
    })
    .join(' ')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')

export const platformName = (platform: string) => PLATFORMS[platform as Platform]?.name ?? platform
export const colourOf = (account: { place: number }) => COLORS[account.place % COLORS.length]
export const nameOf = (a: { platform: string; handle: string }) => `${platformName(a.platform)} ${a.handle}`
/** '@zerofoods.id' is enough when no other account of the same name is around. */
export const shortName = (a: ReportAccount, all: ReportAccount[]) => (all.filter((x) => x.platform === a.platform).length > 1 ? nameOf(a) : platformName(a.platform))
/** A campaign by its code and name. The part of the brand that belongs to no campaign stands in the same lists. */
export const campaignName = (id: string, label: string) => (id === NO_CAMPAIGN ? t('Without a campaign') : label)
/** Formats go by one name here, also when two networks call them differently. */
const FORMATS: Record<string, string> = { feed: 'Post', carousel: 'Carousel', reel: 'Reel', story: 'Story', short: 'Short', video: 'Video', text: 'Text' }
export const formatName = (format: string) => t(FORMATS[format] ?? format)

export const plainDay = (day: Day, weekday = false) => dayLabel(day, lang(), today(), weekday)

/* ---- The question that the page asks, kept in the address ---- */

export type Filters = Period & { compare: Compare; accounts: string[]; formats: string[]; campaign: string }
export function useFilters() {
  const [query, change] = useQuery()
  const compare = query.get('compare') as Compare
  const list = (name: string) => (query.get(name) ?? '').split(',').filter(Boolean)
  const filters: Filters = {
    ...periodOf(query),
    compare: COMPARE.includes(compare) ? compare : 'before',
    accounts: list('accounts'),
    formats: list('formats'),
    campaign: query.get('campaign') ?? '',
  }
  const set = (next: Partial<Filters>) =>
    change({
      ...(next.from ? { from: next.from } : {}),
      ...(next.to ? { to: next.to } : {}),
      ...(next.compare ? { compare: next.compare === 'before' ? null : next.compare } : {}),
      ...(next.accounts ? { accounts: next.accounts.join(',') } : {}),
      ...(next.formats ? { formats: next.formats.join(',') } : {}),
      ...(next.campaign !== undefined ? { campaign: next.campaign } : {}),
    })
  return { filters, set, query, change }
}
/** The same question for the server. The order is fixed, so equal questions have equal addresses. */
export function askText(f: Filters, more: Record<string, string | undefined> = {}): string {
  const out = new URLSearchParams({ from: f.from, to: f.to, compare: f.compare })
  if (f.accounts.length) out.set('accounts', f.accounts.join(','))
  if (f.formats.length) out.set('formats', f.formats.join(','))
  if (f.campaign) out.set('campaign', f.campaign)
  for (const [key, value] of Object.entries(more)) if (value) out.set(key, value)
  return '?' + out.toString()
}
export const beforeLabel = (f: Period & { compare: Compare }) => {
  const old = comparison(f, f.compare)
  return old ? `${plainDay(old.from)} – ${plainDay(old.to)}` : ''
}

/* ---- Marks ---- */

/** Higher or lower than before, over the days that both periods know. */
export const Change = ({ cell, word }: { cell: Cell; word: Word }) => (cell.fair ? <Delta now={cell.fair.now} before={cell.fair.before} good={word.good} whole={word.key === 'growth'} /> : null)

/** What the change stands on, so that everybody can work it out again. */
export function Against({ cell, word }: { cell: Cell; word: Word }) {
  const words = (value: number) => signed(word.key, value, word.unit)
  if (!cell.fair) return <>{t('There is nothing to compare with: too few days are known in both periods.')}</>
  if (cell.fair.all) return <>{t('Before: {value}.', { value: words(cell.before ?? cell.fair.before) })}</>
  return <>{t('The change only compares days that both periods know: {now} now and {before} before.', { now: words(cell.fair.now), before: words(cell.fair.before) })}</>
}

/** How complete a number is: a full ring means that every account reported every day. */
function Ring({ part }: { part: number }) {
  const length = 2 * Math.PI * 4.5
  return (
    <svg className={cx('an-ring', part < 0.7 && 'is-low')} width={12} height={12} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx={6} cy={6} r={4.5} />
      <circle cx={6} cy={6} r={4.5} strokeDasharray={`${Math.max(0.06, Math.min(1, part)) * length} ${length}`} transform="rotate(-90 6 6)" />
    </svg>
  )
}

/** How many of the days are known, when it is not all of them. */
export function Part({ cell }: { cell: Cell }) {
  const part = cell.of ? cell.days / cell.of : 1
  if (cell.value === null || part >= 0.995) return null
  return (
    <span className="an-part" title={t('{n} of {of} days are known', { n: cell.days, of: cell.of })}>
      <Ring part={part} />
      {Math.min(99, Math.round(part * 100))}%
    </span>
  )
}

/** Visits, orders and money belong to the brand, not to one account. */
export const isBrandWide = (key: string) => !isMetric(key) || (METRICS[key].from !== 'platform' && !['engagement', 'ctr', 'avg_watch_ms', 'completion'].includes(key))

/**
 * Why a number has no value when the filters are the reason: followers belong to an account, orders to links and campaigns, and a new
 * campaign may have no posts or links yet. A period without a live has nothing to say about lives.
 */
export function whyNone(key: string, filters: Filters, report: Report): { short: string; long: string } | null {
  if (!isMetric(key)) return null
  if (isStreamKey(key)) {
    if (filters.formats.length) return { short: t('not by format'), long: t('A live has no format, so its numbers cannot be split by format.') }
    return report.totals[key]?.lives?.all
      ? { short: t('not written down'), long: t('Nobody wrote this down for the lives of this period, so it is unknown and not zero.') }
      : { short: t('no live'), long: t('There was no live in this period that could have this number.') }
  }
  if (filters.accounts.length && COST_KEYS.includes(key)) return { short: t('not by account'), long: t('Costs belong to campaigns and not to an account.') }
  if (report.totals[key]?.unassigned) return { short: t('not assigned yet'), long: t('What a campaign costs is unknown until somebody assigns a cost to it in Executive.') }
  const wide = isBrandWide(key)
  const none = wide
    ? report.chosen.links === 0 && { short: t('no links yet'), long: t('Visits and orders are only counted through links, and this choice has none yet.') }
    : report.chosen.posts === 0 && { short: t('no posts yet'), long: t('No post of this choice is live yet.') }
  if (!filters.formats.length && !filters.campaign) return none || null
  if (filters.formats.length && isBrandWide(key)) return { short: t('not by format'), long: t('Visits, orders and money cannot be split by format.') }
  if (!['followers', 'growth', 'unfollows'].includes(key)) return none || null
  return { short: filters.formats.length ? t('not by format') : t('not by campaign'), long: t('This number belongs to a whole account, so it cannot be split by format or campaign.') }
}

/** What stands behind one number: its meaning, how it came together, which days are known and what it was compared with. */
export function Behind({ word, cell, report, apart }: { word: Word; cell: Cell | undefined; report: Report; apart?: string }) {
  const accounts = report.accounts.filter((a) => a.cells[word.key] || cell?.from.includes(a.id) || cell?.silent.includes(a.id))
  const wide = isBrandWide(word.key)
  const best = cell?.best && report.accounts.find((a) => a.id === cell.best!.account)
  const lives = cell?.value != null && cell.lives
  const lines = wide || apart || lives ? [] : accounts.filter((a) => !cell?.silent.includes(a.id)).map((a) => ({ a, known: a.cells[word.key]?.days ?? 0, of: a.cells[word.key]?.of ?? report.days }))
  const silent = wide || apart ? [] : accounts.filter((a) => cell?.silent.includes(a.id))
  return (
    <div className="an-behind">
      <strong>{word.label}</strong>
      {cell?.value != null && word.unit === 'idr' && <b className="mono">{signed(word.key, cell.value, word.unit)}</b>}
      <p>{word.about}</p>
      {word.custom && word.custom.note && <p className="faint">{inWords(word.custom.formula)}</p>}
      {word.custom?.notes.map((text) => <p key={text}>{t(text)}</p>)}
      {best && cell?.how === 'period' && <p>{t('Counted by {name} itself for the whole period until {day}. Other networks may have reached the same people.', { name: nameOf(best), day: plainDay(cell.best!.until ?? cell.best!.day) })}</p>}
      {best && cell?.how === 'top' && <p>{t('The highest live was on {day}, {name}.', { day: plainDay(cell.best!.day), name: nameOf(best) })}</p>}
      {best && cell?.how === 'best' && (
        <p>
          {lives
            ? t('At least this many: the best live was on {day}, {name}. The same person can watch two lives.', { day: plainDay(cell.best!.day), name: nameOf(best) })
            : cell.best!.days
              ? t('At least this many: {name} counted them in {n} days until {day}. It gives no number for the whole period.', { name: nameOf(best), n: cell.best!.days, day: plainDay(cell.best!.day) })
              : t('At least this many: the best single day was {day} on {name}. People of two days cannot be added.', { day: plainDay(cell.best!.day), name: nameOf(best) })}
        </p>
      )}
      {cell?.posts && report.basis === 'accounts' && <p>{t('Added up from the posts for the days on which there is no number for the whole account.')}</p>}
      {cell?.value == null && <p>{apart ? apart : silent.length && !lines.some((l) => l.known) ? t('None of the chosen networks reports this.') : t('Nobody reported this for the period, so it is unknown and not zero.')}</p>}
      {lives && (
        <ul>
          <li>
            <span>{t('Lives with this number')}</span>
            <b className={cx('mono', lives.known < lives.all && 't-amber')}>{t('{n} of {of}', { n: lives.known, of: lives.all })}</b>
          </li>
        </ul>
      )}
      {!!lines.length && (
        <ul>
          {lines.map(({ a, known, of }) => (
            <li key={a.id}>
              <i className="an-dot" style={{ background: colourOf(a) }} />
              <span className="clip">{shortName(a, report.accounts)}</span>
              <b className={cx('mono', known < of && 't-amber')}>{t('{n} of {of} days', { n: known, of })}</b>
            </li>
          ))}
        </ul>
      )}
      {wide && cell?.value != null && cell.days < cell.of && (
        <ul>
          <li>
            <span>{t('Days with numbers')}</span>
            <b className="mono t-amber">{t('{n} of {of} days', { n: cell.days, of: cell.of })}</b>
          </li>
        </ul>
      )}
      {!!silent.length && <p className="faint">{t('Not reported by {names}.', { names: silent.map((a) => shortName(a, report.accounts)).join(', ') })}</p>}
      {cell?.typed && <p>{t('Partly typed in: {names}.', { names: report.accounts.filter((a) => cell.typed!.includes(a.id)).map((a) => shortName(a, report.accounts)).join(', ') })}</p>}
      {report.before && cell?.value != null && (
        <p className="faint">
          <Against cell={cell} word={word} />
        </p>
      )}
    </div>
  )
}

/** The small round button that opens an explanation. */
export function Info({ label, open, setOpen, children }: { label: string; open: HTMLElement | null; setOpen: (anchor: HTMLElement | null) => void; children: ReactNode }) {
  return (
    <>
      <button type="button" className="why" aria-label={t('What is {name}?', { name: label })} aria-expanded={!!open} onClick={(e) => (e.stopPropagation(), setOpen(open ? null : e.currentTarget))}>
        <Icon name="info" />
      </button>
      {open && (
        <Popover anchor={open} close={() => setOpen(null)} label={label}>
          {children}
        </Popover>
      )}
    </>
  )
}

/** Saves a file that the server makes. */
export function saveFrom(address: string) {
  const link = document.createElement('a')
  link.href = address
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}

export const postsWord = (n: number) => tn(n, '{n} post', '{n} posts')
export { num, percent, times, decimal, MISSING }
