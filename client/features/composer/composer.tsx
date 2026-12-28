import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Confirm, Dialog, usePhone } from '../../ui/overlay.tsx'
import { Alert, Bone, Empty, Ready, ago, nameOf } from '../../ui/data.tsx'
import { Button, Segmented, TextField, cx } from '../../ui/controls.tsx'
import { PublicArea } from '../../ui/public.tsx'
import { filesOf } from '../../ui/drop.ts'
import { DropZone, uploadFile, useUploads } from '../../ui/media.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { dropToast, toast, toastError } from '../../ui/toast.tsx'
import { today, useNow } from '../../ui/dates.tsx'
import { api, make, refresh, send, useAction, useApi, type ApiError } from '../../app/api.ts'
import { freshKey } from '../../app/once.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useBrand, useBrandId, useCan, useGo, useMe } from '../../app/session.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { PLATFORMS, showsTitle, takesComment } from '../../../shared/platforms.ts'
import { blocks, isUntouched, type PostFull } from '../../../shared/posts.ts'
import { dayOf, momentLabel, weekdayName, dayLabel } from '../../../shared/time.ts'
import type { Account, Asset, Stamp } from '../../../shared/types.ts'
import { cut } from '../../../shared/text.ts'
import {
  adapt,
  asRead,
  bodyOf,
  byLastUse,
  canTake,
  changesOf,
  checkAll,
  draftFrom,
  draftOf,
  emptyDraft,
  gather,
  isBlank,
  isHard,
  isLink,
  isMaterial,
  isMissing,
  mergeTheirs,
  outcomeOf,
  patchOf,
  setMedia,
  solved,
  spotOf,
  startMoment,
  toMedia,
  versionOf,
  type Change,
  type Checked,
  type Draft,
  type Fix,
  type Own,
  type Shot,
  type Target,
} from '../../../shared/compose.ts'
import { PostPreview } from '../previews/preview.tsx'
import { LibraryPicker } from '../library/picker.tsx'
import { known, remember } from '../library/tile.tsx'
import { AccountChips, AccountRow, sharing } from './accounts.tsx'
import { Counters, Guard, Label, Remarks, accountName, names, platformNames } from './bits.tsx'
import { Campaign, LinkField, LinkPlaces } from './campaign.tsx'
import { Files, Lost } from './files.tsx'
import { When } from './when.tsx'
import { dropKept, keep, kept, lastAccounts, rememberAccounts, rememberSent, sentAs, type Kept } from './keep.ts'
import './composer.css'

export type ComposerProps = {
  close: () => void
  /** Start on this day (YYYY-MM-DD) or moment. */
  day?: string
  at?: number
  /** Change this post instead of writing a new one. */
  postId?: string
  /** Start with these files from the library. */
  assetIds?: string[]
  /** Start with these files from the computer, for example dropped on a day. They are uploaded once the form is open. */
  files?: File[]
  campaignId?: string
  accountId?: string
  onSaved?: (postIds: string[]) => void
}
/** For which brand this is, when somebody has more than one: a post in the wrong brand is the most expensive slip. */
const useWhere = () => {
  const { name } = useBrand()
  return useMe().brands.length > 1 ? name : undefined
}
/** Writes one piece of content for one or more accounts, or changes an existing post. Opens over any page. */
export function Composer(props: ComposerProps) {
  const can = useCan()
  const [postId, setPostId] = useState(props.postId)
  const [copy, setCopy] = useState<Draft | null>(null)
  if (!can('create'))
    return (
      <Dialog title={props.postId ? t('Change post') : t('New post')} close={props.close}>
        <Empty small icon="lock" title={t('You can look at everything here, but not write posts.')} note={t('Ask the manager of this brand when you need to.')} />
      </Dialog>
    )
  if (postId) return <Existing key={postId} id={postId} files={props.files} close={props.close} onSaved={props.onSaved} openPost={setPostId} copy={(draft) => (setCopy(draft), setPostId(undefined))} />
  return <Fresh key={copy ? 'copy' : 'new'} {...props} copy={copy} />
}

/* ---- The two ways in ---- */

function Fresh({ close, day, at: moment, assetIds, files: brought, campaignId, accountId, onSaved, copy }: ComposerProps & { copy: Draft | null }) {
  const at = useAt()
  const me = useMe()
  const brand = useBrandId()
  const where = useWhere()
  const accounts = useApi<Account[]>(at('/accounts'))
  const [files, setFiles] = useState<Asset[] | null>(() => {
    const here = (assetIds ?? []).map(known)
    return here.every((one) => one) ? (here as Asset[]) : null
  })
  useEffect(() => {
    if (files) return
    let stop = false
    void Promise.all((assetIds ?? []).map((id) => known(id) ?? api<Asset>(at(`/assets/${id}`)).catch(() => null))).then((list) => {
      if (!stop) setFiles(list.filter((one): one is Asset => !!one))
    })
    return () => void (stop = true)
  }, [files, assetIds, at])
  const start = useMemo((): Draft | null => {
    if (!accounts.data || !files) return null
    if (copy) return { ...copy, accountIds: copy.accountIds.filter((id) => accounts.data!.some((one) => one.id === id)) }
    const now = Date.now()
    const { last } = lastAccounts(me.id, brand)
    const ids = accountId ? [accountId] : accounts.data.length === 1 ? [accounts.data[0].id] : last
    const targets = ids.map((id) => accounts.data!.find((one) => one.id === id)).filter((one): one is Account => !!one && (!!accountId || canTake(one.platform, files)))
    const blank = emptyDraft()
    return {
      ...blank,
      accountIds: targets.map((one) => one.id),
      campaignId: campaignId ?? null,
      shared: { ...blank.shared, media: files.map(toMedia), when: moment && moment > now ? moment : day ? startMoment(day, targets, now) : null },
    }
  }, [accounts.data && true, files, copy])
  if (!start)
    return (
      <Dialog title={t('New post')} note={where} close={close} size="huge" className="cmp">
        <Ready of={accounts} wait={<Waiting />}>{() => <Waiting />}</Ready>
      </Dialog>
    )
  return <Window start={start} accounts={accounts.data ?? []} timed={!!moment} files={brought} close={close} onSaved={onSaved} />
}

