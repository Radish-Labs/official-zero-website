import { useEffect, useRef, useState } from 'react'
import { api, useAction } from '../../app/api.ts'
import { useAt, useBrand, useCan, useMe } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, CopyButton, Segmented, Select, Switch, TextField, cx } from '../../ui/controls.tsx'
import { Empty, Timeline, ago, nameOf } from '../../ui/data.tsx'
import { MoreMenu } from '../../ui/overlay.tsx'
import { PublicArea, PublicField } from '../../ui/public.tsx'
import { Icon, type IconName } from '../../ui/icons.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { LIMITS, TOPICS, coverOf, hasTopics, minutesOf, pagePath, slugProblem, type PageDoc, type PageEvent, type PageFull, type PageIssue } from '../../../shared/pages.ts'
import { cut } from '../../../shared/text.ts'
import { AddressField } from './page.tsx'
import type { Change } from './blocks.tsx'
import { useDesk } from './desk.ts'
import { limit, sayIssue } from './limit.tsx'
import { PicturePicker } from './pictures.tsx'
import { shortDay, useSeePage } from './words.ts'

const size = (text: string) => [...text].length

/** Title, summary, topic and author: the first row of the block list. */
export function DetailsForm({ doc, change, fixed }: { doc: PageDoc; change: Change; fixed: boolean }) {
  const { kind, brand, issues } = useDesk()
  const me = useMe()
  const put = (patch: Partial<PageDoc>, key?: string) => change((d) => ({ ...d, ...patch }), key)
  const wrong = (field: string) => issues.find((i) => !i.block && i.field === field && i.level === 'block')
  return (
    <div className="pg-form">
      <PublicField
        label={kind === 'article' ? t('Title') : t('Name of the page')}
        value={doc.title}
        placeholder={kind === 'article' ? 'Cara membaca label gula' : 'Kopi tanpa gula'}
        onChange={(title) => put({ title }, 'title')}
        hint={kind === 'landing' ? t('Google and the browser tab show it. Visitors see the big title of the opening.') : undefined}
        {...limit(doc.title, LIMITS.title)}
      />
      <PublicArea
        label={kind === 'article' ? t('Summary') : t('Short description')}
        value={doc.summary}
        rows={3}
        placeholder={kind === 'article' ? 'Satu atau dua kalimat tentang isi artikel.' : 'Satu atau dua kalimat tentang halaman ini.'}
        onChange={(summary) => put({ summary }, 'summary')}
        hint={kind === 'article' ? t('Stands under the title, in the list of articles and in Google.') : t('Google and WhatsApp show it when somebody shares the page.')}
        {...limit(doc.summary, LIMITS.summary, 160)}
      />
      {kind === 'article' && (
        <>
          {hasTopics(brand) ? (
            <Select
              label={t('Topic')}
              value={doc.topic}
              disabled={fixed}
              empty={t('Choose')}
              onChange={(topic) => put({ topic })}
              options={TOPICS.map((x) => ({ value: x.id, label: t(x.name) }))}
              hint={fixed ? t('It is part of the address, which stays the same after publishing.') : t('The topic is part of the address.')}
              wrong={wrong('topic') ? sayIssue(wrong('topic')!) : null}
            />
          ) : (
            <TextField label={t('Topic')} value={doc.topic} placeholder="Resep" onChange={(topic) => put({ topic }, 'topic')} hint={t('A small line above the title.')} {...limit(doc.topic, LIMITS.topic)} />
          )}
          <TextField label={t('Author')} value={doc.author} placeholder={me.name} onChange={(author) => put({ author }, 'author')} hint={tn(minutesOf(doc), '{n} minute to read', '{n} minutes to read')} {...limit(doc.author, LIMITS.author)} />
        </>
      )}
    </div>
  )
}

