import { useState, type ReactNode } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { Link } from '../../app/router.tsx'
import { useGo } from '../../app/session.tsx'
import { Button, cx } from '../../ui/controls.tsx'
import { Alert, Dot, Timeline, ago, nameOf } from '../../ui/data.tsx'
import { useNow } from '../../ui/dates.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Why } from '../../ui/overlay.tsx'
import { STATUS } from '../../ui/status.ts'
import { isUntouched, stands, type PostFull } from '../../../shared/posts.ts'
import type { Account } from '../../../shared/types.ts'
import { optionTexts } from '../previews/options.ts'
import { rich } from '../previews/parts.tsx'
import { Changes, type Before } from './changes.tsx'
import { Publishing, type Step } from './publishing.tsx'
import { away, eventWords, formatWords, momentIn, momentOn, momentWords, networkName } from './words.ts'

export const State = ({ board }: { board: PostFull['board'] }) => (
  <span className="rv-state">
    <Dot {...STATUS[board]} />
    <b>{t(STATUS[board].label)}</b>
  </span>
)

/** Whether the post is still what the approver saw last time. */
export const Since = ({ post }: { post: PostFull }) =>
  post.changed ? <span className="tag">{t('Changed')}</span> : post.status === 'review' && isUntouched(post) ? <span className="tag">{t('Not changed')}</span> : null

type Props = {
  post: PostFull
  account?: Account
  /** What was on the screen before somebody else changed the post, while the reader was looking at it. */
  replaced: Before | null
  /** The newest version that somebody else made since. The reader may have changed something on top of it. */
  theirs: PostFull | null
  onSeen: () => void
  looking: number | 'before' | null
  onLook: (at: number | 'before' | null) => void
  onSlide: (slide: number) => void
  can: { create: boolean; approve: boolean }
  doing: string
  onEdit: () => void
  onDate: () => void
  onProposal: (accept: boolean) => void
  onStep: (step: Step, body?: object) => void
  onOpen: (id: string) => void
}

