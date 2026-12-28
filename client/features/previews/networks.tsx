import { useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  Bookmark, Camera, ChartNoAxesColumn, Disc3, Ellipsis, Forward, Globe, Heart, House, Inbox, MessageCircle, Music2, Plus, Repeat2, Search, Send, Share,
  ShoppingBag, SquarePlus, Clapperboard, ThumbsDown, ThumbsUp, User, Users, type LucideIcon,
} from 'lucide-react'
import { cx } from '../../ui/controls.tsx'
import { Icon } from '../../ui/icons.tsx'
import { lang, t } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import { clockOf, dayLabel, dayOf } from '../../../shared/time.ts'
import { formatRule, type Platform } from '../../../shared/platforms.ts'
import type { PostContent } from '../../../shared/posts.ts'
import { Dots, Fold, Shot, Slides, calm, rich } from './parts.tsx'

/** Everything that a network needs to draw a post. */
export type Scene = {
  brand: string
  platform: Platform
  handle: string
  name: string
  content: Pick<PostContent, 'format' | 'title' | 'caption' | 'firstComment' | 'link' | 'media'>
  computer: boolean
  at: number
  onAt: (at: number) => void
  zoom: (at: number) => void
  when: number | null
  guides: boolean
}

const L = ({ of: Shape, size = 24, fill, push }: { of: LucideIcon; size?: number; fill?: boolean; push?: boolean }) => <Shape className={cx('ic', push && 'push')} style={{ width: size, height: size, fill: fill ? 'currentColor' : undefined }} aria-hidden="true" />

const letters = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0].toUpperCase())
    .join('') || '?'
const Avatar = ({ name, size, square }: { name: string; size: number; square?: boolean }) => (
  <span className="pv-avatar" aria-hidden="true" style={{ width: size, height: size, borderRadius: square ? 4 : '50%', fontSize: Math.round(size * 0.38) }}>
    {letters(name)}
  </span>
)

const dayWords = (when: number | null) => (when == null ? t('Just now') : dayLabel(dayOf(when), lang(), today()))
const momentWords = (when: number | null) => (when == null ? t('Just now') : t('{day} at {time}', { day: dayLabel(dayOf(when), lang(), today()), time: clockOf(when) }))

/** The shape in which the network shows the first file. Anything taller or wider loses its edges. */
export function shapeOf(platform: Platform, content: Scene['content']): number {
  const rule = formatRule(platform, content.format)
  const first = content.media[0]
  const own = first?.width && first.height ? first.width / first.height : (rule?.best ?? 1)
  const [min, max] = rule?.ratio ?? [0.4, 2.4]
  return Math.max(min, Math.min(max, own))
}

const Nothing = ({ shape }: { shape?: number }) => (
  <div className="pv-nothing" style={shape ? { aspectRatio: shape } : undefined}>
    <Icon name="image" />
    <span>{t('The photo or video shows up here.')}</span>
  </div>
)

/** One file, or a row of slides. */
function Media({ s, shape, fit, blur }: { s: Scene; shape?: number; fit?: 'cover' | 'contain'; blur?: boolean }) {
  const items = s.content.media
  const style = shape ? { aspectRatio: shape } : { height: '100%' }
  if (!items.length) return <Nothing shape={shape} />
  if (items.length === 1 || s.content.format !== 'carousel') return <Shot brand={s.brand} item={items[0]} title={s.content.title} fit={fit} blur={blur} style={style} onZoom={() => s.zoom(0)} />
  return (
    <Slides at={s.at} onAt={s.onAt} count={items.length}>
      {items.map((item, i) => (
        <Shot key={i + item.assetId} brand={s.brand} item={item} fit={fit} active={i === s.at} style={style} onZoom={() => s.zoom(i)} />
      ))}
    </Slides>
  )
}

