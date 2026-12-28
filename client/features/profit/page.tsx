import { useMemo, type ReactNode } from 'react'
import type { PlaceProps } from '../../app/app.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import { useApi } from '../../app/api.ts'
import { useQuery } from '../../app/router.tsx'
import { useAt, useBrand, useCan } from '../../app/session.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Alert, Delta, Dot, Empty, Kpis, Ready, Table, ago, type Kpi } from '../../ui/data.tsx'
import { Button, cx } from '../../ui/controls.tsx'
import { Icon } from '../../ui/icons.tsx'
import { MoreMenu, usePhone } from '../../ui/overlay.tsx'
import { PeriodPicker, periodLabel, periodOf, today } from '../../ui/dates.tsx'
import { Bridge, type BridgeStep } from '../../charts/bars.tsx'
import { Figure } from '../../charts/figure.tsx'
import { ColumnChart } from '../../charts/plot.tsx'
import { spentOf, type CampaignResult, type CampaignSum, type DayRow, type Fresh, type ProfitPage, type Remark, type Result, type SourceResult } from '../../../shared/profit.ts'
import { comparison } from '../../../shared/analytics.ts'
import { METRICS } from '../../../shared/metrics.ts'
import { addDays, addMonths, axisDay, monthStart, weekStart } from '../../../shared/time.ts'
import { MISSING, idr, idrShort, num, percent, times } from '../../../shared/money.ts'
import { Calculator } from './calculator.tsx'
import { CampaignSheet } from './campaign.tsx'
import { Company } from './company.tsx'
import { useRefresh } from './connection.tsx'
import { CostsSheet, ProductsSheet, RefundsSheet } from './sheets.tsx'
import { OrdersSheet } from './orders.tsx'
import { Left, channelName, dayWords, daysIn, monthLabel, rich, say } from './words.tsx'
import './profit.css'

/** What is open on top of the page is in the address, so a reminder can lead to it and Back closes it. */
export type Open = (what: string | null, campaign?: string | null) => void

export default function Place(_: PlaceProps) {
  const at = useAt()
  const can = useCan()
  const phone = usePhone()
  const [query, change] = useQuery()
  const span = periodOf(query)
  const dates = `from=${span.from}&to=${span.to}`
  const page = useApi<ProfitPage>(at(`/profit?${dates}`), { keep: true })
  const [refresh, refreshing] = useRefresh()
  const what = query.get('open')
  const campaign = query.get('campaign')
  const open: Open = (next, id) => change({ open: next, ...(id === undefined ? {} : { campaign: id }) }, { push: !!(next || id) })
  const close = () => change({ open: null, ...(what ? {} : { campaign: null }) })
  const data = page.data
  const picker = <PeriodPicker value={span} onChange={({ from, to }) => change({ from, to })} />
  const file = (kind: string) => () => location.assign(at(`/profit/file/${kind}?${dates}`))
  const [kind, part = ''] = (what ?? '').split('-')
  return (
    <Page
      title={t('Profit')}
      note={data && <FreshLine fresh={data.fresh} />}
      actions={
        <>
          {!phone && picker}
          {data?.sees && data.result && <Tool icon="target" label={t('Break-even')} onClick={() => open('calculator', null)} />}
          <span className="pf-more">
            <MoreMenu
            items={[
              can('profit') && { label: t('Refresh now'), note: t('Read orders and costs from Executive again'), icon: 'refresh', onClick: () => void refresh(), disabled: refreshing || data?.fresh.state === 'off' },
              can('profit') && 'line',
              { heading: t('Download this period as a table') },
              { label: t('Campaigns'), icon: 'download', onClick: file('campaigns') },
              { label: t('Days'), icon: 'download', onClick: file('days') },
              { label: t('Orders'), icon: 'download', onClick: file('orders') },
              { label: t('Costs'), icon: 'download', onClick: file('costs') },
            ]}
            />
          </span>
        </>
      }
    >
      <Ready of={page}>
        {(found) => (
          <div className={cx('stack', found.span.from !== span.from || found.span.to !== span.to ? 'is-old' : undefined)}>
            {phone && (
              <div className="pf-top">
                {picker}
                <FreshLine fresh={found.fresh} />
              </div>
            )}
            <Body page={found} open={open} refresh={() => void refresh()} refreshing={refreshing || found.fresh.running} />
          </div>
        )}
      </Ready>
      {data && what === 'calculator' && <Calculator page={data} close={close} />}
      {kind === 'orders' && <OrdersSheet span={span} kind={part} campaign={campaign} open={open} close={close} />}
      {kind === 'costs' && <CostsSheet span={span} kind={part} campaign={campaign} open={open} close={close} />}
      {kind === 'refunds' && <RefundsSheet span={span} kind={part} campaign={campaign} open={open} close={close} />}
      {kind === 'products' && <ProductsSheet span={span} campaign={campaign} close={close} />}
      {campaign && !what && <CampaignSheet id={campaign} span={span} open={open} close={close} />}
    </Page>
  )
}

