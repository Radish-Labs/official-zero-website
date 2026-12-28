import { useEffect, useMemo, useState } from 'react'
import { api, useApi } from '../../app/api.ts'
import { useAt, useBrand } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, Select, TextArea, cx } from '../../ui/controls.tsx'
import { Alert, Empty, Worm, ago, nameOf } from '../../ui/data.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { saysMore } from '../../../shared/text.ts'
import { comparePages, diffWords, stops, type Change, type PageDoc, type PageFull, type PageLead, type PageMedia } from '../../../shared/pages.ts'

type Act = { page: PageFull; busy: boolean; close: () => void }

export function SubmitDialog({ page, busy, close, submit }: Act & { submit: (note: string) => void }) {
  const [note, setNote] = useState('')
  const answer = page.status === 'sent_back' && page.note
  return (
    <Dialog
      title={t('Submit for review')}
      note={t('An approver looks at it next. You can go on editing while you wait.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" icon="send" busy={busy} onClick={() => submit(note.trim())}>{t('Submit')}</Button>
        </>
      }
    >
      {answer && <Note page={page} />}
      <TextArea label={answer ? t('Your answer') : t('Note for the reviewer')} value={note} onChange={setNote} maxLength={2000} rows={3} autoFocus placeholder={answer ? t('What did you change?') : t('Optional')} />
    </Dialog>
  )
}

export function SendBackDialog({ note, write, busy, close, send }: Omit<Act, 'page'> & { note: string; write: (note: string) => void; send: () => void }) {
  return (
    <Dialog
      title={t('Send back')}
      note={t('Say what should change. What is online stays online.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!saysMore(note)} onClick={send}>{t('Send back')}</Button>
        </>
      }
    >
      <TextArea label={t('What should change?')} value={note} onChange={write} maxLength={2000} rows={4} autoFocus />
    </Dialog>
  )
}

/** Publishing says exactly what appears where, and what it takes the place of. */
export function PublishDialog({ page, busy, close, publish }: Act & { publish: () => void }) {
  const brand = useBrand()
  const host = new URL(brand.site).hostname
  const warnings = page.issues.filter((i) => i.level === 'warn').length
  const blocked = stops(page.issues).length > 0
  return (
    <Dialog
      title={page.online ? t('Publish the new version?') : t('Publish this page?')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={blocked} onClick={publish} data-autofocus>{t('Publish on {site}', { site: host })}</Button>
        </>
      }
    >
      <div className="pg-where">
        <small>{t('Everybody can read it at')}</small>
        <strong>{page.url.replace(/^https:\/\//, '')}</strong>
      </div>
      <ul className="pg-facts">
        <li>
          <Icon name="check" />
          <span>{t('Version {n}, approved by {name} {when}', { n: page.revision, name: nameOf(page.approved?.by), when: page.approved ? ago(page.approved.at) : '' })}</span>
        </li>
        {page.online && (
          <li>
            <Icon name="history" />
            <span>{t('It takes the place of version {n}. You can put that one back at any time.', { n: page.liveRevision ?? 0 })}</span>
          </li>
        )}
        <li>
          <Icon name={page.doc.seo.index ? 'search' : 'lock'} />
          <span>{page.doc.seo.index ? t('Google may show it.') : t('Google is asked not to show it. People find it through your links.')}</span>
        </li>
        <li>
          <Icon name="clock" />
          <span>{t('The website shows it within about a minute.')}</span>
        </li>
      </ul>
      {warnings > 0 && <p className="soft pg-small">{tn(warnings, 'There is {n} thing worth a look in the checks.', 'There are {n} things worth a look in the checks.')}</p>}
    </Dialog>
  )
}

/** What still sends people to this page, so that nobody takes it away without knowing. */
export function LeadsHere({ id }: { id: string }) {
  const leads = useApi<PageLead[]>(useAt()(`/pages/${id}/leads`)).data
  if (!leads?.length) return null
  return (
    <Alert tone="amber" title={tn(leads.length, '{n} approved post or page leads here', '{n} approved posts and pages lead here')}>
      {t('Change this too, or people end up nowhere: {names}', { names: leads.slice(0, 5).map((one) => one.title).join(' · ') })}
    </Alert>
  )
}

/** The reviewer's words, and the answer to them. */
export function Note({ page, reply }: { page: PageFull; reply?: boolean }) {
  if (!page.note && !(reply && page.reply)) return null
  return (
    <div className="pg-notes">
      {page.note && (
        <blockquote>
          <small>
            {nameOf(page.note.by)} · {page.note.at ? ago(page.note.at) : ''}
          </small>
          <p>{page.note.text}</p>
        </blockquote>
      )}
      {reply && page.reply && (
        <blockquote className="is-reply">
          <small>
            {nameOf(page.reply.by)} · {page.reply.at ? ago(page.reply.at) : ''}
          </small>
          <p>{page.reply.text}</p>
        </blockquote>
      )}
    </div>
  )
}

/* ---- Two versions side by side ---- */

export type Version = { revision: number; doc: PageDoc; media: PageMedia }
/** Loads versions once and keeps them. */
export function useVersions(id: string) {
  const at = useAt()
  const [all, setAll] = useState<Record<number, Version>>({})
  const load = async (n: number): Promise<Version> => {
    if (all[n]) return all[n]
    const found = await api<Version>(at(`/pages/${id}/revisions/${n}`))
    setAll((old) => ({ ...old, [n]: found }))
    return found
  }
  return { all, load, put: (v: Version) => setAll((old) => ({ ...old, [v.revision]: v })) }
}

export function CompareDialog({ page, now, from: first, to: second, versions, close }: { page: PageFull; now: Version; from: number; to: number; versions: ReturnType<typeof useVersions>; close: () => void }) {
  const [from, setFrom] = useState(first)
  const [to, setTo] = useState(second)
  const get = (n: number) => (n === now.revision ? now : versions.all[n])
  useEffect(() => {
    for (const n of [from, to]) if (n !== now.revision) void versions.load(n).catch(() => {})
  }, [from, to])
  const a = get(from)
  const b = get(to)
  const changes = useMemo(() => (a && b ? comparePages(a.doc, b.doc) : null), [a, b])
  const options = page.revisions.map((r) => ({ value: String(r.revision), label: `${t('Version {n}', { n: r.revision })}${r.live ? ` · ${t('online')}` : r.revision === page.revision ? ` · ${t('newest')}` : ''}` }))
  const media = { ...a?.media, ...b?.media }
  return (
    <Dialog title={t('What changed')} size="wide" close={close} className="pg-diff">
      <div className="pg-pair">
        <Select value={String(from)} onChange={(v) => setFrom(Number(v))} options={options} aria-label={t('Older version')} />
        <Icon name="next" />
        <Select value={String(to)} onChange={(v) => setTo(Number(v))} options={options} aria-label={t('Newer version')} />
      </div>
      {!changes ? <Worm /> : !changes.length ? <Empty icon="check" title={t('These versions are the same.')} small /> : <ChangeList changes={changes} media={media} />}
    </Dialog>
  )
}

/** What somebody else changed since this person read the page. A decision waits until they have looked at it. */
export function ChangedDialog({ read, page, close, seen }: { read: PageFull; page: PageFull; close: () => void; seen: () => void }) {
  return (
    <Dialog
      title={t('What changed just now')}
      note={t('{name} saved a new version {when}.', { name: nameOf(page.updatedBy), when: ago(page.updatedAt) })}
      size="wide"
      close={close}
      className="pg-diff"
      footer={
        <>
          <Button onClick={close}>{t('Close')}</Button>
          <Button kind="main" onClick={seen} data-autofocus>{t('I have seen it')}</Button>
        </>
      }
    >
      <ChangeList changes={comparePages(read.doc, page.doc)} media={{ ...read.media, ...page.media }} />
    </Dialog>
  )
}

const KIND = { added: 'New', removed: 'Taken out', changed: 'Changed', moved: 'Moved' } as const
export function ChangeList({ changes, media }: { changes: Change[]; media: PageMedia }) {
  return (
    <ul className="pg-changes">
      {changes.map((c, i) => {
        const name = [...new Set([c.part && t(c.part), c.field && t(c.field)].filter(Boolean))].join(' · ')
        const { before, after } = c
        return (
          <li key={i} data-kind={c.kind}>
            <header>
              <strong>{c.kind === 'moved' ? t('The blocks have another order') : name}</strong>
              {c.kind !== 'moved' && <span className={cx('pill', c.kind === 'added' && 'is-mint', c.kind === 'removed' && 'is-red')}>{t(KIND[c.kind])}</span>}
            </header>
            {c.kind === 'changed' && (before || after) && (
              <p>
                {['Shown in Google'].includes(c.field)
                  ? `${t(before === 'yes' ? 'Yes' : 'No')} → ${t(after === 'yes' ? 'Yes' : 'No')}`
                  : diffWords(before, after).map((d, n) => (d.t === 'same' ? <span key={n}>{d.v}</span> : d.t === 'gone' ? <del key={n}>{d.v}</del> : <ins key={n}>{d.v}</ins>))}
              </p>
            )}
            {c.kind === 'added' && after && <p>{after}</p>}
            {c.kind === 'removed' && before && <p className="soft">{before}</p>}
            {c.pictures && (c.pictures.before.length > 0 || c.pictures.after.length > 0) && c.pictures.before.join() !== c.pictures.after.join() && (
              <div className="pg-shots">
                {c.pictures.before.map((id) => media[id] && <img key={`b${id}`} src={media[id].src} alt={t('Before')} className={c.kind === 'removed' || !c.pictures!.after.includes(id) ? 'is-gone' : undefined} />)}
                {c.pictures.before.length > 0 && c.pictures.after.length > 0 && <Icon name="next" />}
                {c.pictures.after.map((id) => media[id] && <img key={`a${id}`} src={media[id].src} alt={t('After')} />)}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