/** Everything beside the preview: what it is, when and where it goes, what was said about it and what happened to it. */
export function Details({ post, account, replaced, theirs, onSeen, looking, onLook, onSlide, can, doing, onEdit, onDate, onProposal, onStep, onOpen }: Props) {
  const go = useGo()
  const now = useNow()
  const settled = post.delivery === 'live'
  const open = post.status !== 'approved' && !settled
  const past = !settled && post.scheduledAt !== null && post.scheduledAt <= now && post.delivery === 'none'
  const compared: Before | null = replaced ?? (open ? post.before : null)
  const captionShown = compared && compared.caption !== post.caption
  const options = compared && JSON.stringify(compared.options) !== JSON.stringify(post.options) ? [] : optionTexts(post.options)
  const last = post.events.find((event) => ['created', 'submitted', 'revised', 'approved', 'sent_back', 'held', 'released', 'restored', 'undone'].includes(event.kind))
  const suggests = stands(post) && !can.approve
  const date = !settled && can.create && (
    <Button kind="ghost" small onClick={onDate} aria-label={suggests ? t('Suggest a different time') : post.scheduledAt === null ? t('Choose a time') : t('Change the date')}>
      {suggests ? t('Suggest') : post.scheduledAt === null ? t('Choose') : t('Change')}
    </Button>
  )
  return (
    <>
      {replaced && (
        <Alert
          tone="amber"
          title={t('This post changed while you were looking at it.')}
          action={
            <Button small onClick={onSeen}>
              {t('I have seen it')}
            </Button>
          }
        >
          {t('{name} saved a new version {when}. The changes are marked below.', { name: nameOf((theirs ?? post).revisions[0]?.by), when: ago((theirs ?? post).updatedAt) })}
        </Alert>
      )}
      <header className="rv-head">
        <div className="rv-line">
          <State board={post.board} />
          <Since post={post} />
          <span className="rv-version mono">{t('Version {n}', { n: post.revision })}</span>
        </div>
        <h2>{post.title}</h2>
        <p className="rv-where">
          <PlatformIcon platform={post.platform} size={18} />
          <strong className="clip">{post.handle}</strong>
          <span>
            {networkName(post.platform)} · {formatWords(post.platform, post)}
          </span>
        </p>
        {last && (
          <small>
            {eventWords(last, post.platform).title} · {nameOf(last.by)} · {ago(last.at)}
          </small>
        )}
      </header>

      <dl className="rv-facts">
        <div>
          <dt>{settled ? t('Live since') : t('Send time')}</dt>
          <dd>
            <strong className={past ? 't-red' : undefined}>{momentWords(settled ? post.liveAt : post.scheduledAt, now)}</strong>
            {(settled ? post.liveAt : post.scheduledAt) !== null && (
              <small className={past ? 't-red' : undefined}>
                {past ? t('This time has passed') : away((settled ? post.liveAt : post.scheduledAt)!, now)} · {t('Jakarta time')}
              </small>
            )}
          </dd>
          {date}
        </div>
        <div>
          <dt>{t('Campaign')}</dt>
          <dd>
            {post.campaign ? (
              <Link to={go(`/campaigns/${post.campaign.id}`)} className="rv-link">
                <strong>{post.campaign.name}</strong>
                <small className="mono">{post.campaign.code}</small>
              </Link>
            ) : (
              <span className="faint">{t('No campaign')}</span>
            )}
          </dd>
        </div>
        {!!post.siblings.length && (
          <div>
            <dt>{t('Also on')}</dt>
            <dd className="rv-also">
              {post.siblings.map((one) => (
                <button key={one.id} type="button" onClick={() => onOpen(one.id)}>
                  <PlatformIcon platform={one.platform} size={16} named />
                  <span className="clip">{one.handle}</span>
                  <State board={one.board} />
                </button>
              ))}
            </dd>
          </div>
        )}
        {open && (
          <div>
            <dt>{t('After approval')}</dt>
            <dd className="soft">
              {account?.auto
                ? post.scheduledAt === null
                  ? t('It goes out by itself as soon as it has a date and time.')
                  : past
                    ? t('It cannot go out by itself, because its time has passed. Choose a new one.')
                    : t('It goes out by itself {when}.', { when: momentOn(post.scheduledAt, now) })
                : t('Approving does not publish it. You schedule it or post it afterwards.')}
            </dd>
          </div>
        )}
      </dl>

      {post.proposal && !settled && (
        <Alert icon="clock" title={t('Suggested: {when}', { when: momentIn(post.proposal.at, now) })}>
          {nameOf(post.proposal.by)}
          {post.proposal.note && `: ${post.proposal.note}`}
          {can.approve && (
            <span className="rv-alert-acts">
              <Button small kind="main" busy={doing === 'proposal-yes'} disabled={!!doing} onClick={() => onProposal(true)}>
                {t('Use this time')}
              </Button>
              <Button small busy={doing === 'proposal-no'} disabled={!!doing} onClick={() => onProposal(false)}>
                {t('Keep the old one')}
              </Button>
            </span>
          )}
        </Alert>
      )}

      {(post.status === 'approved' || settled) && <Publishing post={post} may={can.approve} doing={doing} onStep={onStep} onEdit={can.create ? onEdit : undefined} onDate={onDate} />}

      {post.note && (
        <section className="rv-part">
          <div className="rv-part-head">
            <h3>{post.status === 'hold' ? t('Why it waits') : t('What should change')}</h3>
          </div>
          {post.note.text ? <blockquote>{post.note.text}</blockquote> : <p className="soft">{t('Nobody wrote a reason.')}</p>}
          <small>
            {nameOf(post.note.by)}
            {post.note.at && ` · ${ago(post.note.at)}`}
          </small>
          {post.status === 'sent_back' && !post.changed && <p className="rv-hint">{t('Claude, ChatGPT or somebody from the team can change it now. It then comes back here for review.')}</p>}
          {post.status === 'review' && isUntouched(post) && (
            <p className="rv-hint">
              {t('It was sent for review again without a change.')}
              {post.reply?.text && ` ${nameOf(post.reply.by)}: “${post.reply.text}”`}
            </p>
          )}
        </section>
      )}

      {compared && <Changes post={post} before={compared} live={!!replaced} looking={looking === 'before'} onLook={(before) => onLook(before ? 'before' : null)} onSlide={onSlide} />}

      {!captionShown && (
        <Part title={t('Caption')} aside={post.caption.trim() ? tn([...post.caption].length, '{n} character', '{n} characters') : undefined}>
          {post.caption.trim() ? <p className="rv-words">{rich(post.caption, 'facebook')}</p> : <p className="faint">{post.format === 'story' ? t('A story needs no caption.') : t('There is no caption yet.')}</p>}
          {post.format === 'story' && !!post.caption.trim() && <p className="faint">{t('A story shows no caption. Only the team sees this text.')}</p>}
        </Part>
      )}
      {post.firstComment.trim() && !(compared && compared.firstComment !== post.firstComment) && (
        <Part title={t('First comment')}>
          <p className="rv-words">{rich(post.firstComment, 'facebook')}</p>
        </Part>
      )}
      {(post.trackingUrl || post.link) && !(compared && compared.link !== post.link) && (
        <Part title={post.trackingUrl ? t('Tracking link') : t('Link')}>
          <p className="rv-words mono">{post.trackingUrl ?? post.link}</p>
        </Part>
      )}

      {options.length > 0 && (
        <Part title={t('Options')}>
          {options.map((text) => (
            <p key={text} className="rv-words">{text}</p>
          ))}
        </Part>
      )}

      {!settled && (
        <Part
          title={t('Checks')}
          aside={
            <Why label={t('Checks')}>{t('Red points have to be solved before anybody can approve this post. Yellow points are only a hint.')}</Why>
          }
        >
          <ul className="rv-checks">
            {post.issues.map((issue, i) => (
              <li key={i}>
                <Icon name="alert" className={cx('ic', issue.level === 'block' ? 't-red' : 't-amber')} />
                <span>{t(issue.message, issue.vars)}</span>
              </li>
            ))}
            {past && (
              <li>
                <Icon name="clock" className="ic t-amber" />
                <span>{t('Its send time has passed. Choose a new one.')}</span>
              </li>
            )}
            {!post.issues.length && !past && (
              <li>
                <Icon name="check" className="ic t-mint" />
                <span>{t('Everything fits {network}.', { network: networkName(post.platform) })}</span>
              </li>
            )}
          </ul>
        </Part>
      )}
      <History post={post} looking={looking} onLook={onLook} />
    </>
  )
}

