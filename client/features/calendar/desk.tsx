import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../app/i18n.ts'
import { Page } from '../../app/shell.tsx'
import { Button, IconButton, Search, Segmented, Select, cx } from '../../ui/controls.tsx'
import { MonthGrid } from '../../ui/dates.tsx'
import { Dialog, Popover } from '../../ui/overlay.tsx'
import { Ready } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { addDays, weekStart, type Day } from '../../../shared/time.ts'
import { useAnchor } from './anchor.ts'
import { Tip } from './item.tsx'
import { Alert, Headline, States, StatusChips, Todo, Tray } from './lead.tsx'
import { byDay, momentOf, monthWeek, weeksBetween } from './plan.ts'
import type { Calendar } from './use-calendar.tsx'
import { OneWeek, Weeks } from './weeks.tsx'
import { dayWords, foundWords, monthsWords } from './words.ts'

/** The names of the days stay on top while the weeks scroll. */
const NAMES = 30

/** Below this width of the panel, what waits goes above the weeks instead of beside them, so that the days keep their room. */
const BESIDE = 960
/** The width of the panel. With another width the days get another height, so the page is drawn again and keeps its week on top. */
function useWidth(root: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(innerWidth - 258)
  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => setWidth(el.clientWidth)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [root])
  return width
}

const FOLD = 'zfm-calendar'
/** Only the calendar, without what stands beside it. This browser remembers the choice. */
function useFold(root: React.RefObject<HTMLElement | null>): [boolean, () => void] {
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD) === 'only')
  const turned = useRef(false)
  const turn = () => {
    localStorage.setItem(FOLD, folded ? 'all' : 'only')
    turned.current = true
    setFolded(!folded)
  }
  // The button goes to another place, and whoever pressed it with a key goes with it.
  useLayoutEffect(() => {
    if (turned.current) root.current?.querySelector<HTMLElement>('.pl-fold')?.focus({ preventScroll: true })
  }, [folded])
  return [folded, turn]
}

