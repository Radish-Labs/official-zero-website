# How sales, costs and profit are counted

Executive owns the orders, the refunds, the product costs and the books. This dashboard reads them, adds the campaign, and never changes a number. When something is not known it shows “–” and says why. Unknown is never shown as 0.

A number is the same on every page, in the files and for connected apps: the overview, all brands, Analytics, Profit and the campaigns ask the same question about the same days.

Every number has one sentence that says what it is (Analytics, More, *What the numbers mean*). Who adds the records up as the sentence says gets the number that is shown. `tests/unit/definitions.test.ts` does exactly that with every amount and every rate of the demo: for brands, campaigns, accounts and all brands together.

## Which days count

- Sales and costs begin with the first sale that Executive gave. A period before that shows “–”, not 0.
- A day counts when its orders, refunds, sales **and** costs were all read. When one of them could not be read, the days after it are left out of every sum. Otherwise the costs of this week would stand against orders that never arrived.
- **A change only compares days that both periods know**, and never today, because today is not over. When too little is known of the days before, there is no change.
- A month that is still running is compared with the same days of the month before.

## Which campaign gets an order

**The last campaign link that somebody opened in the 30 days before the order gets the credit.**

1. Every placement has its own link: Instagram story, TikTok bio, a creator, an ad. It carries a stable campaign code such as `ZERO-0012` and a short code of its own such as `k7m2qd`.
2. The website keeps the last link of a visitor for 30 days, together with the first one. Coming back directly, through a bookmark or a search does not erase it. Opening another campaign link replaces it.
3. The codes travel with the checkout into Executive and stay with the order. **Only a paid order counts.** Orders that nobody paid are never sales. The website itself only knows that an order was made, not whether it was paid, so what it counts is called a checkout everywhere, also in the list of pages.
4. The 30 days run from opening the link to sending the order, not to the payment.
5. Without a usable link code, the campaign code in the address counts. Without that, anybody who may write for the brand can give the order to a campaign by hand, with a note, and so can Claude when it was allowed to create campaigns. Such orders are marked, and the history says who did it.
6. Everything else is **Unassigned**, which the pages call “without a campaign”. It stays visible and is never spread over the campaigns.

The links of a campaign can add up to fewer orders than the campaign itself. Some orders came with the campaign code alone or were given to it by hand; the campaign page says how many.

Archiving a campaign only takes it out of the lists to choose from. Its orders and costs stay in every sum.

Not counted as a sale:

