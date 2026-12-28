import { useCallback, useState, type ReactNode } from 'react'
import { lang, t, tn } from '../../app/i18n.ts'
import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { Link, useQuery } from '../../app/router.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { Button, copyText, cx } from '../../ui/controls.tsx'
import { Alert, Bone, Empty, Kpis, Meter, Ready, Timeline, Typed, ago } from '../../ui/data.tsx'
import { PeriodPicker, periodIn, periodLabel, today } from '../../ui/dates.tsx'
import { Confirm, Menu, Why, usePhone } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon, type IconName } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { STATUS } from '../../ui/status.ts'
import { Funnel } from '../../charts/bars.tsx'
import { ImportDialog, TypeDialog } from '../analytics/numbers.tsx'
import { Composer } from '../composer/composer.tsx'
import { say as sayMoney } from '../profit/words.tsx'
import { idr, idrShort, num, times } from '../../../shared/money.ts'
import { dayLabel, dayOf } from '../../../shared/time.ts'
import { ADS } from '../../../shared/ads.ts'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { LONGEST, phaseOf, type CampaignEvent, type CampaignPageData, type CampaignStatus } from '../../../shared/campaigns.ts'
import { marketplaceOf } from '../../../shared/links.ts'
import { About } from './about.tsx'
import { AddLinks, EditCampaign } from './builder.tsx'
import { LinkTables, copyAll, isHandoff } from './links.tsx'
import { Missing, State, Value, countdown, dates, goalName, reason, say, useWrite } from './words.tsx'

type Open = 'links' | 'edit' | 'post' | 'ads' | 'type' | 'end' | 'about' | null