function Existing({ id, files, close, onSaved, openPost, copy }: { id: string; files?: File[]; close: () => void; onSaved?: (ids: string[]) => void; openPost: (id: string) => void; copy: (draft: Draft) => void }) {
  const at = useAt()
  const accounts = useApi<Account[]>(at('/accounts'))
  const post = useApi<PostFull>(at(`/posts/${id}`))
  const fresh = useRef(false)
  // What the cache holds may be older than what the person just looked at, so changing always starts from the newest version.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (fresh.current) return
    fresh.current = true
    void post.reload().finally(() => setReady(true))
  }, [])
  if (!post.data || !accounts.data || !ready)
    return (
      <Dialog title={t('Change post')} close={close} size="huge" className="cmp">
        <Ready of={post} wait={<Waiting />}>{() => <Ready of={accounts} wait={<Waiting />}>{() => <Waiting />}</Ready>}</Ready>
      </Dialog>
    )
  return <Window key={id} start={draftOf(post.data)} post={post.data} reload={post.reload} accounts={withAccount(accounts.data, post.data)} timed files={files} close={close} onSaved={onSaved} openPost={openPost} copy={copy} />
}
/** The account of an old post may have been removed since. Its post can still be read and changed. */
const withAccount = (accounts: Account[], post: PostFull): Account[] =>
  accounts.some((one) => one.id === post.accountId)
    ? accounts
    : [...accounts, { id: post.accountId, platform: post.platform, platformName: PLATFORMS[post.platform].name, handle: post.handle, name: '', url: '', auto: false, slots: [], connection: null, linked: false, channel: {}, archived: true }]

const Waiting = () => (
  <div className="cmp-main">
    <div className="cmp-form">
      <div className="row">{[0, 1, 2].map((n) => <Bone key={n} width={96} height={120} borderRadius={18} />)}</div>
      <Bone height={130} borderRadius={20} />
      <Bone height={44} width="70%" borderRadius={999} />
      <Bone height={44} width="50%" borderRadius={999} />
    </div>
  </div>
)

/* ---- The window ---- */

type News = { by: string; taken: Change[]; clashes: Change[]; theirs: Shot }
type WindowProps = {
  start: Draft
  accounts: Account[]
  /** The time was given, so it does not follow the accounts any more. */
  timed: boolean
  files?: File[]
  post?: PostFull
  reload?: () => Promise<void>
  close: () => void
  onSaved?: (ids: string[]) => void
  openPost?: (id: string) => void
  copy?: (draft: Draft) => void
}

