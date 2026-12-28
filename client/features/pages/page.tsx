import { useEffect, useMemo, useState } from 'react'
import type { PlaceProps } from '../../app/app.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import { make, useAction, useApi } from '../../app/api.ts'
import { navigate, useQuery } from '../../app/router.tsx'
import { useAt, useBrand, useBrandId, useCan, useGo, useMe } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, Chip, Search, Segmented, Select, TextField, cx } from '../../ui/controls.tsx'
import { Alert, Dot, Empty, Ready, Table, ago, type Column } from '../../ui/data.tsx'
import { Dialog, MoreMenu } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { toastError } from '../../ui/toast.tsx'
import { MISSING, num } from '../../../shared/money.ts'
import { TEMPLATES } from '../../../shared/page-templates.ts'
import { LIMITS, TOPICS, hasTopics, pagePath, slugify, type BlockType, type PageBoard, type PageCard, type PageFull, type PageKind } from '../../../shared/pages.ts'
import { useAway } from './away.ts'
import { placeOf, waiting } from './keep.ts'
import { limit } from './limit.tsx'
import { wordsWait } from './work.ts'
import { BOARD, liveState, useSeePage } from './words.ts'
import './pages.css'

type Listed = { pages: PageCard[]; more: boolean; counts: Record<PageBoard, number>; counted: boolean }
type Which = 'all' | PageKind
type State = PageBoard | 'online'

export default function Pages(_: PlaceProps) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const brand = useBrand()
  const [query, setQuery] = useQuery()
  const list = useApi<Listed>(at('/pages'), { keep: true })
  const which = (query.get('kind') as Which) || 'all'
  const state = (query.get('status') as State) || ''
  const [text, setText] = useState('')
  const making = query.get('new')
  const me = useMe()
  const data = list.data
  // Somebody deleted the page while words for it wait here, or it is not among the newest ones. Without this line nothing would lead to it.
  const lost = can('create') && data ? waiting(me.id, brand.id).filter(({ page }) => wordsWait(placeOf(me.id, brand.id, page), page) && !data.pages.some((p) => p.id === page)) : []

  const ofKind = useMemo(() => (data?.pages ?? []).filter((p) => which === 'all' || p.kind === which), [data, which])
  const fits = (p: PageCard, s: string) => !s || (s === 'online' ? p.online : p.board === s)
  const words = text.trim().toLowerCase()
  const shown = ofKind.filter((p) => fits(p, state) && (!words || `${p.title} ${p.path}`.toLowerCase().includes(words)))
  const states: { id: State; label: string }[] = [
    { id: 'review', label: t('To review') },
    { id: 'sent_back', label: t('Sent back') },
    { id: 'approved', label: t('Approved') },
    { id: 'draft', label: t('Drafts') },
    { id: 'online', label: t('Published') },
  ]
  const visits = data?.counted ? data.pages.reduce((n, p) => n + (p.visits ?? 0), 0) : null
  const site = new URL(brand.site).hostname

  return (
    <Page
      title={t('Pages')}
      note={t('Landing pages and articles on {site}', { site })}
      stats={
        data?.pages.length
          ? [
              { label: t('To review'), value: num(data.counts.review), hot: data.counts.review > 0, onClick: () => setQuery({ status: 'review' }) },
              { label: t('Published'), value: num(data.pages.filter((p) => p.online).length), onClick: () => setQuery({ status: 'online' }) },
              ...(visits === null ? [] : [{ label: t('Visits, 30 days'), value: num(visits), extra: true }]),
            ]
          : undefined
      }
      actions={can('create') && <Tool icon="plus" label={t('New page')} main onClick={() => setQuery({ new: '1' })} />}
    >
      <div className="stack">
        {lost.map(({ page, title }) => (
          <Alert key={page} tone="amber" title={t('Your last words are not saved yet.')} action={<Button small to={go(`/editor/${page}`)}>{t('Open')}</Button>}>
            {t('They wait on this device until you open “{title}” again.', { title: title || t('Untitled') })}
          </Alert>
        ))}
        <Ready of={list}>
          {(all) =>
            !all.pages.length ? (
              <Empty icon="pages" title={t('No pages yet')} note={t('A landing page brings people from a campaign to a product. An article answers a question and stays findable in Google.')}>
                {can('create') && (
                  <Button kind="main" icon="plus" onClick={() => setQuery({ new: '1' })}>
                    {t('Make the first page')}
                  </Button>
                )}
              </Empty>
            ) : (
              <div className="stack">
                <div className="pg-filters">
                  <Segmented
                    label={t('Kind of page')}
                    value={which}
                    onChange={(value) => setQuery({ kind: value === 'all' ? null : value })}
                    options={[
                      { value: 'all', label: t('All') },
                      { value: 'landing', label: t('Landing pages') },
                      { value: 'article', label: t('Articles') },
                    ]}
                  />
                  <div className="chips pg-states">
                    {states
                      .map((s) => ({ ...s, n: ofKind.filter((p) => fits(p, s.id)).length }))
                      .filter((s) => s.n || s.id === state)
                      .map((s) => (
                        <Chip key={s.id} pressed={state === s.id} onClick={() => setQuery({ status: state === s.id ? null : s.id })}>
                          {s.label} <b>{s.n}</b>
                        </Chip>
                      ))}
                  </div>
                  <Search value={text} onChange={setText} placeholder={t('Search pages')} small className="pg-search" />
                </div>
                {shown.length ? (
                  <List rows={shown} counted={all.counted} open={(p) => navigate(go(`/editor/${p.id}`))} />
                ) : (
                  <Empty icon="search" title={t('No page fits this filter.')} small>
                    <Button small onClick={() => (setText(''), setQuery({ kind: null, status: null }))}>
                      {t('Show all pages')}
                    </Button>
                  </Empty>
                )}
                {all.more && <p className="faint pg-foot">{t('Only the newest 200 pages are listed. Use the search to find older ones.')}</p>}
                {!all.counted && <p className="faint pg-foot">{t('Visits and checkouts appear here once {site} reports them.', { site })}</p>}
              </div>
            )
          }
        </Ready>
      </div>
      {making && can('create') && <NewPage kind={making === 'article' ? 'article' : 'landing'} campaign={query.get('campaign')} pages={data?.pages ?? []} close={() => setQuery({ new: null, campaign: null })} />}
    </Page>
  )
}

