import { useEffect, useState } from 'react'
import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { useAt, useBrand, useCan } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Alert, Empty, Ready, ago, nameOf } from '../../ui/data.tsx'
import { Button, Search, Segmented, Select, TextArea, cx } from '../../ui/controls.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Dialog, Sheet } from '../../ui/overlay.tsx'
import { periodLabel } from '../../ui/dates.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { BRANDS } from '../../../shared/brands.ts'
import type { OrderRow, Remark, Span } from '../../../shared/profit.ts'
import { idr, num } from '../../../shared/money.ts'
import type { Open } from './page.tsx'
import { Left, Unknown, dayWords } from './words.tsx'

type Answer = { items: OrderRow[]; total: number; sold: number; sees: boolean; known: Span | null; remarks: Remark[] }
type Choice = { id: string; code: string; name: string; status: string }

/** Waits until somebody stops typing. */
export function useCalm<T>(value: T, wait = 250): T {
  const [calm, setCalm] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setCalm(value), wait)
    return () => clearTimeout(timer)
  }, [value, wait])
  return calm
}

export function OrdersSheet({ span, kind, campaign, open, close }: { span: Span; kind: string; campaign: string | null; open: Open; close: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const [text, setText] = useState('')
  const [limit, setLimit] = useState(50)
  const [giving, setGiving] = useState<OrderRow | null>(null)
  const q = useCalm(text.trim())
  const query = new URLSearchParams({ from: span.from, to: span.to, limit: String(limit), ...(kind ? { kind } : {}), ...(campaign ? { campaign } : {}), ...(q ? { q } : {}) })
  const orders = useApi<Answer>(at(`/profit/orders?${query}`), { keep: true })
  const name = campaign && orders.data?.items[0]?.campaign?.name
  const title = kind === 'unknown' ? t('Products without a brand') : campaign ? t('Orders of this campaign') : t('Website orders')
  return (
    <Sheet
      title={title}
      note={name ? `${name} · ${periodLabel(span)}` : t('{period} · without names or addresses', { period: periodLabel(span) })}
      close={close}
      wide
      tall
      actions={campaign ? <Button small onClick={close}>{t('Back to the campaign')}</Button> : undefined}
    >
      <div className="stack">
        <div className="pf-tools">
          {!campaign && kind !== 'unknown' && (
            <Segmented
              label={t('Which orders')}
              value={kind}
              onChange={(next) => open(next ? `orders-${next}` : 'orders')}
              options={[
                { value: '', label: t('All') },
                { value: 'open', label: t('Without a campaign') },
                { value: 'cross', label: t('From other brands') },
              ]}
            />
          )}
          <Search value={text} onChange={(next) => (setText(next), setLimit(50))} placeholder={t('Order number or product')} small className="grow" />
        </div>
        {kind === 'unknown' && <Alert title={t('Executive does not know which brand these products belong to.')}>{t('Their sales are in no brand’s result. Give the product a brand in Executive, then they appear in the right place by themselves.')}</Alert>}
        {orders.data && <Unknown remarks={orders.data.remarks} />}
        <Ready of={orders}>
          {(found) =>
            !found.known ? null : found.items.length ? (
              <>
                <p className="soft">
                  {tn(found.total, 'One order', '{n} orders', { n: num(found.total) })}
                  {found.sold > 0 && ` · ${idr(found.sold)} ${kind === 'unknown' ? '' : t('for products of {brand}', { brand: brand.name })}`}
                </p>
                <ul className={cx('pf-orders', orders.loading && orders.data !== found && 'is-old')}>
                  {found.items.map((o) => (
                    <Order key={o.id} order={o} sees={found.sees} start={found.items.length === 1} give={() => setGiving(o)} />
                  ))}
                </ul>
                {found.total > found.items.length && (
                  <Button wide busy={orders.loading} onClick={() => setLimit(limit + 100)}>
                    {t('Show more')}
                  </Button>
                )}
              </>
            ) : (
              <Empty
                small
                icon={q ? 'search' : 'receipt'}
                title={q ? t('No order fits “{text}”.', { text: q }) : kind === 'open' ? t('Every website order has a campaign or a decision.') : kind === 'cross' ? t('No other brand’s campaign sold products of {brand}.', { brand: brand.name }) : t('No website order in this period.')}
              />
            )
          }
        </Ready>
      </div>
      {giving && <GiveOrder order={giving} close={() => setGiving(null)} />}
    </Sheet>
  )
}

/** Takes a decision back, so that the order goes where its link says, or to nobody. */
async function takeBack(at: (path: string) => string, order: string) {
  await send('POST', at('/profit/credit/undo'), { order })
  refresh(at('/profit'))
  refresh(at('/campaigns'))
}

function Order({ order: o, sees, start, give }: { order: OrderRow; sees: boolean; start: boolean; give: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const can = useCan()
  const [shown, setShown] = useState(start)
  const [undo, undoing] = useAction(async () => {
    await takeBack(at, o.id)
    toast(t('The decision was taken back.'))
  }, toastError)
  const back = o.refunds.reduce((sum, r) => sum + r.amount, 0)
  const own = o.campaign?.brand === brand.id
  const free = o.credit === 'none' || o.credit === 'person'
  const mine = !o.campaign || own
  return (
    <li className={shown ? 'is-open' : undefined}>
      <button type="button" className="pf-order" aria-expanded={shown} onClick={() => setShown(!shown)}>
        <span className="grow">
          <strong className="clip">{o.lines.map((l) => `${num(l.quantity)} × ${l.name}`).join(', ')}</strong>
          <small className="clip">
            {dayWords(o.day)} · {o.campaign ? (own ? o.campaign.name : t('campaign of {brand}', { brand: BRANDS[o.campaign.brand].name })) : o.decision ? t('belongs to no campaign') : <span className="t-amber">{t('no campaign')}</span>} · <span className="mono">{o.id}</span>
          </small>
        </span>
        <span className="pf-sum">
          <b className="mono">{idr(o.sold)}</b>
          {back > 0 && <small className="t-red mono">-{idr(back)}</small>}
        </span>
        <Icon name="down" />
      </button>
      {shown && (
        <div className="pf-detail">
          <table>
            <tbody>
              {o.lines.map((l, i) => (
                <tr key={i}>
                  <th scope="row">
                    {num(l.quantity)} × {l.name}
                    {sees && l.cost === null && <small className="t-amber">{t('no product cost in Executive')}</small>}
                    {l.brand === '' && <small className="t-amber">{t('brand not known in Executive')}</small>}
                  </th>
                  <td>{idr(l.net)}</td>
                </tr>
              ))}
              {o.others.map((x) => (
                <tr key={x.brand} className="faint">
                  <th scope="row">{t('Products of {brand}, in the result of {brand}', { brand: BRANDS[x.brand].name })}</th>
                  <td>{idr(x.net)}</td>
                </tr>
              ))}
              {sees && o.lines.some((l) => l.brand === brand.id) && (
                <>
                  <tr>
                    <th scope="row">{t('Product cost')}</th>
                    <td>{o.product_cost == null ? idr(null) : idr(-o.product_cost)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('Packing')}</th>
                    <td>{o.packing == null ? idr(null) : idr(-o.packing)}</td>
                  </tr>
                  {o.variable_costs !== 0 && (
                    <tr>
                      <th scope="row">
                        {t('Other costs per order')}
                        {o.variable_costs == null && <small className="faint">{t('payment fee not known yet')}</small>}
                      </th>
                      <td>{o.variable_costs == null ? idr(null) : idr(-o.variable_costs)}</td>
                    </tr>
                  )}
                  <tr className="is-total">
                    <th scope="row">{t('Left before marketing')}</th>
                    <td><Left value={o.earned} /></td>
                  </tr>
                </>
              )}
              {o.refunds.map((r, i) => (
                <tr key={`r${i}`}>
                  <th scope="row">{t('Refunded on {day}', { day: dayWords(r.day) })}</th>
                  <td className="t-red">{idr(-r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="pf-facts">
            <li>
              <Icon name="link" />
              <span>{whyOf(o, own)}</span>
            </li>
            {o.decision && (
              <li>
                <Icon name="person" />
                <span>
                  {o.decision.campaign ? t('{person} gave it to this campaign, {when}: “{note}”', { person: nameOf(o.decision.by), when: ago(o.decision.at), note: o.decision.note }) : t('{person} said that it belongs to no campaign, {when}: “{note}”', { person: nameOf(o.decision.by), when: ago(o.decision.at), note: o.decision.note })}
                  {!free && ` ${t('The link counts more than this.')}`}
                </span>
              </li>
            )}
            <li>
              <Icon name="team" />
              <span>{o.customer === 'new' ? (o.matchedBy === 'phone' ? t('A new customer') : t('Probably a new customer')) : o.customer === 'repeat' ? (o.matchedBy === 'phone' ? t('Ordered here before') : t('Probably ordered here before')) : t('Not known whether this customer is new')}</span>
            </li>
            {o.affiliate && (
              <li>
                <Icon name="wallet" />
                <span>{t('An affiliate also claims this order.')}</span>
              </li>
            )}
            <li>
              <Icon name="globe" />
              <span>{o.website}</span>
            </li>
          </ul>
          {can('create') && free && mine && (
            <div className="row wrap">
              <Button small icon="campaigns" onClick={give}>
                {o.decision ? t('Change') : t('Give to a campaign')}
              </Button>
              {o.decision && (
                <Button small kind="plain" icon="undo" busy={undoing} onClick={() => void undo()}>
                  {t('Take back')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function whyOf(o: OrderRow, own: boolean): string {
  if (o.credit === 'link') return o.link ? t('Came through the link “{name}”.', { name: o.link.label }) : own ? t('Came through a link of this campaign.') : t('Came through a link of another brand.')
  if (o.credit === 'campaign') return t('Came with the name of the campaign in the address.')
  if (o.reason === 'late') return t('The last campaign link was opened more than 30 days before the order, so it does not count.')
  if (o.reason === 'unknown') return t('Came with a link that this dashboard does not know.')
  return t('Came without a campaign link.')
}

/** Why an order belongs to a campaign when no link says so. One tap is enough, and everybody can write their own. */
const REASONS = ['Ordered in the chat after a post', 'Bought during or after a live', 'Used the code of the campaign', 'The customer told us']

function GiveOrder({ order, close }: { order: OrderRow; close: () => void }) {
  const at = useAt()
  const choices = useApi<Choice[]>(at('/profit/campaigns'))
  const [campaign, setCampaign] = useState(order.decision && !order.decision.campaign ? '-' : (order.campaign?.id ?? ''))
  const [note, setNote] = useState(order.decision?.note ?? '')
  const [tried, setTried] = useState(false)
  const groups: Record<string, string> = { active: t('Running'), paused: t('Paused'), ended: t('Ended') }
  const wrong = { campaign: campaign ? null : t('Choose a campaign.'), note: note.trim().length >= 3 ? null : t('Say why, in a few words. It helps whoever looks at this later.') }
  const [save, saving] = useAction(async () => {
    setTried(true)
    if (wrong.campaign || wrong.note) return
    const before = order.decision
    await send('POST', at('/profit/credit'), { order: order.id, campaignId: campaign === '-' ? null : campaign, note })
    refresh(at('/profit'))
    refresh(at('/campaigns'))
    close()
    toast(campaign === '-' ? t('Saved. This order belongs to no campaign.') : t('The order now belongs to “{name}”.', { name: choices.data?.find((c) => c.id === campaign)?.name ?? '' }), before ? {} : { action: { label: t('Undo'), run: () => void takeBack(at, order.id).catch(toastError) } })
  }, toastError)
  return (
    <Dialog
      title={t('Which campaign brought this order?')}
      note={<span className="mono">{order.id} · {idr(order.sold)}</span>}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={saving} onClick={() => void save()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <Select
        label={t('Campaign')}
        value={campaign}
        onChange={setCampaign}
        empty={t('Choose a campaign')}
        wrong={tried ? wrong.campaign : null}
        options={[...(choices.data ?? []).map((c) => ({ value: c.id, label: c.name, group: groups[c.status] })), { value: '-', label: t('It belongs to no campaign') }]}
      />
      <div className="stack tight">
        <TextArea label={t('Why?')} value={note} onChange={setNote} rows={2} maxLength={300} wrong={tried ? wrong.note : null} placeholder={t('For example: asked in the chat about the live on Friday')} />
        <div className="chips">
          {REASONS.map((reason) => (
            <button key={reason} type="button" className="chip" aria-pressed={note === t(reason)} onClick={() => setNote(t(reason))}>
              {t(reason)}
            </button>
          ))}
        </div>
      </div>
      <p className="faint pf-small">{t('Your name and this reason are kept with the order. You can take it back at any time.')}</p>
    </Dialog>
  )
}