/** The page of a period of which at least one day is known. */
export type KnownPage = ProfitPage & { result: Result }

/** When Executive was read and since when everything is known. Always in sight, because old numbers look just like new ones. */
export function FreshLine({ fresh }: { fresh: Fresh }) {
  const bad = fresh.state === 'failed' || fresh.state === 'off' || fresh.state === 'never'
  const [text, short] =
    fresh.state === 'off' ? [t('Executive is not connected'), t('Not connected')]
    : fresh.running ? [t('Reading from Executive …'), t('Reading now …')]
    : fresh.at ? [t('Read from Executive {when}', { when: ago(fresh.at) }), t('Read {when}', { when: ago(fresh.at) })]
    : [t('Not read from Executive yet'), t('Not read yet')]
  return (
    <span className="pf-fresh">
      <Dot tone={bad ? 'red' : fresh.state === 'part' ? 'amber' : 'mint'} beat={fresh.running} /> <span className="pf-long">{text}</span>
      <span className="pf-short">{short}</span>
      {fresh.from && (
        <span className="pf-from">
          <i>·</i>
          {t('complete from {day}', { day: dayWords(fresh.from) })}
        </span>
      )}
    </span>
  )
}

function Body({ page, open, refresh, refreshing }: { page: ProfitPage; open: Open; refresh: () => void; refreshing: boolean }) {
  const can = useCan()
  const { fresh, sees } = page
  const again = can('profit') && (
    <Button icon="refresh" busy={refreshing} onClick={refresh}>
      {t('Refresh now')}
    </Button>
  )
  if (!known(page)) {
    if (fresh.state === 'off' && !fresh.from) return <Empty icon="plug" title={t('Executive is not connected yet.')} note={t('Orders, product costs and spend come from Executive. As soon as whoever runs the server has added its address and key, this page fills by itself.')} />
    if (page.remarks[0]?.key !== 'never')
      return (
        <Empty icon="cloud" title={t('The result of this period is not known.')} note={page.remarks.map((r) => say(r.text, r.vars)).join(' ')}>
          {page.remarks.some((r) => r.key !== 'from') && again}
        </Empty>
      )
    return (
      <Empty icon="cloud" title={fresh.state === 'failed' ? t('The first refresh did not work.') : t('Nothing was read from Executive yet.')} note={fresh.state === 'failed' ? t(fresh.note) : t('The first refresh takes about a minute.')}>
        {again}
      </Empty>
    )
  }
  const remarks = page.remarks.filter((r) => r.key !== 'failed')
  return (
    <>
      {fresh.state === 'failed' && (
        <Alert tone="red" title={t('The last refresh did not work, so the newest orders and costs are missing.')} action={again}>
          {t(fresh.note)}
        </Alert>
      )}
      <Answer page={page} open={open} />
      {sees ? (
        <div className="split is-main">
          <Figure title={t('From sales to what is left')} note={t('Every line opens the records behind it.')}>
            <Bridge steps={bridgeOf(page.result, { page, open: (what) => open(what) })} format={idr} label={t('From sales to what is left')} />
          </Figure>
          <Remarks remarks={remarks} open={open} />
        </div>
      ) : (
        remarks.length > 0 && <Remarks remarks={remarks} open={open} />
      )}
      <Campaigns page={page} open={open} />
      <div className="split is-main">
        <Sources page={page} open={open} />
        <Unassigned page={page} open={open} />
      </div>
      <Days page={page} />
      {page.company && <Company months={page.company} />}
    </>
  )
}

