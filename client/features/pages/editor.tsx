import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PlaceProps } from '../../app/app.tsx'
import { api, refresh, send, useAction, useApi, type ApiError } from '../../app/api.ts'
import { useRead } from '../../app/read.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useBrand, useCan, useGo, useMe } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, Segmented, cx } from '../../ui/controls.tsx'
import { Alert, Empty, Worm, ago, nameOf } from '../../ui/data.tsx'
import { Confirm, MoreMenu, Sheet, layerOpen, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { clearToasts, toast, toastError } from '../../ui/toast.tsx'
import { blockRule, materialOf, stops, type PageChoices, type PageFull, type PageIssue, type PageMedia } from '../../../shared/pages.ts'
import { cut } from '../../../shared/text.ts'
import { BlockForm, BlockList, DETAILS } from './blocks.tsx'
import { useAway } from './away.ts'
import { DeskContext } from './desk.ts'
import { PageState } from './page.tsx'
import { ChecksPanel, DetailsForm, HistoryPanel, SettingsPanel } from './panels.tsx'
import { Preview, type Device, type Pick } from './preview.tsx'
import { ChangedDialog, CompareDialog, LeadsHere, Note, PublishDialog, SendBackDialog, SubmitDialog, useVersions, type Version } from './review.tsx'
import { useWork, type SaveState } from './work.ts'
import { liveState, useSeePage } from './words.ts'
import './pages.css'

export default function Editor({ rest }: PlaceProps) {
  const id = rest[0] ?? ''
  const at = useAt()
  const go = useGo()
  const [page, setPage] = useState<PageFull | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => {
    let here = true
    setPage(null)
    setError(null)
    api<PageFull>(at(`/pages/${id}`)).then((found) => here && setPage(found), (problem) => here && setError(problem))
    return () => void (here = false)
  }, [id])
  if (page?.id === id) return <Desk key={id} first={page} />
  return (
    <div className="so-full pg-editor">
      {error ? (
        <div className="pg-lost">
          <Empty icon="pages" title={error.message}>
            <Button to={go('/pages')} kind="main">{t('To all pages')}</Button>
          </Empty>
        </div>
      ) : (
        <Worm />
      )}
    </div>
  )
}

type Tab = 'blocks' | 'settings' | 'checks' | 'history'
type Asked = 'changed' | 'submit' | 'publish' | 'send-back' | 'offline' | 'edit' | { compare: [number, number] } | { back: number } | null