- **Handoffs**: somebody pressed a link to Shopee, TikTok Shop, Tokopedia or WhatsApp. What happened there is unknown.
- **Platform estimates**: what Meta, TikTok, Google or Shopee claim for their own ads, and what a platform claims for a live. They are shown separately and never added. [How they come in](#results-of-ads).

### Several brands in one order

A campaign gets credit only for products of **its own brand**. When a ZERO campaign brings an order with one ZERO and one ZFIT product, the ZERO product counts for the campaign, and the ZFIT product counts for ZFIT. The campaign page mentions it as “also sold for other brands”. A product whose brand Executive does not know is not one of them: it counts for no brand and no campaign until somebody gives it a brand there.

On the page of all brands such an order counts for both brands, and once in the total. That is why nobody should add up the orders of the brands by hand, and connected apps are told so. Sales and costs that belong to no brand have a column of their own there, so every row adds up.

### Refunds

A refund lowers the campaign that got the order, on the day of the refund. In an order with several brands it is divided by what was paid for each. A refund without an order number lowers the brand, belongs to no campaign, and is shown under Unassigned.

### Affiliates

An order can come through a campaign link and an affiliate at the same time. Both views show it, marked. They are never added together.

### New and returning customers

Executive recognises customers by phone number when there is one. The older checkout asks only for name and address, so there “new” and “returning” are an estimate, and the page says how many orders that concerns.

## What a campaign earns

```
  what customers paid for the products, after discounts, vouchers and the fees of a marketplace, without shipping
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
| Cost per order | ad spend and other campaign costs ÷ paid orders. For a brand: all of its costs ÷ its orders on every channel |
| Cost per new customer | what campaigns cost ÷ the new customers they brought. Costs and orders without a campaign are not in it, because marketplaces do not say who is new |
| Value per order | net sales of our own website ÷ its paid orders. Marketplaces are not in it |
| Margin | contribution ÷ net sales |

**Contribution is not company profit.** Salaries, rent, software and everything else that all brands share comes afterwards. The owner sees both on the Profit page, one below the other, and the last line is the net profit of Executive's Profit and Loss. Everybody else, also with the profit permission, only sees the numbers of the own brand, and so do connected apps.

**What a campaign costs is unknown until somebody assigns a cost to it in Executive.** Until then its ad spend, campaign costs, ROAS, cost per order and cost per new customer are “–” on every page, for every single day, empty in a file and unknown for connected apps, never 0. What it sold and what is left after the known costs are shown. A campaign with a cost in another period did cost 0 in this one, and that is known. A bill that nobody has paid yet is not a cost, and neither is a charge that still waits for approval in Executive or that Executive does not count. One kind of costs is enough for the cost per order, the cost per new customer and your own formulas with both kinds. The other kind stays “–” and says that nobody assigned it.

Product cost and packing follow Executive's Profit and Loss, so the totals can be compared. Products without a cost in Executive are counted as sold and listed with their amount; the result says that it looks better than it is.

### Does a campaign lose money?

The overview, the reminders, the Profit page and connected apps give the same answer, in the same words.

- It takes 5 paid orders, or Rp250.000 of costs without an order. Before that it is too early to say.
- While no cost was ever assigned to a campaign there is no verdict, also when it is over: “Sells Rp1 jt. No cost has been assigned to it yet.” It is not listed under what worked.
- A loss is a loss, also when a cost is still missing. A gain is not promised while the product cost of more than a fifth of the sales is missing.
- Nothing is judged while days are missing. A campaign whose money mostly went into marketplace ads is not called a loss, because the orders they bring cannot be traced.
- A campaign that is over is looked back on: nobody is told to stop it.
- People without the profit permission read whether its ads cost more than they sell, and whether it reaches the ROAS that the team set as its goal. When neither says anything, there is no verdict.

## Which spend counts

- A cost counts in the month in which Executive's Profit and Loss counts it.
- **A bill counts once, through its payments.** The bill, its payment and the transfer from the bank are never added up. Bills that nobody has paid yet are shown as “committed”, also on the page of their campaign, and are not in its result.
- **Topping up an ad wallet is not ad spend** as such. It is shown as a deposit and is not in the result, unless your books treat that top-up as the ad cost itself. What the platform then took from the wallet is the spend.
- The tax on ads counts as ad spend, because it is paid for them.
- A void stays visible and counts as 0.
- One charge can be divided over several campaigns and brands in Executive. The parts add up to the charge. Whatever is left over stays under Unassigned until somebody gives it to a campaign or says that it belongs to none. The page of a campaign names this amount too, for the period that it shows, so it is the one of the page Profit.
- When a wallet month was not imported completely, the page says so instead of showing a result that is too good.

## Payments through DOKU

- An order is paid when DOKU confirms it, never because a customer came back from the payment page.
- The money first reaches the holder of the DOKU account (EZkart). Sales count on the day of payment; the bank balance in Executive changes only when the transfer has arrived and was recorded.
- DOKU's fee is not known at the moment of payment. Until the transfer is recorded, such orders say “payment fee not known yet”. Afterwards the fee counts once: per order here, and once in Executive's Profit and Loss.
- Payments in test mode never count.

## Social media numbers

- **Reach is never added up**, neither over days nor over accounts or networks: the same person would count several times. The page shows the reach per post, per account and per day as the platform reports it. Networks also give the people of 7 and of 28 days as one number; for a longer period the highest of them is shown, because at least so many were reached.
- Impressions, views, interactions, shares, saves and clicks can be added up and are.
- **All interactions** are likes, comments, shares and saves together where a platform has no number for all of them. Likes alone are not enough. The kinds that the platform itself reports decide on which days this is known. A kind that somebody typed or that came with a file is added on its own days, and never makes another day unknown. For a post it is a running total: its first reading counts in the period in which the post went live, and later ones by how much it grew.
- Follower growth is who came minus who left where a platform gives both, and else the difference between two readings. It says from when to when.
- Each number says where it comes from, when it was last read and how many of the posts it covers. A platform that does not report a number shows “–”, not 0.
- When a file or a typed number only gives some days of an account, those days count as given. All others stay as they were, from what the platform reported or from the posts of the account. No day counts twice.
- **A rate is known as soon as both of its parts are known**, also on a network that does not report the rate itself. It only uses the days and accounts that have both parts, and its explanation lists them. So a click on Instagram is never divided by an impression on YouTube.
- **Click rate** is link clicks ÷ impressions. YouTube Studio gives something else: how often people opened a video after they saw its picture. That counts in the click rate, and never as a click on a link.
- **By account**, visits, carts, checkouts, orders and sales are those that came through the links of that account. They do not add up to the whole brand, and costs belong to campaigns, so an account has none. Each of them is on the day on which it happened, so the days add up to the total of the account.
- **Numbers of lives** (viewers, most viewers at once, time on air, claimed orders and sales) come from the lives of the period, each on the day on which it was. For viewers the highest live counts, the others are added up. The answer says how many of the lives have the number. In an own formula each day only counts the lives that know every such number in it, and the views of their accounts, so a day has the same value in every period.
- The orders through the link of a live count for the day of the live and the six days after it, or until the next live that uses the same link. When a post or a bio uses the link too, the page says that it is an upper limit.
- **What a platform reported stays.** People, files and connected apps only fill gaps. A number that the platform read in the last week cannot be typed over, and a later reading of the platform takes the place of a typed number. The same goes for what follows from its numbers: all interactions of a day with likes and another kind, and the growth of a day for which it gave who came and who left, or the followers before and after. The results of a live are the one exception: a person can correct them there, and the number of the platform stays beside it and comes back when the field is emptied.
- **Typed numbers carry a pencil** on every page, in the exports and in the answers for connected apps, with the name of the person, or of the app and the person it works for. They can be taken back under Analytics, Where the numbers come from, just like an imported file. An app never writes over what a person gave.
- Your own formulas divide sums by sums. The average of percentages would be wrong when posts have different sizes.
- **A time counts in minutes in your own formulas**: claimed sales ÷ time on air × 60 is what the lives sell in an hour, and a formula that is shown as a time has to give minutes.

## Results of ads

What an ad account says about its ads comes in as a file of Meta Ads Manager, TikTok Ads Manager, Google Ads or Shopee Ads, in English or Indonesian, or is typed in for one day. The way in is Analytics, **Add numbers**, or **Add results of ads** on the page of a campaign. Nothing is saved before a person has looked at it.

- **One row is one day of one of our campaigns.** The campaign is found by its code (`ZERO-0012`) anywhere in the name of the campaign, the ad set or the ad, then by exactly its name. Otherwise a person chooses it. Rows that nobody gave to a campaign are left out, and the page says how many.
- Several ad sets and ads of one day are added up. A row for a whole month cannot be used, because nobody knows on which day it happened. Then the page says how to export by day.
- **One file has to hold all ads of these days on this network.** A second one is not added to it, it takes its place: for the same campaign, network and day the newest file or typed number counts. Before anything is saved, the page names the file or the typed numbers that would go. Whoever types the results of a day types all ads there on this day, added up.
- The sum that an ads manager writes among its rows is left out, also in a file about one single day, and the page says how many rows these were. It is called a total, has no name or no day where the others have one, or has exactly the impressions and clicks of the rows below it. A row whose age, gender or place is only unknown is no sum, so it counts.
- **Taken over:** impressions, clicks (on the link, when the file has them), claimed orders and claimed sales in rupiah. **Not taken over:** reach, because it cannot be added up, sales in another currency, and the amount spent. What ads cost comes from Executive.
- They stay with their campaign, under “What the platforms say”, and are kept apart for each ad network, so a new file of Meta never replaces what TikTok said. They are never in the paid orders, in the sales, or in the impressions and clicks of an account. The click rate that connected apps read only uses the days of a network that have both clicks and impressions.
- The page of a campaign begins with its first day. When there are older results of its ads, it begins with those, so nobody saves something that the page does not show.
- The same file twice changes nothing, and a number that the platform reported is never typed over. Every file and every typed set can be taken back under Analytics, *Where the numbers come from*, in any order: what the others say stays.
