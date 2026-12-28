import type { ReactNode } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt, useBrand } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Alert, Empty, Ready, Table } from '../../ui/data.tsx'
import { Button, Segmented, cx } from '../../ui/controls.tsx'
import { Sheet } from '../../ui/overlay.tsx'
import { periodLabel } from '../../ui/dates.tsx'
import type { CostRow, ProductRow, RefundRow, Remark, Span } from '../../../shared/profit.ts'
import { WEBSITE } from '../../../shared/profit.ts'
import { MISSING, idr, num } from '../../../shared/money.ts'
import { monthOf } from '../../../shared/time.ts'
import type { Open } from './page.tsx'
import { Left, Unknown, channelName, dayWords, fromExecutive, monthLabel, spendName } from './words.tsx'

type Props = { span: Span; kind: string; campaign: string | null; open: Open; close: () => void }
const back = (campaign: string | null, close: () => void) => (campaign ? <Button small onClick={close}>{t('Back to the campaign')}</Button> : undefined)

/* ---- Costs ---- */

type Known = { known: Span | null; remarks: Remark[] }
type Costs = Known & { items: CostRow[]; committed: { id: string; label: string; amount: number; due: string }[]; executive: string | null }

/** What the lists show. '' is everything, also what does not count, with the reason. */
const SHOWS: Record<string, (c: CostRow) => boolean> = {
  '': () => true,
  ads: (c) => c.kind !== 'campaign_cost',
  campaign: (c) => c.kind === 'campaign_cost',
  open: (c) => c.counted && !c.shared && ((c.left !== 0 && !c.settled) || c.given.some((g) => !g.campaignId)),
  shared: (c) => c.counted && c.shared && c.left !== 0,
  out: (c) => !c.counted,
}
const isShow = (kind: string) => (kind in SHOWS ? kind : '')