export function PageState({ page, plain }: { page: PageCard; plain?: boolean }) {
  const live = liveState(page)
  const board = BOARD[page.board]
  return (
    <span className="pg-state">
      {page.board !== 'live' && (
        <span className="state">
          <Dot {...board} />
          {t(board.label)}
          {page.changed && <span className="tag">{t('Changed')}</span>}
        </span>
      )}
      {live && (
        <span className={cx('state', page.board !== 'live' && 'is-second')} title={plain ? undefined : live.note}>
          <Dot tone={live.tone} ring={live.ring} />
          {page.online ? (page.check === 'ok' ? t('Live') : `${t('Published')} · ${live.label.charAt(0).toLowerCase()}${live.label.slice(1)}`) : live.label}
        </span>
      )}
    </span>
  )
}

/** A page that was never online has no numbers. Phones leave the place out. */
const None = () => <span className="pg-none">{MISSING}</span>

function List({ rows, counted, open }: { rows: PageCard[]; counted: boolean; open: (page: PageCard) => void }) {
  const at = useAt()
  const can = useCan()
  const see = useSeePage()
  const go = useGo()
  const me = useMe()
  const brand = useBrandId()
  const [copy] = useAction(async (page: PageCard) => {
    const made = await make<PageFull>(at('/pages'), { kind: page.kind, from: page.id, title: t('{title} (copy)', { title: page.title }) })
    navigate(go(`/editor/${made.id}`))
  }, toastError)
  const away = useAway()
  const columns: Column<PageCard>[] = [
    {
      key: 'title',
      label: t('Page'),
      first: true,
      sort: (p) => p.title,
      render: (p) => (
        <span className="pg-cell">
          <Thumb media={p.cover ? { assetId: p.cover.assetId, kind: 'image', thumb: p.cover.thumb } : null} />
          <span>
            <strong className="lines2">{p.title || t('Untitled')}</strong>
            <small className="clip">
              {can('create') && wordsWait(placeOf(me.id, brand, p.id), p.id) && <b className="t-amber" title={t('What you wrote here is not saved yet. It waits on this device.')}>{t('Not saved')} · </b>}
              {p.path}
            </small>
          </span>
        </span>
      ),
    },
    { key: 'kind', label: t('Kind'), width: 120, hidePhone: true, sort: (p) => p.kind, render: (p) => <span className="soft">{p.kind === 'article' ? t('Article') : t('Landing page')}</span> },
    { key: 'state', label: t('Status'), width: 230, sort: (p) => ['review', 'sent_back', 'approved', 'draft', 'live'].indexOf(p.board), render: (p) => <PageState page={p} /> },
    ...(counted
      ? ([
          { key: 'visits', label: t('Visits'), num: true, width: 90, why: t('Visits in the last 30 days, as the website counted them. A line means that this page has not been online.'), sort: (p) => p.visits, render: (p) => (p.visits === null || (!p.wasOnline && !p.visits) ? <None /> : num(p.visits)) },
          { key: 'checkouts', label: t('Checkouts'), num: true, width: 104, why: t('Visits in the last 30 days that ended with an order on the website, paid or not. Paid orders are under Analytics. Orders at Shopee and other marketplaces are not in here.'), sort: (p) => p.checkouts, render: (p) => (p.checkouts === null || (!p.wasOnline && !p.checkouts) ? <None /> : num(p.checkouts)) },
        ] satisfies Column<PageCard>[])
      : []),
    { key: 'updated', label: t('Last change'), width: 150, hidePhone: true, sort: (p) => p.updatedAt, render: (p) => <span className="soft">{ago(p.updatedAt)}</span> },
    {
      key: 'more',
      label: '',
      width: 52,
      hidePhone: true,
      render: (p) => (
        <MoreMenu
          small
          bare
          items={[
            { label: t('Open'), icon: 'edit', onClick: () => open(p) },
            p.online && { label: t('See it on the website'), icon: 'open', href: see(p.id, p.url) },
            can('create') && { label: t('Make a copy'), icon: 'copy', onClick: () => void copy(p) },
            can('create') && !p.online && 'line',
            can('create') && !p.online && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => void away(p) },
          ]}
        />
      ),
    },
  ]
  return <Table caption={t('Pages')} rows={rows} columns={columns} id={(p) => p.id} onOpen={open} start={{ key: 'updated', down: true }} />
}

