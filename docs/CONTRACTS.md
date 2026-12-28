# Contracts between the parts

Four code bases work together. This page is the agreement between them. Change it first, then the code on both sides.

```
 Browser ─────────► Marketing (this app, SQLite) ◄──────── Claude / ChatGPT  (/mcp, OAuth)
                      │        ▲        │
   Buffer, YouTube ◄──┘        │        └──► /api/site/…  public feed: pages, links, counts
   Facebook                    │                 ▲                    ▲
                               │                 │                    │
                     read token│ write token     │ PHP, cached        │ browser beacons
                               ▼                 │                    │
                      Executive  ◄──── orders ── zerofoods.id  and  jenanggemi.com
                      api/marketing/   with `attribution`
```

Executive owns orders, costs, bills and spend. Marketing owns posts, campaigns, links, pages and lives. Neither writes into the
other's records, except that Marketing sends Executive its list of campaigns.

## 1. Names

| | |
|---|---|
| Brand | `zero`, `jenang-gemi`, `zfit` |
| Website | `zero` (zerofoods.id, for the brands ZERO and ZFIT) and `jenang-gemi` (jenanggemi.com) |
| Campaign code | `ZERO-0012`, `JG-0003`, `ZFIT-0001`. Never changes and is never used again |
| Link code | 6 characters from `abcdefghjkmnpqrstuvwxyz23456789`. One per placement. Travels as `mk=` |
| Money | whole rupiah as JSON integers |
| Moments | epoch milliseconds. Days are `YYYY-MM-DD` and months `YYYY-MM`, always in Jakarta |
| Missing | `null`, never 0 |

## 2. Public feed for the websites: Marketing → storefront

Base: `<marketing>/api/site/<website>`. No login, because everything here is public once it is published. The storefront calls it
from PHP with a 3 second timeout, keeps answers for 60 seconds and keeps the last good answer for 7 days for when Marketing is down.
After a request without an answer nobody waits for a moment, and for the next 5 minutes somebody who can see a copy waits for one second at most.
The address of Marketing is a setting on the storefront (`MARKETING_URL`). **Without that setting every new route is off**, so merging
the storefront branch changes nothing until somebody sets it, and clearing it is the kill switch.

`GET /page?kind=landing|article&slug=<slug>`

```json
{ "ok": true, "page": {
  "kind": "landing", "slug": "kopi-tanpa-gula", "brand": "zero", "lang": "id",
  "title": "…", "summary": "…",
  "seo": { "title": "…", "description": "…", "image": "https://…/api/site/zero/media/<id>.jpg", "index": false },
  "html": "<section class=\"mk-hero\">…</section>",
  "products": ["syrup"],
  "topic": "", "author": "", "minutes": 0,
  "revision": 4, "published_at": 1798500000000, "updated_at": 1798500000000 } }
```

404 `{ "ok": false }`: there is no such page. 410 `{ "ok": false, "gone": true }`: it was taken offline, so the storefront must drop its copy
at once. Any other answer or a timeout means “use the last good copy”.

`GET /pages?kind=landing|article` → `{ "ok": true, "pages": [{ "kind", "slug", "brand", "title", "summary", "image", "topic", "index", "published_at", "updated_at" }] }`, newest first. Used for lists and sitemaps.
Each entry also says `lang`, `author` and `minutes`, as in `/page`.

`GET /preview?token=<token>` → the same shape as `/page` for a version that is not published. The storefront shows it at `/p/preview/?token=…` with
`noindex`, never caches it and never counts it.

`GET /link/<code>` → `{ "ok": true, "code", "brand", "kind": "page|url|marketplace|whatsapp", "url": "https://…" }` or 404. The storefront serves `/go/<code>`: it asks for the
link (kept for 5 minutes, last good copy for 30 days), counts a `handoff` for `marketplace` and `whatsapp`, and answers with a 302. An unknown code
goes to the home page. When Marketing does not answer and there is no copy, the visitor goes to `/?mk=<code>`, so an order still knows its campaign.
`url` is only ever an `https:` address (or `https://wa.me/…`).

`GET /media/<asset id>.<ext>` → a picture that a published page uses. The pictures of a preview are not public, so their addresses end in `?token=<token>`.

`POST /collect` – from the browser with `navigator.sendBeacon` and `text/plain` (no preflight), or from PHP for `/go/`. Origins: the two websites.

```json
{ "events": [ { "event": "visit", "link": "k7m2qd", "page": "landing/kopi-tanpa-gula", "brand": "zero", "mark": "<random id of this visit>" } ] }
```