/** Several photos in one picture, as Facebook, X and LinkedIn do. */
function Grid({ s, most }: { s: Scene; most: number }) {
  const items = s.content.media
  if (!items.length) return <Nothing shape={1} />
  if (items.length === 1) return <Media s={s} shape={shapeOf(s.platform, s.content)} />
  const shown = items.slice(0, most)
  const rest = items.length - shown.length
  return (
    <div className="pv-grid" data-count={shown.length}>
      {shown.map((item, i) => (
        <div key={i + item.assetId}>
          <Shot brand={s.brand} item={item} style={{ height: '100%' }} active={i === 0} bar={false} onZoom={() => s.zoom(i)} />
          {i === shown.length - 1 && rest > 0 && <b aria-label={t('{n} more photos', { n: rest })}>+{rest}</b>}
        </div>
      ))}
    </div>
  )
}

function LinkCard({ s }: { s: Scene }) {
  if (!s.content.link || s.content.media.length) return null
  let host = s.content.link
  try {
    host = new URL(s.content.link).hostname.replace(/^www\./, '')
  } catch {}
  return (
    <div className="pv-link">
      <Icon name="link" />
      <div>
        <small>{host}</small>
        <strong>{t('The title and picture of the page show up here.')}</strong>
      </div>
    </div>
  )
}

const FirstComment = ({ s, size = 32 }: { s: Scene; size?: number }) =>
  s.content.firstComment.trim() ? (
    <div className="pv-first">
      <Avatar name={s.name} size={size} />
      <div>
        <strong>{s.name}</strong>
        <p>{rich(s.content.firstComment, s.platform)}</p>
      </div>
    </div>
  ) : null

/* ---- Instagram ---- */

function InstagramPost({ s }: { s: Scene }) {
  const { caption, firstComment } = s.content
  return (
    <>
      <header className="pv-ig-head">
        <Avatar name={s.name} size={32} />
        <strong>{s.handle}</strong>
        {s.computer && <small>• {dayWords(s.when)}</small>}
        <L of={Ellipsis} push />
      </header>
      <Media s={s} shape={shapeOf(s.platform, s.content)} />
      <div className="pv-ig-acts" aria-hidden="true">
        <L of={Heart} />
        <L of={MessageCircle} />
        <L of={Repeat2} />
        <L of={Send} />
        <Dots at={s.at} count={s.content.format === 'carousel' ? s.content.media.length : 1} />
        <L of={Bookmark} push />
      </div>
      <div className="pv-ig-text">
        {caption.trim() ? <Fold text={caption} lines={2} more={t('… more')} platform="instagram" before={<b>{s.handle} </b>} /> : <p className="pv-hint">{t('There is no caption yet.')}</p>}
        {firstComment.trim() && (
          <p className="pv-words">
            <b>{s.handle} </b>
            {rich(firstComment, 'instagram')}
            <small>{t('First comment')}</small>
          </p>
        )}
        {!s.computer && <time>{dayWords(s.when)}</time>}
      </div>
    </>
  )
}

/* ---- The full-screen formats ---- */

/** Where the interface of the network covers the picture, in parts of the height and width. */
const SAFE: Partial<Record<string, [top: number, right: number, bottom: number, left: number]>> = {
  'instagram/reel': [14, 6, 35, 6],
  'instagram/story': [14, 6, 20, 6],
  'facebook/reel': [14, 6, 35, 6],
  'facebook/story': [14, 6, 20, 6],
  'tiktok/video': [7, 13, 20, 6],
  'tiktok/carousel': [7, 13, 20, 6],
  'youtube/short': [15, 18, 35, 5],
  'shopee/video': [10, 15, 25, 6],
}
function Guides({ s }: { s: Scene }) {
  const safe = SAFE[`${s.platform}/${s.content.format}`]
  if (!s.guides || !safe) return null
  const [top, right, bottom, left] = safe
  return (
    <div className="pv-guides" aria-hidden="true">
      <i style={{ inset: `${top}% ${right}% ${bottom}% ${left}%` }}>
        <span>{t('Keep text inside this line')}</span>
      </i>
    </div>
  )
}

