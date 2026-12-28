import type { ReactNode } from 'react'
import { useGo } from '../../app/session.tsx'
import { Link } from '../../app/router.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Dot, Empty } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { cx } from '../../ui/controls.tsx'
import { Thumb } from '../../ui/media.tsx'
import { today } from '../../ui/dates.tsx'
import { decimal, idrShort, numShort, times } from '../../../shared/money.ts'
import { METRICS } from '../../../shared/metrics.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import type { CampaignResult, DayPlan, PostResult } from '../../../shared/overview.ts'
import type { Attention } from '../../../shared/types.ts'
import type { PostCard } from '../../../shared/posts.ts'
import { addDays, clockOf, dayLabel, weekdayName } from '../../../shared/time.ts'
import { dateWords, whenWords } from '../calendar/words.ts'

const TONE = { red: 'red', amber: 'amber', info: undefined } as const
const WORD = { red: 'Urgent', amber: 'Soon', info: 'When you have time' } as const

/** The moment and the day of a to-do, in the words of whoever reads it. */
const varsOf = (item: Attention) => ({ ...item.vars, ...(item.at && { when: whenWords(item.at) }), ...(item.day && { day: dateWords(item.day) }) })

/** One thing to do: a dot that says how urgent, what it is, and the button that leads there. */
export function Todo({ items, empty, base }: { items: Attention[]; empty?: ReactNode; base?: string }) {
  if (!items.length) return <>{empty ?? <Empty small icon="check" title={t('Nothing needs you right now.')} />}</>
  return (
    <ul className="ov-todo">
      {items.map((item) => (
        <li key={item.key}>
          <Link to={(base ?? '') + item.to}>
            <Dot tone={TONE[item.level]} ring={item.level === 'info'} />
            <span className="grow">
              <strong>
                <span className="sr">{t(WORD[item.level])}: </span>
                {t(item.title, varsOf(item))}
              </strong>
              {item.note && <small>{t(item.note, varsOf(item))}</small>}
            </span>
            <em>
              {t(item.action ?? 'Open')}
              <Icon name="next" />
            </em>
          </Link>
        </li>
      ))}
    </ul>
  )
}

const mark = (post: PostCard) => (post.board === 'live' ? 'mint' : post.board === 'scheduled' ? 'cyan' : post.board === 'failed' ? 'red' : post.board === 'approved' ? undefined : 'amber')
const STATE = { draft: 'Draft', review: 'To review', sent_back: 'Sent back', hold: 'On hold', approved: 'Approved', scheduled: 'Scheduled', live: 'Live', failed: 'Not sent' } as const

/** The coming seven days. An empty day is an invitation, not a hole. */
export function Week({ days, onNew }: { days: DayPlan[]; onNew?: (day: string) => void }) {
  const go = useGo()
  const now = today()
  const l = lang()
  return (
    <ol className="ov-week">
      {days.map(({ day, posts, lives }) => (
        <li key={day} className={cx(day === now && 'is-today')}>
          <Link to={go(`/calendar?day=${day}`)} className="ov-day" aria-label={dayLabel(day, l, now, true)}>
            <small>{day === now ? t('Today') : day === addDays(now, 1) ? t('Tomorrow') : weekdayName(day, l, true)}</small>
            <b>{Number(day.slice(8))}</b>
          </Link>
          <div className="ov-items">
            {posts.slice(0, 5).map((post) => (
              <Link key={post.id} to={go(`/review/${post.id}?from=overview`)} className="ov-item" aria-label={`${post.title}, ${PLATFORMS[post.platform].name} ${post.handle}, ${post.scheduledAt ? clockOf(post.scheduledAt) : ''}, ${t(STATE[post.board])}`} title={`${post.scheduledAt ? clockOf(post.scheduledAt) + ' · ' : ''}${post.handle} · ${t(STATE[post.board])}`}>
                <Thumb media={post.cover}>
                  <i>
                    <PlatformIcon platform={post.platform} />
                  </i>
                </Thumb>
                <Dot tone={mark(post)} ring={post.board === 'approved'} />
              </Link>
            ))}
            {posts.length > 5 && <Link to={go(`/calendar?day=${day}`)} className="ov-more">+{posts.length - 5}</Link>}
            {lives.map((live) => (
              <Link key={live.id} to={go(`/live/${live.id}`)} className="ov-live">
                <Icon name="live" />
                {clockOf(live.at)}
              </Link>
            ))}
            {!posts.length && !lives.length && <span className="faint">{t('Nothing planned')}</span>}
          </div>
          {onNew && (
            <button type="button" className="ov-plus" onClick={() => onNew(day)} aria-label={t('New post on {day}', { day: dayLabel(day, l, now, true) })}>
              <Icon name="plus" />
            </button>
          )}
        </li>
      ))}
    </ol>
  )
}

export function BestPosts({ items }: { items: PostResult[] }) {
  const go = useGo()
  return (
    <ul className="ov-best">
      {items.map(({ post, value, times: n, sample }) => (
        <li key={post.id}>
          <Link to={go(`/analytics/post/${post.id}`)}>
            <Thumb media={post.cover} count={post.mediaCount} />
            <span className="grow">
              <strong className="clip">{post.title}</strong>
              <small className="row tight">
                <PlatformIcon platform={post.platform} named />
                {tn(value, '{views} view', '{views} views', { views: numShort(value) })}
              </small>
            </span>
            <span className="ov-times" title={t('Compared with the middle of {n} posts of the same kind on this account', { n: sample })}>
              <b>{decimal(n)}×</b>
              <small>{t('the usual')}</small>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Why a campaign is on the list, in one sentence that also says what to do. */
export function verdictOf({ judged, values }: CampaignResult): string {
  const roas = times(judged.roas)
  if (judged.verdict === 'loses') {
    if (!values.orders) return t('Spent money without a paid order. Pause it and check the link, the page and the offer.')
    if (judged.breakEven && judged.roas != null) return t('ROAS is {roas}, it needs {need} to break even. Change it or stop it.', { roas, need: times(judged.breakEven) })
    if (judged.amount == null) return t('ROAS is {roas}, so the ads cost more than they sell. Change it or stop it.', { roas })
    return t('The products cost more than the sales bring in. Check the price and the discount.')
  }
  if (judged.verdict === 'below') return t('ROAS is {roas}, below the goal of this campaign. Change it or stop it.', { roas })
  if (judged.verdict === 'earns' && judged.breakEven && judged.roas != null) return t('ROAS is {roas}, it needs {need} to break even. There is room for more budget.', { roas, need: times(judged.breakEven) })
  return tn(values.orders ?? 0, '{n} paid order', '{n} paid orders')
}

export function CampaignLines({ items }: { items: CampaignResult[] }) {
  const go = useGo()
  return (
    <ul className="ov-lines">
      {items.map((c) => (
        <li key={c.id}>
          <Link to={go(`/campaigns/${c.id}`)}>
            <span className="grow">
              <strong className="clip">{c.name}</strong>
              <small>{verdictOf(c)}</small>
            </span>
            <span className="ov-amount">
              <b className={c.judged.verdict === 'loses' ? 't-red' : c.judged.amount != null ? 't-mint' : undefined}>
                {c.judged.amount != null ? `${c.judged.amount > 0 ? '+' : ''}${idrShort(c.judged.amount)}` : times(c.judged.roas)}
              </b>
              <small>{c.judged.amount != null ? t(METRICS.contribution.label) : t('ROAS')}</small>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