function Window({ start, accounts: list, timed, files, post, reload, close, onSaved, openPost, copy }: WindowProps) {
  const at = useAt()
  const go = useGo()
  const me = useMe()
  const can = useCan()
  const brand = useBrand()
  const where = useWhere()
  const phone = usePhone()
  const now = useNow()
  const [draft, setDraft] = useState(start)
  const [asked, setAsked] = useState(false)
  const [view, setView] = useState<'write' | 'look'>('write')
  const [open, setOpen] = useState<string | null>(null)
  const [looked, setLooked] = useState<string | null>(null)
  const [touched, setTouched] = useState(timed)
  const [reply, setReply] = useState('')
  const [picking, setPicking] = useState<'' | 'shared' | string>('')
  const [question, setQuestion] = useState<'close' | 'change' | 'same' | null>(null)
  const [more, setMore] = useState({ comment: !!start.shared.firstComment, link: !!start.shared.link && !start.shared.linkId })
  const [news, setNews] = useState<News | null>(null)
  /** What was sent from here before and stays as it is, because somebody has done something with it. */
  const [first, setFirst] = useState('')
  const accounts = useMemo(() => byLastUse(list, lastAccounts(me.id, brand.id).order), [list, me.id, brand.id])
  const form = useRef<HTMLDivElement>(null)

  /* What each account gets, and what is wrong with it. */
  const targets = useMemo(() => draft.accountIds.map((id) => list.find((one) => one.id === id)).filter((one): one is Account => !!one), [draft.accountIds, list])
  const checked = useMemo(() => checkAll(draft, targets, now), [draft, targets, now])
  const accountOf = (id: string) => list.find((one) => one.id === id)!
  const change = useCallback((patch: Partial<Draft['shared']>) => setDraft((old) => ({ ...old, shared: { ...old.shared, ...patch } })), [])
  const own = (target: Target, patch: Own) => setDraft((old) => adapt(old, target, patch, Date.now()))
  const solve = (hit: Target[], fix: Fix) => setDraft((old) => solved(old, targets, hit, fix, Date.now()))

  /* An existing post: how it was, how it is now, and what saving does to it. */
  const shot = (from: PostFull): Shot => ({ ...versionOf(draftOf(from), accountOf(from.accountId) ?? { id: from.accountId, platform: from.platform, slots: [] }, 0), campaignId: from.campaign?.id ?? null })
  const [base, setBase] = useState<{ shot: Shot; version: number } | null>(() => (post ? { shot: shot(post), version: post.version } : null))
  const mine: Shot | null = post && checked[0] ? { ...checked[0].version, campaignId: draft.campaignId } : null
  const changes = base && mine ? changesOf(base.shot, mine) : []
  const outcome = post ? outcomeOf(post, changes, can('approve')) : null
  const relinked = !!base && !!mine && base.shot.linkId !== mine.linkId
  // A time that only followed the accounts is nothing that somebody wrote, but another day is.
  const written = (one: Draft) => JSON.stringify(touched || one.shared.when === null ? one : { ...one, shared: { ...one.shared, when: dayOf(one.shared.when) } })
  const dirty = post ? changes.length > 0 || relinked || !!reply.trim() : !isBlank(draft) && written(draft) !== written(start)

  /* ---- Nothing typed is ever lost ---- */
  // The id also travels to the server, which knows by it what the same draft made before. Every open form has its own, so that it never
  // writes over an older draft that still waits for an answer, or over what stands in another window.
  const [keepId, setKeepId] = useState(freshKey)
  const finished = useRef(false)
  /**
   * What this form sent to the post, and what the press was for. When the answer got lost, it comes back with the next version, and nobody
   * should read there that they changed their own post.
   */
  const sent = useRef<{ shot: Shot; aim: Aim }[]>([])
  const latest = useRef<Kept & { dirty: boolean }>(null!)
  latest.current = { id: keepId, at: Date.now(), draft, reply, dirty, ...(post && base ? { postId: post.id, base: base.shot } : {}) }
  const store = () => {
    const { dirty: worth, ...one } = latest.current
    if (finished.current || !worth) return
    keep(me.id, brand.id, { ...one, sent: sent.current.map(({ shot }) => shot) })
  }
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(store, 350)
    return () => clearTimeout(timer)
  }, [draft, reply, dirty])
  useEffect(() => {
    addEventListener('pagehide', store)
    return () => {
      removeEventListener('pagehide', store)
      store()
    }
  }, [])
  const forget = (id: string) => dropKept(me.id, brand.id, id)
  const isMe = (by: Stamp | null | undefined) => by?.type === 'user' && by.id === me.id
  /** Whether the post does not have all of this yet. A suggested time and the words for the reviewer stand beside its content. */
  const lacks = (from: PostFull, one: Shot, words: string) =>
    changesOf(shot(from), one).some((part) => part !== 'when' || !isMe(from.proposal?.by) || from.proposal!.at !== one.when) ||
    (!!words.trim() && !(isMe(from.reply?.by) && from.reply!.text === words.trim()) && !(isMe(from.proposal?.by) && from.proposal!.note === words.trim()))
  /** A kept draft of this post, together with what happened to the post since. */
  const together = (post: PostFull, one: Kept) =>
    mergeTheirs(one.base ?? shot(post), { ...versionOf(one.draft, accountOf(one.draft.accountIds[0]) ?? targets[0], 0), campaignId: one.draft.campaignId }, shot(post), one.sent)
  const [unsent, setUnsent] = useState<Kept | null>(
    // What was saved after all and only never got its answer is not offered again.
    () => kept(me.id, brand.id).find((one) => (post ? one.postId === post.id && (lacks(post, together(post, one).merged, one.reply ?? '') || forget(one.id)) : !one.postId)) ?? null,
  )
  const goOn = (one: Kept) => {
    if (post) {
      const { merged, taken, clashes } = together(post, one)
      setDraft(draftFrom(merged))
      setReply(one.reply ?? '')
      if (clashes.length) setNews({ by: '', taken, clashes, theirs: shot(post) })
    } else {
      setDraft({ ...one.draft, accountIds: one.draft.accountIds.filter((id) => list.some((a) => a.id === id)) })
      setTouched(true)
      void shelve((files ?? []).splice(0))
    }
    setKeepId(one.id)
    setMore((old) => ({ comment: old.comment || !!one.draft.shared.firstComment, link: old.link || (!!one.draft.shared.link && !one.draft.shared.linkId) }))
    setUnsent(null)
  }

  /** What the last press on a button failed with. It is not true any more once everything is there after all. */
  const failed = useRef('')
  const fail = (problem: ApiError) => ((failed.current = problem.message), toastError(problem))
  /* The post was saved in the meantime: keep what I typed, take over what only somebody else touched. */
  useEffect(() => {
    if (!post || !base || post.version === base.version || finished.current) return
    const theirs = shot(post)
    if (mine) {
      const { merged, taken, clashes } = mergeTheirs(base.shot, mine, theirs, sent.current.map((one) => one.shot))
      const by = post.events[0]?.by
      const left = lacks(post, merged, reply)
      setDraft(draftFrom(left ? merged : theirs))
      if (taken.length || clashes.length || (left && !isMe(by))) setNews({ by: by && !isMe(by) ? nameOf(by) : '', taken, clashes, theirs })
      if (!left) {
        setReply('')
        forget(keepId)
        const last = sent.current.at(-1)
        // The words can be there from the press before, while the one on “Send for review” never arrived. Then its error stays true.
        if (last && (last.aim !== 'review' || post.status === 'review') && !lacks(post, last.shot, '')) {
          sent.current = []
          dropToast(failed.current)
          if (!saving) toast(t(AIMS[last.aim]))
        }
      }
    }
    setBase({ shot: theirs, version: post.version })
  }, [post?.version])

  /* ---- Files ---- */
  const arrived = (asset: Asset) => {
    remember([asset])
    if (draft.shared.media.some((one) => one.assetId === asset.id)) toast(t('“{title}” is already in this post', { title: asset.title }), { tone: 'info' })
    setDraft((old) => (old.shared.media.some((one) => one.assetId === asset.id) ? old : setMedia(old, [...old.shared.media, toMedia(asset)], targets)))
    refresh(at('/assets'))
  }
  const uploads = useUploads(brand.id, arrived)
  const coming = uploads.items.filter((one) => !one.error).length
  const lost = uploads.items.length - coming
  const addFiles = (files: File[]) => {
    if (files.length) void uploads.add(files)
  }
  // An older draft still waits for its answer, so what somebody brought along waits as well: the files are for the new post, and not for that
  // draft. Whoever adds files right here, or writes, has begun the new post, and then the older draft stays for the next time. Taken out of
  // the list, the files do not go into another post that is opened from here as well. What is live takes none, but its copy does.
  const undecided = !!unsent && !dirty && (!!post || !uploads.items.length)
  const waits = useRef(false)
  waits.current = undecided && post?.delivery !== 'live'
  useEffect(() => {
    if (!undecided && post?.delivery !== 'live') addFiles((files ?? []).splice(0))
  }, [undecided])
  /** Files for the new post, when somebody goes on with an older draft instead. They wait in the library, also when this form is closed before they are there. */
  const shelve = async (list: File[]) => {
    if (!list.length) return
    const going = tn(list.length, 'Your file goes into the library', 'Your {n} files go into the library')
    toast(going, { tone: 'info', for: 60_000 })
    const stay = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', stay)
    const there: Asset[] = []
    for (const file of list)
      await uploadFile(brand.id, file).then(
        (asset) => there.push(asset),
        (problem: ApiError) => toast(t('“{name}” did not arrive', { name: file.name }), { note: problem.message, tone: 'error' }),
      )
    removeEventListener('beforeunload', stay)
    dropToast(going)
    remember(there)
    refresh(at('/assets'))
    if (there.length) toast(tn(there.length, '“{title}” is in the library', '{n} files are in the library', { title: there[0].title }))
  }
  // Whoever closes the form before that question is answered finds the files there too.
  useEffect(() => () => {
    if (waits.current) void shelve((files ?? []).splice(0))
  }, [])
  const pick = () => (form.current?.closest('.cmp-zone')?.querySelector('input[type=file]') as HTMLInputElement | null)?.click()
  const paste = useRef(addFiles)
  paste.current = addFiles
  const layered = !!picking || !!question
  useEffect(() => {
    if (layered) return
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      // Text that was copied with a picture of itself, for example from a document, stays text.
      if (!data?.types.includes('Files') || data.getData('text/plain').trim()) return
      event.preventDefault()
      const files = filesOf(data)
      paste.current(files.map((file, i) => (/^image\.\w+$/.test(file.name) ? new File([file], `${t('Pasted picture')}${files.length > 1 ? ` ${i + 1}` : ''}.${file.name.split('.').at(-1)}`, { type: file.type }) : file)))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [layered])
  useEffect(() => {
    if (!coming) return
    const stay = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', stay)
    return () => removeEventListener('beforeunload', stay)
  }, [coming > 0])

  /* ---- Saving ---- */
  const loud = checked.flatMap(({ issues, version }) => blocks(issues).filter((issue) => asked || !isMissing(issue, version)))
  const show = (spot: string) =>
    requestAnimationFrame(() => {
      setView('write')
      requestAnimationFrame(() => {
        const field = form.current?.querySelector<HTMLElement>(`[data-spot="${spot}"], .cmp-remarks .is-block, .cmp-wrong`)
        field?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        ;(field?.matches('input,textarea') ? field : field?.querySelector<HTMLElement>('textarea,input:not([type=file])'))?.focus({ preventScroll: true })
      })
    })
  /** True when something has to be fixed first. The form then says what, and shows the place. */
  const held = (strict: boolean) => {
    // Without this a post would go out without the file that somebody believes to be in it.
    if (lost) {
      show('media')
      return true
    }
    if (!checked.length) {
      setAsked(true)
      show('accounts')
      return true
    }
    // A draft may miss anything, but a time that has passed or a broken link cannot be saved at all.
    const wrong = checked.flatMap(({ issues }) => blocks(issues)).filter((issue) => strict || isHard(issue))
    if (!wrong.length) return false
    setAsked(true)
    show(spotOf(wrong[0]))
    return true
  }
  const done = (ids: string[]) => {
    finished.current = true
    dropToast(failed.current)
    forget(keepId)
    rememberAccounts(me.id, brand.id, checked.map(({ target }) => target.id))
    for (const part of ['posts', 'board', 'counts', 'assets', 'campaigns', 'overview']) refresh(at(`/${part}`))
    onSaved?.(ids)
    close()
  }
  /** The draft is used up, and its post stays as it is. What is written here stays too, under an id of its own, so the next press makes another post. */
  const stays = (postId: string) => {
    const { dirty: _, ...one } = latest.current
    const id = freshKey()
    keep(me.id, brand.id, { ...one, id })
    forget(keepId)
    setKeepId(id)
    dropToast(failed.current)
    setFirst(postId)
    show('first')
  }
  const [create, creating] = useAction(
    async (submit: boolean) => {
      if (held(submit)) return
      const already = sentAs(me.id, brand.id, keepId)
      if (already) return stays(already)
      const { ids } = await make<{ ids: string[] }>(at('/posts'), { posts: checked.map(({ version }) => bodyOf(version)), campaignId: draft.campaignId, submit, draft: keepId }, keepId)
      rememberSent(me.id, brand.id, keepId, ids[0])
      toast(submit ? tn(ids.length, 'Sent for review', '{n} posts sent for review') : tn(ids.length, 'Draft saved', '{n} drafts saved'), { note: spread(checked.map(({ version }) => version.when)) })
      done(ids)
    },
    (problem) => (problem.code === 'arrived' ? stays(String(problem.vars.post)) : fail(problem)),
  )
  const [save, saving] = useAction(
    async (submit: boolean) => {
      if (!post || !base || !mine || !outcome) return
      const strict = submit || (isMaterial(changes) && ['review', 'approved'].includes(post.status))
      if (held(strict)) return
      setQuestion(null)
      const words = reply.trim() ? { note: reply.trim() } : {}
      const put = async (from: PostFull, old: Shot) => {
        const { suggests, losesApproval } = outcomeOf(from, changesOf(old, mine), can('approve'))
        const { scheduledAt, ...patch } = patchOf(old, mine, from.title)
        const aim: Aim = suggests ? 'time' : submit || losesApproval ? 'review' : 'saved'
        sent.current.push({ shot: mine, aim })
        if (suggests) {
          const { version } = Object.keys(patch).length ? await send<PostFull>('PATCH', at(`/posts/${post.id}`), { version: from.version, ...patch }) : from
          await send('POST', at(`/posts/${post.id}/propose`), { version, scheduledAt, ...words })
        } else await send('PATCH', at(`/posts/${post.id}`), { version: from.version, ...patch, ...(scheduledAt === undefined ? {} : { scheduledAt }), ...words, ...(submit ? { submit } : {}) })
        toast(t(AIMS[aim]), suggests ? { note: t('Somebody who approves posts decides about it.') } : {})
      }
      await put({ ...post, version: base.version }, base.shot).catch(async (problem: ApiError) => {
        // What she pressed before did arrive, only its answer got lost. When nobody else did anything since, the rest follows at once.
        const known = new Set(post.events.map((one) => one.id))
        const now = problem.code === 'stale' && sent.current.length > 1 ? await api<PostFull>(at(`/posts/${post.id}`)) : null
        const others = now && mergeTheirs(base.shot, mine, shot(now), sent.current.map((one) => one.shot))
        if (!now || !others || others.taken.length || others.clashes.length || now.events.some((one) => !known.has(one.id) && !isMe(one.by))) throw problem
        await put(now, shot(now))
      })
      done([post.id])
    },
    (problem) => {
      setQuestion(null)
      // The newest version comes in, and the effect above puts both together. Everything typed stays on screen.
      if (problem.status === 409) void reload?.()
      if (problem.code !== 'stale') fail(problem)
    },
  )
  const ask = (submit: boolean) => {
    // The button says that a new approval is needed. Only taking something back from Buffer deserves a question.
    if (outcome?.takesBack && !held(true)) return setQuestion('change')
    // It came back with a note, and nothing was done about it. That can be meant, so one question is enough.
    if (submit && post?.status === 'sent_back' && !dirty && isUntouched(post) && !held(true)) return setQuestion('same')
    void save(submit)
  }
  const openFirst = () => (store(), (finished.current = true), close(), navigate(go(`/review/${first}`)))
  const leave = () => (dirty && !finished.current ? setQuestion('close') : coming ? setQuestion('close') : (finished.current = true, close()))

  if (post?.delivery === 'live')
    return <Live post={post} close={close} copy={copy && (() => copy({ ...draft, shared: { ...draft.shared, when: null, link: draft.shared.linkId ? '' : draft.shared.link, linkId: null }, campaignId: draft.campaignId }))} />

  const shared = sharing(draft, checked, 'caption')
  const sharedMedia = sharing(draft, checked, 'media')
  const comment = checked.filter(({ version }) => takesComment(version.platform, version.format))
  const linked = checked.filter(({ version }) => !version.linkId && isLink(version.link))
  const looking = checked.find(({ target }) => target.id === looked) ?? checked[0]
  const oneTitle = checked.filter(({ version }) => showsTitle(version.platform, version.media)).length === 1
  const answers = !!post && post.status !== 'draft' && (post.status === 'sent_back' || post.seenRevision > 0)
  const asking = outcome?.suggests ? t('Why this time?') : t('What did you change?')
  const busy = creating || saving
  const others = post ? accounts.filter((one) => one.id !== draft.accountIds[0] && !one.archived) : []
  const brought = files?.length ?? 0
  const waiting = !brought ? '' : post ? tn(brought, 'Your file is added once you choose.', 'Your {n} files are added once you choose.') : tn(brought, 'Your file waits for the new post.', 'Your {n} files wait for the new post.')
  const throwAway = (one: Kept) => {
    forget(one.id)
    setUnsent(null)
    toast(t('Deleted'), { action: { label: t('Undo'), run: () => (keep(me.id, brand.id, one), setUnsent(one)) } })
  }
  return (
    <Dialog
      title={post ? t('Change post') : t('New post')}
      note={post && !phone ? `${accountOf(draft.accountIds[0])?.platformName ?? ''} · ${accountOf(draft.accountIds[0])?.handle ?? post.handle}` : where}
      close={leave}
      size="huge"
      className={cx('cmp', phone && view === 'look' && 'is-looking')}
      footer={
        <>
          {answers && <TextField className="cmp-reply" aria-label={asking} placeholder={asking} value={reply} onChange={setReply} maxLength={500} />}
          <Hint coming={coming} lost={lost} wrong={asked ? loud.length + (checked.length ? 0 : 1) : loud.length} />
          {post ? <Actions post={post} changed={changes.length > 0 || relinked || !!reply.trim()} material={isMaterial(changes)} suggests={!!outcome?.suggests} busy={busy} waiting={coming > 0} go={ask} /> : (
            <>
              <Button disabled={busy || coming > 0 || isBlank(draft)} onClick={() => void create(false)}>
                {phone ? t('Save draft') : t('Save as draft')}
              </Button>
              <Button kind="main" busy={busy} disabled={coming > 0} onClick={() => void create(true)}>
                {t('Send for review')}
              </Button>
            </>
          )}
        </>
      }
    >
      {phone && (
        <Segmented
          className="cmp-switch"
          label={t('Write or preview')}
          value={view}
          onChange={setView}
          options={[
            { value: 'write', label: t('Write') },
            { value: 'look', label: t('Preview') },
          ]}
        />
      )}
      <DropZone anywhere className="cmp-zone cmp-main" onFiles={addFiles}>
        <div className="cmp-form" ref={form} data-scroll hidden={phone && view === 'look'}>
          {first && (
            <div data-spot="first" role="alert">
              <Alert tone="amber" title={t('The first version arrived after all')} action={<Button small onClick={openFirst}>{t('Open it')}</Button>}>
                {t('It stays as it is, and what you wrote is still here. Send it again when you want another post.')}
              </Alert>
            </div>
          )}
          {undecided && (
            <Alert
              icon="history"
              title={post ? t('You changed this post earlier and did not save it.') : t('You did not finish this one')}
              action={
                <div className="cmp-alert-actions">
                  <Button small onClick={() => throwAway(unsent!)}>{t('Delete')}</Button>
                  <Button small kind="main" onClick={() => goOn(unsent!)}>{t('Continue')}</Button>
                </div>
              }
            >
              {[post ? '' : excerpt(unsent!.draft), ago(unsent!.at), waiting].filter(Boolean).join(' · ')}
            </Alert>
          )}
          {post && <Story post={post} />}
          {news && mine && <NewsAlert news={news} take={(part) => (setDraft((old) => draftFrom(taking({ ...versionOf(old, targets[0], now), campaignId: old.campaignId }, news.theirs, part))), setNews({ ...news, clashes: news.clashes.filter((one) => one !== part) }))} close={() => setNews(null)} />}

          <section className="stack tight" data-spot="media">
            <Label note={checked.length > 1 && sharedMedia.length < checked.length ? sharedNote(sharedMedia, checked.length) : undefined}>{t('Photos and videos')}</Label>
            <Files
              media={draft.shared.media}
              onChange={(media) => setDraft((old) => setMedia(old, media, targets))}
              uploads={uploads.items}
              onDropUpload={uploads.drop}
              onRetry={(key) => void uploads.again(key)}
              onUpload={pick}
              onLibrary={() => setPicking('shared')}
            />
            <Lost uploads={uploads.items} />
            <Remarks list={gather(sharedMedia, 'media', !asked)} checked={checked} all={checked.length} onFix={solve} />
          </section>

          <section className="stack tight">
            <PublicArea
              label={
                <>
                  {t('Caption')}
                  {checked.length > 1 && shared.length < checked.length && <small className="cmp-note">{sharedNote(shared, checked.length)}</small>}
                </>
              }
              value={draft.shared.caption}
              onChange={(caption) => change({ caption })}
              placeholder={t('What do you want to tell people?')}
              rows={5}
              data-spot="caption"
              {...(phone ? {} : { 'data-autofocus': true })}
            />
            {shared.length > 0 && <Counters checked={shared} />}
            <Remarks list={gather(shared, 'caption', !asked)} checked={checked} all={checked.length} onFix={solve} />
            {more.comment && comment.length > 0 && (
              <PublicArea
                label={
                  <>
                    {t('First comment')}
                    {comment.length < checked.length && <small className="cmp-note">{t('Only on {platforms}', { platforms: platformNames(comment.map((one) => one.target)) })}</small>}
                  </>
                }
                value={draft.shared.firstComment}
                onChange={(firstComment) => change({ firstComment })}
                placeholder={t('For example more hashtags')}
                rows={2}
                data-spot="firstComment"
              />
            )}
            {more.comment && <Remarks list={gather(sharing(draft, comment, 'firstComment'), 'firstComment', !asked)} checked={checked} all={checked.length} onFix={solve} />}
            {more.link && <LinkField value={draft.shared.link} onChange={(link) => change({ link, linkId: null })} asked={asked} autoFocus={!start.shared.link} />}
            {more.link && linked.length > 0 && <LinkPlaces checked={linked} />}
            {((!more.comment && comment.length > 0) || !more.link) && (
              <div className="row tight cmp-extras">
                {!more.comment && comment.length > 0 && <Button kind="plain" small icon="plus" onClick={() => setMore({ ...more, comment: true })}>{t('First comment')}</Button>}
                {!more.link && <Button kind="plain" small icon="plus" onClick={() => setMore({ ...more, link: true })}>{t('Link')}</Button>}
              </div>
            )}
          </section>

          <section className="stack tight" data-spot="accounts">
            {!post &&
              (accounts.length ? (
                <AccountChips accounts={accounts} chosen={draft.accountIds} media={draft.shared.media} onChange={(accountIds) => setDraft((old) => ({ ...old, accountIds }))} wrong={asked && !checked.length ? t('Choose at least one account.') : null} />
              ) : (
                <Empty small icon="connections" title={t('There is no account yet.')} note={can('manage') ? t('Add the accounts of this brand first.') : t('Ask the brand manager to add the accounts.')}>
                  {can('manage') && <Button to={`/${brand.id}/connections`}>{t('Add an account')}</Button>}
                </Empty>
              ))}
            {checked.length > 0 && (
              <div className="cmp-rows">
                {checked.map((one) => (
                  <AccountRow
                    key={one.target.id}
                    account={accountOf(one.target.id)}
                    accounts={targets}
                    checked={one}
                    draft={draft}
                    setDraft={setDraft}
                    now={now}
                    asked={asked}
                    alone={!!post}
                    ownTitle={!oneTitle}
                    open={open === one.target.id}
                    onOpen={(yes) => (setOpen(yes ? one.target.id : null), setLooked(one.target.id))}
                    onLook={() => (setLooked(one.target.id), phone && setView('look'))}
                    onLibrary={() => setPicking(one.target.id)}
                    onFix={solve}
                    menu={others.length ? [{ heading: t('Move this post to') }, ...others.map((other) => ({ label: accountName(other, accounts), note: other.handle, onClick: () => setDraft((old) => ({ ...old, accountIds: [other.id], own: {} })) }))] : undefined}
                  />
                ))}
              </div>
            )}
            {!!post?.siblings.length && openPost && (
              <div className="chips cmp-siblings">
                <span className="faint">{t('The same content on')}</span>
                {post.siblings.map((one) => (
                  <button key={one.id} type="button" className="chip" onClick={() => openPost(one.id)}>
                    <PlatformIcon platform={one.platform} />
                    {accountName({ ...one, platformName: PLATFORMS[one.platform].name }, [post, ...post.siblings])}
                  </button>
                ))}
              </div>
            )}
          </section>

          <When draft={draft} setDraft={setDraft} checked={checked} accounts={targets} now={now} touched={touched} setTouched={setTouched} postId={post?.id} label={t('When')} />
          <Campaign draft={draft} setDraft={setDraft} checked={checked} now={now} />
        </div>
        {(!phone || view === 'look') && <Look checked={checked} looking={looking} accounts={list} onLook={setLooked} brand={brand.id} />}
        <div className="cmp-over" aria-hidden="true">
          <Icon name="upload" />
          {t('Drop to add')}
        </div>
      </DropZone>
      {picking && (
        <LibraryPicker
          close={() => setPicking('')}
          have={(picking === 'shared' ? draft.shared.media : (checked.find((one) => one.target.id === picking)?.version.media ?? [])).map((one) => one.assetId)}
          onPick={(assets) => {
            remember(assets)
            const fresh = assets.map(toMedia)
            const one = checked.find(({ target }) => target.id === picking)
            if (one) own(one.target, { media: [...one.version.media, ...fresh] })
            else setDraft((old) => setMedia(old, [...old.shared.media, ...fresh], targets))
          }}
        />
      )}
      {question === 'close' && (
        <Dialog
          title={coming ? t('A file is still on its way') : t('Close this post?')}
          close={() => setQuestion(null)}
          footer={
            <>
              <Button kind="danger" onClick={() => ((finished.current = true), forget(keepId), close())}>{t('Throw away')}</Button>
              <Button kind="main" data-autofocus onClick={() => (store(), (finished.current = true), close())}>{t('Keep and close')}</Button>
            </>
          }
        >
          <p className="soft">
            {coming ? t('It does not arrive when you close now.') + ' ' : ''}
            {post ? t('Your changes stay in this browser. You can go on when you open this post again.') : t('It stays in this browser. You can go on the next time you press “New post”.')}
          </p>
        </Dialog>
      )}
      {question === 'same' && <Confirm title={t('Send it anyway?')} note={t('Nothing has changed since it came back.')} yes={t('Yes, send it')} busy={saving} onYes={() => void save(true)} close={() => setQuestion(null)} />}
      {question === 'change' && post && outcome && (
        <Dialog
          title={t('Take it back and change it?')}
          close={() => setQuestion(null)}
          footer={
            <>
              <Button onClick={() => setQuestion(null)}>{t('Cancel')}</Button>
              <Button kind="main" busy={saving} data-autofocus onClick={() => void save(false)}>{t('Change it')}</Button>
            </>
          }
        >
          <p className="soft">
            {post.scheduledAt ? t('Buffer already has this post for {when}. It is taken back there first.', { when: momentLabel(post.scheduledAt, lang(), today()) }) : t('Buffer already has this post. It is taken back there first.')}{' '}
            {post.approved ? t('{name} approved the version from before, so this one goes back to review.', { name: nameOf(post.approved.by) }) : t('Then it goes back to review.')}
          </p>
        </Dialog>
      )}
    </Dialog>
  )
}

