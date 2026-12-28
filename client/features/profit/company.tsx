import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { Alert } from '../../ui/data.tsx'
import { Select } from '../../ui/controls.tsx'
import { Bridge, type BridgeStep } from '../../charts/bars.tsx'
import type { CompanyMonth } from '../../../shared/profit.ts'
import { idr, idrShort } from '../../../shared/money.ts'
import { fromExecutive, monthLabel, rich } from './words.tsx'

/**
 * Profit and Loss of the whole company, exactly as Executive has it. It is on its own at the end of the page, because it answers
 * another question than the numbers of a brand: what is left after salaries, operations and fees.
 */
export function Company({ months }: { months: CompanyMonth[] }) {
  // A month that is over is the better answer; the running one still misses most of its costs.
  const [month, setMonth] = useState(() => (months.find((m) => m.complete) ?? months[0])?.month ?? '')
  const m = months.find((one) => one.month === month) ?? months[0]
  if (!m) return null
  const minus = (value: number | null | undefined) => (value == null ? null : -value)
  const shared: BridgeStep[] = m.parts
    ? [
        { key: 'payroll', label: t('Salaries'), amount: minus(m.parts.payroll), kind: 'change' },
        { key: 'operations', label: t('Operations and tax'), amount: minus(m.parts.operations), kind: 'change' },
        { key: 'fees', label: t('Bank and payment fees'), amount: minus(m.parts.fees), kind: 'change' },
      ]
    : [{ key: 'shared', label: t('Shared costs'), amount: minus(m.shared), kind: 'change', note: t('salaries, operations, tax and bank fees') }]
  const net = m.net_profit
  return (
    <section className="card is-quiet pf-company">
      <header className="card-head">
        <div className="grow">
          <h2>{t('Company result')}</h2>
          <p>{t('All brands together, from Profit and Loss in Executive')}</p>
        </div>
        <Select small value={m.month} onChange={setMonth} aria-label={t('Month')} options={months.map((one) => ({ value: one.month, label: one.complete ? monthLabel(one.month) : t('{month}, not complete', { month: monthLabel(one.month) }) }))} />
      </header>
      <div className="pf-company-body">
        <div className="stack">
          <p className="pf-lead">
            {net == null
              ? t('The net profit of {month} is not known yet.', { month: monthLabel(m.month) })
              : rich(net >= 0 ? (m.complete ? 'The company made {amount} net profit in {month}.' : 'So far the company made {amount} net profit in {month}.') : m.complete ? 'The company lost {amount} in {month}.' : 'So far the company lost {amount} in {month}.', { amount: <b className={net < 0 ? 't-red' : undefined}>{idrShort(Math.abs(net))}</b>, month: monthLabel(m.month) })}
          </p>
          {!m.complete && <Alert tone="amber" title={t('This month is not complete.')}>{fromExecutive(m.why)}</Alert>}
          <p className="soft">{t('What a brand keeps is not net profit. From the contribution of all brands together the company still pays salaries, operations, tax and bank fees. These costs belong to no single brand, so they are not divided over the brands here.')}</p>
        </div>
        <Bridge
          label={t('From revenue to net profit')}
          format={idr}
          steps={[
            { key: 'revenue', label: t('Revenue'), amount: m.revenue, kind: 'start' },
            { key: 'cost', label: t('Product cost'), amount: minus(m.product_cost), kind: 'change' },
            { key: 'packing', label: t('Packing'), amount: minus(m.packing), kind: 'change' },
            { key: 'gross', label: t('Gross profit'), amount: m.gross_profit, kind: 'total' },
            { key: 'ads', label: t('Ad spend'), amount: minus(m.ads), kind: 'change' },
            { key: 'marketing', label: t('Other marketing'), amount: minus(m.other_marketing), kind: 'change' },
            ...shared,
            { key: 'net', label: t('Net profit'), amount: net, kind: 'total' },
          ]}
        />
      </div>
    </section>
  )
}