export function Desk({ calendar: c }: { calendar: Calendar }) {
  const { today, filters, setFilters, tools } = c
  const narrow = useWidth(c.root) < BESIDE
  const [folded, turn] = useFold(c.root)
  const [lists, setLists] = useState(false)
  const closeLists = useCallback(() => setLists(false), [])
  const view = c.query.get('view') === 'week' ? 'week' : 'month'
  const thisWeek = weekStart(today)
  const [week, setWeekState] = useState<Day>(c.memory.week)
  const [last, setLast] = useState<Day>(addDays(c.memory.week, 21))
  const [picker, setPicker] = useState<HTMLElement | null>(null)
  const closePicker = useCallback(() => setPicker(null), [])
  const area = useRef<HTMLDivElement>(null)
  const lead = useRef<HTMLDivElement>(null)
  c.scroller.current = () => area.current

  const anchor = useAnchor({
    area: () => (view === 'month' ? area.current : null),
    start: c.memory.anchor ?? { key: c.memory.week, top: NAMES },
    inset: NAMES,
    onSeen: (first, end) => {
      setWeekState((old) => (old === first ? old : first))
      setLast((old) => (old === end ? old : end))
    },
  })
  const frame = useRef(0)
  const onScroll = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => (anchor.note(), (c.keep.anchor = anchor.now()), (c.keep.week = anchor.now().key)))
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  // The column on the left is where it was, too.
  useLayoutEffect(() => {
    if (lead.current && c.memory.lead) lead.current.scrollTop = c.memory.lead
  }, [])

  const [, draw] = useState(0)
  const to = (target: Day, smooth = true) => {
    const start = weekStart(target)
    setWeekState(start)
    c.keep.week = start
    // Enough weeks below it, so that it can go to the top of the tallest window.
    c.reach(start, 2, Math.max(8, Math.ceil(innerHeight / 128)))
    anchor.jump(start, smooth)
    draw((n) => n + 1)
  }
  const step = (by: 1 | -1) => to(view === 'week' ? addDays(week, 7 * by) : monthWeek(week, by))
  const setView = (next: 'month' | 'week') => {
    // The week that somebody looks at stays the same one. In the month view the current week goes first when it is in sight.
    const target = next === 'week' && week <= thisWeek && thisWeek <= last ? thisWeek : week
    to(target, false)
    c.change({ view: next === 'week' ? 'week' : null, day: null })
  }

  const weeks = useMemo(() => weeksBetween(c.window.from, c.window.to), [c.window])
  const undated = c.days.get('') ?? []
  // The lists of the left column follow the account, the campaign and the words, and not the status, because they are about several.
  const label = monthsWords(week, addDays(view === 'week' ? week : last, 6))
  const fold = <IconButton icon={folded ? 'shrink' : 'expand'} className="pl-fold" bare small label={folded ? t('Show everything') : t('Show only the calendar')} aria-expanded={!folded} aria-controls="pl-beside" onClick={turn} />
  const headline = <Headline todo={c.todo} back={c.back} posts={c.inFilter} open={c.unscheduled} filtered={c.filtered} tools={tools} onNew={() => c.onNew()} onStart={c.start} fold={fold} />

  return (
    <Page title={t('Calendar')} flush>
      <div className={cx('pl', 'is-desk', narrow && 'is-narrow', folded && 'is-folded')} ref={c.root} {...c.listen}>
        {narrow || folded ? (
          <aside className="pl-band" id="pl-beside" data-calm aria-label={t('What waits')}>
            <Ready of={c.board} wait={<i className="pl-band-wait" />}>
              {() => (
                <>
                  {headline}
                  <Alert posts={c.inFilter} open={c.unscheduled} now={c.now} onOpen={() => setLists(true)} />
                  {(undated.length > 0 || tools.held) && (
                    <button type="button" className={cx('chip', 'pl-undated', c.held?.day === '' && c.held.goal?.kind === 'move' && 'is-over')} data-day="" data-calm aria-haspopup="dialog" onClick={(event) => undated.length > 0 && c.setMore({ day: '', anchor: event.currentTarget })}>
                      {t('No date yet')}
                      {undated.length > 0 && <b>{undated.length}</b>}
                    </button>
                  )}
                  {!folded && (
                    <div className="pl-chips" role="group" aria-label={t('Show only')}>
                      <StatusChips counts={c.counts} value={filters.status} onChange={(status) => setFilters({ status })} />
                    </div>
                  )}
                </>
              )}
            </Ready>
          </aside>
        ) : (
          <aside className="pl-lead" id="pl-beside" aria-label={t('What waits')} ref={lead} onScroll={(event) => (c.keep.lead = event.currentTarget.scrollTop)}>
            <Ready of={c.board} wait={<LeadBones />}>
              {() => (
                <>
                  {headline}
                  <States counts={c.counts} changed={c.todo.filter((post) => post.changed).length} value={filters.status} onChange={(status) => setFilters({ status })} />
                  <Todo posts={c.inFilter} open={c.unscheduled} tools={tools} />
                  <Tray posts={undated} tools={tools} over={c.held?.day === '' && c.held.goal?.kind === 'move'} />
                </>
              )}
            </Ready>
          </aside>
        )}
        <section className={cx('pl-board', !c.complete && 'is-loading')} aria-label={t('Calendar')}>
          <header className="pl-bar">
            <div className="pl-steps">
              <IconButton icon="back" small label={view === 'week' ? t('Previous week') : t('Previous month')} onClick={() => step(-1)} />
              <IconButton icon="next" small label={view === 'week' ? t('Next week') : t('Next month')} onClick={() => step(1)} />
              <button type="button" className="pl-month" aria-haspopup="dialog" title={t('Go to a date')} onClick={(event) => setPicker(event.currentTarget)}>
                <h2 aria-live="polite">{label}</h2>
                <Icon name="down" />
              </button>
              <Button small disabled={week === thisWeek} onClick={() => to(today)}>
                {t('Today')}
              </Button>
            </div>
            <div className="pl-filters">
              <AccountFilter calendar={c} />
              {c.campaigns.length > 0 && <CampaignFilter calendar={c} />}
              <Search small value={filters.q} onChange={(q) => setFilters({ q })} placeholder={t('Search')} />
              <Segmented label={t('Show')} value={view} onChange={setView} options={[{ value: 'month', label: t('Month') }, { value: 'week', label: t('Week') }]} />
            </div>
          </header>
          {c.filtered && <Found calendar={c} from={week} to={view === 'week' ? addDays(week, 6) : addDays(last, 6)} go={to} />}
          {c.board.data === undefined && c.board.error ? (
            <Ready of={c.board}>{() => null}</Ready>
          ) : view === 'week' ? (
            <OneWeek week={week} posts={c.days} today={today} tools={c.dayTools} area={area} />
          ) : (
            <Weeks weeks={weeks} posts={c.days} today={today} tools={c.dayTools} area={area} onScroll={onScroll} earlier={() => c.reach(weeks[0], 4, 0)} later={() => c.reach(weeks.at(-1)!, 0, 4)} />
          )}
        </section>
        {c.tip && <Tip post={c.posts.find((post) => post.id === c.tip!.post.id) ?? c.tip.post} now={c.now} box={c.tip.box} />}
      </div>
      {picker && (
        <Popover anchor={picker} close={closePicker} label={t('Go to a date')}>
          <MonthGrid value={week} onPick={(day) => (closePicker(), to(day))} />
        </Popover>
      )}
      {lists && (
        <Dialog title={t('Needs attention')} close={closeLists}>
          <div className="pl-sheet">
            <Todo posts={c.inFilter} open={c.unscheduled} tools={tools} />
          </div>
        </Dialog>
      )}
      {c.layers}
    </Page>
  )
}