/* ---- Pieces ---- */

/** What a press on one of the buttons of an existing post does, and what it says when it is done. */
type Aim = 'saved' | 'review' | 'time'
const AIMS: Record<Aim, string> = { saved: 'Saved', review: 'Sent for review', time: 'New time suggested' }

/** One moment, or only the day when the accounts go out at different times. */
const spread = (moments: (number | null)[]) => {
  const [first] = moments
  if (first === null) return t('Without a date')
  if (moments.every((moment) => moment === first)) return momentLabel(first, lang(), today())
  const days = [...new Set(moments.filter((moment) => moment !== null).map((moment) => dayOf(moment)))].sort()
  return names(days.map((day) => dayLabel(day, lang(), today(), true)))
}

const excerpt = (draft: Draft) => {
  const text = [draft.shared.caption, ...Object.values(draft.own).map((one) => one.caption ?? '')].find((one) => one.trim())?.trim().split('\n')[0]
  return text ? `“${cut(text, 60)}${[...text].length > 60 ? '…' : ''}”` : draft.shared.media.length ? tn(draft.shared.media.length, '{n} file', '{n} files') : ''
}
const sharedNote = (sharers: Checked[], all: number) => (sharers.length === 0 ? t('Every account has its own now') : all === sharers.length ? '' : t('For {platforms}', { platforms: platformNames(sharers.map((one) => one.target)) }))
const taking = (mine: Shot, theirs: Shot, part: Change): Shot => ({ ...mine, [part]: theirs[part], ...(part === 'link' ? { linkId: theirs.linkId } : {}), ...(part === 'accountId' ? { platform: theirs.platform } : {}) })