export function One({ id }: { id: string }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const write = useWrite()
  const phone = usePhone()
  const [query, setQuery] = useQuery()
  const asked = periodIn(query, LONGEST)
  const span = asked ? `?from=${asked.from}&to=${asked.to}` : ''
  const page = useApi<CampaignPageData>(at(`/campaigns/${id}${span}`), { keep: true })
  const [open, setOpen] = useState<Open>(query.get('links') === '1' ? 'links' : null)
  const [more, setMore] = useState<HTMLElement | null>(null)
  const closeMore = useCallback(() => setMore(null), [])
  const done = useCallback(() => (refresh(at('/campaigns')), refresh(at('/links'))), [at])
  const close = () => (setOpen(null), query.get('links') && setQuery({ links: null }))

  const c = page.data?.campaign
  const [status, moving] = useAction(async (next: CampaignStatus) => {
    await send('POST', at(`/campaigns/${c!.id}/status`), { version: c!.version, status: next })
    setOpen(null)
    done()
    toast(next === 'active' ? (c!.status === 'draft' ? t('Campaign started') : t('Campaign runs again')) : next === 'paused' ? t('Campaign paused') : t('Campaign ended'), next === 'active' ? {} : { note: t('Ads on the platforms do not stop by themselves.') })
  }, (error) => (setOpen(null), done(), toastError(error)))
  const [archive] = useAction(async (archived: boolean) => {
    await send('POST', at(`/campaigns/${c!.id}/archive`), { version: c!.version, archived })
    done()
    toast(archived ? t('Campaign archived') : t('Campaign is back'))
  }, (error) => (done(), toastError(error)))

  const phase = c && phaseOf(c, today())
  const draft = c?.status === 'draft'
  return (
    <Page
      title={c?.name ?? t('Campaign')}
      name={c?.name}
      note={c ? dates(c) : undefined}
      back={go('/campaigns')}
      actions={
        c && (
          <>
            {write && !c.archived && draft && <Tool icon="play" label={t('Start campaign')} main onClick={() => void status('active')} />}
            {write && !c.archived && !draft && <Tool icon="plus" label={t('New links')} main only={phone} onClick={() => setOpen('links')} />}
            <button type="button" className="so-tool is-icon" aria-label={t('More')} title={t('More')} aria-haspopup="menu" aria-expanded={!!more} onClick={(e) => setMore(e.currentTarget)}>
              <Icon name="more" />
            </button>
            {more && (
              <Menu
                anchor={more}
                close={closeMore}
                label={t('More')}
                items={[
                  write && !c.archived && draft && { label: t('New links'), icon: 'plus', onClick: () => setOpen('links') },
                  write && !c.archived && { label: t('New post'), icon: 'calendar', onClick: () => setOpen('post') },
                  write && !c.archived && { label: t('Edit campaign'), icon: 'edit', onClick: () => setOpen('edit') },
                  { label: t('About these numbers'), icon: 'info', onClick: () => setOpen('about') },
                  write && 'line',
                  write && c.status === 'active' && { label: t('Pause campaign'), icon: 'pause', onClick: () => void status('paused') },
                  write && !c.archived && (c.status === 'paused' || c.status === 'ended') && { label: c.status === 'paused' ? t('Resume campaign') : t('Start again'), icon: 'play', onClick: () => void status('active') },
                  write && (c.status === 'active' || c.status === 'paused') && { label: t('End campaign'), icon: 'hold', onClick: () => setOpen('end') },
                  write && c.status !== 'active' && { label: c.archived ? t('Bring back') : t('Archive'), icon: c.archived ? 'undo' : 'package', onClick: () => void archive(!c.archived) },
                ]}
              />
            )}
          </>
        )
      }
    >
      <Ready of={page} wait={<Waiting />}>
        {(data) => (
          <div className="stack cp-one">
            <Head data={data} fixed={!!span} onPeriod={(next) => setQuery(next ? { from: next.from, to: next.to } : { from: null, to: null })} />
            {c!.archived && (
              <Alert title={t('This campaign is archived')} icon="package" action={write && <Button small onClick={() => void archive(false)}>{t('Bring back')}</Button>}>
                {t('Its links keep working and its results stay.')}
              </Alert>
            )}
            {phase === 'over' && (
              <Alert tone="amber" title={countdown(c!)} action={write && <Button small onClick={() => setOpen('end')}>{t('End campaign')}</Button>}>
                {t('End it, or choose a later last day.')}
              </Alert>
            )}
            {c!.budget != null && c!.budget > 0 && c!.spent != null && c!.spent > c!.budget && (
              <Alert tone="red" title={t('{amount} over the budget', { amount: idr(c!.spent - c!.budget) })}>{t('Check the ads on the platforms. They do not know this budget and keep running.')}</Alert>
            )}
            <Results data={data} profit={can('profit')} />
            <div className="split is-main">
              <Way data={data} />
              <div className="stack">
                <Handoffs data={data} />
                <Estimates data={data} add={write ? () => setOpen('ads') : undefined} />
              </div>
            </div>
            <section className="stack tight" aria-label={t('Links')}>
              <div className="section-head">
                <h2>{t('Links')}</h2>
                <span className="push row tight">
                  {data.links.length > 1 && <Button kind="plain" small icon="copy" onClick={() => void copyAll(data.links)}>{t('Copy all')}</Button>}
                  {write && !c!.archived && <Button small icon="plus" onClick={() => setOpen('links')}>{t('New links')}</Button>}
                </span>
              </div>
              {data.links.length ? (
                <LinkTables data={data} done={done} />
              ) : (
                <Empty small icon="link" title={t('No link yet')} note={t('Without a link, no order can be matched with this campaign.')}>
                  {write && <Button kind="main" icon="plus" onClick={() => setOpen('links')}>{t('Create links')}</Button>}
                </Empty>
              )}
            </section>
            <Posts data={data} add={write && !c!.archived ? () => setOpen('post') : undefined} />
            <div className="split is-main">
              <Costs data={data} />
              <section className="card">
                <div className="card-head"><h2>{t('Activity')}</h2></div>
                <Activity events={data.activity} />
              </section>
            </div>
          </div>
        )}
      </Ready>
      {c && open === 'links' && <AddLinks campaign={c} close={close} done={done} />}
      {c && open === 'edit' && <EditCampaign campaign={c} close={close} done={done} />}
      {c && open === 'post' && <Composer campaignId={c.id} close={close} onSaved={done} />}
      {c && open === 'ads' && <ImportDialog accounts={[]} campaign={c} onType={() => setOpen('type')} close={close} />}
      {c && open === 'type' && <TypeDialog campaign={c} close={close} />}
      {open === 'about' && <About close={close} />}
      {c && open === 'end' && <Confirm busy={moving} title={t('End “{name}”?', { name: c.name })} note={t('Its links keep working and its results stay. Ads on the platforms do not stop by themselves, so stop them there too.')} yes={t('End campaign')} onYes={() => void status('ended')} close={close} />}
    </Page>
  )
}

