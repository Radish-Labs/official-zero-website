# What works, and what waits for an account

State of 29 December 2026. Everything here was tested with invented data on one computer without the internet. No real account, order, customer or key was used, and nothing was posted, streamed or deployed.

## Works, tested from end to end

| What | How it was tested |
|---|---|
| Calendar → review → sent back → changed by Claude → approved → delivered | In a browser, on a computer and a phone. A stand-in takes the place of Buffer |
| Campaign link → checkout → payment → ad cost in Executive → profit | With the real code of this dashboard, Executive and both websites together, on empty databases. A stand-in takes the place of DOKU |
| Landing pages and articles: made by a person or by Claude, reviewed, published, taken back, older version again | With the real code of both websites, also while this dashboard is down or switched off |
| Live streams: plan, readiness, start, state, end, results | Stand-ins take the place of YouTube and Facebook |
| A sale counts once: double clicks, repeated payment messages, lost answers, refunds, orders with two brands | Every figure on the profit page was compared with Executive's own Profit and Loss |
| Every number is what its explanation says | Every amount and every rate of the demo is worked out a second time from the records, for brands, campaigns, accounts and all brands together |
| Results of ads: a file of Meta, TikTok, Google or Shopee Ads, or typed in | In a browser, on a computer and a phone, with invented files in the shape of these exports, in English and Indonesian. **A real export was not tried yet**: look at the preview of the first one with care |
| Teams stay apart | People and connected apps, on every address. A brand that somebody does not have answers like one that does not exist |
| Nothing is made twice | An answer that gets lost, a second press, two tabs, a reload in between: posts, pages, campaigns, orders and ad costs stay single. A post also when somebody corrects a word before pressing again |
| Nothing that somebody wrote on a page is lost | Texts that are too long, no connection, a save that arrives late, being signed out, the browser's Back, two devices, two people at once, a page that was approved, sent back or deleted meanwhile: in a browser, on a computer and a phone |
| Updates and backups | The built program in folders laid out as on Hostinger: a copy of the database before each change of it, an older copy put back, a damaged one refused |

The commands for these tests are in the [README](../README.md#checks).

## Built, but never connected to the real service

| Service | What is ready | What it needs from you | A good first try |
|---|---|---|---|
| **Hostinger** | Build, start, clock, backups, going back | A plan with Node.js apps, and the steps in [SETUP](SETUP.md#1-a-test-copy-on-hostinger) | A test address with its own data folder |
| **Executive and the websites** | Three branches, off until their settings are filled in | Putting the branches online, two tokens, one line per website | The test copies, with one order paid by you |
| **Buffer** | Channels, scheduling, confirmation, retries, numbers | A paid Buffer plan and a key | One test channel, one post for each network |
| **YouTube** | Streams, chat link, viewers, numbers | A Google app, later verified by Google | One private stream that somebody watches |
| **Facebook** | The same for Pages | A Meta app with five permissions that Meta must review | One stream on a test Page |
| **Claude and ChatGPT** | One address with sign-in, 48 tools, limits, history | This dashboard on a public address. Not every ChatGPT plan offers own servers | Ask for this week's numbers, then let it revise one post |
| **DOKU, for zerofoods.id** | Payment, confirmation, late and double messages, money still with EZkart | DOKU's written answer that EZkart's account may collect for ZERO, then sandbox keys | DOKU's own sandbox checklist |

## What the services do not allow

- **TikTok, Instagram and Shopee** let no other program start a live stream. Plan it here, go live in their app, and enter the results afterwards.
- **Nobody else makes the picture of a live stream.** You need OBS, a phone app or a switcher for that.
- **Numbers of Instagram and TikTok** come through Buffer or from a file. What a network does not tell stays "–".
- **Results of ads** come from a file or are typed in. There is no direct line to an ad account. What the ads cost comes from Executive.
- **Marketplaces and WhatsApp** do not say who bought. Clicks to them are counted as handed over, never as sales.

## Good to know

- The previews are our own drawings of each network. Small details can differ, and the page says so.
- Buffer cannot say whether it already took a post when its answer is lost. The dashboard looks there first and waits before it tries again. A very small risk of a double post stays.
- When somebody swaps the picture of a post inside Buffer, the dashboard does not notice. It notices other words.
- A profit is only as complete as Executive's imports. The page names what is missing: costs of a product, wallets that were not imported, months that are not closed.
- Real iPhones and Macs were not tested, only the browser engines of Safari, Firefox and Chrome. Dropping files from a folder was tried in Chrome only.
- Photos in the own format of an iPhone (HEIC) are not taken. The page says how to save or send them as JPG.

## Your decisions

1. **DOKU:** do EZkart and Zero Foods belong to the same legal company? If not, Zero Foods needs its own DOKU account. How does EZkart pass the money on?
2. **The rule for sales:** the last campaign link of the past 30 days gets the order. [Why, and what it cannot do](ATTRIBUTION.md).
3. **Affiliates:** an order can belong to a campaign and to an affiliate. Both see it, and it is never added twice. Is that what you want to pay for?
4. **The result of the whole company,** with salaries, is only shown to the owner. One line in `server/modules/profit/service.ts` changes that.
5. **Privacy:** neither website has a privacy page. They now remember the last campaign link of a visitor for 30 days and count visits without a name.
6. **Habits in Finance:** the campaign on every ad cost, and the order number on every refund. Without these they stay “without a campaign”. An order that came by WhatsApp counts for the brand and never for a campaign, because Executive has no place for one.