function Hint({ coming, lost, wrong }: { coming: number; lost: number; wrong: number }) {
  const text = coming ? tn(coming, 'One file is on its way', '{n} files are on their way') : wrong ? tn(wrong + lost, '1 thing to fix', '{n} things to fix') : lost ? tn(lost, 'One file did not arrive', '{n} files did not arrive') : ''
  return (
    <span className={cx('cmp-hint', !coming && (wrong || lost) ? 't-red' : 'faint')} role="status">
      {text}
    </span>
  )
}

function Actions({ post, changed, material, suggests, busy, waiting, go }: { post: PostFull; changed: boolean; material: boolean; suggests: boolean; busy: boolean; waiting: boolean; go: (submit: boolean) => void }) {
  if (post.status === 'draft' || post.status === 'sent_back')
    return (
      <>
        <Button disabled={busy || waiting || !changed} onClick={() => go(false)}>{t('Save')}</Button>
        <Button kind="main" busy={busy} disabled={waiting} onClick={() => go(true)}>{t('Send for review')}</Button>
      </>
    )
  const label = suggests ? t('Suggest this time') : post.approved && material ? t('Save and ask for approval') : t('Save changes')
  return <Button kind="main" busy={busy} disabled={waiting || !changed} onClick={() => go(false)}>{label}</Button>
}

