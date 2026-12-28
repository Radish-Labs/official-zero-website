import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { useBrand } from '../../app/session.tsx'
import { MoneyField, TextField } from '../../ui/controls.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import type { ProfitPage } from '../../../shared/profit.ts'
import { idr, num, percent, times } from '../../../shared/money.ts'
import { rich } from './words.tsx'

/** What a website order brings on average in this period, as a start for the calculator. */
export function averageOrder(page: ProfitPage): { price: number | null; cost: number | null; spend: number | null } {
  let net = 0
  let costs = 0
  let orders = 0
  let known = true
  for (const { key, result: r } of page.sources) {
    if (key !== 'campaigns' && key !== 'website') continue
    net += r.sold
    orders += r.orders
    if (r.product_cost == null) known = known && !r.sold
    costs += (r.product_cost ?? 0) + (r.packing ?? 0) + (r.variable_costs ?? 0)
  }
  const spend = page.campaigns.reduce((sum, c) => sum + c.result.ad_spend + c.result.campaign_costs, 0)
  // Round numbers are easier to change, and this is an average anyway.
  const round = (value: number) => Math.round(value / 100) * 100
  return { price: orders ? round(net / orders) : null, cost: orders && known ? round(costs / orders) : null, spend: spend ? Math.round(spend / 1000) * 1000 : null }
}

export function breakEven(price: number | null, cost: number | null, spend: number | null, orders: number | null) {
  const left = price != null && cost != null ? price - cost : null
  return {
    left,
    need: left != null && left > 0 && spend != null ? Math.ceil(spend / left) : null,
    roas: left != null && left > 0 && price ? price / left : null,
    result: left != null && orders != null ? left * orders - (spend ?? 0) : null,
  }
}

/** For a plan: how many orders are needed until the marketing is paid. Nothing here is saved. */
export function Calculator({ page, close }: { page: ProfitPage; close: () => void }) {
  const brand = useBrand()
  const [start] = useState(() => averageOrder(page))
  const [price, setPrice] = useState(start.price)
  const [cost, setCost] = useState(start.cost)
  const [spend, setSpend] = useState<number | null>(1_000_000)
  const [text, setText] = useState('')
  const orders = /^\d{1,7}$/.test(text.replace(/\./g, '')) ? Number(text.replace(/\./g, '')) : null
  const { left, need, roas, result } = breakEven(price, cost, spend, orders)
  const strong = (value: string, tone = '') => <b className={`mono ${tone}`}>{value}</b>
  return (
    <Dialog title={t('Break-even')} note={t('How many orders pay for the marketing? Nothing here is saved.')} close={close} size="wide">
      <div className="pf-calc">
        <div className="stack">
          <MoneyField label={t('Net sales per order')} value={price} onChange={setPrice} hint={start.price != null ? t('In this period a website order brought {amount}.', { amount: idr(start.price) }) : undefined} />
          <MoneyField label={t('Product cost and packing per order')} value={cost} onChange={setCost} hint={start.cost != null ? t('In this period it was {amount}.', { amount: idr(start.cost) }) : t('Not known from this period.')} />
          <MoneyField label={t('Ads and other campaign costs')} value={spend} onChange={setSpend} hint={start.spend != null ? t('All campaigns of this period cost {amount}.', { amount: idr(start.spend) }) : undefined} />
          <TextField label={t('Orders you expect')} value={text} onChange={setText} inputMode="numeric" mono placeholder={t('if you want')} wrong={text && orders === null ? t('Write a whole number.') : null} />
        </div>
        <div className="card pf-outcome" aria-live="polite">
          {left == null || spend == null ? (
            <p className="soft">{t('Fill in the first three amounts.')}</p>
          ) : left <= 0 ? (
            <p className="pf-lead">{t('This cannot break even. Every order costs more than it brings, before any ads.')}</p>
          ) : (
            <p className="pf-lead">{rich('{n} orders pay for {spend}.', { n: strong(num(need)), spend: strong(idr(spend)) })}</p>
          )}
          {left != null && left > 0 && (
            <ul className="pf-lines">
              <li>
                <div>
                  <span className="grow">{t('Left of each order before marketing')}</span>
                  <b className="mono">{idr(left)}</b>
                </div>
              </li>
              <li>
                <div>
                  <span className="grow">{t('That is this much of the net sales')}</span>
                  <b className="mono">{percent(price ? left / price : null)}</b>
                </div>
              </li>
              <li>
                <div>
                  <span className="grow">
                    {t('ROAS that is needed')}
                    <small>{t('Below this every order loses money.')}</small>
                  </span>
                  <b className="mono">{times(roas)}</b>
                </div>
              </li>
              <li>
                <div>
                  <span className="grow">{t('The most that an order may cost')}</span>
                  <b className="mono">{idr(left)}</b>
                </div>
              </li>
            </ul>
          )}
          {result != null && (
            <p className="pf-verdict">
              {result >= 0 ? rich('With {n} orders {brand} keeps {amount}.', { n: num(orders), brand: brand.name, amount: strong(idr(result), 't-mint') }) : rich('With {n} orders {brand} loses {amount}.', { n: num(orders), brand: brand.name, amount: strong(idr(-result), 't-red') })}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  )
}