/* ---- A new page ---- */

/** A small drawing of what a page made of these blocks looks like. */
export function Sketch({ blocks }: { blocks: BlockType[] }) {
  let y = 6
  const parts = blocks.slice(0, 7).map((type, i) => {
    const top = y
    const line = (x: number, w: number, dy: number, strong = false) => <rect key={`${i}-${x}-${dy}`} x={x} y={top + dy} width={w} height={strong ? 3 : 1.6} rx={0.8} opacity={strong ? 0.85 : 0.4} />
    const box = (x: number, w: number, h: number, dy = 0, faint = 0.2) => <rect key={`${i}-b-${x}-${dy}`} x={x} y={top + dy} width={w} height={h} rx={1.8} opacity={faint} />
    let drawn
    let height: number
    if (type === 'hero') (drawn = [line(6, 26, 2, true), line(6, 20, 7), line(6, 22, 10), box(6, 11, 4, 14, 0.85), box(38, 20, 18)]), (height = 18)
    else if (type === 'points' || type === 'products' || type === 'gallery') (drawn = [0, 1, 2].map((n) => box(6 + n * 18, 16, type === 'products' ? 13 : 9))), (height = type === 'products' ? 13 : 9)
    else if (type === 'split') (drawn = [box(6, 24, 12), line(34, 20, 2, true), line(34, 24, 7), line(34, 18, 10)]), (height = 12)
    else if (type === 'steps') (drawn = [0, 1, 2].flatMap((n) => [<circle key={`${i}-c${n}`} cx={8} cy={top + 2 + n * 4.4} r={1.6} opacity={0.6} />, line(12, 30 + n * 4, 1.2 + n * 4.4)])), (height = 12)
    else if (type === 'faq') (drawn = [0, 1].map((n) => box(6, 52, 4, n * 5.4))), (height = 10)
    else if (type === 'button') (drawn = [box(22, 20, 5, 0, 0.85)]), (height = 5)
    else if (type === 'image' || type === 'video') (drawn = [box(6, 52, 16)]), (height = 16)
    else if (type === 'quote') (drawn = [line(10, 40, 0), line(10, 34, 3), line(10, 16, 7, true)]), (height = 9)
    else if (type === 'note') (drawn = [line(6, 52, 0), line(6, 30, 3)]), (height = 4)
    else (drawn = [line(6, 34, 0, true), line(6, 52, 5), line(6, 50, 8), line(6, 44, 11)]), (height = 12)
    y += height + 5
    return drawn
  })
  return (
    <svg className="pg-sketch" viewBox="0 0 64 84" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      {parts}
    </svg>
  )
}