const known = (page: ProfitPage): page is KnownPage => page.result !== null

/* ---- The answer ---- */

/** Costs that are missing make a profit look better than it is. The other remarks can go either way. */
const FLATTERS = (key: string) => key === 'cost' || key === 'pending' || key.startsWith('gap:wallet')

function Answer({ page, open }: { page: KnownPage; open: Open }) {
  const brand = useBrand()
  const { result: r, sees } = page
  const missing = page.remarks.filter((x) => x.level === 'missing')
  const net = <b>{idrShort(r.net_sales)}</b>
  const kept = r.contribution
  const lead =
    !r.sold && !r.refunds && !r.ad_spend && !r.campaign_costs
      ? t('{brand} sold nothing in this period.', { brand: brand.name })
      : !sees
        ? rich('{brand} sold {net}.', { brand: brand.name, net })
        : kept == null
          ? rich('What {brand} kept from {net} net sales is not known.', { brand: brand.name, net })
          : kept < 0
            ? rich('{brand} lost {loss} on {net} net sales.', { brand: brand.name, loss: <b className="t-red">{idrShort(-kept)}</b>, net })
            : rich(missing.length === 0 ? '{brand} kept {kept} from {net} net sales.' : missing.every((x) => FLATTERS(x.key)) ? '{brand} kept at most {kept} from {net} net sales.' : '{brand} kept about {kept} from {net} net sales.', { brand: brand.name, kept: <b>{idrShort(kept)}</b>, net })
  return (
    <section className="card pf-answer">
      <div>
        <p className="pf-lead">{lead}</p>
        <p className="soft">{thanBefore(page)}</p>
      </div>
      <Kpis items={kpisOf(page, open)} />
      {!sees ? (
        <p className="soft pf-hint">
          <Icon name="lock" /> {t('You see sales, orders and spend. Product cost, margin and profit are only shown to people whom the owner has chosen.')}
        </p>
      ) : (
        !page.company && (
          <p className="soft pf-hint">
            <Icon name="info" /> {t('This is what {brand} keeps, not net profit. Salaries, rent and other costs that all brands share are paid afterwards.', { brand: brand.name })}
          </p>
        )
      )}
    </section>
  )
}

/** More or less than before, on the days that both periods know, with the days in the sentence. */
function thanBefore({ span, fresh, compared: c, sees }: KnownPage): ReactNode {
  if (!c) return comparison(span, 'before')!.from < fresh.from! ? t('The period before is not completely known, so there is nothing to compare with.') : t('Too few days of this period are over and known to compare them.')
  const [now, old] = sees ? [c.now.contribution, c.before.contribution] : [c.now.net_sales, c.before.net_sales]
  if (now == null || old == null) return ''
  const words = { amount: idrShort(Math.abs(now - old)), day: dayWords(c.span.to), period: <span className="pf-keep">{periodLabel(c.beforeSpan)}</span> }
  if (c.span.to === span.to) return rich(now >= old ? '{amount} more than in the period before ({period}).' : '{amount} less than in the period before ({period}).', words)
  return rich(now >= old ? 'Until {day} it is {amount} more than in the same days before ({period}).' : 'Until {day} it is {amount} less than in the same days before ({period}).', words)
}