type FullParts = { s: Scene; top?: ReactNode; rail?: ReactNode; foot?: ReactNode; tabs?: ReactNode; plain?: boolean }
/** A phone screen, or the player on the website with its buttons beside it. */
function Full({ s, top, rail, foot, tabs, plain }: FullParts) {
  // Upright files fill the screen and lose a little at the sides. Everything wider is shown whole, with room above and below.
  const first = s.content.media[0]
  const upright = !first?.width || !first.height || first.width / first.height < 0.66
  const view = (
    <div className="pv-view">
      <Media s={s} fit={upright && s.content.format !== 'carousel' ? 'cover' : 'contain'} blur={plain} />
      {!plain && <div className="pv-shade" />}
      <Guides s={s} />
      {top && <div className="pv-over is-top">{top}</div>}
      {foot && <div className="pv-over is-foot">{foot}</div>}
      {rail && !s.computer && <div className="pv-rail">{rail}</div>}
    </div>
  )
  return s.computer ? (
    <div className="pv-player">
      {view}
      {rail && <div className="pv-rail is-out">{rail}</div>}
    </div>
  ) : (
    <div className="pv-screen">
      {view}
      {tabs && (
        <div className="pv-tabs" aria-hidden="true">
          {tabs}
        </div>
      )}
    </div>
  )
}

const FollowRow = ({ s, words, size = 32 }: { s: Scene; words: string; size?: number }) => (
  <div className="pv-who">
    <Avatar name={s.name} size={size} />
    <strong>{s.platform === 'facebook' ? s.name : s.platform === 'youtube' ? '@' + s.handle : s.handle}</strong>
    <span className="pv-follow">{words}</span>
  </div>
)

function Reel({ s }: { s: Scene }) {
  const facebook = s.platform === 'facebook'
  return (
    <Full
      s={s}
      top={
        !s.computer && (
          <>
            <strong>Reels</strong>
            <L of={Camera} push />
          </>
        )
      }
      rail={
        <>
          <L of={facebook ? ThumbsUp : Heart} size={27} />
          <L of={MessageCircle} size={27} />
          {!facebook && <L of={Repeat2} size={27} />}
          <L of={facebook ? Forward : Send} size={26} />
          {facebook ? null : <L of={Bookmark} size={26} />}
          <L of={Ellipsis} size={24} />
        </>
      }
      foot={
        <>
          <FollowRow s={s} words={t('Follow')} />
          <Fold text={s.content.caption} lines={facebook ? 2 : 1} more={facebook ? t('… See more') : t('… more')} platform={s.platform} />
          <span className="pv-song">
            <L of={Music2} size={12} />
            {s.handle} · {t('Original audio')}
          </span>
        </>
      }
      tabs={
        <>
          <L of={House} />
          <L of={facebook ? Users : Clapperboard} fill />
          <L of={facebook ? Clapperboard : Send} />
          <L of={Search} />
          <L of={User} />
        </>
      }
    />
  )
}

function Story({ s }: { s: Scene }) {
  return (
    <Full
      s={s}
      plain
      top={
        <div className="pv-story-head">
          <i />
          <Avatar name={s.name} size={32} />
          <strong>{s.platform === 'facebook' ? s.name : s.handle}</strong>
          <small>{dayWords(s.when)}</small>
          <L of={Ellipsis} push />
        </div>
      }
      foot={s.computer ? <span className="pv-reply">{t('Reply to {name} …', { name: s.handle })}</span> : undefined}
      tabs={
        <>
          <span className="pv-reply">{t('Send message …')}</span>
          <L of={Heart} />
          <L of={Send} />
        </>
      }
    />
  )
}

