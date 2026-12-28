# The Marketing app on zerofoods.id

The Marketing app publishes landing pages, articles and campaign links for ZERO and ZFIT. This website shows them.
Prices, stock, cart and checkout always stay with this website.

Nothing happens until one private setting exists. Without it, every new address answers 404 and this website asks nobody anything new.
Only the browser of a visitor asks this website itself for one small file, `/mk/site.json`. It then says `{"ok":false}`, and nothing is counted.

## Switch it on

The setting is a PHP file next to the web root, in a folder of its own. A release replaces the web root, but never this folder.

    /home/<account>/domains/zerofoods.id/public_html/          the website (web root)
    /home/<account>/domains/zerofoods.id/zero-marketing/       private, make this folder yourself
    /home/<account>/domains/zerofoods.id/zero-marketing/config.php

`config.php` has one line. There is no password in it.

```php
<?php return ['MARKETING_URL' => 'https://marketing.zerofoods.id'];
```

- The address must start with `https://`. Leave out `/api`. Any other value counts as "off" and is noted in the PHP error log.
- PHP makes the folder `zero-marketing/cache` itself. It must be able to write in `zero-marketing`. If it cannot, it uses the temp folder of the server.
- PHP needs its extension DOM, which is on almost every host. Without it all pages from Marketing answer 503, and the PHP error log says why.
- On a test server you can use the environment variable `MARKETING_URL` instead. If `config.php` exists, only the file counts.
  With the environment variable alone, `/sitemap.xml` does not name the landing pages. `/sitemap-landing.xml` itself works.

Check it after you save the file:

1. `https://zerofoods.id/mk/site.json` answers `{"ok":true,…}`. A browser that was here before can still say `false` for 5 minutes.
2. Open a published page, `https://zerofoods.id/p/<slug>/`. Add a product to the cart. The price is the same as in the catalog.
3. Open a campaign link, `https://zerofoods.id/go/<code>`. It leads to the right page.
4. `https://zerofoods.id/articles/` still shows the old articles.
5. `https://zerofoods.id/sitemap.xml` names `sitemap-landing.xml`. If it does not, give `https://zerofoods.id/sitemap-landing.xml` to
   Google Search Console by hand.

## Try it on a staging address first

1. Put this version on a web address of its own, for example `staging.zerofoods.id`. Do not merge it into `master` for that:
   when the repository variable `ZERO_AUTO_DEPLOY` is `true`, a merge releases the live website.
2. Make `zero-marketing/config.php` next to the web root of the staging address. It can name a test copy of Marketing.
3. Tell that copy of Marketing the staging address, in its settings `SITE_ZERO` and `SITE_ZFIT`. Otherwise its links lead to the live
   website, and it refuses the reports of the staging address.
4. Go through the checks above with the staging address.

Two things are different there. Nobody can place an order, because the shop only knows its order address on zerofoods.id. And the pages
name zerofoods.id as their real address, so search engines do not list the staging address.

## Switch it off (rollback)

Change the line to an empty value, or rename the folder `zero-marketing`. It works at once and needs no release.
Only browser tabs that are open at that moment keep reporting their visit until they are closed.

```php
<?php return ['MARKETING_URL' => ''];
```

Landing pages, campaign links and articles from Marketing then answer 404. The shop, the checkout and the articles from Executive keep working.
Links that are already printed or posted (`/go/…`) stop working while it is off, so only switch off for a real problem.

To take a single page offline, do that in the Marketing app. It disappears here within a minute.

To go back to an older version of the website, release the older commit. Leave `zero-marketing` where it is. Older versions do not look at it.

## Release order

1. Release this website. Nothing changes for visitors, because the setting does not exist yet.
2. Release Executive with the table for the campaign of an order. The checkout already sends the field, and an older Executive ignores it.
3. Make sure that Marketing is reachable from the web host. Then save `config.php`.

## Addresses

| Address | What it does |
| --- | --- |
| `/p/<slug>/` | Landing page. 404: no such page. 410: taken offline. 503: Marketing does not answer and there is no copy. |
| `/p/preview/?token=…` | Page or article that is not published yet. Never kept, never counted, not for search engines. Nobody can order there. |
| `/go/<code>` | Campaign link. Sends the visitor on (302). An unknown code leads to the home page. Only `https://` targets are used. |
| `/articles/…` | Articles from Executive and Marketing together. If both have the same topic and slug, the one from Executive is shown. |
| `/sitemap-landing.xml` | Landing pages that search engines may show. `/sitemap.xml` names it while the setting exists. |
| `/mk/site.json` | Tells the browser where to report a visit. Every tab asks for it once, in the background. |