function kpisOf(page: KnownPage, open: Open): Kpi[] {
  const { result: r, compared, sees } = page
  // Like with like: the day that is still running is in the number, but not in its change.
  const change = (key: 'net_sales' | 'ad_spend' | 'roas' | 'cost_per_order' | 'all_orders' | 'cac', good?: 'up' | 'down') => <Delta now={compared?.now[key]} before={compared?.before[key]} good={good} />
  const margin = compared?.before.margin
  const need = r.break_even_roas
  const roas: Kpi = {
    label: 'ROAS',
    value: times(r.roas),
    why: t('Net sales of all channels for every rupiah of ad spend. Marketplaces do not say which sales came from ads, so for a whole brand this is an overview and not proof that the ads work.'),
    foot: sees && need != null ? t('break-even at {need}', { need: times(need) }) : change('roas', 'up'),
    tone: sees && need != null && r.roas != null && r.roas < need ? 'red' : undefined,
  }
  const each: Kpi = { label: t('Cost per order'), value: idrShort(r.cost_per_order), why: t('Ad spend and other campaign costs divided by all orders of the brand, on every channel.'), foot: change('cost_per_order', 'down') }
  const orders: Kpi = {
    label: t('Orders'),
    value: num(r.all_orders ?? r.orders),
    why: r.all_orders === null ? t('Only orders of our own websites. One of the other channels does not report how many orders it had.') : t('Paid orders on every channel. Orders of our own websites open one by one; a marketplace only reports its total per day.'),
    foot: (
      <>
        {change('all_orders', 'up')} {t('{n} on our website', { n: num(r.orders) })}
      </>
    ),
    onClick: () => open('orders'),
  }
  const cac: Kpi = {
    label: t('Per new customer'),
    value: r.cac == null ? MISSING : (r.guessed_customers ? '±' : '') + idrShort(r.cac),
    why: t('What campaigns cost, divided by the new customers they brought. New means that nobody ordered with this phone number before. Some people are only recognised by name, so this is an estimate.'),
    foot: change('cac', 'down'),
  }
  if (!sees) return [{ label: t('Net sales'), value: idrShort(r.net_sales), foot: change('net_sales', 'up'), onClick: () => open('products') }, { label: t('Ad spend'), value: idrShort(r.ad_spend), foot: change('ad_spend'), onClick: () => open('costs') }, roas, each, orders]
  return [
    {
      label: t('Margin'),
      value: percent(r.margin),
      why: t('How much of 100 rupiah net sales is left after product cost, packing, other costs per order and marketing.'),
      foot: margin != null ? t('{before} before', { before: percent(margin) }) : undefined,
      tone: r.margin != null && r.margin < 0 ? 'red' : undefined,
    },
    roas,
    each,
    cac,
    orders,
  ]
}

/** From what was sold to what is left. Every line opens the records behind it. */
export function bridgeOf(r: CampaignSum, { page, open }: { page?: ProfitPage; open: (what: string) => void }): BridgeStep[] {
  const minus = (value: number | null | undefined) => (value == null ? null : -value)
  const { ads = 0, spend: costs = null } = page?.unassigned ?? {}
  const without = (amount: number) => (amount > 0 ? t('{amount} without a campaign', { amount: idrShort(amount) }) : undefined)
  // The payment provider tells its fee later than the order, so some orders of a period can have one and others not yet.
  const fees = r.unknown_fees ?? 0
  return [
    { key: 'sold', label: t('Sold'), amount: r.sold, kind: 'start', why: t('What we receive for the products: after discounts, vouchers and the fees of a marketplace, without shipping.'), onOpen: () => open('products') },
    { key: 'refunds', label: t('Refunds'), amount: minus(r.refunds), kind: 'change', why: t('Money that went back in this period, also for older orders.'), onOpen: () => open('refunds') },
    { key: 'net', label: t('Net sales'), amount: r.net_sales, kind: 'total', onOpen: () => open('orders') },
    { key: 'cost', label: t('Product cost'), amount: minus(r.product_cost), kind: 'change', note: r.no_cost?.units ? <span className="t-amber">{t('missing for {n} sold products', { n: num(r.no_cost.units) })}</span> : undefined, why: t('The cost of every sold product as it is in Executive. A product without a cost is not counted as free: it is named here instead.'), onOpen: () => open('products') },
    { key: 'packing', label: t('Packing'), amount: minus(r.packing), kind: 'change', why: t('The packing cost per sold product, the same as in Profit and Loss.'), onOpen: () => open('products') },
    { key: 'variable', label: t('Other costs per order'), amount: fees && !r.variable_costs ? null : minus(r.variable_costs), kind: 'change', note: !fees ? undefined : r.variable_costs ? tn(fees, 'not known yet for one order', 'not known yet for {n} orders', { n: num(fees) }) : t('payment fee not known yet'), why: t('What else every order costs, such as payment fees. The fees of a marketplace are not here, because they are already taken off what was sold.'), onOpen: () => open('orders') },
    { key: 'ads', label: t('Ad spend'), amount: minus(r.ad_spend), kind: 'change', note: without(ads), why: t('Ads that were really paid. Topping up an ad wallet is not spending, and a bill counts once, when it is paid.'), onOpen: () => open('costs-ads') },
    { key: 'costs', label: t('Other campaign costs'), amount: minus(r.campaign_costs), kind: 'change', note: without((costs?.amount ?? 0) - ads), why: t(METRICS.campaign_costs.about), onOpen: () => open('costs-campaign') },
    { key: 'left', label: t('Contribution'), amount: r.contribution ?? null, kind: 'total', why: t('What is left of the sales for salaries, operations, tax and profit. It is not the net profit of the company.') },
  ]
}

