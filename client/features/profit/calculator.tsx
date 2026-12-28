import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { useBrand } from '../../app/session.tsx'
import { MoneyField, TextField } from '../../ui/controls.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import type { ProfitPage } from '../../../shared/profit.ts'
import { idr, num, percent, times } from '../../../shared/money.ts'
import { averageOrder, breakEven } from './sums.ts'
import { rich } from './words.tsx'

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
  const strong = (value: string, tone = '') => <b className={tone || undefined}>{value}</b>
  return (
    <Dialog title={t('Break-even')} note={t('How many orders pay for the marketing? Nothing here is saved.')} close={close} size="wide">
      <div className="pf-calc">
        <div className="stack">
          <MoneyField label={t('Net sales per order')} value={price} onChange={setPrice} hint={start.price != null ? t('In this period a website order brought {amount}.', { amount: idr(start.price) }) : undefined} />
          <MoneyField label={t('Product cost, packing and payment fee per order')} value={cost} onChange={setCost} hint={start.cost != null ? t('In this period it was {amount}.', { amount: idr(start.cost) }) : t('Not known from this period.')} />
          <MoneyField label={t('Ads and other campaign costs')} value={spend} onChange={setSpend} hint={start.spend != null ? t('All campaigns of this period cost {amount}.', { amount: idr(start.spend) }) : undefined} />
          <TextField label={t('Orders you expect')} value={text} onChange={setText} inputMode="numeric" mono placeholder={t('if you want')} wrong={text && orders === null ? t('Write a whole number.') : null} />
        </div>
        <div className="card pf-outcome" aria-live="polite">
          {left == null || spend == null ? (
            <p className="soft">{t('Fill in the first three amounts.')}</p>
          ) : left <= 0 ? (
            <p className="pf-lead">{t('This cannot break even. Every order costs more than it brings, before any ads.')}</p>
          ) : (
            <p className="pf-lead">{rich(need === 1 ? '{n} order pays for {spend}.' : '{n} orders pay for {spend}.', { n: strong(num(need)), spend: strong(idr(spend)) })}</p>
          )}
          {left != null && left > 0 && (
            <ul className="pf-lines">
              <li>
                <div>
                  <span className="grow">
                    {t('Left of each order before marketing')}
                    <small>{t('Winning an order may cost this much, not more.')}</small>
                  </span>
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
            </ul>
          )}
          {result != null && (
            <p className="pf-verdict">
              {result >= 0 ? rich(orders === 1 ? 'With {n} order {brand} keeps {amount}.' : 'With {n} orders {brand} keeps {amount}.', { n: num(orders), brand: brand.name, amount: strong(idr(result), 't-mint') }) : rich(orders === 1 ? 'With {n} order {brand} loses {amount}.' : 'With {n} orders {brand} loses {amount}.', { n: num(orders), brand: brand.name, amount: strong(idr(-result), 't-red') })}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  )
}