function TikTok({ s }: { s: Scene }) {
  const photos = s.content.format === 'carousel'
  return (
    <Full
      s={s}
      top={
        !s.computer && (
          <div className="pv-tt-tabs">
            <span>{t('Following')}</span>
            <strong>{t('For You')}</strong>
            <L of={Search} size={22} />
          </div>
        )
      }
      rail={
        <>
          <span className="pv-tt-face">
            <Avatar name={s.name} size={46} />
            <i>
              <L of={Plus} size={13} />
            </i>
          </span>
          <L of={Heart} size={32} fill />
          <L of={MessageCircle} size={31} fill />
          <L of={Bookmark} size={30} fill />
          <L of={Forward} size={32} fill />
          {!s.computer && <L of={Disc3} size={36} />}
        </>
      }
      foot={
        <>
          {photos && <Dots at={s.at} count={s.content.media.length} most={9} />}
          <strong className="pv-tt-name">{s.handle}</strong>
          <Fold text={s.content.caption} lines={2} more={t('… show more')} platform="tiktok" />
          <span className="pv-song">
            <L of={Music2} size={13} />
            {t('Original sound')} – {s.handle}
          </span>
        </>
      }
      tabs={
        <>
          <L of={House} fill />
          <L of={ShoppingBag} />
          <span className="pv-tt-add">
            <L of={Plus} size={18} />
          </span>
          <L of={Inbox} />
          <L of={User} />
        </>
      }
    />
  )
}

function Short({ s }: { s: Scene }) {
  return (
    <Full
      s={s}
      top={!s.computer && <L of={Search} push />}
      rail={
        <>
          <L of={ThumbsUp} size={27} />
          <L of={ThumbsDown} size={27} />
          <L of={MessageCircle} size={27} />
          <L of={Forward} size={28} />
          <L of={Repeat2} size={27} />
        </>
      }
      foot={
        <>
          <FollowRow s={s} words="Subscribe" />
          {s.content.title.trim() ? <Fold text={s.content.title} lines={2} more=" …" platform="youtube" className="pv-yt-short" /> : <p className="pv-hint">{t('There is no title yet.')}</p>}
        </>
      }
      tabs={
        <>
          <L of={House} />
          <L of={Clapperboard} fill />
          <L of={SquarePlus} size={28} />
          <L of={Users} />
          <L of={User} />
        </>
      }
    />
  )
}

function ShopeeVideo({ s }: { s: Scene }) {
  let host = ''
  try {
    host = new URL(s.content.link).hostname.replace(/^www\./, '')
  } catch {}
  return (
    <Full
      s={s}
      top={
        <div className="pv-tt-tabs">
          <span>Live</span>
          <strong>Video</strong>
          <L of={Search} size={22} />
        </div>
      }
      rail={
        <>
          <Avatar name={s.name} size={44} />
          <L of={Heart} size={30} fill />
          <L of={MessageCircle} size={29} fill />
          <L of={Forward} size={30} fill />
        </>
      }
      foot={
        <>
          <span className={cx('pv-product', !s.content.link && 'is-empty')}>
            <L of={ShoppingBag} size={18} />
            <span>
              <strong>{s.content.link ? t('Product from your link') : t('No product yet')}</strong>
              <small>{host || t('Add the product link to the post.')}</small>
            </span>
            <b>{t('Buy')}</b>
          </span>
          <strong className="pv-tt-name">{s.handle}</strong>
          <Fold text={s.content.caption} lines={2} more={t('… show more')} platform="shopee" />
        </>
      }
      tabs={
        <>
          <L of={House} />
          <L of={ShoppingBag} />
          <L of={Clapperboard} fill />
          <L of={Inbox} />
          <L of={User} />
        </>
      }
    />
  )
}

/* ---- Facebook ---- */

