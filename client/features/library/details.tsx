import { useEffect, useRef, useState } from 'react'
import { useAt, useBrandId, useCan, useGo } from '../../app/session.tsx'
import { send, useApi } from '../../app/api.ts'
import { Link } from '../../app/router.tsx'
import { lang, t } from '../../app/i18n.ts'
import { Button, IconButton, TextArea, TextField } from '../../ui/controls.tsx'
import { Empty, ago, nameOf } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { fileUrl } from '../../ui/media.tsx'
import { MoreMenu, Sheet, usePhone } from '../../ui/overlay.tsx'
import { toastError } from '../../ui/toast.tsx'
import { today } from '../../ui/dates.tsx'
import { STATUS } from '../../ui/status.ts'
import { bytes, duration } from '../../../shared/money.ts'
import { momentLabel } from '../../../shared/time.ts'
import type { BoardStatus } from '../../../shared/posts.ts'
import type { Platform } from '../../../shared/platforms.ts'
import type { Asset } from '../../../shared/types.ts'
import { Label } from '../composer/bits.tsx'
import { remember, sizeOf } from './tile.tsx'

type Use = { id: string; title: string; when: number | null; platform: Platform; handle: string; board: BoardStatus }
type Props = {
  id: string
  /** What the list already knows, so the sheet is full at once. */
  first?: Asset
  tags: string[]
  close: () => void
  before?: () => void
  after?: () => void
  onChange: (asset: Asset) => void
  onArchive: (asset: Asset) => void
  onRestore: (asset: Asset) => void
  onWrite: (asset: Asset) => void
}
/** One file: large, with its words, its tags and every post that uses it. What somebody types is saved when they leave the field. */
export function Details({ id, first, tags, close, before, after, onChange, onArchive, onRestore, onWrite }: Props) {
  const at = useAt()
  const brand = useBrandId()
  const go = useGo()
  const phone = usePhone()
  const mayWrite = useCan()('create')
  const full = useApi<Asset & { posts: Use[] }>(at(`/assets/${id}`))
  // The list it was opened from knows best whether it is archived: the answer about the file itself can be some seconds older.
  const asset = full.data && first ? { ...full.data, archived: first.archived } : (full.data ?? first)
  const [title, setTitle] = useState(asset?.title ?? '')
  const [alt, setAlt] = useState(asset?.alt ?? '')
  const [list, setList] = useState(asset?.tags ?? [])
  const loaded = useRef(!!asset)
  useEffect(() => {
    if (loaded.current || !asset) return
    loaded.current = true
    setTitle(asset.title)
    setAlt(asset.alt)
    setList(asset.tags)
  }, [asset])

  const saved = useRef({ title, alt, tags: list })
  const save = async (next: { title?: string; alt?: string; tags?: string[] }) => {
    if (!asset || !mayWrite || !loaded.current) return
    const now = { title: title.trim() || asset.title, alt: alt.trim(), tags: list, ...next }
    const was = saved.current
    if (now.title === was.title && now.alt === was.alt && now.tags.join('\n') === was.tags.join('\n')) return
    saved.current = now
    onChange({ ...asset, ...now })
    try {
      const answer = await send<Asset & { posts: Use[] }>('PATCH', at(`/assets/${id}`), now)
      full.set(answer)
      remember([answer])
    } catch (error) {
      saved.current = was
      onChange({ ...asset, ...was })
      toastError(error as Error)
    }
  }
  const latest = useRef(save)
  latest.current = save
  // Closing with the cursor still in a field must not lose the last words.
  useEffect(() => () => void latest.current({}), [])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest('input,textarea,video,select')) return
      if (event.key === 'ArrowLeft') before?.()
      if (event.key === 'ArrowRight') after?.()
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [before, after])

  if (!asset)
    return (
      <Sheet title={t('File')} close={close}>
        {full.error && <Empty small icon="search" title={full.error.message} />}
      </Sheet>
    )
  const src = fileUrl(brand, asset.id)
  const facts = [asset.kind === 'video' ? t('Video') : asset.kind === 'image' ? t('Photo') : t('Document'), asset.durationMs ? duration(asset.durationMs) : null, sizeOf(asset), bytes(asset.bytes), t('{who}, {when}', { who: nameOf(asset.by), when: ago(asset.createdAt) })]
  const posts = full.data?.posts
  return (
    <Sheet
      title={asset.title}
      close={close}
      tall
      actions={
        <>
          {!phone && (
            <>
              <IconButton icon="back" bare label={t('Previous file')} disabled={!before} onClick={before} />
              <IconButton icon="next" bare label={t('Next file')} disabled={!after} onClick={after} />
            </>
          )}
          <MoreMenu
            items={[
              { label: t('Download'), icon: 'download', href: src + '?download' },
              mayWrite && 'line',
              mayWrite && (asset.archived ? { label: t('Bring back'), icon: 'undo', onClick: () => onRestore(asset) } : { label: t('Archive'), icon: 'library', note: t('It leaves the library, but old posts keep it.'), onClick: () => onArchive(asset) }),
            ]}
          />
        </>
      }
      footer={
        mayWrite &&
        (asset.archived ? (
          <Button kind="main" tall wide={phone} onClick={() => onRestore(asset)}>{t('Bring back')}</Button>
        ) : (
          <Button kind="main" tall wide={phone} onClick={() => onWrite(asset)}>{t('New post with this')}</Button>
        ))
      }
    >
      <div className="lib-look">
        {asset.kind === 'image' ? (
          <img src={src} alt={asset.alt} style={{ background: 'var(--so-card2)', aspectRatio: asset.width && asset.height ? `${asset.width} / ${asset.height}` : undefined }} />
        ) : asset.kind === 'video' ? (
          <video src={src} poster={asset.poster ? fileUrl(brand, asset.id, 'poster') : undefined} controls playsInline preload="metadata" style={{ aspectRatio: asset.width && asset.height ? `${asset.width} / ${asset.height}` : undefined }} />
        ) : (
          <Empty small icon="pages" title={asset.title}>
            <Button href={src} icon="open">{t('Open it')}</Button>
          </Empty>
        )}
      </div>
      <div className="stack loose">
        <p className="lib-facts">
          {facts.filter(Boolean).map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
        <div className="stack">
          <TextField label={t('Name')} value={title} onChange={setTitle} maxLength={200} disabled={!mayWrite} onBlur={() => void save({})} />
          <TextArea
            label={asset.kind === 'image' ? t('What is in the picture?') : t('What is in the video?')}
            hint={t('For people who cannot see it. New posts take it over.')}
            value={alt}
            onChange={setAlt}
            rows={2}
            maxLength={1000}
            disabled={!mayWrite}
            onBlur={() => void save({})}
          />
          <Tags value={list} known={tags} disabled={!mayWrite} onChange={(next) => (setList(next), void save({ tags: next }))} />
        </div>
        <div className="stack tight">
          <Label>{posts && posts.length > 0 ? t('Used in') : t('Not used yet')}</Label>
          {posts && posts.length > 0 && (
            <div className="lib-uses">
              {posts.map((post) => (
                <Link key={post.id} to={go(`/review/${post.id}`)}>
                  <PlatformIcon platform={post.platform} size={17} named />
                  <span>
                    <strong className="clip">{post.title}</strong>
                    <small>
                      {post.handle} · {t(STATUS[post.board].label)}
                      {post.when ? ` · ${momentLabel(post.when, lang(), today())}` : ''}
                    </small>
                  </span>
                  <Icon name="next" />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}

/** Words to find a file again. Enter or a comma adds one. */
function Tags({ value, known, disabled, onChange }: { value: string[]; known: string[]; disabled?: boolean; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('')
  const add = (words: string) => {
    const fresh = words.split(',').map((one) => one.trim().toLowerCase().replace(/^#/, '').slice(0, 40)).filter((one) => one && !value.includes(one))
    setText('')
    if (fresh.length) onChange([...value, ...new Set(fresh)].slice(0, 20))
  }
  const ideas = known.filter((one) => !value.includes(one) && (!text || one.includes(text.trim().toLowerCase()))).slice(0, 6)
  return (
    <div className="stack tight">
      <Label htmlFor="lib-tags">{t('Tags')}</Label>
      <div className="lib-tagfield">
        {value.map((one) => (
          <span key={one}>
            {one}
            {disabled ? null : <IconButton icon="close" bare small label={t('Remove {name}', { name: one })} onClick={() => onChange(value.filter((other) => other !== one))} />}
          </span>
        ))}
        <input
          id="lib-tags"
          value={text}
          disabled={disabled}
          maxLength={60}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={value.length ? t('Add a tag') : t('For example: recipe, promo, coffee')}
          onChange={(event) => (event.target.value.includes(',') ? add(event.target.value) : setText(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.preventDefault(), add(text))
            if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {!disabled && ideas.length > 0 && (
        <div className="chips">
          {ideas.map((one) => (
            <button key={one} type="button" className="chip" onMouseDown={(event) => event.preventDefault()} onClick={() => add(one)}>
              <Icon name="plus" />
              {one}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