const Waiting = () => (
  <div className="stack" aria-busy="true">
    <Bone width={260} />
    <Bone height={78} />
    <Bone height={260} />
  </div>
)

function Head({ data, fixed, onPeriod }: { data: CampaignPageData; fixed: boolean; onPeriod: (period: { from: string; to: string } | null) => void }) {
  const c = data.campaign
  const left = countdown(c)
  return (
    <div className="stack tight">
      <div className="cp-head">
        <State of={c} />
        {left && phaseOf(c, today()) !== 'over' && <span className="soft">{left}</span>}
        <span className="soft cp-dates">{dates(c)}</span>
        <button type="button" className="pill cp-code tap" title={t('Copy the code')} aria-label={t('Copy the code {code}', { code: c.code })} onClick={() => void copyText(c.code).then(() => toast(t('Copied')))}>
          {c.code}
          <Icon name="copy" size={12} />
        </button>
        <span className="faint">{goalName(c.goal)}</span>
        <span className="push row tight">
          {fixed && <Button kind="plain" small onClick={() => onPeriod(null)}>{t('Whole campaign')}</Button>}
          <PeriodPicker value={data.span} onChange={onPeriod} />
        </span>
      </div>
      {c.brief && <p className="soft cp-brief">{c.brief}</p>}
    </div>
  )
}

function Results({ data, profit }: { data: CampaignPageData; profit: boolean }) {
  const { values: v, campaign: c, advice } = data
  const about = { links: data.links.length, fresh: data.fresh, spend: v.ad_spend, orders: v.orders }
  const reached = c.targetRoas != null && v.roas != null ? v.roas >= c.targetRoas : null
  return (
    <>
      <Kpis
        items={[
          { label: t('Paid orders'), value: <Value of={v.orders} why={reason('orders', about)} />, why: t('Paid website orders that belong to this campaign, confirmed by Executive. What each of them cost is ad spend and other campaign costs together.'), foot: v.cost_per_order ? t('each cost {amount}', { amount: idrShort(v.cost_per_order) }) : undefined },
          { label: t('Net sales'), value: <Value of={v.net_sales} format={idrShort} why={reason('net_sales', about)} />, why: METRICS.net_sales.about ? t(METRICS.net_sales.about) : undefined, foot: v.aov != null ? t('{amount} per order', { amount: idrShort(v.aov) }) : undefined },
          { label: t('Ad spend'), value: <Value of={v.ad_spend} format={idrShort} why={reason('ad_spend', about)} />, foot: c.budget != null ? t('budget {amount}', { amount: idrShort(c.budget) }) : undefined },
          { label: t('ROAS'), value: <Value of={v.roas} format={times} why={reason('roas', about)} />, why: t('Net sales divided by ad spend. 3× means Rp3 of confirmed sales for each rupiah of ads.'), foot: c.targetRoas != null ? t('target {value}', { value: times(c.targetRoas) }) : undefined, tone: advice?.tone === 'red' ? 'red' : reached === null ? undefined : reached ? 'mint' : 'amber' },
          ...(profit ? [{ label: t('Contribution'), value: <Value of={v.contribution} format={idrShort} why={reason('contribution', about)} />, why: t('What is left of net sales after product cost, packing, fees, ad spend and other campaign costs.') }] : []),
        ]}
      />
      {advice && <p className={cx('cp-advice', advice.tone && `t-${advice.tone}`)}>{say(advice)}</p>}
      {data.others && v.orders ? (
        <p className="soft cp-small cp-notes">
          {t('It also sold {amount} for other brands.', { amount: idrShort(data.others.sold) })}
          <Why label={t('Sold for other brands')}>{t('These products are not in the numbers above. They count for their own brand, and for none of its campaigns.')}</Why>
        </p>
      ) : null}
      {!data.complete && <p className="faint cp-small cp-notes">{data.notes.map(say).join(' ')}</p>}
    </>
  )
}