/* ---- What to know about the numbers ---- */

function Remarks({ remarks, open }: { remarks: Remark[]; open: Open }) {
  const missing = remarks.filter((r) => r.level === 'missing')
  const notes = remarks.filter((r) => r.level === 'note')
  const go = (r: Remark) => (r.open === 'connection' ? undefined : () => open(r.open === 'orders' ? 'orders' : r.key === 'pending' || r.key.startsWith('gap:') ? 'costs-out' : r.open!))
  return (
    <section className="card">
      <header className="card-head">
        <h2>{missing.length ? t('Not complete yet') : t('These numbers are complete')}</h2>
      </header>
      <ul className="pf-notes">
        {missing.map((r) => {
          const look = go(r)
          return (
            <li key={r.key}>
              <Dot tone="amber" />
              <span>{say(r.text, r.vars)}</span>
              {r.open && look && (
                <Button kind="ghost" small onClick={look}>
                  {t('Look')}
                </Button>
              )}
            </li>
          )
        })}
        {notes.map((r) => (
          <li key={r.key} className="faint">
            <Dot />
            <span>{say(r.text, r.vars)}</span>
          </li>
        ))}
        {!remarks.length && (
          <li className="faint">
            <Dot tone="mint" />
            <span>{t('Every sold product has a cost and nothing waits for approval.')}</span>
          </li>
        )}
      </ul>
    </section>
  )
}

function Line({ label, note, amount, onClick }: { label: ReactNode; note?: ReactNode; amount: ReactNode; onClick?: () => void }) {
  const inside = (
    <>
      <span className="grow">
        {label}
        {note && <small>{note}</small>}
      </span>
      <b className="mono">{amount}</b>
      {onClick && <Icon name="next" />}
    </>
  )
  return <li>{onClick ? <button type="button" onClick={onClick}>{inside}</button> : <div>{inside}</div>}</li>
}

