import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import type { PlaceProps } from '../../app/app.tsx'
import { api, make, refresh, send, useAction, useApi, type ApiError } from '../../app/api.ts'
import { useRead } from '../../app/read.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useBrand, useBrandId, useCan, useGo, useMe } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, DangerButton, IconButton, Segmented, cx } from '../../ui/controls.tsx'
import { Alert, Empty, Worm, ago, nameOf } from '../../ui/data.tsx'
import { Confirm, MoreMenu, Sheet, layerOpen, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { clearToasts, toast, toastError } from '../../ui/toast.tsx'
import { LONGEST, blockRule, materialOf, stops, tooLong, type PageChoices, type PageFull, type PageIssue, type PageMedia } from '../../../shared/pages.ts'
import type { Stamp } from '../../../shared/types.ts'
import { BlockForm, BlockList, DETAILS } from './blocks.tsx'
import { brief } from '../review/words.ts'
import { useAway } from './away.ts'
import { DeskContext } from './desk.ts'
import { forgetWords, placeOf, unsaved } from './keep.ts'
import { sayIssue } from './limit.tsx'
import { PageState } from './page.tsx'
import { ChecksPanel, DetailsForm, HistoryPanel, SettingsPanel } from './panels.tsx'
import { Preview, type Device, type Pick } from './preview.tsx'
import { ChangedDialog, CompareDialog, LeadsHere, Note, PublishDialog, SendBackDialog, SubmitDialog, useVersions, type Version } from './review.tsx'
import { lastWords, notYet, useWork, type SaveState } from './work.ts'
import { liveState, useSeePage } from './words.ts'
import './pages.css'

export default function Editor({ rest }: PlaceProps) {
  const id = rest[0] ?? ''
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const place = placeOf(useMe().id, useBrandId(), id)
  const [page, setPage] = useState<PageFull | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [tries, again] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let here = true
    setPage(null)
    setError(null)
    lastWords(id)
      .then(() => api<PageFull>(at(`/pages/${id}`)))
      .then((found) => here && setPage(found), (problem) => here && setError(problem))
    return () => void (here = false)
  }, [id, tries])
  const [bring, bringing] = useAction(async () => setPage(await send<PageFull>('POST', at(`/pages/${id}/restore`))), toastError)
  if (page?.id === id) return <Desk key={id} first={page} />
  const waits = !!error && can('create') && unsaved(place).length > 0
  return (
    <div className="so-full pg-editor">
      {error ? (
        <div className="pg-lost">
          <Empty icon="pages" title={error.message} note={waits && t('What you wrote here is not saved yet. It waits on this device.')}>
            <div className="row tight wrap pg-ways">
              {error.status === 404 && waits && <Button kind="main" icon="undo" busy={bringing} onClick={() => void bring()}>{t('Bring back')}</Button>}
              {error.status !== 404 && error.status !== 403 && <Button kind="main" icon="refresh" onClick={again}>{t('Try again')}</Button>}
              <Button to={go('/pages')}>{t('To all pages')}</Button>
              {error.status === 404 && waits && <DangerButton confirm={t('Throw your words away?')} onConfirm={() => (forgetWords(place), navigate(go('/pages')))}>{t('Throw away')}</DangerButton>}
            </div>
          </Empty>
        </div>
      ) : (
        <Worm />
      )}
    </div>
  )
}

type Tab = 'blocks' | 'settings' | 'checks' | 'history'
type Asked = 'changed' | 'other' | 'submit' | 'publish' | 'send-back' | 'offline' | 'edit' | { compare: [number, number] } | { back: number } | null

