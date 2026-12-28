import { useApi } from '../../app/api.ts'
import { useAt, useBrand, useGo } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Alert, Delta, Kpis, Meter, Ready, type Kpi } from '../../ui/data.tsx'
import { Button } from '../../ui/controls.tsx'
import { Sheet } from '../../ui/overlay.tsx'
import { periodLabel } from '../../ui/dates.tsx'
import { Bridge } from '../../charts/bars.tsx'
import type { CampaignResult, Span } from '../../../shared/profit.ts'
import { MISSING, idr, idrShort, num, percent, times } from '../../../shared/money.ts'
import { AdviceLine, bridgeOf, statusName, type Open } from './page.tsx'

type Found = { span: Span; sees: boolean; executive: string | null; budget: number | null; targetRoas: number | null; campaign: CampaignResult }

/** One campaign on its own: what it sold, what it cost and what is left, with the records behind every number. */
export function CampaignSheet({ id, span, open, close }: { id: string; span: Span; open: Open; close: () => void }) {
  const at = useAt()
  const go = useGo()
  const found = useApi<Found>(at(`/profit/campaigns/${id}?from=${span.from}&to=${span.to}`))
  const c = found.data?.campaign
  return (
    <Sheet
      title={c?.name ?? t('Campaign')}
      note={c ? `${statusName(c.status)} · ${periodLabel(span)}` : periodLabel(span)}
      close={close}
      wide
      tall
      className="pf-sheet"
      footer={
        <>
          <Button onClick={() => open('costs')}>{t('Its costs')}</Button>
          <Button onClick={() => open('orders')}>{t('Its orders')}</Button>
          <Button kind="main" to={go(`/campaigns/${id}`)}>
            {t('Open the campaign')}
          </Button>
        </>
      }
    >
      <Ready of={found}>{(data) => <Detail found={data} open={open} />}</Ready>
    </Sheet>
  )
}

function Detail({ found, open }: { found: Found; open: Open }) {
  const brand = useBrand()
  const { campaign: c, sees, budget, targetRoas } = found
  const r = c.result
  const b = c.before
  const spent = r.ad_spend + r.campaign_costs
  const need = r.break_even_roas
  const kpis: Kpi[] = [
    {
      label: 'ROAS',
      value: times(r.roas),
      why: t('Net sales for every rupiah of ad spend. A goal is set in the campaign.'),
      foot: sees && need != null ? t('break-even at {need}', { need: times(need) }) : targetRoas ? t('the goal is {goal}', { goal: times(targetRoas) }) : <Delta now={r.roas} before={b?.roas} good="up" />,
      tone: sees && need != null && r.roas != null && r.roas < need ? 'red' : undefined,
    },
    {
      label: t('Orders'),
      value: num(r.orders),
      foot: sees && r.break_even_orders != null ? t('break-even at {need}', { need: num(r.break_even_orders) }) : <Delta now={r.orders} before={b?.orders} good="up" />,
      why: sees ? t('How many orders like these are needed until the marketing is paid.') : undefined,
      onClick: () => open('orders'),
    },
    { label: t('Cost per order'), value: idrShort(r.cost_per_order), foot: <Delta now={r.cost_per_order} before={b?.cost_per_order} good="down" /> },
    { label: t('Per new customer'), value: r.cac == null ? MISSING : (r.guessed_customers ? '±' : '') + idrShort(r.cac), foot: tn(r.new_customers, 'one new customer', '{n} new customers', { n: num(r.new_customers) }) },
  ]
  // The bridge has the amounts. Without it the two that everybody may see need a place of their own.
  const first: Kpi[] = sees
    ? [{ label: t('Margin'), value: percent(r.margin), tone: r.margin != null && r.margin < 0 ? 'red' : undefined, foot: b?.margin != null ? t('{before} before', { before: percent(b.margin) }) : undefined }]
    : [
        { label: t('Net sales'), value: idrShort(r.net_sales), foot: <Delta now={r.net_sales} before={b?.net_sales} good="up" />, onClick: () => open('orders') },
        { label: t('Costs'), value: idrShort(spent), onClick: () => open('costs') },
      ]
  return (
    <div className="stack">
      {c.advice && (
        <p className="pf-verdict">
          <AdviceLine campaign={c} />
        </p>
      )}
      <Kpis items={[...first, ...kpis]} />
      {sees ? <Bridge label={t('From sales to what is left')} format={idr} steps={bridgeOf(r, { open: (what) => open(what) })} /> : null}
      {budget != null && budget > 0 && (
        <div className="stack tight">
          <div className="row">
            <span className="grow">{t('Spent in this period, of the whole budget')}</span>
            <b className="mono">
              {idrShort(spent)} / {idrShort(budget)}
            </b>
          </div>
          <Meter value={spent} max={budget} tone={spent > budget ? 'red' : undefined} label={t('Budget')} />
          {c.committed > 0 && <small className="faint">{t('Another {amount} is on bills that nobody paid yet.', { amount: idr(c.committed) })}</small>}
        </div>
      )}
      {!budget && c.committed > 0 && <Alert title={t('Another {amount} is on bills that nobody paid yet.', { amount: idr(c.committed) })} />}
      {c.others.orders > 0 && (
        <Alert title={t('It also sold {amount} for other brands.', { amount: idr(c.others.sold) })}>
          {tn(c.others.orders, 'One order had products of another brand. They count for that brand and not for this campaign of {brand}.', '{n} orders had products of other brands. They count for those brands and not for this campaign of {brand}.', { brand: brand.name })}
        </Alert>
      )}
      {r.affiliate_orders > 0 && <p className="faint pf-small">{tn(r.affiliate_orders, 'One of these orders is also claimed by an affiliate.', '{n} of these orders are also claimed by an affiliate.')}</p>}
    </div>
  )
}