/** Where the page lives, and how it looks in Google and WhatsApp. */
export function SettingsPanel({ page, doc, change, setCampaign, newLink, readOnly }: { page: PageFull; doc: PageDoc; change: Change; setCampaign: (id: string | null) => void; newLink: () => Promise<unknown>; readOnly: boolean }) {
  const { brand, kind, media, learn, choices } = useDesk()
  const at = useAt()
  const { site, name } = useBrand()
  const can = useCan()
  const see = useSeePage()
  const fixed = page.wasOnline
  const [slug, setSlug] = useState(doc.slug)
  const [answer, setAnswer] = useState<{ slug: string; free: boolean; problem: string | null; next: string | null } | null>(null)
  const [picking, setPicking] = useState(false)
  useEffect(() => setSlug(doc.slug), [doc.slug])
  const take = (next: string) => change((d) => ({ ...d, slug: next }), 'slug')
  // The address is only taken over once the server says that it is free, so a save never fails half-way through a word.
  useEffect(() => {
    setAnswer(null)
    if (slug === doc.slug || fixed) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      api(at(`/pages/address?kind=${kind}&page=${page.id}&slug=${encodeURIComponent(slug)}`), { signal: stop.signal }).then(
        (found) => {
          setAnswer(found)
          if (found.free) take(found.slug)
        },
        () => !stop.signal.aborted && !slugProblem(slug) && take(slug),
      )
    }, 350)
    return () => (clearTimeout(timer), stop.abort())
  }, [slug])
  // Without a connection, or when this closes before the answer is there, it goes along with the next save. That says when it is taken.
  const open = useRef('')
  open.current = slug !== doc.slug && !fixed && !answer && !slugProblem(slug) ? slug : ''
  useEffect(() => () => void (open.current && take(open.current)), [])
  const wrong = slug === doc.slug ? slugProblem(slug) : (answer && !answer.free && (answer.next ? 'This address is taken. “{next}” is free.' : answer.problem)) || null

  const seo = (patch: Partial<PageDoc['seo']>, key?: string) => change((d) => ({ ...d, seo: { ...d.seo, ...patch } }), key)
  const title = doc.seo.title || doc.title
  const about = doc.seo.description || doc.summary
  // An empty field counts what Google takes in its place.
  const google = (own: string, shown: string, max: number, soft: number) => (own ? limit(own, max, soft) : { count: `${size(shown)} / ${soft}` })
  const cover = coverOf(doc)
  const host = new URL(site).hostname
  const path = pagePath(brand, { kind, slug: doc.slug, topic: doc.topic })
  const [renew, renewing] = useAction(async () => {
    await newLink()
    toast(t('The old preview link no longer works.'), { tone: 'info' })
  }, toastError)
  return (
    <div className="pg-panel">
      <fieldset disabled={readOnly}>
        <AddressField
          brand={brand}
          kind={kind}
          topic={doc.topic}
          value={slug}
          onChange={setSlug}
          disabled={fixed || readOnly}
          free={slug === doc.slug || !!answer?.free}
          wrong={wrong && t(wrong, { next: answer?.next ?? '' })}
          hint={fixed ? t('This page was online, so its address stays. People may have saved or shared it.') : t('Short and clear. It cannot change after publishing.')}
        />

        <section>
          <h3>{t('In Google')}</h3>
          <div className="pg-google" aria-hidden="true">
            <small>
              {host} › {path.split('/').filter(Boolean).join(' › ')}
            </small>
            <strong>{title ? `${size(title) > 62 ? cut(title, 60).trimEnd() + '…' : title}` : t('No title yet')}</strong>
            <p>{about ? (size(about) > 160 ? cut(about, 157).trimEnd() + '…' : about) : t('No description yet')}</p>
          </div>
          <PublicField label={t('Title for Google')} value={doc.seo.title} placeholder={doc.title} onChange={(v) => seo({ title: v }, 'seo.title')} hint={t('Leave it empty to use the title of the page.')} {...google(doc.seo.title, title, LIMITS.seoTitle, 60)} />
          <PublicArea label={t('Description for Google')} value={doc.seo.description} rows={2} placeholder={doc.summary} onChange={(v) => seo({ description: v }, 'seo.description')} {...google(doc.seo.description, about, LIMITS.seoDescription, 160)} />
          <div className="setting">
            <div>
              <strong>{t('Let Google find this page')}</strong>
              <small>{kind === 'landing' ? t('Usually off for a campaign page, so that it does not compete with the shop.') : t('Usually on for articles.')}</small>
            </div>
            <Switch checked={doc.seo.index} label={t('Let Google find this page')} disabled={readOnly} onChange={(index) => seo({ index })} />
          </div>
        </section>

        <section>
          <h3>{t('When somebody shares the link')}</h3>
          <div className="pg-share">
            <button type="button" onClick={() => setPicking(true)} aria-label={t('Change the picture')}>
              {cover && media[cover] ? <img src={media[cover].src} alt="" /> : <Icon name="image" />}
            </button>
            <div>
              <strong className="lines2">{title || t('No title yet')}</strong>
              <p className="lines2">{about || t('No description yet')}</p>
              <small>{host}</small>
            </div>
          </div>
          <div className="row tight">
            <Button small onClick={() => setPicking(true)}>{t('Choose another picture')}</Button>
            {doc.seo.image && <Button small kind="plain" onClick={() => seo({ image: '' })}>{t('Use the first picture of the page')}</Button>}
          </div>
        </section>

        <section>
          <h3>{t('More')}</h3>
          <div className="pg-two">
            <div className="field">
              <span className="label">{t('Language of the page')}</span>
              <Segmented className="pg-low" label={t('Language of the page')} value={doc.lang} onChange={(lang) => change((d) => ({ ...d, lang }))} options={[{ value: 'id', label: 'Indonesia' }, { value: 'en', label: 'English' }]} />
            </div>
            <Select label={t('Campaign')} value={page.campaignId ?? ''} onChange={(id) => setCampaign(id || null)} empty={t('No campaign')} options={(choices?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name }))} />
          </div>
        </section>
      </fieldset>

      <section>
        <h3>{t('Preview link')}</h3>
        <p className="soft pg-small">{t('Shows this page on the {name} website before it is published. Only people with the link can open it, until {day}.', { name, day: shortDay(page.previewUntil) })}</p>
        <div className="row tight">
          <CopyButton small text={page.previewUrl} label={t('Copy the preview link')} />
          <Button small href={see(page.id, page.previewUrl, 'newest')} icon="open">{t('Open')}</Button>
          {can('create') && <Button small kind="plain" busy={renewing} onClick={() => void renew()}>{t('New link')}</Button>}
        </div>
      </section>
      {picking && (
        <PicturePicker
          close={() => setPicking(false)}
          done={([picture]) => {
            void learn([picture.assetId])
            seo({ image: picture.assetId })
          }}
        />
      )}
    </div>
  )
}