function Unassigned({ page, open }: { page: ProfitPage; open: Open }) {
  const brand = useBrand()
  const { unassigned: u, deposits, committed } = page
  if (!u) return null
  const nothing = !u.spend.amount && !u.orders.count && !u.refunds.count && !u.others.count
  const shared = [
    u.nobody.spend.count > 0 && <Line key="spend" label={t('Spend')} note={t('shared by brands, or without a brand')} amount={idrShort(u.nobody.spend.amount)} onClick={() => open('costs-shared')} />,
    u.nobody.refunds.count > 0 && <Line key="refunds" label={t('Refunds')} note={tn(u.nobody.refunds.count, 'one, its brand is not known', '{n}, their brand is not known')} amount={idrShort(u.nobody.refunds.amount)} onClick={() => open('refunds-shared')} />,
    u.nobody.products.units > 0 && <Line key="products" label={t('Sold products')} note={t('{n} products that Executive cannot give to a brand', { n: num(u.nobody.products.units) })} amount={idrShort(u.nobody.products.sold)} onClick={() => open('orders-unknown')} />,
  ].filter(Boolean)
  return (
    <section className="card">
      <header className="card-head">
        <div className="grow">
          <h2>{t('Without a campaign')}</h2>
          <p>{t('It is in the result of {brand}, but in no campaign.', { brand: brand.name })}</p>
        </div>
      </header>
      {nothing ? (
        <p className="soft">{t('Every charge and every website order has its place.')}</p>
      ) : (
        <ul className="pf-lines">
          {u.spend.amount !== 0 && <Line label={t('Spend')} note={tn(u.spend.count, 'one charge', '{n} charges')} amount={idrShort(u.spend.amount)} onClick={() => open('costs-open')} />}
          {u.orders.count > 0 && <Line label={t('Website orders')} note={tn(u.orders.count, 'one order, came without a link', '{n} orders, came without a link')} amount={idrShort(u.orders.sold)} onClick={() => open('orders-open')} />}
          {u.others.count > 0 && <Line label={t('Sold by campaigns of other brands')} note={tn(u.others.count, 'one order', '{n} orders')} amount={idrShort(u.others.sold)} onClick={() => open('orders-cross')} />}
          {u.refunds.count > 0 && <Line label={t('Refunds')} note={tn(u.refunds.count, 'one, without an order number', '{n}, without an order number')} amount={idrShort(u.refunds.amount)} onClick={() => open('refunds-open')} />}
        </ul>
      )}
      {u.spend.amount !== 0 && page.executive && (
        <Button href={page.executive} icon="open" small className="pf-solve">
          {t('Choose campaigns in Executive')}
        </Button>
      )}
      {shared.length > 0 && (
        <>
          <h3 className="pf-sub">{t('In no brand’s result')}</h3>
          <ul className="pf-lines">{shared}</ul>
        </>
      )}
      {(!!deposits?.count || !!committed?.count) && (
        <>
          <h3 className="pf-sub">{t('Not a cost yet')}</h3>
          <ul className="pf-lines">
            {!!deposits?.count && <Line label={t('Moved into ad wallets')} note={t('counts when the ads are spent')} amount={idrShort(deposits.amount)} onClick={() => open('costs-out')} />}
            {!!committed?.count && <Line label={t('Bills that are not paid yet')} note={tn(committed.count, 'one bill', '{n} bills')} amount={idrShort(committed.amount)} onClick={() => open('costs')} />}
          </ul>
        </>
      )}
    </section>
  )
}

/* ---- Campaigns ---- */