/** Only our own website and Executive. Nothing in this card is an estimate. */
function Way({ data }: { data: CampaignPageData }) {
  const { days, values: v } = data.way
  const about = { links: data.links.length, fresh: data.fresh }
  const own = data.links.filter((link) => !isHandoff(link)).length
  const quiet = !v.visits && !v.carts && !v.checkouts && !v.orders
  const step = (key: 'visits' | 'carts' | 'checkouts' | 'orders', label: string, note?: string) => ({ key, label, value: v[key] ?? null, note, why: v[key] == null ? reason(key, about) : undefined })
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow">
          <h2>{t('On our website')}</h2>
          <p>{t('Everybody who came through a link of this campaign')}</p>
        </div>
        <span className="pill is-mint">{t('Confirmed')}</span>
      </div>
      {own && quiet ? (
        <Empty small icon="globe" title={v.visits === 0 ? t('Nobody has opened a link yet') : t('No numbers yet')} note={v.visits === 0 ? t('Visits, carts and paid orders appear here by themselves.') : reason('visits', about)} />
      ) : own ? (
        <>
          <Funnel
            label={t('From visit to paid order')}
            format={num}
            steps={[
              step('visits', t('Visits')),
              step('carts', t('Added to cart')),
              step('checkouts', t('Checkouts'), t('Ordered, paid or not')),
              step('orders', t('Paid orders'), data.fresh.at ? t('Executive, {time}', { time: ago(data.fresh.at) }) : t('Confirmed by Executive')),
            ]}
          />
          {days && (days.from > data.span.from || days.to < data.span.to) && <p className="faint cp-small">{t('Only {period}. For the other days, visits or orders are not known.', { period: periodLabel(days) })}</p>}
        </>
      ) : (
        <Empty small icon="globe" title={t('No link leads to our website')} note={t('Only orders on our own website can be matched with a campaign.')} />
      )}
    </section>
  )
}