function NewPage({ kind: first, campaign, pages, close }: { kind: PageKind; campaign: string | null; pages: PageCard[]; close: () => void }) {
  const at = useAt()
  const go = useGo()
  const brand = useBrandId()
  const [template, setTemplate] = useState(first === 'article' ? 'article' : '')
  const [from, setFrom] = useState('')
  const [title, setTitle] = useState('')
  const [topic, setTopic] = useState('')
  const [slug, setSlug] = useState<string | null>(null)
  const [address, setAddress] = useState<{ slug: string; free: boolean; problem: string | null; next: string | null } | null>(null)
  const choices: { id: string; kind: PageKind; name: string; about: string; blocks: BlockType[] }[] = [
    ...TEMPLATES,
    { id: 'empty-landing', kind: 'landing', name: 'Empty landing page', about: 'You choose every block yourself', blocks: [] },
    ...(pages.length ? [{ id: 'copy', kind: 'landing' as const, name: 'Copy of a page', about: 'Start with one that you already have', blocks: [] as BlockType[] }] : []),
  ]
  const source = pages.find((p) => p.id === from)
  const kind: PageKind = template === 'copy' ? (source?.kind ?? 'landing') : (choices.find((c) => c.id === template)?.kind ?? 'landing')
  const wanted = slug ?? slugify(title)

  // Asks the server whether the address is free, a moment after the last letter.
  useEffect(() => {
    setAddress(null)
    if (!wanted) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      fetch(at(`/pages/address?kind=${kind}&slug=${encodeURIComponent(wanted)}`), { signal: stop.signal, headers: { 'X-ZFM': '1' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((found) => found && setAddress(found))
        .catch(() => {})
    }, 260)
    return () => (clearTimeout(timer), stop.abort())
  }, [wanted, kind])

  const [create, busy] = useAction(async () => {
    const made = await make<PageFull>(at('/pages'), {
      kind,
      title: title.trim(),
      ...(template === 'copy' ? { from } : { template: template === 'empty-landing' ? 'empty' : template }),
      ...(slug ? { slug } : {}),
      ...(kind === 'article' && topic ? { topic } : {}),
      ...(campaign ? { campaignId: campaign } : {}),
    })
    navigate(go(`/editor/${made.id}`), { replace: true })
  }, toastError)

  // From a title the server finds a free address by itself. Only an address that somebody typed must be right.
  const wrong = slug !== null && address && (address.next ? t('This address is taken. “{next}” is free.', { next: address.next }) : address.problem && t(address.problem))
  const final = slug === null && address?.next ? address.next : wanted
  const ready = !!template && title.trim().length > 0 && (template !== 'copy' || !!from) && !wrong && (slug === null || !!slug)
  return (
    <Dialog
      size="wide"
      title={t('New page')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!ready} onClick={() => void create()}>
            {t('Create and open')}
          </Button>
        </>
      }
    >
      <div className="pg-templates" role="radiogroup" aria-label={t('What should it be?')}>
        {choices.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={template === c.id} onClick={() => setTemplate(c.id)}>
            <i>{c.blocks.length ? <Sketch blocks={c.blocks} /> : <Icon name={c.id === 'copy' ? 'copy' : 'plus'} />}</i>
            <span>
              <strong>{t(c.name)}</strong>
              <small>{t(c.about)}</small>
            </span>
          </button>
        ))}
      </div>
      {template === 'copy' && (
        <Select
          label={t('Which page?')}
          value={from}
          onChange={(value) => (setFrom(value), !title && setTitle(pages.find((p) => p.id === value)?.title ?? ''))}
          empty={t('Choose a page')}
          options={pages.map((p) => ({ value: p.id, label: p.title || p.path, group: p.kind === 'article' ? t('Articles') : t('Landing pages') }))}
        />
      )}
      {template && (
        <div className="stack">
          <TextField
            label={t('Title')}
            value={title}
            onChange={setTitle}
            autoFocus
            placeholder={kind === 'article' ? 'Cara membaca label gula' : 'Kopi tanpa gula'}
            hint={t('In the language of your readers. You can change it later.')}
            {...limit(title.trim(), LIMITS.title)}
            onKeyDown={(e) => e.key === 'Enter' && ready && void create()}
          />
          {kind === 'article' && hasTopics(brand) && template !== 'copy' && (
            <Select label={t('Topic')} value={topic} onChange={setTopic} empty={t('Choose later')} options={TOPICS.map((x) => ({ value: x.id, label: t(x.name) }))} hint={t('The topic is part of the address.')} />
          )}
          <AddressField brand={brand} kind={kind} topic={topic} value={slug ?? final} onChange={(value) => setSlug(value)} wrong={wrong || null} free={!!address && (address.free || (slug === null && !!address.next))} />
        </div>
      )}
    </Dialog>
  )
}