function Desk({ first }: { first: PageFull }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const me = useMe()
  const brand = useBrand()
  const phone = usePhone()
  const work = useWork(first)
  const { page, doc } = work
  const { before: read, seen } = useRead(page, (one) => JSON.stringify(materialOf(one.doc)), ({ updatedBy: by }) => by.type === 'user' && by.id === me.id)
  const choices = useApi<PageChoices>(at('/pages/choices')).data
  const [media, setMedia] = useState<PageMedia>(first.media)
  const [tab, setTab] = useState<Tab>('blocks')
  const [side, setSide] = useState<'look' | 'edit' | 'checks'>('look')
  const [device, setDevice] = useState<Device>('computer')
  const [open, setOpen] = useState<string | null>(null)
  const [picked, setPicked] = useState<Pick | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [asked, setAsked] = useState<Asked>(null)
  const [looking, setLooking] = useState<Version | null>(null)
  const waiting = useRef<string | null>(null)
  const versions = useVersions(page.id)

  const readOnly = !can('create')
  const decides = can('approve')
  const locked = page.status === 'approved' && !unlocked
  // Pale examples are for whoever writes. An approver sees what will go online, unless it is still a draft of their own.
  const drafting = page.createdBy.type === 'user' && page.createdBy.id === me.id && (page.status === 'draft' || page.status === 'sent_back')
  const examples = !readOnly && (!decides || drafting)
  const blocked = stops(page.issues).length
  const host = new URL(brand.site).hostname
  const see = useSeePage()
  useEffect(() => {
    document.title = `${doc.title || t('Untitled')} · ${brand.name}`
  }, [doc.title, brand.name])
  useEffect(() => setMedia((old) => ({ ...old, ...page.media })), [page.media])

  const learn = async (ids: string[]) => {
    const found = await api<PageMedia>(at(`/pages/pictures?ids=${ids.join(',')}`)).catch(() => ({}))
    setMedia((old) => ({ ...old, ...found }))
  }

  /* ---- Editing ---- */

  /** Editing an approved page starts a new version, so the first change asks. */
  const may = () => {
    if (readOnly) return false
    if (!locked) return true
    setAsked('edit')
    return false
  }
  const openBlock = (id: string | null, from: 'list' | 'page') => {
    if (id) setPicked({ id, scroll: from === 'list' })
    if (readOnly || (locked && from === 'page')) return setOpen(null)
    if (id && locked) {
      waiting.current = id
      return setAsked('edit')
    }
    setOpen(id)
    if (id) (setTab('blocks'), setLooking(null))
  }
  const goTo = (issue: PageIssue) => {
    if (issue.block) return openBlock(issue.block, 'list')
    if (['title', 'summary', 'topic', 'author'].includes(issue.field ?? '')) return openBlock(DETAILS, 'list')
    if (issue.field) setTab('settings')
  }
  const undo = () => !locked && !looking && work.undo()
  const redo = () => !locked && !looking && work.redo()
  const keys = (key: string, shift: boolean) => {
    if (key === 's') void work.flush().then((ok) => ok && toast(t('Saved')))
    else if (key === 'y' || shift) redo()
    else undo()
  }
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || !/^[zys]$/i.test(event.key) || (layerOpen() && !(event.target as HTMLElement).closest?.('.pg-sheet'))) return
      event.preventDefault()
      latest.current(event.key.toLowerCase(), event.shiftKey)
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  /* ---- Decisions ---- */

  const [reason, setReason] = useState('')
  const [act, acting] = useAction(
    async (name: string, body: object, done: (next: PageFull) => void) => {
      const exact = ['approve', 'publish', 'roll-back'].includes(name)
      // Nobody decides about words that came while they were reading others, also not in a question that was open already.
      if (read && ['approve', 'publish', 'send-back'].includes(name)) return setAsked('changed')
      // A decision is about the version on this screen, not about one that arrived in this very moment.
      const typed = work.state !== 'saved'
      if (!(await work.flush())) return
      const { version, revision, id } = typed ? work.latest() : page
      const next = await send<PageFull>('POST', at(`/pages/${id}/${name}`), { version, ...(exact ? { revision } : {}), ...body })
      work.adopt(next)
      setAsked(null)
      // “Approved” is old news once the page is published.
      clearToasts()
      refresh(at('/pages'))
      refresh(at('/counts'))
      done(next)
    },
    (error) => {
      setAsked(null)
      if (error.code === 'stale') void work.catchUp().catch(toastError)
      if (error.code === 'not-ready') (setTab('checks'), setSide('checks'))
      toastError(error)
    },
  )
  const submit = (note: string) => act('submit', { note }, () => toast(t('Submitted for review.')))
  const approve = () => (blocked ? showChecks() : void act('approve', {}, () => (setUnlocked(false), setOpen(null), toast(t('Approved.'), { note: t('It is not on the website yet.') }))))
  const sendBack = () => act('send-back', { note: reason.trim() }, () => (setReason(''), toast(t('Sent back.'))))
  const seeIt = { label: t('Open'), run: () => window.open(see(page.id, page.url), '_blank', 'noopener') }
  const publish = () => act('publish', {}, () => toast(t('Published.'), { note: t('The website shows it within about a minute.'), action: seeIt }))
  const offline = () => act('offline', {}, () => toast(t('Taken off the website.'), { note: t('Visitors read that this page is no longer available.') }))
  const back = (revision: number) => act('roll-back', { revision }, () => (setLooking(null), toast(t('Version {n} is online again.', { n: revision }), { note: t('The website shows it within about a minute.'), action: seeIt })))
  const [setCampaign] = useAction(async (campaignId: string | null) => {
    if (!(await work.flush())) return
    work.adopt(await send<PageFull>('PATCH', at(`/pages/${page.id}`), { version: work.latest().version, campaignId }))
  }, toastError)
  const [copyPage] = useAction(async () => {
    if (!(await work.flush())) return
    const made = await send<PageFull>('POST', at('/pages'), { kind: page.kind, from: page.id, title: cut(t('{title} (copy)', { title: doc.title }), 120) })
    navigate(go(`/editor/${made.id}`))
  }, toastError)
  const away = useAway()
  const remove = async () => (await work.flush()) && away(work.latest(), () => navigate(go('/pages')))
  const showChecks = () => {
    setTab('checks')
    setSide('checks')
    if (phone) return
    toast(t('Something is missing first.'), { tone: 'info' })
  }
  const askSubmit = () => (blocked ? showChecks() : setAsked('submit'))

  /* ---- Versions ---- */

  const [look] = useAction(async (revision: number) => {
    if (revision === work.latest().revision) return setLooking(null)
    setLooking(await versions.load(revision))
    if (phone) (setSide('look'), setTab('blocks'))
  }, toastError)
  const reuse = async (revision: number) => {
    if (!may()) return
    const old = await versions.load(revision).catch(() => null)
    if (!old) return
    // The address stays: it may be online or shared already.
    work.change((d) => ({ ...old.doc, slug: d.slug, topic: page.wasOnline ? d.topic : old.doc.topic }))
    setMedia((m) => ({ ...m, ...old.media }))
    setLooking(null)
    setTab('blocks')
    toast(t('You are writing on version {n} now.', { n: revision }), { action: { label: t('Undo'), run: work.undo } })
  }
  const compare = (from: number, to: number) => setAsked({ compare: [Math.min(from, to), Math.max(from, to)] })

  /* ---- What this person can do next ---- */

  const live = liveState(page)
  const actions: ReactNode[] = []
  if (!looking) {
    if (read && decides) actions.push(<Button key="changed" kind="main" onClick={() => setAsked('changed')}>{t('See what changed')}</Button>)
    else if (page.status === 'approved') {
      if (page.board === 'live') actions.push(<Button key="see" kind={phone ? 'main' : 'ghost'} icon="open" href={see(page.id, page.url)}>{t('See it on the website')}</Button>)
      else if (decides) actions.push(<Button key="publish" kind="main" icon="globe" onClick={() => setAsked('publish')}>{t('Publish…')}</Button>)
    } else if (decides) {
      if (page.status === 'review') actions.push(<Button key="back" onClick={() => setAsked('send-back')}>{t('Send back')}</Button>)
      actions.push(<Button key="approve" kind="main" icon="check" busy={acting && !asked} onClick={approve}>{t('Approve')}</Button>)
    } else if (!readOnly && page.status !== 'review') actions.push(<Button key="submit" kind="main" icon="send" onClick={askSubmit}>{t('Submit for review')}</Button>)
  }
  const more: (MenuItem | false)[] = [
    !!phone && { label: t('Address and Google'), icon: 'globe', onClick: () => setTab('settings') },
    !!phone && { label: t('Versions and history'), icon: 'history', onClick: () => setTab('history') },
    !!phone && 'line',
    page.online && { label: t('See it on the website'), icon: 'open', href: see(page.id, page.url) },
    { label: t('Open the preview link'), note: t('Shows the draft on {site}', { site: host }), icon: 'eye', href: see(page.id, page.previewUrl, 'newest') },
    !readOnly && { label: t('Make a copy'), icon: 'copy', onClick: () => void copyPage() },
    decides && (page.status === 'draft' || page.status === 'sent_back') && { label: t('Submit for review'), icon: 'send', onClick: askSubmit },
    decides && page.status === 'draft' && !read && { label: t('Send back'), icon: 'comment', onClick: () => setAsked('send-back') },
    decides && page.online && 'line',
    decides && page.online && { label: t('Take it off the website'), icon: 'hold', danger: true, onClick: () => setAsked('offline') },
    !readOnly && !page.online && 'line',
    !readOnly && !page.online && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => void remove() },
  ]

  const leave = async () => {
    await work.flush()
    navigate(go('/pages'))
  }
  const desk = { id: page.id, brand: brand.id, kind: page.kind, media, learn, choices, issues: page.issues }
  const details = <DetailsForm doc={doc} change={work.change} fixed={page.wasOnline} />
  const block = open && open !== DETAILS ? doc.blocks.find((b) => b.id === open) : undefined

  const notices = (
    <>
      {(work.state === 'stale') && (
        <Alert tone="amber" title={t('Somebody else changed this page while you were writing.')}>
          <span className="row tight wrap pg-choice">
            <Button small kind="main" onClick={() => void work.theirs().catch(toastError)}>{t('Load their version')}</Button>
            <Button small onClick={() => void work.ours().catch(toastError)}>{t('Keep mine')}</Button>
          </span>
        </Alert>
      )}
      {read && (
        <Alert tone="amber" title={t('This page changed while you were looking at it.')} action={!decides && <Button small onClick={() => setAsked('changed')}>{t('See what changed')}</Button>}>
          {t('{name} saved a new version {when}.', { name: nameOf(page.updatedBy), when: ago(page.updatedAt) })}
        </Alert>
      )}
      {work.state === 'refused' && <Alert tone="red" title={t('The last change could not be saved.')}>{work.problem}</Alert>}
      {(page.status === 'sent_back' || page.status === 'review') && <Note page={page} reply={page.status === 'review'} />}
      {page.status === 'review' && page.changed && page.before && !read && (
        <div className="pg-notice">
          <p>
            <strong>{t('Changed since version {n}', { n: page.before.revision })}</strong>
            <small>{t('That was the version of the last decision.')}</small>
          </p>
          <Button small onClick={() => compare(page.before!.revision, page.revision)}>{t('See what changed')}</Button>
        </div>
      )}
      {page.status === 'review' && !decides && !page.changed && !page.note && (
        <div className="pg-notice">
          <p>
            <strong>{t('It waits for an approver.')}</strong>
            <small>{t('You can go on editing. They see that it changed.')}</small>
          </p>
        </div>
      )}
      {locked && !readOnly && (
        <div className="pg-notice">
          <p>
            <strong>{page.board === 'live' ? t('This version is published.') : t('This version is approved.')}</strong>
            <small>
              {page.online && page.liveRevision !== page.revision && `${t('Visitors still see version {n}.', { n: page.liveRevision ?? 0 })} `}
              {page.online ? t('Editing starts a new version. What is online stays until you publish again.') : t('Editing starts a new version, and that needs an approval again.')}
            </small>
          </p>
          <Button small icon="edit" onClick={() => setAsked('edit')}>{t('Edit')}</Button>
        </div>
      )}
      {page.online && page.liveRevision !== page.revision && !locked && page.status === 'draft' && (
        <div className="pg-notice">
          <p>
            <strong>{t('You are writing the next version.')}</strong>
            <small>{t('Visitors still see version {n}.', { n: page.liveRevision ?? 0 })}</small>
          </p>
          <Button small onClick={() => compare(page.liveRevision!, page.revision)}>{t('Compare')}</Button>
        </div>
      )}
      {live && ['old', 'missing', 'silent', 'still'].includes(page.check) && (
        <Alert tone={live.tone === 'red' ? 'red' : 'amber'} title={live.label} action={<Button small href={see(page.id, page.url)} icon="open">{t('Open')}</Button>}>{live.note}</Alert>
      )}
    </>
  )
  const list = <BlockList doc={doc} open={open} onOpen={(id) => openBlock(id, 'list')} change={work.change} show={(id) => setPicked({ id, scroll: true })} may={may} readOnly={readOnly} folded={phone} details={details} />
  const settings = <SettingsPanel page={page} doc={doc} change={work.change} setCampaign={(id) => void setCampaign(id)} setPage={work.adopt} readOnly={readOnly || locked} />
  const checks = <ChecksPanel issues={page.issues} go={goTo} />
  const past = <HistoryPanel page={page} looking={looking?.revision ?? null} look={(n) => void look(n)} compare={compare} back={(n) => setAsked({ back: n })} reuse={(n) => void reuse(n)} readOnly={readOnly} />
  const view = (
    <Preview
      id={page.id}
      brand={brand.id}
      kind={page.kind}
      doc={looking?.doc ?? doc}
      media={looking ? { ...media, ...looking.media } : media}
      choices={choices}
      device={phone ? 'phone' : device}
      picked={picked}
      onPick={(id) => !looking && openBlock(id, 'page')}
      onKey={keys}
      examples={examples && !looking}
      quiet={!!looking}
      bare={phone}
    />
  )
  const banner = looking && (
    <div className="pg-looking">
      <Icon name="history" />
      <strong>{t('Version {n}', { n: looking.revision })}</strong>
      <span className="push" />
      <Button small onClick={() => compare(looking.revision, page.revision)}>{t('Compare')}</Button>
      <Button small kind="main" onClick={() => setLooking(null)}>{t('Back to the newest')}</Button>
    </div>
  )

  return (
    <DeskContext.Provider value={desk}>
      <div className={cx('so-full pg-editor', phone && 'is-phone', 'no-dock')}>
        <header className="pg-bar on-frame">
          <IconButton icon="back" label={t('To all pages')} bare onClick={() => void leave()} />
          <div className="pg-name">
            <strong className="clip">{doc.title || t('Untitled')}</strong>
            <span>
              <PageState page={page} />
              <SaveNote state={work.state} />
            </span>
          </div>
          {!phone && (
            <>
              {!readOnly && (
                <div className="pg-steps">
                  <IconButton icon="undo" label={t('Undo')} bare disabled={!work.canUndo || locked || !!looking} onClick={undo} />
                  <IconButton icon="undo" className="is-redo" label={t('Redo')} bare disabled={!work.canRedo || locked || !!looking} onClick={redo} />
                </div>
              )}
              <Segmented
                label={t('Width of the preview')}
                value={device}
                onChange={setDevice}
                className="pg-device"
                options={[
                  { value: 'computer', label: <span className="sr">{t('Computer')}</span>, icon: 'computer' },
                  { value: 'phone', label: <span className="sr">{t('Phone')}</span>, icon: 'phone' },
                ]}
              />
            </>
          )}
          {phone && !readOnly && !locked && <IconButton icon="undo" label={t('Undo')} bare disabled={!work.canUndo} onClick={undo} />}
          <MoreMenu items={more} bare={phone} />
          {!phone && actions}
        </header>

        {phone ? (
          <>
            <div className="pg-tabs">
              <Segmented
                label={t('What to show')}
                value={side}
                onChange={setSide}
                options={[
                  { value: 'look', label: t('Preview') },
                  { value: 'edit', label: t('Blocks') },
                  { value: 'checks', label: t('Checks'), ...(page.issues.length ? { count: page.issues.length } : {}) },
                ]}
              />
            </div>
            <div className="pg-body">
              <div className="pg-pane is-view" hidden={side !== 'look'}>
                {banner}
                {!looking && <div className="pg-top">{notices}</div>}
                {view}
              </div>
              {side === 'edit' && <div className="pg-pane" data-scroll>{list}</div>}
              {side === 'checks' && <div className="pg-pane" data-scroll>{checks}</div>}
            </div>
            {actions.length > 0 && <footer className="pg-actions">{actions}</footer>}
            {(block || open === DETAILS) && (
              <Sheet className="pg-sheet" title={block ? t(blockRule(block.type)!.name) : page.kind === 'article' ? t('Title and summary') : t('Name and description')} close={() => setOpen(null)} footer={<Button kind="main" wide tall onClick={() => setOpen(null)}>{t('Done')}</Button>}>
                {block ? <BlockForm block={block} change={work.change} /> : details}
              </Sheet>
            )}
            {(tab === 'settings' || tab === 'history') && (
              <Sheet className="pg-sheet" tall title={tab === 'settings' ? t('Address and Google') : t('Versions and history')} close={() => setTab('blocks')}>
                {tab === 'settings' ? settings : past}
              </Sheet>
            )}
          </>
        ) : (
          <div className="pg-work">
            <aside className="pg-side">
              <Segmented
                label={t('What to change')}
                value={tab}
                onChange={setTab}
                className="pg-nav"
                options={[
                  { value: 'blocks', label: t('Blocks') },
                  { value: 'settings', label: t('Address and Google') },
                  { value: 'checks', label: t('Checks'), ...(page.issues.length ? { count: page.issues.length } : {}) },
                  { value: 'history', label: t('History') },
                ]}
              />
              <div className="pg-scroll" data-scroll>
                <div className="pg-top">{notices}</div>
                {tab === 'blocks' && list}
                {tab === 'settings' && settings}
                {tab === 'checks' && checks}
                {tab === 'history' && past}
              </div>
            </aside>
            <section className="pg-view" aria-label={t('Preview')}>
              {banner}
              {view}
            </section>
          </div>
        )}
      </div>

      {asked === 'changed' && read && <ChangedDialog read={read} page={page} close={() => setAsked(null)} seen={() => (seen(), setAsked(null))} />}
      {asked === 'submit' && <SubmitDialog page={page} busy={acting} close={() => setAsked(null)} submit={(note) => void submit(note)} />}
      {asked === 'send-back' && <SendBackDialog note={reason} write={setReason} busy={acting} close={() => setAsked(null)} send={() => void sendBack()} />}
      {asked === 'publish' && <PublishDialog page={page} busy={acting} close={() => setAsked(null)} publish={() => void publish()} />}
      {asked === 'offline' && (
        <Confirm danger title={t('Take this page off the website?')} note={t('Visitors read that it is no longer available. Your campaign links lead to the start page instead. You can put it online again at any time.')} yes={t('Take it off')} busy={acting} onYes={() => void offline()} close={() => setAsked(null)}>
          <LeadsHere id={page.id} />
        </Confirm>
      )}
      {asked === 'edit' && (
        <Confirm
          title={page.online ? t('Write a new version?') : t('Change an approved page?')}
          note={page.online ? t('What is online stays as it is. The new version needs an approval before it can be published.') : t('The approval is for exactly this version. After a change, somebody has to approve it again.')}
          yes={t('Edit')}
          close={() => (setAsked(null), (waiting.current = null))}
          onYes={() => {
            setUnlocked(true)
            setAsked(null)
            if (phone) setSide('edit')
            setTab('blocks')
            if (waiting.current) setOpen(waiting.current)
            waiting.current = null
          }}
        />
      )}
      {asked && typeof asked === 'object' && 'compare' in asked && (
        <CompareDialog page={page} now={{ revision: page.revision, doc, media }} from={asked.compare[0]} to={asked.compare[1]} versions={versions} close={() => setAsked(null)} />
      )}
      {asked && typeof asked === 'object' && 'back' in asked && (
        <Confirm
          title={t('Put version {n} online again?', { n: asked.back })}
          note={page.online ? t('It takes the place of version {n} at {address}. What somebody is writing right now is not touched.', { n: page.liveRevision ?? 0, address: page.url.replace(/^https:\/\//, '') }) : t('Everybody can read it at {address} again.', { address: page.url.replace(/^https:\/\//, '') })}
          yes={t('Put it online')}
          busy={acting}
          onYes={() => void back(asked.back)}
          close={() => setAsked(null)}
        />
      )}
    </DeskContext.Provider>
  )
}

/** Quiet while everything is fine. */
function SaveNote({ state }: { state: SaveState }) {
  const text = { saved: t('Saved'), waiting: t('Saving…'), saving: t('Saving…'), offline: t('No connection. Trying again…'), refused: t('Not saved'), stale: t('Not saved') }[state]
  return (
    <span className={cx('pg-saved', ['offline', 'refused', 'stale'].includes(state) && 't-amber')} role="status">
      {text}
    </span>
  )
}