function Handoffs({ data }: { data: CampaignPageData }) {
  const places = new Map<string, number | null>()
  for (const link of data.links.filter(isHandoff)) {
    const name = link.kind === 'whatsapp' ? 'WhatsApp' : (marketplaceOf(link.destUrl)?.name ?? t('Marketplace'))
    const n = link.values?.handoffs ?? null
    places.set(name, places.get(name) == null ? n : n == null ? places.get(name)! : places.get(name)! + n)
  }
  if (!places.size) return null
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow">
          <h2>{t('Handed over')}</h2>
          <p>{t('Clicks only. No sale is known.')}</p>
        </div>
        <Why label={t('Handed over')}>{t('These people left for a marketplace or a chat. Those places do not tell us who bought, so we never count these clicks as sales.')}</Why>
      </div>
      <ul className="cp-facts">
        {[...places].map(([name, n]) => (
          <li key={name}>
            <span>{name}</span>
            <b className="mono">{n == null ? <Missing why={t('The website has not reported any clicks yet.')} /> : tn(n, '1 click', '{n} clicks', { n: num(n) })}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Estimates({ data, add }: { data: CampaignPageData; add?: () => void }) {
  const { ads, posts, typed, typedAds, networks, days, readAt } = data.estimates
  const line = (key: MetricKey, label: string, value: number | null | undefined, by: MetricKey[], format = num) => (value == null ? null : { key, label, text: format(value), typed: by.includes(key) })
  const lines = [
    line('est_orders', t('Orders they claim'), ads.est_orders, typedAds),
    line('est_sales', t('Sales they claim'), ads.est_sales, typedAds, idrShort),
    line('impressions', t('Ad impressions'), ads.impressions, typedAds),
    line('clicks', t('Ad clicks'), ads.clicks, typedAds),
    // A post collects its numbers for as long as it is online, so these two are not about the chosen period.
    line('views', t('Views of the posts until now'), posts.views, typed),
    line('interactions', t('Interactions with the posts until now'), posts.interactions, typed),
  ].filter((one) => one !== null)
  return (
    <section className="card cp-claims">
      <div className="card-head">
        <div className="grow">
          <h2>{t('What the platforms say')}</h2>
          <p>{t('Their own estimates, never added to sales')}</p>
        </div>
        <span className="pill">{t('Estimate')}</span>
      </div>
      {lines.length ? (
        <>
          <ul className="cp-facts">
            {lines.map((one) => (
              <li key={one.key}>
                <span>{one.label}</span>
                <b className="mono">{one.text}{one.typed && <Typed />}</b>
              </li>
            ))}
          </ul>
          <p className="faint cp-small">
            {ads.est_orders != null && data.values.orders != null && ads.est_orders > data.values.orders ? `${t('They claim more orders than we really got from these links.')} ` : ''}
            {[networks.map((n) => ADS[n].name).join(', '), days && periodLabel(days), readAt && t('Read {time}', { time: ago(readAt) })].filter(Boolean).join(' · ')}
          </p>
        </>
      ) : (
        <p className="soft cp-small">{t('Nothing yet. Views of its posts show here once a live post has numbers. Results of its ads come from a file of the ads manager, or are typed in.')}</p>
      )}
      {add && <Button kind="plain" small icon="plus" className="cp-start" onClick={add}>{t('Add results of ads')}</Button>}
    </section>
  )
}

function Posts({ data, add }: { data: CampaignPageData; add?: () => void }) {
  const go = useGo()
  const l = lang()
  const phone = usePhone()
  const [all, setAll] = useState(false)
  const day = (post: CampaignPageData['posts'][number]) => post.liveAt ?? post.scheduledAt
  // What is planned and what is newest comes first. A post without a time is still an idea, so it waits at the end.
  const posts = [...data.posts].sort((a, b) => (day(b) ?? 0) - (day(a) ?? 0))
  const shown = all || posts.length <= (phone ? 4 : 7) ? posts : posts.slice(0, phone ? 4 : 7)
  return (
    <section className="stack tight" aria-label={t('Posts')}>
      <div className="section-head">
        <h2>{t('Posts')}</h2>
        <span className="push row tight">
          {data.postCount > posts.length ? (
            <Link to={go(`/calendar?campaign=${data.campaign.id}`)}>{t('All {n} in the calendar', { n: num(data.postCount) })}</Link>
          ) : (
            shown.length < posts.length && <Button kind="plain" small onClick={() => setAll(true)}>{t('Show all {n}', { n: posts.length })}</Button>
          )}
          {add && <Button small icon="plus" onClick={add}>{t('New post')}</Button>}
        </span>
      </div>
      {shown.length ? (
        <ul className="cp-posts">
          {shown.map((post) => (
            <li key={post.id}>
              <Link to={go(`/review/${post.id}`)}>
                <Thumb media={post.cover} count={post.mediaCount} alt="" />
                <strong className="lines2">{post.title || post.excerpt || t('Without text')}</strong>
                <small>
                  <PlatformIcon platform={post.platform} size={13} named />
                  <span className="clip">{post.handle}</span>
                </small>
                <small className="clip">
                  {t(STATUS[post.board].label)}
                  {day(post) ? ` · ${dayLabel(dayOf(day(post)!), l, today())}` : ''}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty small icon="calendar" title={t('No post belongs to this campaign yet')} note={t('Choose the campaign when you write a post, or start one here.')} />
      )}
    </section>
  )
}

const KIND = (kind: string): string => ({ ads: t('Ads'), tax: t('Tax on ads'), campaign_cost: t('Campaign cost'), deposit: t('Top-up'), bill: t('Bill') })[kind] ?? t('Other cost')
const CHANNEL = (channel: string): string => ({ meta: 'Meta', tiktok: 'TikTok', google: 'Google', shopee: 'Shopee', tokopedia: 'Tokopedia', youtube: 'YouTube', creator: t('Creator') })[channel] ?? ''
function Costs({ data }: { data: CampaignPageData }) {
  const { costs, campaign: c } = data
  const [all, setAll] = useState(false)
  const l = lang()
  const never = data.fresh.state === 'never'
  const planned = data.links.reduce((sum, link) => sum + (link.budget ?? 0), 0)
  // Before the first day of a campaign nothing is missing in it yet, whatever the brand spends meanwhile.
  const missing = costs.unassigned != null && costs.unassigned > 0 && !(c.startsOn && c.startsOn > today())
  const items = all ? costs.items : costs.items.slice(0, 6)
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow">
          <h2>{t('Costs')}</h2>
          <p>{t('Costs get their campaign in Executive, under “Ads without a campaign”.')}</p>
        </div>
      </div>
      {c.budget != null && (
        <div className="cp-plan">
          <div className="row">
            <span className="grow">{t('Used of the budget')}</span>
            <b className="mono">{c.spent == null ? <Missing why={reason('ad_spend', { links: data.links.length, fresh: data.fresh, orders: data.values.orders })} /> : idr(c.spent)}</b>
            <span className="faint">{t('of {amount}', { amount: idr(c.budget) })}</span>
          </div>
          <Meter value={c.spent ?? 0} max={c.budget} tone={c.spent != null && c.spent > c.budget ? 'red' : undefined} label={t('Budget used')} />
        </div>
      )}
      <ul className="cp-facts">
        {planned > 0 && <Fact label={t('Planned for single links')} value={idr(planned)} />}
        {costs.pending > 0 && <Fact label={t('Waiting in Executive, not paid yet')} value={idr(costs.pending)} />}
        {!never && <Fact label={t('Costs of this period without a campaign')} value={costs.unassigned == null ? '–' : idr(costs.unassigned)} tone={missing ? 't-amber' : undefined} />}
      </ul>
      {missing && <p className="soft cp-small">{t('Part of it may belong here. Until somebody assigns it, this campaign looks cheaper than it is.')}</p>}
      {costs.gaps.map((gap) => (
        <p key={gap.month + gap.source} className="t-amber cp-small">{sayMoney('{source}, {month}: {note}', { ...gap, note: gap.note || t('a part is missing') })}</p>
      ))}
      {items.length > 0 ? (
        <ul className="cp-costs">
          {items.map((item) => (
            <li key={item.id + item.label}>
              <small className="mono">{item.day && dayLabel(item.day, l, today())}</small>
              <span className="grow">
                <span className="clip">{item.label || KIND(item.kind)}</span>
                <small className="clip">{[item.label ? KIND(item.kind) : '', CHANNEL(item.channel), item.pending ? t('not paid yet') : !item.counted ? t('not counted') : ''].filter(Boolean).join(' · ')}</small>
              </span>
              <b className={item.counted ? 'mono' : 'mono faint'}>{idr(item.amount)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="soft cp-small">{never ? t('Executive is not connected yet, so paid orders and costs are not known.') : t('Nothing is assigned yet. In Executive, open “Ads without a campaign”, choose the charge and pick {code}.', { code: c.code })}</p>
      )}
      {costs.items.length > items.length && <Button kind="plain" small className="cp-start" onClick={() => setAll(true)}>{tn(costs.items.length - items.length, 'Show 1 more', 'Show {n} more')}</Button>}
    </section>
  )
}
const Fact = ({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) => (
  <li>
    <span>{label}</span>
    <b className={tone ? `mono ${tone}` : 'mono'}>{value}</b>
  </li>
)

function Activity({ events }: { events: CampaignEvent[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? events : events.slice(0, 6)
  return (
    <>
      <Timeline items={shown.map((e) => ({ key: e.id, icon: iconOf(e.action), title: titleOf(e), at: e.at, by: e.by, body: bodyOf(e) }))} />
      {events.length > shown.length && <Button kind="plain" small className="cp-start" onClick={() => setAll(true)}>{t('Show all')}</Button>}
    </>
  )
}
const iconOf = (action: string): IconName =>
  (({ 'campaign.created': 'plus', 'campaign.changed': 'edit', 'campaign.started': 'play', 'campaign.resumed': 'play', 'campaign.paused': 'pause', 'campaign.ended': 'check', 'campaign.archived': 'package', 'campaign.restored': 'undo', 'link.created': 'link', 'link.changed': 'edit', 'link.off': 'pause', 'link.on': 'play', 'link.deleted': 'trash', 'metrics.imported': 'upload', 'metrics.import_undone': 'undo', 'metrics.typed': 'edit', 'metrics.typed_undone': 'undo' }) as Record<string, IconName>)[action] ?? 'history'
function titleOf(e: CampaignEvent): string {
  const links = (e.detail?.links as { label: string }[] | undefined) ?? []
  const name = e.name
  return (
    ({
      'campaign.created': t('Campaign created'),
      'campaign.changed': t('Campaign changed'),
      'campaign.started': t('Campaign started'),
      'campaign.resumed': t('Campaign runs again'),
      'campaign.paused': t('Campaign paused'),
      'campaign.ended': t('Campaign ended'),
      'campaign.archived': t('Campaign archived'),
      'campaign.restored': t('Campaign is back'),
      'link.created': links.length === 1 ? t('Link created: {name}', { name: links[0].label }) : t('{n} links created', { n: links.length }),
      'link.changed': t('Link changed: {name}', { name }),
      'link.off': t('Link switched off: {name}', { name }),
      'link.on': t('Link switched on: {name}', { name }),
      'link.deleted': t('Link deleted: {name}', { name }),
      'metrics.imported': t('Imported numbers'),
      'metrics.import_undone': t('Took back an import'),
      'metrics.typed': t('Typed in numbers'),
      'metrics.typed_undone': t('Took back typed numbers'),
    }) as Record<string, string>
  )[e.action] ?? t('Something changed')
}
/** 'Budget: Rp3.500.000 → Rp4.000.000'. Only what people can read. */
function bodyOf(e: CampaignEvent): string | undefined {
  // The log keeps the day of typed numbers, and behind it their keys, which say nothing to a reader.
  if (e.action === 'metrics.typed') return dayLabel(e.note.slice(0, 10), lang(), today())
  if (e.action !== 'campaign.changed' && e.action !== 'link.changed') return e.note || undefined
  const before = (e.detail?.before ?? {}) as Record<string, unknown>
  const after = (e.detail?.after ?? {}) as Record<string, unknown>
  const l = lang()
  const show = (key: string, value: unknown) =>
    value == null || value === '' ? '–' : key === 'budget' ? idr(value as number) : key.endsWith('_on') ? dayLabel(String(value), l, today()) : key === 'target_roas' ? times(value as number) : String(value)
  const names: Record<string, string> = { name: t('Name'), label: t('Name'), budget: t('Budget'), starts_on: t('First day'), ends_on: t('Last day'), target_roas: t('Target ROAS') }
  const lines = Object.keys(names).filter((key) => key in after).map((key) => `${names[key]}: ${show(key, before[key])} → ${show(key, after[key])}`)
  if ((e.detail?.fields as string[] | undefined)?.some((field) => ['page_id', 'landing_url', 'dest_url', 'dest_kind'].includes(field))) lines.push(t('It leads to another page now'))
  return lines.join('\n') || undefined
}