function Campaigns({ page, open }: { page: ProfitPage; open: Open }) {
  const { sees, campaigns } = page
  const sum = (pick: (c: CampaignResult) => number | null | undefined) => campaigns.reduce((total, c) => total + (pick(c) ?? 0), 0)
  return (
    <section className="card" id="pf-campaigns" data-sees={sees || undefined}>
      <header className="card-head">
        <div className="grow">
          <h2>{t('Campaigns')}</h2>
          <p>{t('Sales count for a campaign when somebody orders on our website within 30 days after its link.')}</p>
        </div>
      </header>
      <Table
        caption={t('Campaigns')}
        rows={campaigns}
        id={(c) => c.id}
        onOpen={(c) => open(null, c.id)}
        start={{ key: sees ? 'left' : 'net' }}
        empty={<Empty small icon="campaigns" title={t('No campaign sold or cost anything in this period.')} note={t('Links in posts, bios and QR codes connect an order with its campaign.')} />}
        columns={[
          {
            key: 'name',
            label: t('Campaign'),
            width: '36%',
            sort: (c) => c.name,
            total: t('All campaigns'),
            render: (c) => (
              <div className="pf-name">
                <span>
                  <strong>{c.name}</strong>
                  {c.status !== 'active' && <em>{statusName(c.status)}</em>}
                </span>
                <AdviceLine campaign={c} />
              </div>
            ),
          },
          { key: 'net', label: t('Net sales'), num: true, sort: (c) => c.result.net_sales, total: idrShort(sum((c) => c.result.net_sales)), render: (c) => idrShort(c.result.net_sales) },
          { key: 'spend', label: t('Costs'), num: true, why: t('Ad spend and other campaign costs that were given to this campaign in Executive.'), sort: (c) => spentOf(c.result), total: idrShort(sum((c) => spentOf(c.result))), render: (c) => idrShort(spentOf(c.result)) },
          ...(sees ? [{ key: 'left', label: t('Contribution'), num: true, sort: (c: CampaignResult) => c.result.contribution, total: <Left value={sum((c) => c.result.contribution)} short />, render: (c: CampaignResult) => <strong><Left value={c.result.contribution} short /></strong> }] : []),
          {
            key: 'roas',
            label: 'ROAS',
            num: true,
            why: sees ? t('Net sales for every rupiah of ad spend, and what this campaign needs so that nothing is lost.') : t('Net sales for every rupiah of ad spend.'),
            sort: (c) => c.result.roas,
            render: (c) => (
              <>
                {times(c.result.roas)}
                {sees && c.result.roas != null && c.result.break_even_roas != null && <small>{t('needs {need}', { need: times(c.result.break_even_roas) })}</small>}
              </>
            ),
          },
          { key: 'each', label: t('Cost per order'), num: true, sort: (c) => c.result.cost_per_order, render: (c) => (<>{idrShort(c.result.cost_per_order)}<small>{tn(c.result.orders, 'one order', '{n} orders', { n: num(c.result.orders) })}</small></>) },
          { key: 'new', label: t('New customers'), num: true, sort: (c) => c.result.new_customers, total: num(sum((c) => c.result.new_customers)), render: (c) => num(c.result.new_customers) },
        ]}
      />
    </section>
  )
}

export const statusName = (status: string) => t({ active: 'Running', paused: 'Paused', ended: 'Ended', draft: 'Draft' }[status] ?? status)

export function AdviceLine({ campaign }: { campaign: CampaignResult }) {
  const { advice } = campaign
  if (!advice) return null
  return <span className={cx('pf-advice', advice.tone && `t-${advice.tone}`)}>{say(advice.text, advice.vars)}</span>
}

/* ---- Where the result comes from ---- */

const SOURCES: Record<string, [string, string]> = {
  campaigns: ['Website, through campaigns', 'with the costs of the campaigns'],
  website: ['Website, without a campaign', 'came by themselves or through another brand'],
  refunds: ['Refunds without a website order', 'from marketplaces, chats or older orders'],
  spend: ['Costs without a campaign', 'mostly ads on marketplaces'],
}
function Sources({ page, open }: { page: KnownPage; open: Open }) {
  const { sees, sources, result } = page
  const names = (key: string): [string, string] => (SOURCES[key] ? [t(SOURCES[key][0]), t(SOURCES[key][1])] : [channelName(key), ''])
  const goTo: Record<string, string> = { campaigns: 'orders', website: 'orders-open', refunds: 'refunds', spend: 'costs-open' }
  const costs = (r: Result) => r.ad_spend + r.campaign_costs
  const phone = usePhone()
  return (
    <section className="card" id="pf-sources">
      <header className="card-head">
        <div className="grow">
          <h2>{t('Where it comes from')}</h2>
          <p>{t('These lines add up to the result above.')}</p>
        </div>
      </header>
      {phone && sources.length > 0 ? (
        <ul className="pf-lines">
          {sources.map(({ key, result: r }) => {
            const left = sees ? r.contribution : r.net_sales || -costs(r)
            const facts = [r.net_sales !== 0 && t('net sales {amount}', { amount: idrShort(r.net_sales) }), costs(r) !== 0 && t('costs {amount}', { amount: idrShort(costs(r)) })].filter(Boolean)
            return <Line key={key} label={names(key)[0]} note={facts.join(' · ')} amount={<Left value={left} short />} onClick={() => open(goTo[key] ?? 'products')} />
          })}
          <Line label={<strong>{t('Total')}</strong>} amount={idrShort(sees ? result.contribution : result.net_sales)} />
        </ul>
      ) : (
      <Table
        caption={t('Where it comes from')}
        rows={sources}
        id={(s) => s.key}
        onOpen={(s: SourceResult) => open(goTo[s.key] ?? 'products')}
        empty={<Empty small icon="receipt" title={t('Nothing was sold or spent in this period.')} />}
        columns={[
          { key: 'name', label: t('Source'), total: t('Total'), render: (s) => <div className="pf-name"><span><strong>{names(s.key)[0]}</strong></span>{names(s.key)[1] && <span className="pf-advice faint">{names(s.key)[1]}</span>}</div> },
          { key: 'net', label: t('Net sales'), num: true, total: idrShort(result.net_sales), render: (s) => (s.result.net_sales ? idrShort(s.result.net_sales) : MISSING) },
          { key: 'costs', label: t('Costs'), num: true, why: t('Ad spend and other campaign costs.'), total: idrShort(costs(result)), render: (s) => (costs(s.result) ? idrShort(costs(s.result)) : MISSING) },
          ...(sees ? [{ key: 'left', label: t('Contribution'), num: true, total: <Left value={result.contribution} short />, render: (s: SourceResult) => <strong><Left value={s.result.contribution} short /></strong> }] : []),
        ]}
      />
      )}
    </section>
  )
}