/** What happened to this post before somebody opened it: the reviewer's words, an approval, a hold. */
function Story({ post }: { post: PostFull }) {
  if (post.status === 'sent_back' && post.note)
    return (
      <Alert tone="amber" icon="comment" title={t('{name} sent this back', { name: nameOf(post.note.by) })}>
        <span className="cmp-words">{post.note.text}</span>
        {post.note.at && <small className="faint">{ago(post.note.at)}</small>}
      </Alert>
    )
  if (post.status === 'hold')
    return (
      <Alert icon="hold" title={post.note?.by ? t('{name} put this on hold', { name: nameOf(post.note.by) }) : t('This post is on hold')}>
        {post.note?.text && <span className="cmp-words">{post.note.text}</span>}
      </Alert>
    )
  if (post.status !== 'approved') return null
  const there = ['waiting', 'sending', 'unsure', 'scheduled'].includes(post.delivery)
  return (
    <Alert icon="check" title={post.approved ? t('Approved by {name}', { name: nameOf(post.approved.by) }) : t('Approved')}>
      {there ? t('Buffer already has it. When you change text or files, it is taken back and needs a new approval.') : t('When you change text or files, it needs a new approval.')}
    </Alert>
  )
}

const CHANGE_WORD: Record<Change, string> = { accountId: 'Account', media: 'Photos and videos', caption: 'Caption', format: 'Format', title: 'Title', firstComment: 'First comment', link: 'Link', when: 'Time', campaignId: 'Campaign', options: 'Options' }
function NewsAlert({ news, take, close }: { news: News; take: (part: Change) => void; close: () => void }) {
  const title = news.by ? t('{name} changed this post while you were writing', { name: news.by }) : t('This post changed in the meantime')
  const theirs = (part: Change) => {
    if (part === 'caption' || part === 'title' || part === 'firstComment' || part === 'link') return news.theirs[part] ? `“${[...news.theirs[part]].slice(0, 160).join('')}${[...news.theirs[part]].length > 160 ? '…' : ''}”` : t('Empty')
    if (part === 'when') return news.theirs.when === null ? t('No date yet') : momentLabel(news.theirs.when, lang(), today())
    if (part === 'media') return tn(news.theirs.media.length, '{n} file', '{n} files')
    return ''
  }
  return (
    <Alert tone="amber" title={title} action={<Button small onClick={close}>{news.clashes.length ? t('Keep mine') : t('OK')}</Button>}>
      {[
        t('Everything you typed is still here.'),
        news.taken.length > 0 && t(news.by ? 'Their change is in too: {parts}.' : 'That change is in too: {parts}.', { parts: names(news.taken.map((part) => t(CHANGE_WORD[part]).toLowerCase())) }),
        news.clashes.length ? t(news.by ? 'You both changed this:' : 'The two versions differ here:') : t('Look once more and save again.'),
      ]
        .filter(Boolean)
        .join(' ')}
      {news.clashes.length > 0 && (
        <span className="cmp-clashes">
          {news.clashes.map((part) => (
            <span key={part}>
              <span>
                <b>{t(CHANGE_WORD[part])}</b> {theirs(part)}
              </span>
              <Button small onClick={() => take(part)}>{t(news.by ? 'Take theirs' : 'Take the other one')}</Button>
            </span>
          ))}
        </span>
      )}
    </Alert>
  )
}