/** The address with its fixed beginning, so that everybody sees where the page will be. */
export function AddressField({ brand, kind, topic, value, onChange, wrong, free, disabled, hint }: { brand: Parameters<typeof pagePath>[0]; kind: PageKind; topic: string; value: string; onChange: (value: string) => void; wrong: string | null; free: boolean; disabled?: boolean; hint?: string }) {
  const { site } = useBrand()
  const host = new URL(site).hostname
  const path = pagePath(brand, { kind, slug: '', topic }).replace(/\/$/, '')
  if (disabled)
    return (
      <div className="field pg-address">
        <label htmlFor="pg-address">{t('Address')}</label>
        <output id="pg-address">
          {host}
          {path}
          <b>{value}</b>/
        </output>
        {hint && <span className="hint">{hint}</span>}
      </div>
    )
  return (
    <div className={cx('field', 'pg-address')}>
      <label htmlFor="pg-address">{t('Address')}</label>
      <div className={cx('combo', wrong && 'is-wrong')}>
        <span className="faint">
          {host}
          {path}
        </span>
        <input id="pg-address" value={value} maxLength={80} spellCheck={false} autoCapitalize="none" autoComplete="off" aria-invalid={!!wrong || undefined} onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, ''))} />
        {!wrong && free && value && <Icon name="check" className="ic t-mint" />}
      </div>
      {wrong ? <span className="wrong" role="alert">{wrong}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  )
}

