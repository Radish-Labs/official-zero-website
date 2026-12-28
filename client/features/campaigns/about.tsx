import type { ReactNode } from 'react'
import { t } from '../../app/i18n.ts'
import { Sheet } from '../../ui/overlay.tsx'

const Case = ({ title, children }: { title: string; children: ReactNode }) => (
  <li>
    <strong>{title}</strong>
    <p>{children}</p>
  </li>
)

/** The rule in plain words. The long version is docs/ATTRIBUTION.md. */
export function About({ close }: { close: () => void }) {
  return (
    <Sheet title={t('About these numbers')} close={close}>
      <div className="stack loose cp-about">
        <section className="card">
          <p className="cp-rule">{t('A paid website order belongs to the last campaign link that the customer opened in the 30 days before ordering.')}</p>
        </section>
        <section className="stack tight">
          <h3 className="cp-label">{t('What that means')}</h3>
          <ul className="cp-cases">
            <Case title={t('They come back later')}>{t('Somebody opens a link today and orders next week by typing the address or through Google. The link still gets the order.')}</Case>
            <Case title={t('They open two campaigns')}>{t('The second link gets the order. An order never counts twice.')}</Case>
            <Case title={t('They never opened a link')}>{t('The order counts for the brand, but for no campaign. In Profit, somebody can still say where it belongs.')}</Case>
            <Case title={t('They order two brands at once')}>{t('Each brand counts only its own products from that order.')}</Case>
            <Case title={t('They get their money back')}>{t('The refund is taken off the same campaign, on the day it is booked in Executive.')}</Case>
          </ul>
        </section>
        <section className="stack tight">
          <h3 className="cp-label">{t('Three kinds of numbers')}</h3>
          <ul className="cp-cases">
            <Case title={t('Confirmed')}>{t('Paid orders, net sales and ad spend come from Executive. Only these are used for ROAS and contribution.')}</Case>
            <Case title={t('Counted on our website')}>{t('Visits, carts and checkouts are counted by our own website, without names or personal data. A checkout is not paid yet.')}</Case>
            <Case title={t('Said by the platforms')}>{t('Instagram, TikTok and others count in their own way and often claim more. We show it apart and never add it to sales.')}</Case>
          </ul>
        </section>
        <section className="stack tight">
          <h3 className="cp-label">{t('What nobody can know')}</h3>
          <ul className="cp-cases">
            <Case title={t('Shopee, Tokopedia, TikTok Shop and WhatsApp')}>{t('We count how many people went there. These places do not tell us who bought, so we never call it a sale.')}</Case>
            <Case title={t('Two devices')}>{t('Somebody opens the link on a phone and orders on a laptop. These two cannot be connected, so the order has no campaign.')}</Case>
          </ul>
        </section>
      </div>
    </Sheet>
  )
}