The slug `preview` is reserved. Articles from Marketing need one of the four topics of this website:
`healthy-eating`, `keeping-fit`, `losing-weight`, `diabetes-remission`. Articles with another topic are not shown.

## When Marketing is down

- A page is asked for again after 60 seconds, a campaign link after 5 minutes.
- If Marketing does not answer, visitors see the last good copy: up to 7 days for pages and articles, up to 30 days for links.
- Only an answer with what was asked for replaces a copy. An error page, an empty answer, more than 4 MB or a page with code in it does not.
- A campaign link without a copy leads to the home page. Its code goes along (`/?mk=<code>`), so the order still knows its campaign.
  The same happens when Marketing names an address that this website does not accept.
- A request stops after 3 seconds. After that nobody waits for Marketing for 10 seconds. For the next 5 minutes, a visitor who can
  see a copy waits for one second at most.
- An answer of 410 removes the copy at once. An outage does not bring it back.
- Articles from Executive and from Marketing do not depend on each other. Each source has its own copy.
  The copy of Executive's articles is only kept while the setting exists.
- You can empty `zero-marketing/cache` at any time.

## Which campaign gets the order

`zero-attribution.js` remembers the last campaign link of the past 30 days in the browser (`mk_attribution_v1`). A direct visit changes nothing.
The first link is kept too, for information. Both checkouts (WhatsApp and the online payment) send it to Executive in the field `attribution`.
The field is left out when there was no campaign link. A name, an address, a phone number or an e-mail address is never stored in it.

## What is counted

The browser reports to Marketing: a visit (once per tab), a product that was opened, a cart (once per visit) and a checkout (only with an order number).
Every visitor counts, with or without a campaign link.
The report has the campaign link, the page, the brand and a random number for this visit. It has nothing about the person and no order number.
Fiber Syrup and ACVS count for ZFIT, everything else for ZERO. An order with both brands counts once for each.
So does a visit: somebody who comes for ZERO and then opens or buys something of ZFIT is a visit of both brands.
A visit belongs to the page where it starts. Everything after it belongs to the landing page or article that was opened last in the same tab.
The page itself counts such a visit or order once: only the first of the two reports names the page.
`/go/` reports when somebody leaves for a marketplace or WhatsApp. Search robots and link previews are not counted.
The browser reports the buttons of a landing page or article that lead there directly.

## Files

| File | Job |
| --- | --- |
| `public/marketing-feed.php` | Setting, requests and copies. The only file that talks to Marketing. |
| `public/marketing-clean.php` | Which tags and addresses a page may have. A new kind of block can need a change here. |
| `public/landing.php`, `public/landing-delivery.php`, `landing.html`, `landing.css`, `landing.js` | Landing pages and previews. `landing.css` holds the look of every `mk-` block. |
| `public/go.php`, `public/go-delivery.php` | Campaign links. |
| `public/marketing-articles.php` | Adds the articles from Marketing to `public/articles.php` and `public/sitemap-articles.php`. |
| `public/sitemap-landing.php`, `public/marketing-site.php` | Sitemap and `/mk/site.json`. |
| `zero-attribution.js` | Campaign of an order, and the reports. |

Marketing cleans the HTML of a page before it is published. This website refuses a page that still contains a script, and leaves out forms, styles,
ids and frames from elsewhere. Landing pages and articles from Marketing are sent with a `Content-Security-Policy` that only allows script files of this website.
So do not add inline scripts to `landing.html` or `articles.html`.

## Tests

    npm run test:attribution       rules for the campaign of an order
    npm run test:marketing         copies, link targets and pages (PHP)
    npm run test:marketing-site    everything together in a browser, with a fake Marketing app

The last one needs PHP with curl and Playwright. It builds the website itself and works without internet.
To look at the example pages yourself, start `node tests/fake-marketing.mjs 4777` and use the address that it prints as `MARKETING_URL`.