/* ---- Day by day ---- */

type Step = { key: string; label: string; full: string; value: number | null; open: boolean }
function Days({ page }: { page: ProfitPage }) {
  const at = useAt()
  const { span, sees } = page
  const days = useApi<DayRow[]>(at(`/profit/days?from=${span.from}&to=${span.to}`), { keep: true })
  const steps = useMemo(() => stepsOf(days.data ?? [], sees), [days.data, sees])
  const by = daysIn(span) > 200 ? t('Month by month') : daysIn(span) > 62 ? t('Week by week') : t('Day by day')
  const label = sees ? t('Contribution') : t('Net sales')
  const now = steps.findIndex((s) => s.open)
  return (
    <Figure
      title={by}
      note={sees ? t('What was left after all costs. Red means a loss.') : t('Net sales')}
      table={
        <Table
          caption={by}
          rows={[...steps].reverse()}
          id={(s) => s.key}
          columns={[
            { key: 'day', label: t('Period'), render: (s) => s.full },
            { key: 'value', label, num: true, render: (s) => <Left value={s.value} /> },
          ]}
        />
      }
    >
      {steps.some((s) => s.value) ? (
        <ColumnChart label={label} steps={steps} series={[{ key: 'value', label, values: steps.map((s) => s.value), color: 'var(--c3)' }]} format={idr} short={idrShort} height={232} openFrom={now === -1 ? undefined : now} />
      ) : (
        <Empty small icon="calendar" title={days.data ? t('Nothing was sold or spent in this period.') : t('Loading')} />
      )}
    </Figure>
  )
}

/** Many days become weeks or months, because hundred thin columns say nothing. */
function stepsOf(days: DayRow[], sees: boolean): Step[] {
  const size = days.length > 200 ? 'month' : days.length > 62 ? 'week' : 'day'
  const now = today()
  const last = days.at(-1)?.day ?? now
  const steps = new Map<string, Step>()
  for (const { day, result } of days) {
    const key = size === 'day' ? day : size === 'week' ? weekStart(day) : monthStart(day)
    const value = sees ? (result.contribution ?? null) : result.net_sales
    const step = steps.get(key)
    if (step) {
      if (value !== null) step.value = (step.value ?? 0) + value
      continue
    }
    const end = size === 'day' ? key : addDays(size === 'week' ? addDays(key, 7) : addMonths(key, 1), -1)
    const full = size === 'day' ? dayWords(key) : size === 'week' ? periodLabel({ from: day, to: end < last ? end : last }) : monthLabel(key.slice(0, 7))
    steps.set(key, { key, label: size === 'month' ? monthLabel(key.slice(0, 7)).split(' ')[0].slice(0, 3) : axisDay(day, lang()), full, value, open: end >= now })
  }
  return [...steps.values()]
}
