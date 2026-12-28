# Which campaign gets a sale

**The rule: the last campaign link that somebody opened in the 30 days before the order gets the credit. Only paid orders count.
Everything that cannot be matched stays visible as Unassigned. The pages call it “without a campaign”.**

This page explains the rule, shows it on examples and says what it cannot do. The exact fields are in [CONTRACTS.md](CONTRACTS.md),
section 3. What is subtracted from a sale until something is left is in [HOW-IT-COUNTS.md](HOW-IT-COUNTS.md).

## Why this rule

- **It can be explained in one sentence**, and anybody can check a single order by hand.
- **A sale is counted once.** Rules that divide one order over several campaigns look more exact than they are. They need to know every
  contact of a person, and nobody knows those: half of them happen inside an app or on another phone.
- **The last link is the one that is known best.** It is stored by our own website, moments or days before the order.
- **30 days** is long enough for people who think about it until payday, and short enough that an old story does not live from the
  regular customers it once brought.
- **It does not depend on what a platform claims.** Meta, TikTok and Google each claim the same order for themselves.

The first link of a visitor is stored as well. It is kept as information, it never decides anything.

## How it travels

1. **Every placement has its own link.** The Instagram story, the TikTok bio, a creator, an ad, a flyer. A link carries two names:

   | | Example | |
   |---|---|---|
   | Campaign code | `ZERO-0012` in `utm_campaign` | One per campaign. Never changes, never used again |
   | Link code | `k7m2qd` in `mk` | One per placement. Orders are matched with this one |

   `https://zerofoods.id/p/kopi-tanpa-gula/?utm_source=instagram&utm_medium=bio&utm_campaign=ZERO-0012&utm_content=zerofoods&mk=k7m2qd`

   The other fields are filled in by fixed rules, so that tools such as Google Analytics can read them: source is the platform, medium the
   kind of placement, campaign the code, content the creative or the name of the account. Changing them does not change who gets the credit.
   `zerofoods.id/go/k7m2qd` is the same link in short, for print, stories and speech.
2. **The website remembers the last link** in the visitor's browser, with the time. Nothing personal is in it.
3. **The checkout sends it along** to Executive, which keeps it with the order.
4. **Executive says when the order is paid.** From then on it counts here, for the campaign and for the link.

## Which proof counts first

1. The link code, when it belongs to a link of ours.
2. The campaign code in the address, or a campaign name somebody typed into `utm_campaign` by hand, when only one campaign ever used it.
3. A person's decision in Profit, with a note. It is marked as such and only possible where 1 and 2 found nothing.
4. Otherwise the order is **Unassigned**.

The 30 days run from opening the link to sending the order. How long the payment takes afterwards does not matter.

## Examples

All of them use the campaigns *Ramadan* (`ZERO-0012`), *Paket Kantor* (`ZERO-0013`), both of ZERO, and *Kenalan ACV* (`ZFIT-0003`) of ZFIT.

**Direct revisit.** Rina opens the Ramadan link in an Instagram story on Monday. On Thursday she types zerofoods.id herself and orders.
→ Ramadan, story link. Coming back directly, through a bookmark or a search changes nothing.

**Second campaign.** Rina opens the Ramadan link on Monday and an ad of Paket Kantor on Wednesday. She orders on Thursday.
→ Paket Kantor, ad link. Ramadan gets nothing: it is one order, so it counts once.

**Too long ago.** She opens the Ramadan link on 1 March and orders on 2 April. → Unassigned. The website has forgotten the link by then, and
the rule checks the 30 days once more.

**Paid later.** She opens the link on 1 March, orders on 29 March and pays on 1 April. → Ramadan. The sale counts on the day of the payment.

**Never paid.** She orders and does not pay. → It is a checkout, not a paid order. It never becomes a sale.

**Refund.** A Ramadan order of Rp300.000 from 10 March is refunded in part on 5 April, Rp100.000.
→ Ramadan keeps the order and loses Rp100.000 on 5 April. March does not change afterwards. A refund that arrives without an order number
lowers the brand, and is Unassigned.