function FacebookPost({ s }: { s: Scene }) {
  const { caption, format, link } = s.content
  const big = format === 'text' && !link && [...caption].length <= 85 && caption.split('\n').length <= 3
  return (
    <>
      <header className="pv-fb-head">
        <Avatar name={s.name} size={40} />
        <div>
          <strong>{s.name}</strong>
          <small>
            {momentWords(s.when)} · <L of={Globe} size={12} />
          </small>
        </div>
        <L of={Ellipsis} size={20} push />
      </header>
      {caption.trim() ? (
        <Fold text={caption} lines={format === 'text' ? 8 : s.computer ? 5 : 3} more={t('… See more')} platform="facebook" className={cx('pv-fb-text', big && 'is-big')} />
      ) : (
        <p className="pv-hint pv-fb-text">{t('There is no caption yet.')}</p>
      )}
      {format === 'carousel' ? <Grid s={s} most={5} /> : format !== 'text' ? <Media s={s} shape={shapeOf(s.platform, s.content)} /> : null}
      <LinkCard s={s} />
      <div className="pv-fb-acts" aria-hidden="true">
        <span>
          <L of={ThumbsUp} size={19} />
          {t('Like')}
        </span>
        <span>
          <L of={MessageCircle} size={19} />
          {t('Comment')}
        </span>
        <span>
          <L of={Forward} size={20} />
          {t('Share')}
        </span>
      </div>
      <FirstComment s={s} />
    </>
  )
}

/* ---- YouTube ---- */

function YouTubeVideo({ s }: { s: Scene }) {
  const { title, caption } = s.content
  return (
    <>
      <div className="pv-yt-player">
        <Media s={s} shape={16 / 9} fit={shapeOf('youtube', s.content) < 1.7 ? 'contain' : 'cover'} />
      </div>
      <div className="pv-yt-body">
        <h3>{title.trim() || <span className="pv-hint">{t('There is no title yet.')}</span>}</h3>
        <div className="pv-yt-row">
          <Avatar name={s.name} size={s.computer ? 40 : 34} />
          <div>
            <strong>{s.name}</strong>
            <small>@{s.handle}</small>
          </div>
          <span className="pv-yt-sub">Subscribe</span>
          <span className="pv-yt-pill push" aria-hidden="true">
            <L of={ThumbsUp} size={18} />
            <i />
            <L of={ThumbsDown} size={18} />
          </span>
          {s.computer && (
            <span className="pv-yt-pill" aria-hidden="true">
              <L of={Share} size={18} />
              {t('Share')}
            </span>
          )}
        </div>
        <div className="pv-yt-about">
          <b>{dayWords(s.when)}</b>
          {caption.trim() ? <Fold text={caption} lines={3} more={t('… more')} platform="youtube" /> : <p className="pv-hint">{t('There is no description yet.')}</p>}
        </div>
      </div>
    </>
  )
}

/* ---- Threads and X ---- */

/** Threads puts the files beside each other, all as high, and the row runs out of the page. */
function Strip({ s }: { s: Scene }) {
  const row = useRef<HTMLDivElement>(null)
  const goal = useRef(0)
  const quiet = useRef(0)
  useLayoutEffect(() => {
    const el = row.current!
    const child = el.children[s.at] as HTMLElement | undefined
    if (!child || goal.current === s.at) return
    goal.current = s.at
    quiet.current = Date.now() + 700
    el.scrollTo({ left: child.offsetLeft - (el.children[0] as HTMLElement).offsetLeft, behavior: calm() ? 'instant' : 'smooth' })
  }, [s.at])
  return (
    <div
      ref={row}
      className="pv-strip"
      onScroll={(event) => {
        if (Date.now() < quiet.current) return
        const el = event.currentTarget
        const start = (el.children[0] as HTMLElement).offsetLeft
        const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2
        let now = end ? el.children.length - 1 : 0
        if (!end) [...el.children].forEach((child, i) => (child as HTMLElement).offsetLeft - start <= el.scrollLeft + 40 && (now = i))
        if (now !== goal.current) s.onAt((goal.current = now))
      }}
    >
      {s.content.media.map((item, i) => (
        <Shot key={i + item.assetId} brand={s.brand} item={item} active={i === s.at} bar={false} onZoom={() => s.zoom(i)} style={{ height: s.computer ? 320 : 256, aspectRatio: Math.max(0.6, Math.min(1.5, (item.width ?? 4) / (item.height ?? 5))) }} />
      ))}
    </div>
  )
}