export function ChecksPanel({ issues, go }: { issues: PageIssue[]; go: (issue: PageIssue) => void }) {
  const stop = issues.filter((i) => i.level === 'block')
  const warn = issues.filter((i) => i.level === 'warn')
  if (!issues.length) return <Empty icon="check" title={t('Everything is in order.')} note={t('Texts, pictures, links and the address were checked.')} small />
  const list = (title: string, items: PageIssue[]) =>
    items.length > 0 && (
      <section>
        <h3>{title}</h3>
        <ul className="pg-checks">
          {items.map((issue, i) => (
            <li key={i}>
              <button type="button" onClick={() => go(issue)}>
                <span className={cx('dot', issue.level === 'block' ? 'is-red' : 'is-amber')} />
                <span>{sayIssue(issue)}</span>
                {(issue.block || issue.field) && <Icon name="next" />}
              </button>
            </li>
          ))}
        </ul>
      </section>
    )
  return (
    <div className="pg-panel">
      {list(t('Before it can go out'), stop)}
      {list(t('Worth a look'), warn)}
    </div>
  )
}

const EVENTS: Record<string, { icon: IconName; text: string }> = {
  created: { icon: 'plus', text: 'Page created' },
  revised: { icon: 'edit', text: 'Version {n} started' },
  submitted: { icon: 'send', text: 'Version {n} submitted for review' },
  approval_lost: { icon: 'undo', text: 'Changed after the approval, so it needs a new one' },
  approved: { icon: 'check', text: 'Version {n} approved' },
  sent_back: { icon: 'comment', text: 'Version {n} sent back' },
  published: { icon: 'globe', text: 'Version {n} published' },
  rolled_back: { icon: 'history', text: 'Version {n} put online again' },
  unpublished: { icon: 'hold', text: 'Taken off the website' },
  archived: { icon: 'trash', text: 'Deleted' },
  restored: { icon: 'undo', text: 'Brought back' },
}

export function HistoryPanel({ page, looking, look, compare, back, reuse, readOnly }: { page: PageFull; looking: number | null; look: (revision: number) => void; compare: (from: number, to: number) => void; back: (revision: number) => void; reuse: (revision: number) => void; readOnly: boolean }) {
  const can = useCan()
  const last = page.revision
  return (
    <div className="pg-panel">
      <section>
        <h3>{t('Versions')}</h3>
        <ol className="pg-versions">
          {page.revisions.map((r) => (
            <li key={r.revision} className={cx((looking ?? last) === r.revision && 'is-shown')}>
              <button type="button" onClick={() => look(r.revision)}>
                <b className="mono">{r.revision}</b>
                <span>
                  <strong>{nameOf(r.by)}</strong>
                  <small>{ago(r.at)}</small>
                </span>
                {r.live && <span className="pill">{t('Online')}</span>}
                {!r.live && r.approved && <span className="pill is-mint">{t('Approved')}</span>}
                {r.revision === last && !r.live && !r.approved && <span className="pill">{t('Newest')}</span>}
              </button>
              <MoreMenu
                small
                bare
                items={[
                  { label: t('Look at it'), icon: 'eye', onClick: () => look(r.revision) },
                  r.revision !== last && { label: t('Compare with the newest version'), icon: 'slides', onClick: () => compare(r.revision, last) },
                  r.revision === last && last > 1 && { label: t('Compare with the version before'), icon: 'slides', onClick: () => compare(last - 1, last) },
                  !readOnly && r.revision !== last && { label: t('Go on writing from this version'), icon: 'edit', onClick: () => reuse(r.revision) },
                  can('approve') && r.again && { label: t('Put this version online again'), icon: 'history', onClick: () => back(r.revision) },
                ]}
              />
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3>{t('What happened')}</h3>
        <Timeline items={page.events.map((e) => ({ key: e.id, ...sayEvent(e), at: e.at, by: e.by, body: e.note || undefined }))} />
      </section>
    </div>
  )
}
const sayEvent = (event: PageEvent) => {
  const known = EVENTS[event.kind] ?? { icon: 'info' as const, text: event.kind }
  return { icon: known.icon, title: t(known.text, { n: event.revision }) }
}

