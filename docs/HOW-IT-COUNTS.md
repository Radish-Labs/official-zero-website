# How sales, costs and profit are counted

Executive owns the orders, the refunds, the product costs and the books. This dashboard reads them, adds the campaign, and never changes a number. When something is not known it shows “–” and says why. Unknown is never shown as 0.

## Which campaign gets an order

**The last campaign link that somebody opened in the 30 days before the order gets the credit.**

1. Every placement has its own link: Instagram story, TikTok bio, a creator, an ad. It carries a stable campaign code such as `ZERO-0012` and a short code of its own such as `k7m2qd`.
2. The website keeps the last link of a visitor for 30 days, together with the first one. Coming back directly, through a bookmark or a search does not erase it. Opening another campaign link replaces it.
3. The codes travel with the checkout into Executive and stay with the order. **Only a paid order counts.** Orders that nobody paid are never sales.
4. The 30 days run from opening the link to sending the order, not to the payment.
5. Without a usable link code, the campaign code in the address counts. Without that, a manager can give the order to a campaign by hand, with a note. Such orders are marked.
6. Everything else is **Unassigned**. It stays visible and is never spread over the campaigns.

Not counted as a sale:

- **Handoffs**: somebody pressed a link to Shopee, TikTok Shop, Tokopedia or WhatsApp. What happened there is unknown.
- **Platform estimates**: what Meta, TikTok or Google claim for their own ads. They are shown separately and never added.

### Several brands in one order

A campaign gets credit only for products of **its own brand**. When a ZERO campaign brings an order with one ZERO and one ZFIT product, the ZERO product counts for the campaign, and the ZFIT product counts for ZFIT. The campaign page mentions it as “also sold for other brands”.

### Refunds

A refund lowers the campaign that got the order, on the day of the refund. In an order with several brands it is divided by what was paid for each. A refund without an order number lowers the brand, belongs to no campaign, and is shown under Unassigned.

### Affiliates

An order can come through a campaign link and an affiliate at the same time. Both views show it, marked. They are never added together.

### New and returning customers

Executive recognises customers by phone number when there is one. The older checkout asks only for name and address, so there “new” and “returning” are an estimate, and the page says how many orders that concerns.

## What a campaign earns

```
  what customers paid for the products, after discounts and vouchers, without shipping
− refunds
= net sales
− product cost
− packing
− other costs per order (such as the fee for online payment)
= earned before marketing
− ad spend given to the campaign in Executive
− other costs of the campaign (creators, shoots, samples)
= contribution
```

| Number | Meaning |
|---|---|
| ROAS | net sales ÷ ad spend |
| Break-even ROAS | the ROAS at which nothing is left and nothing is lost, for exactly these products and costs |
| Cost per order | ad spend and other campaign costs ÷ orders |
| CAC | ad spend and other campaign costs ÷ new customers |
| Margin | contribution ÷ net sales |

**Contribution is not company profit.** Salaries, rent, software and everything else that all brands share comes afterwards. The owner sees both on the Profit page, one below the other, and the last line is the net profit of Executive's Profit and Loss. Everybody else, also with the profit permission, only sees the numbers of the own brand, and so do connected apps.

Product cost and packing follow Executive's Profit and Loss, so the totals can be compared. Products without a cost in Executive are counted as sold and listed with their amount; the result says that it looks better than it is.

## Which spend counts

- A cost counts in the month in which Executive's Profit and Loss counts it.
- **A bill counts once, through its payments.** The bill, its payment and the transfer from the bank are never added up. Bills that nobody has paid yet are shown as “committed”.
- **Topping up an ad wallet is not ad spend** as such. It is shown as a deposit and is not in the result, unless your books treat that top-up as the ad cost itself. What the platform then took from the wallet is the spend.
- A void stays visible and counts as 0.
- One charge can be divided over several campaigns and brands in Executive. The parts add up to the charge. Whatever is left over stays under Unassigned until somebody gives it to a campaign or says that it belongs to none.
- When a wallet month was not imported completely, the page says so instead of showing a result that is too good.

## Payments through DOKU

- An order is paid when DOKU confirms it, never because a customer came back from the payment page.
- The money first reaches the holder of the DOKU account (EZkart). Sales count on the day of payment; the bank balance in Executive changes only when the transfer has arrived and was recorded.
- DOKU's fee is not known at the moment of payment. Until the transfer is recorded, such orders say “payment fee not known yet”. Afterwards the fee counts once: per order here, and once in Executive's Profit and Loss.
- Payments in test mode never count.

## Social media numbers

- **Reach is never added up**, neither over days nor over accounts or networks: the same person would count several times. The page shows the reach per post, per account and per day as the platform reports it.
- Impressions, views, interactions, shares, saves and clicks can be added up and are.
- Follower growth is the difference between two readings, and says from when to when.
- Each number says where it comes from, when it was last read and how many of the posts it covers. A platform that does not report a number shows “–”, not 0.
- **What a platform reported stays.** People, files and connected apps only fill gaps. A number that the platform read in the last week cannot be typed over, and a later reading of the platform takes the place of a typed number. The results of a live are the one exception: a person can correct them there, and the number of the platform stays beside it and comes back when the field is emptied.
- **Typed numbers carry a pencil** on every page, in the exports and in the answers for connected apps, with the name of the person, or of the app and the person it works for. They can be taken back under Analytics, Where the numbers come from, just like an imported file. An app never writes over what a person gave.
- Your own formulas divide sums by sums. The average of percentages would be wrong when posts have different sizes.