const Part = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <section className="rv-part">
    <div className="rv-part-head">
      <h3>{title}</h3>
      {aside && <span className="faint">{aside}</span>}
    </div>
    {children}
  </section>
)

const SHORT = 4
/** What happened, newest first. Every version that ever existed can be looked at again. */
function History({ post, looking, onLook }: { post: PostFull; looking: Props['looking']; onLook: Props['onLook'] }) {
  const [all, setAll] = useState(false)
  // The step that each version began with: the oldest one that carries its number.
  const began = new Map<number, number>()
  for (const event of post.events) if (['created', 'submitted', 'revised', 'restored'].includes(event.kind)) began.set(event.revision, event.id)
  const items = post.events.map((event) => {
    const own = began.get(event.revision) === event.id && post.revisions.some((one) => one.revision === event.revision)
    const { icon, title, note } = eventWords(event, post.platform)
    // A new version that goes to review right away is two steps with the same words. Once is enough.
    const twice = event.kind === 'submitted' && post.events.some((other) => other.kind === 'revised' && other.at === event.at && other.note === event.note)
    return {
      key: event.id,
      icon,
      at: event.at,
      by: event.by,
      title: (
        <>
          {title}
          {own && (
            <button type="button" className={cx('rv-see', looking === event.revision && 'is-on')} aria-pressed={looking === event.revision} onClick={() => onLook(looking === event.revision || event.revision === post.revision ? null : event.revision)}>
              {event.revision === post.revision ? t('Version {n}, now', { n: event.revision }) : t('Look at version {n}', { n: event.revision })}
            </button>
          )}
        </>
      ),
      body: (!twice && note) || undefined,
    }
  })
  return (
    <section className="rv-part" id="rv-history" tabIndex={-1}>
      <div className="rv-part-head">
        <h3>{t('History')}</h3>
      </div>
      <Timeline items={all ? items : items.slice(0, SHORT)} />
      {items.length > SHORT && !all && (
        <Button kind="plain" small onClick={() => setAll(true)}>
          {tn(items.length - SHORT, 'Show {n} more step', 'Show {n} more steps')}
        </Button>
      )}
    </section>
  )
}