export function CostsSheet({ span, kind, campaign, open, close }: Props) {
  const at = useAt()
  const brand = useBrand()
  const costs = useApi<Costs>(at(`/profit/costs?${new URLSearchParams({ from: span.from, to: span.to, ...(campaign ? { campaign } : {}) })}`), { keep: true })
  const show = isShow(kind)
  const items = costs.data?.items.filter(SHOWS[show]) ?? []
  // One tab for each question. Ads and other costs share the first one, because the bridge already leads to them.
  const tab = show === 'ads' || show === 'campaign' ? '' : show
  return (
    <Sheet
      title={show === 'ads' ? t('Ad spend') : show === 'campaign' ? t('Other campaign costs') : campaign ? t('Costs of this campaign') : t('Costs')}
      note={t('{period} · from Accounting in Executive', { period: periodLabel(span) })}
      close={close}
      wide
      tall
      className="pf-sheet"
      actions={back(campaign, close)}
      footer={
        costs.data?.executive && !campaign && (show === 'open' || show === 'shared' || show === '') ? (
          <Button href={costs.data.executive} icon="open" kind={show === 'open' || show === 'shared' ? 'main' : 'ghost'}>
            {t('Choose campaigns in Executive')}
          </Button>
        ) : undefined
      }
    >
      <div className="stack">
        {!campaign && (
          <Segmented
            label={t('Which costs')}
            value={tab}
            onChange={(next) => open(next ? `costs-${next}` : 'costs')}
            options={[
              { value: '', label: t('All') },
              { value: 'open', label: t('Without a campaign') },
              { value: 'shared', label: t('Without a brand') },
              { value: 'out', label: t('Not counted') },
            ]}
          />
        )}
        {show === 'open' && <p className="soft">{t('These costs already lower the result of {brand}. Choose their campaign in Executive, where they were booked. It shows here after the next refresh.', { brand: brand.name })}</p>}
        {show === 'shared' && <p className="soft">{t('These were paid for several brands or without naming one, so they are in no brand’s result. In Executive you can divide them over the campaigns that used them.')}</p>}
        {show === 'out' && <p className="soft">{t('These are in no result. Each one says why.')}</p>}
        {costs.data && <Unknown remarks={costs.data.remarks} />}
        <Ready of={costs}>
          {(found) =>
            !found.known ? null : items.length ? (
              <>
                {show !== 'out' && (
                  <p className="soft">
                    {show === 'open' || show === 'shared'
                      ? t('Total {amount}', { amount: idr(items.reduce((sum, c) => sum + (show === 'shared' ? c.left : openPart(c)), 0)) })
                      : t('Counted for {brand}: {amount}', { brand: campaign ? t('this campaign') : brand.name, amount: idr(items.reduce((sum, c) => sum + (c.counted ? partOf(c, campaign) : 0), 0)) })}
                  </p>
                )}
                <ul className={cx('pf-costs', costs.loading && 'is-loading')}>
                  {items.map((c) => (
                    <Cost key={c.id} cost={c} show={show} campaign={campaign} />
                  ))}
                </ul>
              </>
            ) : (
              <Empty
                small
                icon="receipt"
                title={
                  show === 'open' ? t('Every charge of {brand} has its campaign.', { brand: brand.name }) : show === 'shared' ? t('Every charge in this period has a brand.') : show === 'out' ? t('Everything in this period is counted.') : t('Nothing was paid in this period.')
                }
              />
            )
          }
        </Ready>
        {!!costs.data?.committed.length && (show === '' || show === 'out') && (
          <>
            <h3 className="pf-sub">{t('Bills that are not paid yet')}</h3>
            <p className="soft">{t('A bill counts when it is paid. A bill that is paid in parts counts with each payment, never twice.')}</p>
            <ul className="pf-costs">
              {costs.data.committed.map((c) => (
                <li key={c.id}>
                  <span className="grow">
                    <strong>{c.label}</strong>
                    <small>{c.due ? t('due on {day}', { day: dayWords(c.due) }) : t('without a due date')}</small>
                  </span>
                  <b className="mono">{idr(c.amount)}</b>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Sheet>
  )
}

const openPart = (c: CostRow) => (c.settled ? 0 : c.left) + c.given.reduce((sum, g) => sum + (g.campaignId ? 0 : g.amount), 0)
const partOf = (c: CostRow, campaign: string | null) => (campaign ? c.given.reduce((sum, g) => sum + (g.campaignId === campaign ? g.amount : 0), 0) : c.mine)

function Cost({ cost: c, show, campaign }: { cost: CostRow; show: string; campaign: string | null }) {
  const amount = show === 'open' ? openPart(c) : show === 'shared' ? c.left : show === 'out' ? c.amount : partOf(c, campaign)
  // When one campaign carries everything, its name is enough.
  const alone = c.given.length === 1 && c.given[0].amount === c.amount
  const parts: ReactNode[] = [
    ...(alone && campaign ? [] : c.given).map((g) => (
      <span key={g.code}>
        {g.name || t('a campaign that is not known here')} {!alone && <b className="mono">{idr(g.amount)}</b>}
      </span>
    )),
    c.others > 0 && (
      <span key="others">
        {t('campaigns of other brands')} <b className="mono">{idr(c.others)}</b>
      </span>
    ),
    c.left !== 0 && (c.given.length > 0 || c.others > 0 || !c.settled) && (
      <span key="left" className={c.settled ? undefined : 't-amber'}>
        {c.settled ? t('belongs to no campaign') : c.shared ? t('not divided yet') : t('no campaign yet')} {c.left !== c.amount && <b className="mono">{idr(c.left)}</b>}
      </span>
    ),
  ].filter(Boolean)
  return (
    <li className={c.counted ? undefined : 'is-out'}>
      <span className="grow">
        <strong>{fromExecutive(c.label)}</strong>
        <small>
          {dayWords(c.day)} · {c.kind === 'tax' ? t('Tax on ads') : c.kind === 'deposit' ? t('Ad wallet') : c.kind === 'campaign_cost' ? t('Campaign cost') : t('Ads')}
          {c.channel && ` · ${spendName(c.channel)}`}
          {c.month !== monthOf(c.day) && ` · ${t('counts in {month}', { month: monthLabel(c.month) })}`}
        </small>
        {!c.counted && <small className="t-amber">{fromExecutive(c.why) || t('Not counted')}</small>}
        {c.over && <small className="t-amber">{t('More was given to campaigns than was paid. Correct it in Executive.')}</small>}
        {c.counted && parts.length > 0 && <small className="pf-parts">{parts}</small>}
        {c.counted && !parts.length && c.settled && <small>{t('belongs to no campaign')}</small>}
      </span>
      <span className="pf-sum">
        <b className="mono">{idr(amount)}</b>
        {amount !== c.amount && <small className="mono faint">{t('of {amount}', { amount: idr(c.amount) })}</small>}
      </span>
    </li>
  )
}

/* ---- Refunds ---- */

export function RefundsSheet({ span, kind, campaign, open, close }: Props) {
  const at = useAt()
  const show = kind === 'open' || kind === 'shared' ? kind : ''
  const refunds = useApi<Known & { items: RefundRow[]; total: number }>(at(`/profit/refunds?${new URLSearchParams({ from: span.from, to: span.to, ...(show ? { kind: show } : {}), ...(campaign ? { campaign } : {}) })}`), { keep: true })
  return (
    <Sheet title={t('Refunds')} note={periodLabel(span)} close={close} tall actions={back(campaign, close)}>
      <div className="stack">
        {!campaign && (
          <Segmented
            label={t('Which refunds')}
            value={show}
            onChange={(next) => open(next ? `refunds-${next}` : 'refunds')}
            options={[
              { value: '', label: t('All') },
              { value: 'open', label: t('Without an order number') },
              { value: 'shared', label: t('Without a brand') },
            ]}
          />
        )}
        <p className="soft">
          {show === 'open'
            ? t('Nobody entered the order number, so no campaign carries these refunds. They still lower the result of the brand. Add the number in Executive.')
            : show === 'shared'
              ? t('Executive does not know the brand of these refunds, so they are in no brand’s result.')
              : t('A refund counts on the day when the money went back, and it lowers the campaign that got the sale.')}
        </p>
        {refunds.data && <Unknown remarks={refunds.data.remarks} />}
        <Ready of={refunds}>
          {(found) =>
            !found.known ? null : found.items.length ? (
              <>
                <p className="soft">{t('Total {amount}', { amount: idr(found.total) })}</p>
                <ul className="pf-costs">
                  {found.items.map((r) => (
                    <li key={`${r.id} ${r.mine}`} className={r.mine || show === 'shared' ? undefined : 'is-out'}>
                      <span className="grow">
                        <strong>{r.order ? <span className="mono">{r.order}</span> : t('No order number')}</strong>
                        <small>
                          {dayWords(r.day)}
                          {r.orderDay && ` · ${t('ordered on {day}', { day: dayWords(r.orderDay) })}`}
                          {r.order && !r.website && ` · ${t('not an order of our website')}`}
                        </small>
                        {!r.mine && show !== 'shared' && <small className="t-amber">{t('in no brand’s result')}</small>}
                        {r.campaign && <small>{r.campaign.name}</small>}
                      </span>
                      <span className="pf-sum">
                        <b className="mono">{idr(r.amount)}</b>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Empty small icon="receipt" title={show === 'open' ? t('Every refund has its order number.') : show === 'shared' ? t('Every refund has its brand.') : t('Nothing was refunded in this period.')} />
            )
          }
        </Ready>
      </div>
    </Sheet>
  )
}

/* ---- Products ---- */

export function ProductsSheet({ span, campaign, close }: Pick<Props, 'span' | 'campaign' | 'close'>) {
  const at = useAt()
  const products = useApi<Known & { items: ProductRow[]; sees: boolean }>(at(`/profit/products?${new URLSearchParams({ from: span.from, to: span.to, ...(campaign ? { campaign } : {}) })}`), { keep: true })
  const list = products.data?.items ?? []
  const missing = list.filter((p) => p.missing)
  const sees = products.data?.sees
  const name = (p: ProductRow) => (p.channel === WEBSITE ? p.name : t('{channel}, all products', { channel: channelName(p.channel) }))
  return (
    <Sheet title={t('What was sold')} note={t('{period} · before refunds', { period: periodLabel(span) })} close={close} wide tall actions={back(campaign, close)}>
      <div className="stack">
        {missing.length > 0 && (
          <Alert tone="amber" title={t('Some products have no cost in Executive.')}>
            {t('Their sales are counted, but their cost is not, so the result looks too good. Add the cost to the product in Executive.')}
          </Alert>
        )}
        {products.data && <Unknown remarks={products.data.remarks} />}
        <Ready of={products}>
          {(found) => found.known && (
            <Table
              caption={t('What was sold')}
              rows={[...found.items].sort((a, b) => Number(!!b.missing) - Number(!!a.missing) || b.net - a.net)}
              id={(p) => p.key}
              empty={<Empty small icon="package" title={t('Nothing was sold in this period.')} />}
              columns={[
                {
                  key: 'name',
                  label: t('Product'),
                  sort: name,
                  total: t('Total'),
                  render: (p) => (
                    <div className="pf-name">
                      <span>
                        <strong>{name(p)}</strong>
                      </span>
                      {p.missing > 0 ? <span className="pf-advice t-amber">{p.missing === p.units ? t('no product cost in Executive') : t('no product cost for {n} of them', { n: num(p.missing) })}</span> : p.channel === WEBSITE ? <span className="pf-advice faint mono">{p.sku}</span> : null}
                    </div>
                  ),
                },
                { key: 'units', label: t('Sold'), num: true, sort: (p) => p.units, render: (p) => num(p.units) },
                { key: 'net', label: t('Amount'), num: true, sort: (p) => p.net, total: idr(list.reduce((sum, p) => sum + p.net, 0)), render: (p) => idr(p.net) },
                ...(sees
                  ? [
                      { key: 'cost', label: t('Product cost'), num: true, sort: (p: ProductRow) => p.cost, render: (p: ProductRow) => (p.cost == null ? MISSING : idr(p.cost)) },
                      { key: 'left', label: t('Left before marketing'), num: true, sort: (p: ProductRow) => p.before_marketing, render: (p: ProductRow) => <strong><Left value={p.before_marketing} /></strong> },
                    ]
                  : []),
              ]}
            />
          )}
        </Ready>
        {!campaign && <p className="faint pf-small">{t('A marketplace only reports its total per day, so its products are one line here.')}</p>}
      </div>
    </Sheet>
  )
}
