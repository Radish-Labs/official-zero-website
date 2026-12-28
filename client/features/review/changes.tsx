import type { ReactNode } from 'react'
import { t } from '../../app/i18n.ts'
import { useAt } from '../../app/session.tsx'
import { Segmented, cx } from '../../ui/controls.tsx'
import { Face, ago, nameOf } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { useApi } from '../../app/api.ts'
import { showsTitle } from '../../../shared/platforms.ts'
import type { MediaItem, PostContent, PostFull } from '../../../shared/posts.ts'
import type { Account, Stamp } from '../../../shared/types.ts'
import { optionTexts } from '../previews/options.ts'
import { compare, compareMedia, type SlideChange } from './diff.ts'
import { formatWords, momentWords } from './words.ts'

/** Removed words are crossed out and new ones stand on a tint, so nobody needs the colours to tell them apart. */
export const Marked = ({ before, now }: { before: string; now: string }) => (
  <p className="rv-words">
    {compare(before, now).map((piece, i) =>
      piece.kind === 'same' ? (
        piece.text
      ) : piece.kind === 'old' ? (
        <del key={i}>
          <span className="sr">{t('removed:')} </span>
          {piece.text}
        </del>
      ) : (
        <ins key={i}>
          <span className="sr">{t('new:')} </span>
          {piece.text}
        </ins>
      ),
    )}
  </p>
)

const SLIDE: Record<SlideChange<MediaItem>['kind'], string> = { same: '', new: 'New', moved: 'Moved', alt: 'New description', gone: 'Removed' }

export type Before = Pick<PostContent, 'accountId' | 'format' | 'title' | 'caption' | 'firstComment' | 'link' | 'media' | 'options'> & { scheduledAt?: number | null }

/** The send time before the last decision, when somebody has moved the post since then. */
export function timeBefore(post: PostFull): number | null | undefined {
  let from: number | null | undefined
  for (const event of post.events) {
    if (['approved', 'sent_back', 'held'].includes(event.kind)) break
    if (event.kind === 'moved') from = (event.data?.from as number | null) ?? null
  }
  return from === undefined || from === post.scheduledAt ? undefined : from
}

type Props = {
  post: PostFull
  before: Before
  /** The post changed under the eyes of the reader, so this compares with what was on the screen. */
  live?: boolean
  looking: boolean
  onLook: (before: boolean) => void
  onSlide: (slide: number) => void
}
const optionText = (options: PostContent['options']) => optionTexts(options).join(' · ') || t('As usual')

export function Changes({ post, before, live, looking, onLook, onSlide }: Props) {
  const at = useAt()
  const accounts = useApi<Account[]>(at('/accounts')).data
  const slides = compareMedia(before.media, post.media)
  const time = !live ? timeBefore(post) : before.scheduledAt === post.scheduledAt ? undefined : before.scheduledAt
  const by: Stamp | null = post.revisions[0]?.by ?? null
  const answer = !live && post.reply?.text ? post.reply : null
  const account = before.accountId !== post.accountId ? accounts?.find((one) => one.id === before.accountId) : null

  const rows: [string, ReactNode][] = []
  if (before.caption !== post.caption) rows.push([t('Caption'), <Marked before={before.caption} now={post.caption} />])
  if (slides.some((one) => one.kind !== 'same'))
    rows.push([
      t('Photos and videos'),
      <ul className="rv-slides">
        {slides.map((one, i) => (
          <li key={i} className={cx(one.kind === 'gone' && 'is-gone', one.kind !== 'same' && 'is-marked')}>
            <button type="button" onClick={() => (onLook(one.kind === 'gone'), onSlide((one.kind === 'gone' ? one.from : one.to) ?? 0))} aria-label={`${t('Slide {n}', { n: ((one.kind === 'gone' ? one.from : one.to) ?? 0) + 1 })}${one.kind === 'same' ? '' : ', ' + t(SLIDE[one.kind])}`}>
              <Thumb media={one.item} />
            </button>
            <small>{one.kind === 'same' ? (one.to ?? 0) + 1 : t(SLIDE[one.kind])}</small>
          </li>
        ))}
      </ul>,
    ])
  if (before.title !== post.title) rows.push([showsTitle(post.platform, post.media) ? t('Title') : t('Working title'), <Marked before={before.title} now={post.title} />])
  if (before.firstComment !== post.firstComment) rows.push([t('First comment'), <Marked before={before.firstComment} now={post.firstComment} />])
  if (before.link !== post.link) rows.push([t('Link'), <Marked before={before.link} now={post.link} />])
  const arrow = (from: string, to: string) => (
    <p className="rv-arrow">
      <del>{from}</del>
      <Icon name="next" />
      <span>{to}</span>
    </p>
  )
  if (account) rows.push([t('Account'), arrow(account.handle, post.handle)])
  if (before.format !== post.format) rows.push([t('Format'), arrow(formatWords(post.platform, before), formatWords(post.platform, post))])
  if (time !== undefined) rows.push([t('Send time'), arrow(momentWords(time), momentWords(post.scheduledAt))])
  if (JSON.stringify(before.options) !== JSON.stringify(post.options)) rows.push([t('Options'), arrow(optionText(before.options), optionText(post.options))])

  return (
    <section className="rv-part" id="rv-changes" tabIndex={-1}>
      <div className="rv-part-head">
        <h3>{live ? t('What changed just now') : t('What changed')}</h3>
        <Segmented
          label={t('Which version to show')}
          value={looking ? 'before' : 'now'}
          onChange={(value) => onLook(value === 'before')}
          options={[
            { value: 'before', label: t('Before') },
            { value: 'now', label: t('Now') },
          ]}
        />
      </div>
      {by && (
        <div className="rv-by">
          <Face by={answer?.by ?? by} />
          <div>
            <strong>{nameOf(answer?.by ?? by)}</strong> <small>{ago(answer?.at ?? post.revisions[0].at)}</small>
            {answer && <p>{answer.text}</p>}
          </div>
        </div>
      )}
      <dl className="rv-diff">
        {rows.map(([label, body]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
      {!rows.length && <p className="soft">{t('Nothing that people see has changed.')}</p>}
    </section>
  )
}