const LeadBones = () => (
  <div className="pl-bones" role="status" aria-label={t('Loading')}>
    <i style={{ width: '70%', height: 26 }} />
    <i style={{ width: '90%' }} />
    <i style={{ height: 40, borderRadius: 99 }} />
    <i style={{ height: 40, borderRadius: 99 }} />
    {Array.from({ length: 7 }, (_, i) => (
      <i key={i} style={{ marginTop: i === 4 ? 14 : 0 }} />
    ))}
  </div>
)

/** All accounts of one network, or one account of it. */
export function AccountFilter({ calendar: { accounts, found, filters, setFilters }, small = true, label }: { calendar: Calendar; small?: boolean; label?: string }) {
  const networks = [...new Set(accounts.map((account) => account.platform))]
  const options = networks.flatMap((platform: Platform) => {
    const own = accounts.filter((account) => account.platform === platform)
    const { name } = PLATFORMS[platform]
    if (own.length === 1) return [{ value: own[0].id, label: `${name} · ${own[0].handle}` }]
    // Several of one network stand under its name, so that their own names are readable in the small field.
    return [{ value: platform as string, label: t('All of {platform}', { platform: name }), group: name }, ...own.map((account) => ({ value: account.id, label: account.handle, group: name }))]
  })
  // The overview leads to the posts of an account that somebody removed. It is in no list any more, but its posts know its name.
  const removed = accounts.length > 0 && !accounts.some((account) => account.id === filters.account) && found.find((post) => post.accountId === filters.account)
  if (removed) options.push({ value: removed.accountId, label: t('{handle} is removed', { handle: `${PLATFORMS[removed.platform].name} · ${removed.handle}` }) })
  // A link to a whole network also fits when the network has only one account.
  const [only, another] = accounts.filter((account) => account.platform === filters.account)
  return <Select small={small} label={label} aria-label={label ? undefined : t('Account')} value={only && !another ? only.id : filters.account} onChange={(account) => setFilters({ account })} options={options} empty={t('All accounts')} className={cx(filters.account && 'is-set')} />
}
export function CampaignFilter({ calendar: { campaigns, filters, setFilters }, small = true, label }: { calendar: Calendar; small?: boolean; label?: string }) {
  const chosen = campaigns.find((campaign) => campaign.id === filters.campaign || campaign.code === filters.campaign)
  return <Select small={small} label={label} aria-label={label ? undefined : t('Campaign')} value={chosen?.id ?? ''} onChange={(campaign) => setFilters({ campaign })} options={campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))} empty={t('All campaigns')} className={cx(filters.campaign && 'is-set')} />
}

export const SearchAgain = ({ calendar: { search } }: { calendar: Calendar }) => (
  <Button small busy={search.loading} onClick={() => void search.reload()}>
    {t('Try again')}
  </Button>
)

/** What a filter found, also in weeks that are far away, and the way there. */
function Found({ calendar: c, from, to, go }: { calendar: Calendar; from: Day; to: Day; go: (day: Day) => void }) {
  const { found, total, filters } = c
  const dated = byDay(found.filter((post) => momentOf(post) !== null))
  const days = [...dated.keys()].sort()
  const here = days.filter((day) => day >= from && day <= to).length
  const before = days.filter((day) => day < from).at(-1)
  const after = days.find((day) => day > to)
  const near = after ?? before
  return (
    <div className="pl-found" role="status">
      <span className="clip">
        {c.lost ? (
          c.search.error!.message
        ) : total === null ? (
          t('Searching…')
        ) : (
          <>
            <b>{total ? foundWords(filters, total) : t('No post fits these filters.')}</b>
            {total > 0 && !here && near && ' · ' + t('none in these weeks, the nearest is on {day}', { day: dayWords(near) })}
          </>
        )}
      </span>
      <span className="pl-found-go">
        {c.lost && <SearchAgain calendar={c} />}
        <IconButton icon="up" small bare label={t('Earlier posts')} disabled={!before} onClick={() => before && go(before)} />
        <IconButton icon="down" small bare label={t('Later posts')} disabled={!after} onClick={() => after && go(after)} />
        <Button small icon="close" onClick={c.clear}>
          {t('Clear filters')}
        </Button>
      </span>
    </div>
  )
}