**Order with several brands.** The Ramadan link brings an order with a syrup of ZERO (Rp90.000) and an ACV of ZFIT (Rp180.000).
→ Ramadan gets Rp90.000. The Rp180.000 count for ZFIT and not for a ZFIT campaign, because none of them brought the customer.
Ramadan shows them beside its own sales as "also sold for other brands". When Rp30.000 of this order are refunded, ZERO carries Rp10.000
and ZFIT Rp20.000, in the ratio of what was paid. The parts always add up to the whole amount. A product whose brand Executive does not
know counts for no campaign, and Ramadan does not show it as sold for another brand.

**Order without a link.** Somebody hears about it from a friend, types the address and orders. → Unassigned. It counts for ZERO, it is
listed in Profit, and it is never spread over the campaigns.

**A person knows better.** Somebody orders on a laptop and writes: "I saw your story". → Unassigned, until a person gives the order to
Ramadan in Profit, with a note. The order is marked as decided by a person.

**Affiliate and campaign.** The order came through the Ramadan link, and an affiliate's code was used as well.
→ Ramadan and the affiliate both show it, with a mark. The two views are never added together, and the commission stays a cost.

**Marketplace.** A Ramadan link leads to Shopee. 40 people press it. → 40 clicks "handed over to Shopee". Shopee does not tell us who
bought, so no sale is claimed, however likely it is. Sales on Shopee are counted for the brand by Executive, not for the campaign.

**WhatsApp.** The same: how many people opened the chat is known, what was agreed there is not. When somebody writes that order into
Executive, it counts for the brand and not for the campaign.

**What the platforms say.** Instagram reports 900 clicks, the ad account claims 14 purchases. → Both stand under "What the platforms say", as
estimates. They are never added to the paid orders and never replace them. What an ad account claims comes in as a file or is typed in, see
[HOW-IT-COUNTS.md](HOW-IT-COUNTS.md#results-of-ads). Write the code of the campaign into the name of the ad campaign there, for example
`ZERO-0012 | Ramadan`, and its rows find Ramadan by themselves.

## What stands where

| On the campaign page | Where it comes from | Is it a sale? |
|---|---|---|
| Visits, added to cart, checkouts | Counted on our website. For a campaign only those who came through one of its links | No |
| Paid orders, net sales | Executive, matched by the rule above | **Yes** |
| Handed over to Shopee, Tokopedia, TikTok Shop, WhatsApp | Clicks, counted by the short address | No, unknown |
| What the platforms say | For its posts: Buffer, YouTube, Facebook, or a file. For its ads: a file of the ads manager, or typed in | No, an estimate |
| Ad spend, campaign costs | Charges that were given to the campaign in Executive. “–” until there is the first one | Costs |

Something that is not known is "–" with a reason, never 0.

## Limits

- **Two devices are two visitors.** Story on the phone, order on the laptop: Unassigned.
- **A cleared browser forgets.** So does private browsing. Safari may delete what a website stored after a week without a visit.
- **The browser inside an app is a browser of its own.** Who opens a link in Instagram and orders later in Chrome is a new visitor.
- **Links without our fields are invisible**: a screenshot, a mention without a link, a recommendation. Give creators and flyers a link of their
  own or the short address.
- **Marketplaces and WhatsApp do not report buyers.** For them we know the clicks only.
- **Visits are a little too low.** Some browsers block counting. Orders do not have this problem: their code travels with the checkout.
- **Visits can be made up.** Anybody can send one. So one internet address counts for 2,000 steps a day at most, and Analytics says how many were left out.
  Paid orders cannot be made up: they come from Executive.
- **The older checkout knows customers only by name and address.** The rule does not need to know who a customer is, but "new customers" and
  the cost per new customer are estimates there.

So the paid orders of a campaign are the ones that can be proven. The real effect is usually larger. Compare campaigns with each other
rather than with the total sales, and watch how large Unassigned is.

## Where it is in the code

| | |
|---|---|
| Building links and checking where they lead | `shared/links.ts`, `server/modules/campaigns/links.ts` |
| Remembering the link, sending it with the checkout | the two websites: `zero-attribution.js` and `marketing-attribution.js` |
| The rule itself, dividing amounts between brands | `server/modules/profit/attribution.ts` |
| Tests | `tests/unit/campaigns.test.ts`, `tests/unit/profit.test.ts` |

To change the 30 days, change `CREDIT_DAYS` in `attribution.ts`, `KEEP_MS` in both website scripts, the text in
`client/features/campaigns/about.tsx` and this page. A shorter time also changes earlier periods, because the rule is applied to the
stored orders again. A longer one only helps from then on: the websites have already forgotten the older links.