function Beside({ s }: { s: Scene }) {
  const x = s.platform === 'x'
  const { caption, format, media } = s.content
  const shape = shapeOf(s.platform, s.content)
  return (
    <div className="pv-beside">
      <Avatar name={s.name} size={x ? 40 : 36} />
      <div className="pv-beside-body">
        <header>
          <strong>{x ? s.name : s.handle}</strong>
          <small>{x ? `@${s.handle.replace(/\s+/g, '')} · ${dayWords(s.when)}` : dayWords(s.when)}</small>
          <L of={Ellipsis} size={18} push />
        </header>
        {caption.trim() ? <p className="pv-words">{rich(caption, s.platform)}</p> : <p className="pv-hint">{t('There is no caption yet.')}</p>}
        {format === 'carousel' && media.length > 1 ? (
          <Strip s={s} />
        ) : format !== 'text' ? (
          <div className="pv-beside-media">{x && media.length > 1 ? <Grid s={s} most={4} /> : <Media s={s} shape={Math.max(x ? 0.75 : 0.7, shape)} />}</div>
        ) : null}
        <LinkCard s={s} />
        <footer aria-hidden="true">
          {x ? (
            <>
              <L of={MessageCircle} size={18} />
              <L of={Repeat2} size={19} />
              <L of={Heart} size={18} />
              <L of={ChartNoAxesColumn} size={18} />
              <L of={Share} size={18} />
            </>
          ) : (
            <>
              <L of={Heart} size={19} />
              <L of={MessageCircle} size={19} />
              <L of={Repeat2} size={19} />
              <L of={Send} size={18} />
            </>
          )}
        </footer>
      </div>
    </div>
  )
}

/* ---- LinkedIn ---- */

function LinkedInPost({ s }: { s: Scene }) {
  const { caption, format } = s.content
  return (
    <>
      <header className="pv-li-head">
        <Avatar name={s.name} size={48} square />
        <div>
          <strong>{s.name}</strong>
          <small>{t('Company page')}</small>
          <small>
            {dayWords(s.when)} · <L of={Globe} size={12} />
          </small>
        </div>
        <L of={Ellipsis} size={20} push />
      </header>
      {caption.trim() ? <Fold text={caption} lines={format === 'text' ? 5 : 3} more={t('…more')} platform="linkedin" className="pv-li-text" /> : <p className="pv-hint pv-li-text">{t('There is no caption yet.')}</p>}
      {format === 'carousel' ? <Grid s={s} most={5} /> : format !== 'text' ? <Media s={s} shape={s.content.media[0]?.kind === 'document' ? 1 : shapeOf(s.platform, s.content)} /> : null}
      <LinkCard s={s} />
      <div className="pv-li-acts" aria-hidden="true">
        {(
          [
            [ThumbsUp, t('Like')],
            [MessageCircle, t('Comment')],
            [Repeat2, t('Repost')],
            [Send, t('Send')],
          ] as const
        ).map(([shape, words]) => (
          <span key={words}>
            <L of={shape} size={18} />
            {words}
          </span>
        ))}
      </div>
      <FirstComment s={s} />
    </>
  )
}

export function Network({ s }: { s: Scene }) {
  const { platform } = s
  const { format } = s.content
  if (platform === 'tiktok') return <TikTok s={s} />
  if (platform === 'shopee') return <ShopeeVideo s={s} />
  if (format === 'story') return <Story s={s} />
  if (format === 'short') return <Short s={s} />
  if (format === 'reel') return <Reel s={s} />
  if (platform === 'instagram') return <InstagramPost s={s} />
  if (platform === 'facebook') return <FacebookPost s={s} />
  if (platform === 'youtube') return <YouTubeVideo s={s} />
  if (platform === 'linkedin') return <LinkedInPost s={s} />
  return <Beside s={s} />
}