/** How high a preview can be so that all of it shows. */
function useRoom(): [(box: HTMLDivElement | null) => void, number | undefined] {
  const [room, setRoom] = useState<number>()
  const watcher = useRef<ResizeObserver>(undefined)
  const place = useCallback((box: HTMLDivElement | null) => {
    watcher.current?.disconnect()
    if (!box) return
    const measure = () => setRoom(Math.max(320, box.clientHeight - 28))
    measure()
    watcher.current = new ResizeObserver(measure)
    watcher.current.observe(box)
  }, [])
  return [place, room]
}

/** The post as people will see it, for each account. */
function Look({ checked, looking, accounts, onLook, brand }: { checked: Checked[]; looking?: Checked; accounts: Account[]; onLook: (id: string) => void; brand: string }) {
  const [device, setDevice] = useState<'phone' | 'computer'>('phone')
  const [slide, setSlide] = useState(0)
  const [stage, room] = useRoom()
  const id = looking?.target.id
  useEffect(() => setSlide(0), [id])
  if (!looking)
    return (
      <aside className="cmp-side">
        <div className="cmp-stage">
          <Empty small icon="eye" title={t('Choose where it goes, and see here how it will look.')} />
        </div>
      </aside>
    )
  const { version } = looking
  const account = accounts.find((one) => one.id === id)!
  const shown = checked.map(({ target }) => accounts.find((one) => one.id === target.id)!)
  return (
    <aside className="cmp-side" aria-label={t('Preview')}>
      <div className="cmp-side-head">
        {shown.length > 1 ? (
          <Segmented
            label={t('Preview for')}
            value={id!}
            onChange={onLook}
            options={shown.map((one) => ({
              value: one.id,
              label: (
                <span className="cmp-tab" title={one.handle}>
                  <PlatformIcon platform={one.platform} size={16} />
                  <span className="sr">{accountName(one, shown)}</span>
                </span>
              ),
            }))}
          />
        ) : (
          <strong>{account.platformName}</strong>
        )}
        <Segmented
          className="push"
          label={t('Phone or computer')}
          value={device}
          onChange={setDevice}
          options={[
            { value: 'phone', label: <span className="sr">{t('Phone')}</span>, icon: 'phone' },
            { value: 'computer', label: <span className="sr">{t('Computer')}</span>, icon: 'computer' },
          ]}
        />
      </div>
      <div className="cmp-stage" data-scroll ref={stage}>
        <Guard about={[id, version.format, device, version.caption, ...version.media.map((one) => one.assetId)].join()} instead={<Empty small icon="eye" title={t('There is no preview right now.')} />}>
          <PostPreview
            {...{ maxHeight: room }}
            key={id}
            brand={brand}
            platform={version.platform}
            handle={account.handle}
            accountName={account.name}
            content={asRead(version)}
            device={device}
            slide={Math.min(slide, Math.max(0, version.media.length - 1))}
            onSlide={setSlide}
            when={version.when}
          />
        </Guard>
      </div>
    </aside>
  )
}

/** A live post stays as it is. Its content can start a new one. */
function Live({ post, close, copy }: { post: PostFull; close: () => void; copy?: () => void }) {
  return (
    <Dialog
      title={t('This post is live')}
      close={close}
      footer={
        <>
          {post.liveUrl && <Button href={post.liveUrl} icon="open">{t('Open it')}</Button>}
          {copy && <Button kind="main" onClick={copy} data-autofocus>{t('Make a new one from it')}</Button>}
        </>
      }
    >
      <p className="soft">{t('What is already public cannot change here. You can use its text and files for a new post.')}</p>
      {post.liveAt && <p className="faint">{t('Live since {when}', { when: `${weekdayName(dayOf(post.liveAt), lang())}, ${dayLabel(dayOf(post.liveAt), lang(), today())}` })}</p>}
    </Dialog>
  )
}