function Desk({ first }: { first: PageFull }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const me = useMe()
  const brand = useBrand()
  const phone = usePhone()
  const readOnly = !can('create')
  const work = useWork(first, !readOnly)
  const { page, doc, locked } = work
  const isMe = (by: Stamp | null | undefined) => by?.type === 'user' && by.id === me.id
  const { before: read, base, theirs, seen, knows } = useRead(page, (one) => JSON.stringify(materialOf(one.doc)), (one) => !!isMe(one.updatedBy))
  const choices = useApi<PageChoices>(at('/pages/choices')).data
  const [media, setMedia] = useState<PageMedia>(first.media)
  const [tab, setTab] = useState<Tab>('blocks')
  const [side, setSide] = useState<'look' | 'edit' | 'checks'>('look')
  const [device, setDevice] = useState<Device>('computer')
  const [open, setOpen] = useState<string | null>(null)
  const [picked, setPicked] = useState<Pick | null>(null)
  const [asked, setAsked] = useState<Asked>(null)
  const [looking, setLooking] = useState<Version | null>(null)
  const waiting = useRef<string | null>(null)
  const versions = useVersions(page.id)

  const decides = can('approve')
  // Pale examples are for whoever writes. An approver sees what will go online, unless it is still a draft of their own.
  const drafting = page.createdBy.type === 'user' && page.createdBy.id === me.id && (page.status === 'draft' || page.status === 'sent_back')
  const examples = !readOnly && (!decides || drafting)
  // The editor counts along, so a text that gets too long says so at once and not only after the next save.
  const long = useMemo(() => tooLong(doc, page.kind), [doc, page.kind])
  const issues = [...long, ...page.issues.filter((one) => !one.long)]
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
  // While it is open whether the approval may go, the letters that ask for it can still be taken back.
  const steps = !looking && (!locked || work.state === 'approved')
  const undo = () => steps && work.undo()
  const redo = () => steps && work.redo()
  const keys = (key: string, shift: boolean) => {
    if (key === 's') void ready().then((ok) => ok && toast(t('Saved')))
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

  // One that is longer than anybody writes is not even saved. The sentence of the server would name it in English.
  const huge = long.find(({ vars }) => Number(vars!.n) + Number(vars!.max) > LONGEST)
  const problem = huge ? sayIssue(huge) : work.problem
  /** Nothing goes on while words on this screen are not saved yet, and then this says what they wait for. */
  const ready = async () => {
    if (await work.flush()) return true
    const { state, problem: why } = work.latest()
    // The answer that is missing stands on the page, so the question that lies over it goes.
    if (state !== 'offline') setAsked(null)
    toast(t('Your last words are not saved yet.'), { key: notYet(page.id), tone: 'info', note: state === 'stale' ? t('Choose first which version stays.') : state === 'approved' ? t('Say first whether the approved page should change.') : huge ? problem : why })
    return false
  }
  const [reason, setReason] = useState('')
  const [answer, setAnswer] = useState('')
  const [act, acting] = useAction(
    async (name: string, body: object, done: (next: PageFull) => void, before?: (now: PageFull) => Promise<PageFull> | null) => {
      const exact = ['approve', 'publish', 'roll-back'].includes(name)
      // Nobody decides about words that came while they were reading others, also not in a question that was open already.
      if (read && ['approve', 'publish', 'send-back'].includes(name)) return setAsked('changed')
      // A decision is about the version on this screen, not about one that arrived in this very moment.
      const typed = work.state !== 'saved'
      if (!(await ready())) return
      const seen = typed ? work.latest().page : page
      if (['submit', 'approve', 'publish'].includes(name) && stops(seen.issues).length) return showChecks()
      const next = await work.beside(({ id, version, revision }) => send<PageFull>('POST', at(`/pages/${id}/${name}`), { version, ...(exact ? { revision } : {}), ...body }), seen, before)
      setAsked(null)
      // “Approved” is old news once the page is published.
      clearToasts()
      refresh(at('/pages'))
      refresh(at('/counts'))
      done(next)
    },
    (error) => {
      setAsked(null)
      if (error.code !== 'not-ready') return toastError(error)
      // Something around the page changed, such as a link that was taken away. The new checks say what.
      void work.catchUp().catch(toastError)
      showChecks()
    },
  )
  // The answer to the first try got lost, and the note was changed since then. The page is where it should be, so only the new note goes there.
  const submit = () => {
    const note = answer.trim()
    const before = (now: PageFull) => {
      if (now.status !== 'review' || !isMe(now.events.find(({ kind }) => kind === 'submitted')?.by)) return null
      return note && note !== now.reply?.text ? send<PageFull>('PATCH', at(`/pages/${now.id}`), { version: now.version, note }) : Promise.resolve(now)
    }
    return act('submit', { note }, () => (setAnswer(''), toast(t('Submitted for review.'))), before)
  }
  const approve = () => act('approve', {}, () => (setOpen(null), toast(t('Approved.'), { note: t('It is not on the website yet.') })))
  const sendBack = () => {
    const note = reason.trim()
    const before = (now: PageFull) => {
      if (now.status !== 'sent_back' || !isMe(now.note?.by)) return null
      return note !== now.note?.text ? send<PageFull>('POST', at(`/pages/${now.id}/send-back`), { version: now.version, note }) : Promise.resolve(now)
    }
    return act('send-back', { note }, () => (setReason(''), toast(t('Sent back.'))), before)
  }
  const seeIt = { label: t('Open'), run: () => window.open(see(page.id, page.url), '_blank', 'noopener') }
  const publish = () => act('publish', {}, () => toast(t('Published.'), { note: t('The website shows it within about a minute.'), action: seeIt }))
  const offline = () => act('offline', {}, () => toast(t('Taken off the website.'), { note: t('Visitors read that this page is no longer available.') }))
  const back = (revision: number) => act('roll-back', { revision }, () => (setLooking(null), toast(t('Version {n} is online again.', { n: revision }), { note: t('The website shows it within about a minute.'), action: seeIt })))
  const [setCampaign] = useAction(async (campaignId: string | null) => {
    if (await ready()) await work.beside(({ id, version }) => send<PageFull>('PATCH', at(`/pages/${id}`), { version, campaignId }))
  }, toastError)
  const newLink = () => work.beside(({ id }) => send<PageFull>('POST', at(`/pages/${id}/preview`)))
  const [copyPage] = useAction(async () => {
    if (!(await ready())) return
    const made = await make<PageFull>(at('/pages'), { kind: page.kind, from: page.id, title: t('{title} (copy)', { title: doc.title || page.title }) })
    navigate(go(`/editor/${made.id}`))
  }, toastError)
  const away = useAway()
  const remove = async () => (await ready()) && away(work.latest().page, () => navigate(go('/pages')))
  const showChecks = () => {
    setAsked(null)
    setTab('checks')
    setSide('checks')
    toast(t('Something is missing first.'), { tone: 'info' })
  }
  /** Asks when the page can really go on, and otherwise says at once what is missing. */
  const [ask, asking] = useAction(async (what: 'submit' | 'publish') => {
    if (await ready()) stops(work.latest().page.issues).length ? showChecks() : setAsked(what)
  }, toastError)
  // Somebody sent the page back while it is being written. The note stands above the blocks, and an open form lies over it.
  const status = useRef(page.status)
  useEffect(() => {
    const news = page.status === 'sent_back' && status.current !== 'sent_back' && !isMe(page.note?.by)
    status.current = page.status
    if (news && page.note) toast(t('{name} sent this page back.', { name: nameOf(page.note.by) }), { tone: 'info', note: brief(page.note.text, 140) })
  }, [page.status]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- Versions ---- */

  const [look] = useAction(async (revision: number) => {
    if (revision === work.latest().page.revision) return setLooking(null)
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
      else if (decides) actions.push(<Button key="publish" kind="main" icon="globe" busy={asking} onClick={() => void ask('publish')}>{t('Publish…')}</Button>)
    } else if (decides) {
      if (page.status === 'review') actions.push(<Button key="back" onClick={() => setAsked('send-back')}>{t('Send back')}</Button>)
      actions.push(<Button key="approve" kind="main" icon="check" busy={acting && !asked} onClick={() => void approve()}>{t('Approve')}</Button>)
    } else if (!readOnly && page.status !== 'review') actions.push(<Button key="submit" kind="main" icon="send" busy={asking} onClick={() => void ask('submit')}>{t('Submit for review')}</Button>)
  }
  const more: (MenuItem | false)[] = [
    !!phone && { label: t('Address and Google'), icon: 'globe', onClick: () => setTab('settings') },
    !!phone && { label: t('Versions and history'), icon: 'history', onClick: () => setTab('history') },
    !!phone && 'line',
    page.online && { label: t('See it on the website'), icon: 'open', href: see(page.id, page.url) },
    { label: t('Open the preview link'), note: t('Shows the draft on {site}', { site: host }), icon: 'eye', href: see(page.id, page.previewUrl, 'newest') },
    !readOnly && { label: t('Make a copy'), icon: 'copy', onClick: () => void copyPage() },
    decides && (page.status === 'draft' || page.status === 'sent_back') && { label: t('Submit for review'), icon: 'send', onClick: () => void ask('submit') },
    decides && page.status === 'draft' && !read && { label: t('Send back'), icon: 'comment', onClick: () => setAsked('send-back') },
    decides && page.online && 'line',
    decides && page.online && { label: t('Take it off the website'), icon: 'hold', danger: true, onClick: () => setAsked('offline') },
    !readOnly && !page.online && 'line',
    !readOnly && !page.online && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => void remove() },
  ]

  const desk = { id: page.id, brand: brand.id, kind: page.kind, media, learn, choices, issues }
  const details = <DetailsForm doc={doc} change={work.change} fixed={page.wasOnline} />
  const block = open && open !== DETAILS ? doc.blocks.find((b) => b.id === open) : undefined

  /** Editing an approved page is asked in the same words before somebody writes and after the first letters. */
  const [edit, editNote] = page.online
    ? [t('Write a new version?'), t('What is online stays as it is. The new version needs an approval before it can be published.')]
    : [t('Change an approved page?'), t('The approval is for exactly this version. After a change, somebody has to approve it again.')]
  const { other } = work
  const [bringBack, bringing] = useAction(work.restore, toastError)
  const [loadTheirs] = useAction(async () => {
    await work.theirs()
    // Who chose it below the list of changes has seen them.
    if (asked === 'other') knows(work.latest().page)
    setAsked(null)
  }, toastError)
  const [keepMine] = useAction(async () => {
    setAsked(null)
    await work.ours()
    knows(work.latest().page)
  }, toastError)
  const choice = (
    <>
      <Button small onClick={() => void keepMine()}>{t('Keep mine')}</Button>
      <Button small onClick={() => void loadTheirs()}>{t('Load the other version')}</Button>
    </>
  )
  // What somebody has to know while they write stands above everything, also over an open form.
  const urgent = (
    <>
      {work.gone ? (
        <Alert tone="red" title={t('This page is not here any more.')}>
          {t('Your last words are not saved yet.')}
          <span className="row tight wrap pg-choice">
            <Button small icon="undo" busy={bringing} onClick={() => void bringBack()}>{t('Bring back')}</Button>
          </span>
        </Alert>
      ) : (
        work.state === 'refused' && <Alert tone="red" title={t('The last change could not be saved.')}>{problem}</Alert>
      )}
      {work.cut && <Alert tone="amber" title={t('Your last words are not saved yet.')}>{work.problem}</Alert>}
      {other && (
        <Alert tone="amber" title={isMe(other.page.updatedBy) ? t('You also changed this page somewhere else.') : t('{name} changed this page while you were writing.', { name: nameOf(other.page.updatedBy) })}>
          {t('Your words here are not saved yet. Which version should stay?')}
          <span className="row tight wrap pg-choice">
            <Button small onClick={() => setAsked('other')}>{t('See what changed')}</Button>
            {choice}
          </span>
        </Alert>
      )}
      {work.state === 'approved' && (
        <Alert tone="amber" title={edit}>
          {t('Your last words are not saved yet.')} {editNote}
          <span className="row tight wrap pg-choice">
            <Button small icon="edit" onClick={work.unlock}>{t('Edit')}</Button>
            <Button small onClick={() => (work.revert(), setOpen(null))}>{t('Leave it as it is')}</Button>
          </span>
        </Alert>
      )}
      {read && theirs && !other && (
        <Alert tone="amber" title={t('This page changed while you were looking at it.')}>
          {t('{name} saved a new version {when}.', { name: nameOf(theirs.updatedBy), when: ago(theirs.updatedAt) })}
          {!decides && (
            <span className="row tight wrap pg-choice">
              <Button small onClick={() => setAsked('changed')}>{t('See what changed')}</Button>
            </span>
          )}
        </Alert>
      )}
    </>
  )
  const notices = (
    <>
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
      {locked && !readOnly && work.state !== 'approved' && (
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
  const settings = <SettingsPanel page={page} doc={doc} change={work.change} setCampaign={(id) => void setCampaign(id)} newLink={newLink} readOnly={readOnly || locked} />
  const checks = <ChecksPanel issues={issues} go={goTo} />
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
  // On a phone a form lies over the page. What is urgent stands in there then.
  const sheet = !phone ? null : block || open === DETAILS ? 'block' : tab === 'settings' || tab === 'history' ? tab : null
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
          <IconButton icon="back" label={t('To all pages')} bare onClick={() => navigate(go('/pages'))} />
          <div className="pg-name">
            <strong className="clip">{doc.title || t('Untitled')}</strong>
            <span>
              <PageState page={page} />
              <SaveNote state={work.state} short={phone} />
            </span>
          </div>
          {!phone && (
            <>
              {!readOnly && (
                <div className="pg-steps">
                  <IconButton icon="undo" label={t('Undo')} bare disabled={!work.canUndo || !steps} onClick={undo} />
                  <IconButton icon="undo" className="is-redo" label={t('Redo')} bare disabled={!work.canRedo || !steps} onClick={redo} />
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
          {phone && !readOnly && steps && <IconButton icon="undo" label={t('Undo')} bare disabled={!work.canUndo} onClick={undo} />}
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
                  { value: 'checks', label: t('Checks'), ...(issues.length ? { count: issues.length } : {}) },
                ]}
              />
            </div>
            {!sheet && <div className="pg-urgent">{urgent}</div>}
            <div className="pg-body">
              <div className="pg-pane is-view" hidden={side !== 'look'}>
                {banner}
                {!looking && <div className="pg-top">{notices}</div>}
                {view}
              </div>
              {side === 'edit' && (
                <div className="pg-pane" data-scroll>
                  <div className="pg-top">{notices}</div>
                  {list}
                </div>
              )}
              {side === 'checks' && <div className="pg-pane" data-scroll>{checks}</div>}
            </div>
            {actions.length > 0 && <footer className="pg-actions">{actions}</footer>}
            {sheet === 'block' && (
              <Sheet className="pg-sheet" title={block ? t(blockRule(block.type)!.name) : page.kind === 'article' ? t('Title and summary') : t('Name and description')} close={() => setOpen(null)} footer={<Button kind="main" wide tall onClick={() => setOpen(null)}>{t('Done')}</Button>}>
                <div className="pg-urgent">{urgent}</div>
                {block ? <BlockForm block={block} change={work.change} /> : details}
              </Sheet>
            )}
            {sheet && sheet !== 'block' && (
              <Sheet className="pg-sheet" tall title={tab === 'settings' ? t('Address and Google') : t('Versions and history')} close={() => setTab('blocks')}>
                <div className="pg-urgent">{urgent}</div>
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
                  { value: 'checks', label: t('Checks'), ...(issues.length ? { count: issues.length } : {}) },
                  { value: 'history', label: t('History') },
                ]}
              />
              <div className="pg-urgent">{urgent}</div>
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

      {asked === 'changed' && read && theirs && (
        <ChangedDialog from={base ?? read} to={page} by={theirs} close={() => setAsked(null)}>
          <Button onClick={() => setAsked(null)}>{t('Close')}</Button>
          <Button kind="main" onClick={() => (seen(), setAsked(null))} data-autofocus>{t('I have seen it')}</Button>
        </ChangedDialog>
      )}
      {asked === 'other' && other && (
        <ChangedDialog from={{ doc: other.from, media }} to={other.page} by={other.page} close={() => setAsked(null)}>{choice}</ChangedDialog>
      )}
      {asked === 'submit' && <SubmitDialog page={page} note={answer} write={setAnswer} busy={acting} close={() => setAsked(null)} submit={() => void submit()} />}
      {asked === 'send-back' && <SendBackDialog note={reason} write={setReason} busy={acting} close={() => setAsked(null)} send={() => void sendBack()} />}
      {asked === 'publish' && <PublishDialog page={page} busy={acting} close={() => setAsked(null)} publish={() => void publish()} />}
      {asked === 'offline' && (
        <Confirm danger title={t('Take this page off the website?')} note={t('Visitors read that it is no longer available. Your campaign links lead to the start page instead. You can put it online again at any time.')} yes={t('Take it off')} busy={acting} onYes={() => void offline()} close={() => setAsked(null)}>
          <LeadsHere id={page.id} />
        </Confirm>
      )}
      {asked === 'edit' && (
        <Confirm
          title={edit}
          note={editNote}
          yes={t('Edit')}
          close={() => (setAsked(null), (waiting.current = null))}
          onYes={() => {
            work.unlock()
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

/** Quiet while everything is fine. A phone has no room for the reason next to the title, and says it in a notice. */
function SaveNote({ state, short }: { state: SaveState; short: boolean }) {
  const text = { saved: t('Saved'), waiting: t('Saving…'), saving: t('Saving…'), offline: short ? t('Not saved') : t('No connection. Trying again…'), refused: t('Not saved'), stale: t('Not saved'), approved: t('Not saved') }[state]
  return (
    <span className={cx('pg-saved', ['offline', 'refused', 'stale', 'approved'].includes(state) && 't-amber')} role="status">
      {text}
    </span>
  )
}
