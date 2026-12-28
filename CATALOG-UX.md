# Catalog and checkout

The catalog keeps the existing ZERO copy, photos, translations and flavor → size
selection. The catalog feed now determines the visible flavors and sizes, including
new dashboard entries. Missing or inactive entries cannot be added to the cart.

Images stay at the product level. The catalog selector and dedicated product
pages use the same shared galleries from `product-galleries.js`; changing flavor
does not change the gallery image. The supplied Meet Mini image leads the Syrup
carousel and appears on its catalog card. The selector keeps its title and Add
to Cart footer visible while the gallery and options scroll within the viewport.

The existing cart storage key, voucher API, order API, idempotency keys and WhatsApp
handoff remain in place. Opening the cart and starting checkout refresh the saved
item prices and availability. Checkout shows an order summary above the existing
delivery fields. How people pay online instead is explained in
[Online payment](#online-payment).

Deploy together with the dashboard's ZERO catalog editor. The dashboard resolves
SKU prices / website overrides and scheduled discounts for both the public feed
and the order writer. The website remains compatible with the old catalog API.

## Online payment

Off by default: without these settings people order by WhatsApp, and nothing of
the online checkout is shown.

```dotenv
VITE_ZERO_COMMERCE_ENABLED=true
VITE_ZERO_COMMERCE_API_URL=https://admin.jenanggemi.com/api/zero-commerce/
```

They are read when the site is built, so build and publish again after a change.
Switch the dashboard on first (`ZERO_COMMERCE_SETUP.md` there). It decides which
company takes the payment, DOKU or Duitku, and who receives the money.

| File | What it does |
|---|---|
| `zero-online-checkout.js` | Phone, email, district, courier, the total and the pay button |
| `payment-status.html`, `.js`, `.css` | The page people come back to after paying |
| `zero-online-payment.js` | Shared: all texts in both languages, the questions to the dashboard, and what the browser remembers |

- The line above the pay button names who receives the money. The name comes from
  the dashboard. When the dashboard does not answer, there is no line.
- One order: the same cart, person, courier and total use the same key, also after
  a double click or a reload. Another cart is another order.
- The payment opens in the same tab. The cart stays until the payment is confirmed,
  and only the paid products leave it.
- Coming back proves nothing. The payment page asks the dashboard: every 5 seconds
  in the first minute, then every 30, and only while somebody looks at it.
- The address of the payment page holds a private token that opens the order. The
  page has no visitor statistics, and `zero-analytics.js` cuts the token off
  everywhere else. Do not add tracking to that page.
- After a change to `payment-status.html`, run `npm run sync:routes`.

## Local preview

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 4182
```

Open http://127.0.0.1:4182/catalog/. The Vite development proxy reads the existing
public catalog. Order submission is not configured in this local preview.

## Validation

```sh
npx playwright install chromium
npm run test:catalog
npm run test:articles
npm run test:online-payment
npm run build
```

The browser test expects the development server at port 4182 (`ZERO_TEST_URL`
overrides this). It intercepts every commerce API call and the WhatsApp handoff;
it never places a live order. `CHROMIUM_PATH` can select an installed Chromium,
and `PLAYWRIGHT_MODULE` can select an existing Playwright installation.

`test:online-payment` needs no server. It builds the site twice into a temporary
folder, with and without online payment, and uses small stand-ins for the dashboard
and the payment page on ports 4910 to 4913 (`ZERO_TEST_PORT` changes the first one).
Every other address is blocked. `ZERO_TEST_SHOTS=/some/folder` saves a picture of
every step, and a part of a step's name runs only that step:
`node tests/online-payment.cjs "phone: failed"`.