`event` is `visit`, `product`, `cart`, `checkout` (order form sent and an order number came back), or `handoff`. `link` is the remembered link code or `""`.
`brand` is the brand of the product or page. Marketing keeps totals per day and never a visitor. The answer is always 204.

What the websites send, both in the same way:

- **Every visitor counts**, with or without a campaign link. A `visit`, a `product` and a `cart` count once per browser tab and brand. Another campaign link
  in the same tab starts a new visit.
- `page` of a `visit` is the page where it starts. `page` of everything after it is the landing page or article that was opened last in the same tab. It is empty in
  the second report of something that belongs to both brands:
- Somebody who comes for ZERO and then opens or buys something of ZFIT is a visit of both brands. So every brand with an order also has its visit.
  The page itself counts such a visit or order once: only the first of the two reports names it.
- A page from Marketing carries the address to report to. The other pages are plain files and learn it from their own website: `/mk/site.json` answers
  `{ "ok": true, "collect": "<marketing>/api/site/<website>/collect" }`, or `{ "ok": false }` while the setting is missing. Then nothing is counted. zerofoods.id
  asks for it once per tab. On jenanggemi.com the answer of `analytics.php` names the address (`X-Marketing-Collect`), and only somebody who came with `utm_` fields
  alone asks for the file.

Anybody can send these, so there is a limit to what counts on one day: 2,000 events from one address (many phones of a mobile network can share one), 5,000 `handoff` (they come from the website's own server) and 200,000 for a
website. The rest is left out, and Analytics says how many that were.

### Page HTML

The HTML only uses these classes, which each storefront styles in its own look: `mk-hero`, `mk-text`, `mk-image`, `mk-split`, `mk-points`, `mk-steps`, `mk-quote`, `mk-faq`,
`mk-products`, `mk-button`, `mk-note`, `mk-video`, `mk-gallery`, `mk-compare`. Products are only a placeholder:

```html
<div class="mk-products" data-mk-products="syrup,drops"></div>
<a class="mk-button" data-mk-buy="syrup" href="#produk">Tambah ke keranjang</a>
<a class="mk-button" href="/go/k7m2qd" data-mk-handoff="shopee">Beli di Shopee</a>
```

What stands inside each block (`shared/pages.ts` writes it, tests in `tests/unit/pages.test.ts` hold it to this):

| Block | Markup |
|---|---|
| Opening | `section.mk-hero > div(small? h1 p… p>a.mk-button…) + figure>img?`. Only on landing pages. The first one has the only `h1`, later ones have `h2` |
| Text | `section.mk-text > p, h2, h3, ul, ol` with `strong`, `em` and `a` inside |
| Picture | `figure.mk-image > img + figcaption?` |
| Picture and text | `section.mk-split > figure + div(h2? p… p>a.mk-button…)`, or the `div` first when the picture is on the right |
| Points, steps | `section.mk-points > h2? + ul > li(h3? p…)`, `section.mk-steps > h2? + ol > li(h3? p…)` |
| Quote | `figure.mk-quote > blockquote>p + figcaption(strong…)`. The name is always there |
| Questions | `section.mk-faq > h2? + details(summary p…)…` |
| Products | `div.mk-products[data-mk-products]`. On zerofoods.id its heading and text are already inside and the cards go under them. On jenanggemi.com they stand right before it in a `section.mk-text`, because that shop replaces what is inside |
| Buttons | `p > a.mk-button…` |
| Note | `aside.mk-note > p…` |
| Video | `figure.mk-video > iframe` of `https://www.youtube-nocookie.com/embed/<id>` `+ figcaption?` |
| Gallery | `section.mk-gallery > h2? + figure>img…` |
| Comparison | `section.mk-compare > h2? + table(thead tbody)`, row names are `th[scope=row]` |

Pictures have `alt`, and `width` and `height` when they are known. There are never scripts, styles, forms, event attributes or other classes, and links are `https:` or
start with `/`. The title, the summary, the author and the reading time of an article are not in `html`. The storefront shows them from the other fields.

The storefront fills in names, pictures and **its own live prices** and adds its own cart behaviour. Marketing never sends a price. Keys on zerofoods.id:
`syrup`, `drops`, `mapleTopping`, `zfitFiberSyrup`, `zfitAcvs`. Keys on jenanggemi.com: `bubur`, `jamu`.

## 3. Attribution: storefront → Executive → Marketing

The rule: **the last campaign link that somebody clicked in the 30 days before the order gets the credit.** Coming back directly, through a search or through a
link without campaign fields changes nothing. The first link is kept too, for information only.

Browser storage, key `mk_attribution_v1`: `{ "last": Touch, "first": Touch }` with
`Touch = { "link", "campaign", "source", "medium", "content", "term", "landing", "referrer", "at" }`: `link` from `mk`, `campaign` from `utm_campaign`, `landing` the path without
its query, `referrer` only the host name, `at` epoch ms. It is written when a page opens with `mk` or `utm_campaign`, before analytics starts. Nothing personal goes in.

The checkout body to Executive gets one more field, in the JSON body and never as a header (Executive's CORS list has no room for one). It is left out when there is nothing to say:

```json
"attribution": { "link": "k7m2qd", "campaign": "ZERO-0012", "source": "instagram", "medium": "bio", "content": "", "term": "",
                 "landing": "/p/kopi-tanpa-gula/", "referrer": "l.instagram.com", "at": 1798500000000, "first_link": "k7m2qd", "first_at": 1798500000000 }
```

Executive cleans and stores it beside the order (`website_order_attribution`). A problem with attribution never stops a checkout.

## 4. Executive feed: Executive → Marketing

`GET <executive>/api/marketing/?action=…` with `Authorization: Bearer <read token>`. 503 when no token is configured, 401 when it is wrong. Never a name, phone number, address,
email or IP address.

| action | parameters | answer |
|---|---|---|
| `status` | | `{ ok, build, now, brands, gaps: [{ id, brand, source, month, note }] }`: `gaps` are parts that Executive itself knows are incomplete, such as a wallet month that was not imported |
| `orders` | `from`, `to` (days, by payment), `cursor` | `{ ok, orders: Order[], next }`: verified paid website orders. The window is complete: an order that is not in it is gone |
| `refunds` | `from`, `to` | `{ ok, refunds: [{ id, order_id, brand, day, amount, label }] }`: `order_id` is `""` when nobody entered it |
| `sales` | `from`, `to` | `{ ok, sales: [{ day, brand, channel, orders, units, net, cost, packing, variable, units_without_cost }] }`: every channel, marketplaces included |
| `spend` | `from`, `to` (months) | `{ ok, spend: Spend[], committed: [{ id, brand, label, amount, due, allocations }] }`: `committed` are bills that nobody paid yet |
| `company` | `from`, `to` (months) | `{ ok, months: [{ month, complete, why, revenue, product_cost, packing, gross_profit, ads, other_marketing, payroll, operations, fees, net_profit }] }`: exactly Profit and Loss |

```ts
Order = { order_id, platform: 'zero_website' | 'jenang_gemi_website', created_at, paid_at, net, customer: { kind: 'new' | 'repeat' | 'unknown', matched_by: 'phone' | 'name' | '' },
          affiliate: boolean, attribution: { link, campaign, source, medium, content, term, landing, referrer, at, first_link, first_at } | null, returned_units,
          lines: { brand: Brand | '', sku, name, quantity, net, cost: number | null, packing: number | null, variable: number | null }[] }
Spend = { id: 'txn:123' | 'billpay:45' | 'wallet:…', brand: Brand | '', day, month, kind: 'ads' | 'campaign_cost' | 'deposit' | 'tax', channel, label, amount,
          counted: boolean, why, state: 'posted' | 'void' | 'pending', source: 'accounting' | 'wallet' | 'import', allocations: { campaign: 'ZERO-0012', brand, amount }[],
          no_campaign: boolean } // no_campaign: somebody decided that it belongs to no campaign
```

- `net` is what the seller receives for the products: after discounts, vouchers and marketplace fees, without shipping. The lines add up to the order.
- `cost` and `packing` follow Profit and Loss, so the numbers reconcile. No product cost → `null`.
- `variable` is what the payment company keeps. For orders paid through DOKU it is `null` until EZkart's transfer is recorded under Finance > Online payments, then each line carries its share. The same fee is booked once in Accounting; nobody may add the two up.
- A bill counts once, through its payments (`billpay:…`). The payment transaction itself never appears.
- Topping up an ad wallet is `kind: 'deposit'`, `counted: false`. A void stays in the feed with `state: 'void'`, `counted: false`.
- What the allocations leave over is unassigned and stays visible.
- A campaign that no allocation ever named has costs that nobody knows. Marketing shows and answers `null` for them, never 0.

`POST <executive>/api/marketing/?action=campaigns` with the **write token**, body `{ "campaigns": [{ code, brand, name, status, starts_on, ends_on, budget, version }] }` → `{ ok, saved, versions: { "ZERO-0012": 7 } }`.
Executive keeps this list, so its campaign picker also works while Marketing is down. A lower version never overwrites a higher one.
