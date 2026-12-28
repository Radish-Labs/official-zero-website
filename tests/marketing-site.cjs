// The Marketing connection from end to end: a fresh build, PHP with the rules of the real .htaccess,
// a fake Marketing app and a real browser. Everything runs on this machine; other requests are blocked.
// Needs php (with curl) and Playwright. Run: npm run test:marketing-site
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.dirname(__dirname);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-marketing-site-'));
const EXECUTIVE = 'https://admin.jenanggemi.com/api/public-blog/';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy|^MARKETING_URL$/i.test(name)));
const stops = [];

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

const buildSite = async (name, commerce) => {
  const { build } = await import('vite');
  process.env.VITE_ZERO_COMMERCE_ENABLED = commerce ? 'true' : '';
  const outDir = path.join(work, `build-${name}`);
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true, copyPublicDir: false } });
  return outDir;
};

/** A web root like the one on the host, with an optional private folder next to it. */
const startSite = async (name, build, { executive, marketing, php = [] }) => {
  const home = path.join(work, name);
  const web = path.join(home, 'public_html');
  fs.mkdirSync(web, { recursive: true });
  for (const entry of fs.readdirSync(path.join(root, 'public'))) {
    const source = path.join(root, 'public', entry);
    if (fs.statSync(source).isDirectory()) fs.symlinkSync(source, path.join(web, entry));
    else fs.copyFileSync(source, path.join(web, entry));
  }
  fs.cpSync(path.join(build, 'assets'), path.join(web, 'assets'), { recursive: true });
  for (const [file, route] of [['index.html', ''], ['landing.html', null], ['articles.html', 'articles'], ['catalog.html', 'catalog'], ['zfit.html', 'zfit']]) {
    const folder = path.join(web, route || '');
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(path.join(build, file), path.join(folder, route === null ? file : 'index.html'));
  }
  // The live article feed is a fixed address in the code. It is replaced before PHP starts, or nothing starts.
  const delivery = path.join(web, 'article-delivery.php');
  const code = fs.readFileSync(delivery, 'utf8');
  assert.equal(code.split(EXECUTIVE).length, 2, 'The address of the live article feed must be replaced for this test.');
  fs.writeFileSync(delivery, code.replace(EXECUTIVE, executive));
  const config = path.join(home, 'zero-marketing/config.php');
  if (marketing) {
    fs.mkdirSync(path.dirname(config));
    fs.writeFileSync(config, `<?php\nreturn ['MARKETING_URL' => '${marketing}'];\n`);
    // Written yesterday, so PHP keeps it in memory where it can.
    fs.utimesSync(config, Date.now() / 1000 - 86400, Date.now() / 1000 - 86400);
  }
  const port = await freePort();
  const server = spawn('php', ['-d', 'log_errors=1', '-d', `error_log=${path.join(home, 'php.log')}`, ...php, '-S', `127.0.0.1:${port}`, '-t', web, path.join(__dirname, 'router.php')],
    { env: { ...environment, PHP_CLI_SERVER_WORKERS: '4' }, stdio: 'ignore', detached: true });
  stops.push(() => { try { process.kill(-server.pid); } catch { /* already gone */ } });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt += 1) {
    try { await fetch(`${base}/robots.txt`); break; } catch (error) { if (attempt > 50) throw error; await new Promise((resolve) => { setTimeout(resolve, 100); }); }
  }
  const cache = path.join(home, 'zero-marketing/cache');
  return {
    base, home, cache, config,
    get: async (address, options = {}) => {
      const started = Date.now();
      const response = await fetch(base + address, { redirect: 'manual', ...options, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile', ...options.headers } });
      const body = await response.text();
      return { status: response.status, headers: response.headers, body, target: response.headers.get('location'), ms: Date.now() - started };
    },
    /** Makes every copy older, as if time had passed since it was checked and since it was good. */
    age: (checked, good = checked) => {
      fs.rmSync(path.join(cache, 'pause'), { force: true });
      for (const file of fs.readdirSync(cache)) {
        const now = Math.floor(Date.now() / 1000);
        if (file.endsWith('.json')) {
          const copy = JSON.parse(fs.readFileSync(path.join(cache, file), 'utf8'));
          fs.writeFileSync(path.join(cache, file), JSON.stringify({ ...copy, checked: now - checked, at: now - good }));
        }
        fs.utimesSync(path.join(cache, file), now - checked, now - checked);
      }
    },
  };
};

const row = (slug, option, name, size, price) => ({ item_key: `${slug}:${option}:${size}`, product_slug: slug, option_id: option, option_name: name, size_id: size, size_label: size, price, sale_price: price, sku_code: `SKU-${slug}-${option}-${size}`, sku_linked: true, status: 'active', available: true, stock: 20 });
const catalog = [row('syrup', 'plain', 'Plain', '250ml', 39000), row('syrup', 'hazelnut', 'Hazelnut', '550ml', 69000), row('drops', 'plain', 'Plain', '30ml', 49000),
  row('fiber-syrup', 'unflavored', 'Unflavored', '250ml', 129000)];

const PAYMENT_PAGE = 'https://payment.example.test/1';

/** Playwright cannot stop a beacon that a page sends while it closes. The browser therefore gets a proxy
    on this machine that refuses everything, so test visits can never reach the live analytics. */
const startRefusingProxy = () => new Promise((resolve) => {
  const refused = [];
  const server = http.createServer((request, response) => { refused.push(request.url); response.writeHead(403).end(); });
  server.on('connect', (request, socket) => { refused.push(request.url); socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  server.listen(0, '127.0.0.1', () => {
    stops.push(() => { server.closeAllConnections(); server.close(); });
    resolve({ refused, address: `http://127.0.0.1:${server.address().port}` });
  });
});

/** A browser profile of one visitor. Orders are answered here and every address outside this machine is blocked. */
const openBrowser = async (browser, options = {}) => {
  const context = await browser.newContext({ locale: 'id-ID', timezoneId: 'Asia/Jakarta', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, ...options });
  const visitor = { context, orders: [], outside: [], errors: [], failed: [] };
  await context.addInitScript(() => {
    window.ZERO_ORDER_API_URL = '/api/test-orders';
    window.ZERO_COMMERCE_API_URL = '/api/test-commerce';
    window.open = () => ({ opener: null, location: { set href(value) { window.testCheckout = value; } }, close() {} });
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/catalog') return route.fulfill({ json: { data: catalog } });
    if (url.pathname === '/api/test-orders') {
      visitor.orders.push(request.postDataJSON());
      return route.fulfill({ json: { order: { order_id: 'TEST-ZERO-001', net_revenue: 39000, items: [] } } });
    }
    if (url.pathname === '/api/test-commerce') {
      const action = url.searchParams.get('action');
      if (action === 'checkout') visitor.orders.push(request.postDataJSON());
      return route.fulfill({ json: { ok: true, ...{
        areas: { areas: [{ id: 'AREA-1', name: 'Sleman, Yogyakarta', postal_code: '55500' }] },
        rates: { items_subtotal: 39000, total_weight_grams: 400, rates: [{ courier_name: 'JNE', courier_service_name: 'REG', shipping_price: 10000, payment_total: 49000, quote_token: 'QUOTE-1' }] },
        checkout: { checkout: { order_id: 'TEST-DUITKU-001', payment_url: PAYMENT_PAGE } },
      }[action] } });
    }
    if (url.hostname === '127.0.0.1') return route.continue();
    visitor.outside.push({ url: request.url(), body: request.postData() || '' });
    return route.abort();
  });
  visitor.page = await context.newPage();
  visitor.page.on('pageerror', (error) => visitor.errors.push(error.message));
  visitor.page.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) visitor.errors.push(message.text()); });
  visitor.page.on('response', (response) => { if (response.status() >= 400) visitor.failed.push(response.url()); });
  return visitor;
};

const addToCart = async (page, trigger, option) => {
  await page.locator(`${trigger}:not([disabled])`).first().click();
  await page.locator(`[data-option-id="${option}"]`).click();
  await page.locator('#qa-add-btn').click();
  await page.locator('.quick-add-close').click();
};

const checkOut = async (page, { duitku = false, preview = false } = {}) => {
  await page.locator('#syrup-cart-bubble').click();
  await page.waitForFunction(() => document.querySelector('#zero-cart-refresh-status')?.textContent === '');
  await page.locator('#zero-cart-checkout').click();
  await page.locator('#zero-checkout-dialog[open]').waitFor();
  await page.locator('#zero-cart-full-name').fill('Pembeli Uji');
  await page.locator('#zero-cart-address').fill('Jalan Uji 1, Yogyakarta');
  if (duitku) {
    await page.locator('#zero-cart-phone').fill('081234567890');
    await page.locator('#zero-cart-email').fill('uji@example.test');
    await page.locator('#zero-cart-area-search').fill('Sleman');
    await page.getByRole('option', { name: 'Sleman, Yogyakarta' }).click();
    // The checkout may ask for the shipping prices by itself, or wait for this button.
    const [ask, rate] = [page.locator('#zero-cart-get-rates'), page.locator('input[name="zero-shipping-rate"]').first()];
    await ask.or(rate).filter({ visible: true }).first().waitFor();
    if (await ask.isVisible()) await ask.click();
    await rate.check();
  }
  // WhatsApp and the payment page open in a window of their own, or the payment page takes the place of the shop.
  const opened = preview ? page.getByText('Ini pratinjau. Tombol ini belum mengirim pesanan.').waitFor({ timeout: 15000 })
    : Promise.any([page.waitForFunction(() => window.testCheckout, null, { timeout: 15000 }), page.waitForRequest(PAYMENT_PAGE, { timeout: 15000 })]);
  // The button moves down when the total appears above it, so it is pressed with the keyboard.
  await page.locator('#zero-checkout-form button[type=submit]').press('Enter');
  await opened.catch(async () => {
    assert.fail(`The checkout did not ${preview ? 'say that this is a preview' : 'open'}. The dialog says: ${await page.locator('#zero-checkout-dialog').innerText()}`);
  });
};

const eventually = async (check, message) => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  assert.fail(message);
};

const meta = (html, name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1];
const inWords = ({ event, brand, page }) => `${event} ${brand} ${page}`;

(async () => {
  const { startFakeMarketing, PREVIEW_TOKEN } = await import('./fake-marketing.mjs');
  const fake = await startFakeMarketing();
  stops.push(fake.close);
  const [whatsapp, duitku] = [await buildSite('whatsapp', false), await buildSite('duitku', true)];
  const executive = `${fake.base}/api/public-blog/`;
  const landing = '/p/kopi-tanpa-gula/';
  const done = (name) => console.log(`ok - ${name}`);

  // 1. Switched off: every new address is a 404, as today, and Marketing is never asked.
  const off = await startSite('off', whatsapp, { executive });
  for (const address of ['/p/', landing, `/p/preview/?token=${PREVIEW_TOKEN}`, '/go/k7m2qd', '/sitemap-landing.xml', '/landing.html']) {
    assert.equal((await off.get(address)).status, 404, `${address} must not exist without the setting.`);
  }
  const collector = await off.get('/mk/site.json');
  assert.deepEqual([collector.status, collector.body], [200, '{"ok":false}'], 'Every browser tab asks for this, so "off" may not be an error in the console of every visitor.');
  assert.equal((await off.get('/sitemap.xml')).body, fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8'), 'The sitemap stays as it was built.');
  const offList = (await off.get('/articles/')).body;
  assert.match(offList, /Versi Executive/);
  assert.doesNotMatch(offList, /es-kopi-susu|data-mk|landing/);
  assert.equal((await off.get('/articles/healthy-eating/es-kopi-susu/')).status, 404);
  assert.doesNotMatch((await off.get('/sitemap-articles.xml')).body, /es-kopi-susu/);
  assert.ok(fake.requests.length > 0 && fake.requests.every((request) => request === '/api/public-blog/'), 'Only the article feed of Executive was asked.');
  assert.equal(fs.existsSync(path.join(off.home, 'zero-marketing')), false, 'No folder is made.');
  fake.executive = 'down';
  assert.equal((await off.get('/articles/')).status, 503, 'An outage of Executive looks the way it does today.');
  fake.executive = 'ok';
  done('without the setting nothing changes');

  // 2. Landing pages.
  const site = await startSite('on', whatsapp, { executive, marketing: fake.base });
  let answer = await site.get(landing);
  assert.equal(answer.status, 200);
  assert.match(answer.body, /<title>Kopi Tanpa Gula \| ZERO<\/title>/);
  assert.equal(meta(answer.body, 'description'), 'Sirup nol kalori untuk &quot;kopi susu&quot; &amp; minuman dingin.');
  assert.match(answer.body, /<link rel="canonical" href="https:\/\/zerofoods\.id\/p\/kopi-tanpa-gula\/">/);
  assert.match(answer.headers.get('cache-control'), /no-store/);
  assert.match(answer.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(answer.headers.get('x-robots-tag'), 'index, follow, max-image-preview:large');
  assert.equal((await site.get('/p/serat-harian/')).headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  for (const address of ['/p/', '/p/tidak-ada/', '/p/es-kopi-susu/', '/p/Kopi-Tanpa-Gula/', '/p/kopi-tanpa-gula/lagi/']) assert.equal((await site.get(address)).status, 404, address);
  assert.equal((await site.get('/p/berbahaya/')).status, 503, 'A page with a script is refused.');
  for (const folder of ['/p/', '/articles/healthy-eating/']) {
    for (const slug of ['gambar-jahat', 'bingkai-jahat', 'rincian-jahat']) {
      answer = await site.get(`${folder}${slug}/`);
      assert.equal(answer.status, 503, `Code that hides behind an attribute is refused too: ${folder}${slug}/`);
      assert.doesNotMatch(answer.body, /broken = 1/);
    }
    answer = await site.get(`${folder}barang-asing/`);
    assert.equal(answer.status, 200);
    assert.match(answer.body, /<p>Atribut onclick= dan javascript: hanya teks di sini\.<\/p>Bayar/, 'The text of a page stays.');
    assert.doesNotMatch(answer.body, /evil\.test|kartu|body \{ display|position: fixed/, 'Forms, styles and frames from elsewhere are left out.');
    assert.match(answer.headers.get('content-security-policy'), /script-src 'self'/, 'Only script files of this website may run, whatever a page contains.');
  }
  for (const file of ['marketing-feed.php', 'marketing-clean.php', 'marketing-articles.php', 'landing-delivery.php', 'go-delivery.php', 'article-delivery.php']) assert.equal((await site.get(`/${file}`)).status, 403, file);
  let asked = fake.requests.length;
  await site.get(landing);
  assert.equal(fake.requests.length, asked, 'A fresh copy is used for a minute.');
  done('landing pages');

  // 3. Outages, and pages that are taken offline.
  for (const mode of ['down', 'broken', 'empty', 'huge']) {
    fake.mode = mode;
    site.age(61);
    answer = await site.get(landing);
    assert.ok(answer.status === 200 && answer.body.includes('mk-hero'), `The last good copy is shown while the answer of Marketing is ${mode}.`);
    answer = await site.get('/p/belum-pernah-dibuka/');
    assert.deepEqual([answer.status, answer.headers.get('retry-after')], [503, '60']);
  }
  fake.mode = 'slow';
  site.age(61);
  answer = await site.get(landing);
  assert.ok(answer.status === 200 && answer.ms > 2500 && answer.ms < 4500, `A slow answer is given up after 3 seconds (${answer.ms} ms).`);
  answer = await site.get('/p/belum-pernah-dibuka/');
  assert.ok(answer.status === 503 && answer.ms < 1000, 'The next visitors do not wait again.');
  site.age(61);
  answer = await site.get(landing);
  assert.ok(answer.status === 200 && answer.ms < 1900, `From then on, a visitor who can see a copy waits for a second at most (${answer.ms} ms).`);
  site.age(61);
  await fake.sleep();
  assert.equal((await site.get('/p/belum-pernah-dibuka/')).status, 503, 'Marketing is starting, so nobody can tell whether the page exists.');
  await fake.wake();
  fake.mode = 'ok';
  assert.equal((await site.get('/p/belum-pernah-dibuka/')).status, 404, 'Marketing is asked again as soon as it is there.');
  site.age(61, 7 * 86400 + 60);
  fake.mode = 'down';
  assert.equal((await site.get(landing)).status, 503, 'After 7 days the copy is too old.');
  fake.mode = 'ok';
  site.age(61);
  assert.equal((await site.get(landing)).status, 200);
  fake.gone.add('kopi-tanpa-gula');
  site.age(61);
  answer = await site.get(landing);
  assert.equal(answer.status, 410);
  assert.doesNotMatch(answer.body, /mk-hero/);
  fake.mode = 'down';
  site.age(61);
  assert.equal((await site.get(landing)).status, 410, 'An outage does not bring a removed page back.');
  Object.assign(fake, { mode: 'ok', gone: new Set() });
  site.age(61);
  assert.equal((await site.get(landing)).status, 200, 'Published again.');
  done('outages, 410 and the last good copy');

  // 4. Previews.
  asked = fake.requests.length;
  for (const token of [PREVIEW_TOKEN, `${PREVIEW_TOKEN}-artikel`]) {
    answer = await site.get(`/p/preview/?token=${token}`);
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get('x-robots-tag'), /noindex/);
    assert.match(answer.headers.get('cache-control'), /no-store/);
    assert.equal(answer.headers.get('referrer-policy'), 'no-referrer');
    assert.match(meta(answer.body, 'robots'), /noindex/);
    assert.match(answer.body, /Pratinjau<\/strong>/);
    assert.doesNotMatch(answer.body, /data-mk-collect|rel="canonical"/);
  }
  await site.get(`/p/preview/?token=${PREVIEW_TOKEN}`);
  assert.equal(fake.requests.length, asked + 3, 'A preview is always asked for again.');
  for (const address of ['/p/preview/', '/p/preview/?token=', '/p/preview/?token[]=x', '/p/preview/?token=salah-salah-salah', '/p/preview/?token=../page?kind=landing']) assert.equal((await site.get(address)).status, 404, address);
  assert.ok(fs.readdirSync(site.cache).every((file) => !fs.readFileSync(path.join(site.cache, file), 'utf8').match(/belum-terbit|artikel-baru/)), 'Nothing of a preview is kept.');
  done('previews');

  // 5. Short links.
  const targets = {
    '/go/k7m2qd': 'https://shopee.co.id/zerofoods?af_sub=k7m2qd', '/go/K7M2QD/': 'https://shopee.co.id/zerofoods?af_sub=k7m2qd', '/go/w4x5yz': 'https://wa.me/6285842833973?text=Halo%20ZFIT',
    '/go/p2p2p2': 'https://zerofoods.id/p/kopi-tanpa-gula/?mk=p2p2p2&utm_campaign=ZERO-0012', '/go/': '/', '/go/zzzzzz': '/', '/go/bad234': '/?mk=bad234', '/go/bad345': '/?mk=bad345', '/go/xyzgo2': '/',
    '/go/k7m2qd?url=https://evil.test': 'https://shopee.co.id/zerofoods?af_sub=k7m2qd', '/go//evil.test': '/', '/go/https://evil.test': '/',
  };
  fake.events.length = 0;
  for (const [address, target] of Object.entries(targets)) {
    answer = await site.get(address, { headers: { Referer: address === '/go/k7m2qd' ? 'https://zerofoods.id/p/kopi-tanpa-gula/?mk=x' : 'https://www.tiktok.com/' } });
    assert.deepEqual([answer.status, answer.target], [302, target], address);
    assert.match(answer.headers.get('cache-control'), /no-store/);
  }
  await site.get('/go/k7m2qd', { method: 'HEAD' });
  await site.get('/go/k7m2qd', { headers: { 'User-Agent': 'facebookexternalhit/1.1' } });
  await eventually(() => fake.events.length === 4, `Only real visitors on their way to a marketplace or WhatsApp count (${fake.events.length}).`);
  assert.deepEqual(fake.events.map(({ event, link, page, brand }) => [event, link, page, brand]).sort(), [['handoff', 'k7m2qd', '', 'zero'], ['handoff', 'k7m2qd', '', 'zero'], ['handoff', 'k7m2qd', 'landing/kopi-tanpa-gula', 'zero'], ['handoff', 'w4x5yz', '', 'zfit']]);
  assert.ok(fake.events.every((event) => /^[0-9a-f]{24}$/.test(event.mark)) && fake.origins.every((origin) => origin.startsWith(`${site.base} text/plain`)), 'A copy of the website counts under its own address.');
  fake.mode = 'down';
  site.age(301, 20 * 86400);
  assert.equal((await site.get('/go/k7m2qd')).target, targets['/go/k7m2qd'], 'Links keep working for 30 days without Marketing.');
  for (const mode of ['empty', 'huge']) {
    fake.mode = mode;
    site.age(301, 20 * 86400);
    assert.equal((await site.get('/go/k7m2qd')).target, targets['/go/k7m2qd'], `An answer that is ${mode} takes no link away.`);
  }
  fake.mode = 'down';
  site.age(301, 31 * 86400);
  assert.deepEqual([(await site.get('/go/k7m2qd')).target, (await site.get('/go/H3H3H3/')).target], ['/?mk=k7m2qd', '/?mk=h3h3h3'], 'Without a copy the campaign still travels along.');
  assert.equal((await site.get('/go/https://evil.test')).target, '/');
  fake.mode = 'ok';
  done('short links');

  // 6. Articles from two sources.
  site.age(61);
  answer = await site.get('/articles/');
  for (const text of ['Versi Executive', 'Cerita lama', 'Es kopi susu seperti di kafe']) assert.ok(answer.body.includes(text), text);
  assert.ok(!answer.body.includes('Versi Marketing'), 'Executive wins when both have the same topic and slug.');
  assert.ok(answer.body.indexOf('Es kopi susu') < answer.body.indexOf('Versi Executive'), 'The newest story comes first.');
  const list = JSON.parse(answer.body.match(/<script[^>]*data-articles-schema[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(list.mainEntity.numberOfItems, 4);
  answer = await site.get('/articles/healthy-eating/es-kopi-susu/');
  assert.equal(answer.status, 200);
  assert.match(answer.body, /By Tim Dapur ZERO/);
  assert.match(answer.body, /data-mk-page="article\/es-kopi-susu"/);
  assert.doesNotMatch(answer.body, /article-view-cover/, 'This story opens with a picture, so it shows no second one above it.');
  assert.match((await site.get('/articles/keeping-fit/tidak-diindeks/')).body, /article-view-cover/);
  assert.equal(JSON.parse(answer.body.match(/<script[^>]*data-articles-schema[^>]*>(.*?)<\/script>/s)[1]).headline, 'Es kopi susu seperti di kafe');
  assert.match((await site.get('/articles/healthy-eating/sama-persis/')).body, /Isi dari Executive/);
  assert.equal((await site.get('/articles/losing-weight/es-kopi-susu/')).status, 404, 'A story only lives under its own topic.');
  assert.match((await site.get('/articles/keeping-fit/tidak-diindeks/')).headers.get('x-robots-tag'), /noindex/);
  answer = await site.get('/sitemap-articles.xml');
  assert.match(answer.body, /healthy-eating\/es-kopi-susu\//);
  assert.doesNotMatch(answer.body, /tidak-diindeks/);
  fake.executive = 'down';
  answer = await site.get('/articles/');
  assert.ok(answer.status === 200 && answer.body.includes('Cerita lama') && answer.body.includes('Es kopi susu'), 'Executive down: its last good copy is used.');
  site.age(61, 8 * 86400);
  answer = await site.get('/articles/');
  assert.ok(answer.status === 200 && !answer.body.includes('Cerita lama') && answer.body.includes('Es kopi susu'), 'Without a copy the other source still works.');
  assert.equal((await site.get('/articles/losing-weight/cerita-lama/')).status, 503, 'Not "deleted" while nobody can tell.');
  Object.assign(fake, { executive: 'ok', mode: 'down' });
  site.age(61, 8 * 86400);
  answer = await site.get('/articles/');
  assert.ok(answer.status === 200 && answer.body.includes('Cerita lama') && !answer.body.includes('Es kopi susu'), 'Marketing down: the stories of Executive are not touched.');
  assert.equal((await site.get('/articles/losing-weight/cerita-lama/')).status, 200);
  assert.equal((await site.get('/sitemap-articles.xml')).status, 200);
  fake.mode = 'ok';
  fake.gone.add('es-kopi-susu');
  site.age(61);
  assert.equal((await site.get('/articles/healthy-eating/es-kopi-susu/')).status, 404);
  fake.gone.clear();
  done('articles from two sources');

  // 7. Sitemaps.
  site.age(61);
  assert.match((await site.get('/sitemap.xml')).body, /sitemap-landing\.xml<\/loc>\s*<\/sitemap>\s*<\/sitemapindex>/);
  answer = await site.get('/sitemap-landing.xml');
  assert.match(answer.body, /<loc>https:\/\/zerofoods\.id\/p\/kopi-tanpa-gula\/<\/loc><lastmod>/);
  assert.doesNotMatch(answer.body, /serat-harian/);
  fake.mode = 'empty';
  site.age(61);
  assert.equal((await site.get('/sitemap-landing.xml')).body, answer.body, 'An answer without a list takes no page out of the sitemap.');
  fake.mode = 'down';
  site.age(61, 8 * 86400);
  assert.equal((await site.get('/sitemap-landing.xml')).status, 503);
  fake.mode = 'ok';
  done('sitemaps');

  // 8. A real visitor: page, product, cart, WhatsApp order, and what Marketing gets to know about it.
  const outside = await startRefusingProxy();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'], proxy: { server: outside.address, bypass: '127.0.0.1' } });
  stops.push(() => browser.close());
  site.age(61);
  fake.events.length = 0;
  let visitor = await openBrowser(browser);
  let { page } = visitor;
  await page.goto(`${site.base}${landing}?mk=k7m2qd&utm_campaign=ZERO-0012&utm_source=tiktok&utm_medium=video&nama=Budi`);
  const cards = page.locator('.mk-product');
  assert.equal(await cards.count(), 3);
  await page.waitForFunction(() => document.querySelector('[data-catalog-price]').textContent.includes('Rp39.000'));
  assert.match(await cards.nth(0).innerText(), /ZERO Syrup[\s\S]*Rp39\.000 – Rp69\.000/);
  assert.match(await cards.nth(2).innerText(), /Saat ini tidak tersedia[\s\S]*Belum ada ukuran yang tersedia/i, 'A product without stock says so in the language of the page.');
  assert.equal(await cards.nth(2).locator('button').isDisabled(), true);
  assert.equal(await page.locator('a[data-mk-buy]').count(), 0, 'Buy links are real buttons.');
  assert.equal(await page.locator('.mk-products > h2 + p + .mk-product-grid').count(), 1, 'The heading from Marketing stays above the cards.');
  await addToCart(page, '.mk-hero button[data-product="syrup"]', 'plain');
  await addToCart(page, '.mk-product button[data-product="drops"]', 'plain');
  await page.goto(`${site.base}/zfit/`);
  await page.goto(`${site.base}/p/serat-harian/`);
  await addToCart(page, '.mk-product button[data-product="zfitFiberSyrup"]', 'unflavored');
  await checkOut(page);
  const [order] = visitor.orders;
  assert.deepEqual(Object.keys(order), ['platform', 'idempotency_key', 'customer', 'voucher_code', 'items', 'attribution']);
  const { at, first_at: firstAt, ...attribution } = order.attribution;
  assert.deepEqual(attribution, { link: 'k7m2qd', campaign: 'ZERO-0012', source: 'tiktok', medium: 'video', content: '', term: '', landing, referrer: '', first_link: 'k7m2qd' });
  assert.ok(Math.abs(Date.now() - at) < 60000 && firstAt === at);
  await eventually(() => fake.events.filter(({ event }) => event === 'checkout').length === 2, 'The checkout is counted for both brands.');
  const seen = fake.events.map(inWords);
  assert.deepEqual(seen.filter((line) => line.startsWith('visit')), ['visit zero landing/kopi-tanpa-gula', 'visit zfit '], 'One visit per tab and brand. It belongs to the page where it starts.');
  assert.deepEqual(seen.filter((line) => line.startsWith('cart')), ['cart zero landing/kopi-tanpa-gula', 'cart zfit landing/serat-harian']);
  assert.deepEqual(seen.filter((line) => line.startsWith('checkout')), ['checkout zero landing/serat-harian', 'checkout zfit '], 'An order counts for both brands, but only once for the page.');
  assert.ok(fake.events.every(({ link, mark }) => link === 'k7m2qd' && mark === fake.events[0].mark));
  assert.doesNotMatch(JSON.stringify(fake.events), /Pembeli|Jalan|Budi|TEST-ZERO/);
  assert.ok(fake.origins.at(-1).startsWith(`${site.base} text/plain`), 'The browser needs no permission request.');
  assert.deepEqual(visitor.errors, []);
  await visitor.context.close();
  done('a visitor buys through a campaign link');

  // The way to a marketplace or to WhatsApp counts once: the browser counts direct links, the server the ones under /go/.
  visitor = await openBrowser(browser);
  fake.events.length = 0;
  for (const place of ['tokopedia', 'whatsapp', 'shopee']) {
    await visitor.page.goto(site.base + landing);
    await visitor.page.locator(`a[data-mk-handoff="${place}"]`).first().click();
    await eventually(() => fake.events.filter(({ event }) => event === 'handoff').length === ['tokopedia', 'whatsapp', 'shopee'].indexOf(place) + 1, `The button to ${place} is counted.`);
  }
  assert.deepEqual(fake.events.filter(({ event }) => event !== 'visit').map((event) => `${event.link} ${inWords(event)}`), [' handoff zero landing/kopi-tanpa-gula', ' handoff zero landing/kopi-tanpa-gula', 'k7m2qd handoff zero landing/kopi-tanpa-gula']);
  await visitor.context.close();
  done('buttons to a marketplace or to WhatsApp are counted');

  // 9. The same shop without a campaign link. The visit counts too, but only while Marketing is switched on.
  for (const [shop, counted] of [[off, []], [site, ['cart zero ', 'checkout zero ', 'product zero ', 'visit zero ']]]) {
    visitor = await openBrowser(browser, PHONE);
    fake.events.length = 0;
    await visitor.page.goto(`${shop.base}/catalog/`);
    await addToCart(visitor.page, '[data-product="syrup"]', 'plain');
    for (const address of ['/articles/', '/catalog/']) await visitor.page.goto(shop.base + address);
    await checkOut(visitor.page);
    assert.deepEqual(Object.keys(visitor.orders[0]), ['platform', 'idempotency_key', 'customer', 'voucher_code', 'items'], 'The order looks exactly like before.');
    await visitor.page.waitForTimeout(300);
    assert.deepEqual(fake.events.map(inWords).sort(), counted);
    assert.ok(fake.events.every(({ link }) => link === ''));
    assert.deepEqual(await visitor.page.evaluate(() => Object.keys({ ...localStorage, ...sessionStorage }).filter((key) => key.startsWith('mk_'))), counted.length ? ['mk_visit_v1'] : []);
    assert.deepEqual([visitor.errors, visitor.failed], [[], []]);
    await visitor.context.close();
  }
  done('without a campaign link the order is unchanged, and the visit counts');

  // 10. The Duitku payment carries the same field.
  const paid = await startSite('duitku', duitku, { executive, marketing: fake.base });
  visitor = await openBrowser(browser, PHONE);
  fake.events.length = 0;
  await visitor.page.goto(`${paid.base}/catalog/?mk=w4x5yz&utm_campaign=ZFIT-0003`);
  await addToCart(visitor.page, '[data-product="syrup"]', 'plain');
  await checkOut(visitor.page, { duitku: true });
  assert.equal(visitor.orders[0].quote_token, 'QUOTE-1');
  assert.deepEqual([visitor.orders[0].attribution.link, visitor.orders[0].attribution.campaign, visitor.orders[0].attribution.landing], ['w4x5yz', 'ZFIT-0003', '/catalog/']);
  await eventually(() => fake.events.some(({ event, link, brand }) => `${event} ${link} ${brand}` === 'checkout w4x5yz zero'), 'The payment is counted.');
  assert.deepEqual(visitor.errors, []);
  await visitor.context.close();
  done('the Duitku payment carries the campaign link');

  // A preview can be tried out to the end, but it orders nothing.
  for (const [shop, online] of [[site, false], [paid, true]]) {
    visitor = await openBrowser(browser, PHONE);
    await visitor.page.goto(`${shop.base}/p/preview/?token=${PREVIEW_TOKEN}`);
    await addToCart(visitor.page, '.mk-product button[data-product="syrup"]', 'plain');
    await checkOut(visitor.page, { duitku: online, preview: true });
    assert.deepEqual([visitor.orders, await visitor.page.evaluate(() => window.testCheckout || '')], [[], '']);
    await visitor.context.close();
  }
  done('a preview orders nothing');

  // Phones from before 2022 know fewer words of JavaScript.
  visitor = await openBrowser(browser, PHONE);
  await visitor.context.addInitScript(() => { delete Object.hasOwn; delete Array.prototype.at; delete String.prototype.at; delete AbortSignal.timeout; });
  await visitor.page.goto(`${site.base}${landing}?mk=k7m2qd`);
  await addToCart(visitor.page, '.mk-hero button[data-product="syrup"]', 'plain');
  assert.equal(await visitor.page.locator('.mk-product').count(), 3);
  assert.deepEqual(visitor.errors, []);
  await visitor.context.close();
  done('older phones show the products');

  // Switching off works at once, even where PHP keeps its files in memory for a minute.
  const remembering = await startSite('memory', whatsapp, { executive, marketing: fake.base, php: ['-d', 'opcache.enable=1', '-d', 'opcache.enable_cli=1', '-d', 'opcache.revalidate_freq=60'] });
  assert.equal((await remembering.get(landing)).status, 200);
  fs.writeFileSync(remembering.config, "<?php\nreturn ['MARKETING_URL' => ''];\n");
  assert.equal((await remembering.get(landing)).status, 404);
  done('switching off works at once');

  // 11. Previews are looked at, not counted. Every block fits on every screen.
  for (const options of [{}, PHONE, { viewport: { width: 820, height: 1180 } }]) {
    visitor = await openBrowser(browser, options);
    ({ page } = visitor);
    fake.events.length = 0;
    outside.refused.length = 0;
    await page.goto(`${site.base}/p/preview/?token=${PREVIEW_TOKEN}&mk=k7m2qd`);
    await page.locator('.landing-preview').waitFor();
    assert.equal(await page.locator('.mk-product button:not([disabled])').first().isEnabled(), true);
    assert.equal(visitor.outside.some(({ url, body }) => /analytics/.test(url) || (url + body).includes(PREVIEW_TOKEN)), false, 'The secret address of a preview goes nowhere.');
    assert.equal(await page.evaluate(() => localStorage.getItem('mk_attribution_v1')), null);
    await page.goto('about:blank');
    assert.deepEqual([outside.refused.filter((host) => host.includes('jenanggemi')), fake.events], [[], []], 'A preview counts nothing, not even when it is closed.');
    for (const address of [landing, '/p/serat-harian/', '/articles/healthy-eating/es-kopi-susu/', '/p/tidak-ada/']) {
      await page.goto(site.base + address);
      await page.waitForLoadState('load');
      const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert.ok(width[0] <= width[1], `${address} is ${width[0]} px wide on a screen of ${width[1]} px.`);
      const loose = await page.evaluate(() => [...document.querySelectorAll('.mk-page')].flatMap((column) => {
        const outer = column.getBoundingClientRect();
        return [...column.children].filter((block) => {
          const box = block.getBoundingClientRect();
          const atEdge = column.matches('main') && !block.matches('.mk-hero') && box.left < 12;
          return box.width && (atEdge || Math.abs(box.left - outer.left - outer.right + box.right) > 2);
        }).map((block) => block.outerHTML.slice(0, 90));
      }));
      assert.deepEqual(loose, [], `${address}: every block stands in the middle of the page.`);
      const looks = await page.evaluate(() => [...new Set([...document.querySelectorAll('.mk-page .mk-button')].map((button) => button.parentElement))]
        .map((row) => [...row.querySelectorAll('.mk-button')].map((button) => `${button.textContent.trim()}: ${getComputedStyle(button).backgroundColor === 'rgb(255, 255, 255)' ? 'outlined' : 'filled'}`))
        .filter((row) => row.length > 1));
      assert.ok(looks.every((row) => row.filter((look) => look.endsWith('filled')).length <= 1), `${address}: one button of a row is the first choice. ${JSON.stringify(looks)}`);
      if (address === landing) assert.deepEqual(looks.slice(0, 2), [['Tambah ke keranjang: filled', 'Beli di Shopee: outlined'], ['Lihat hasil lab: outlined', 'Pilih rasa: filled']], 'The buy button is the first choice, wherever it stands.');
    }
    // A preview shows the page in the colours that it will have.
    const colour = async (address) => {
      await page.goto(site.base + address);
      return page.locator('.mk-page').evaluate((column) => getComputedStyle(column).getPropertyValue('--mk-button').trim());
    };
    const ofZero = await colour(landing);
    for (const [kind, address] of [['landing', '/p/serat-harian/'], ['article', '/articles/keeping-fit/tidak-diindeks/']]) {
      const published = await colour(address);
      assert.ok(published && published !== ofZero, `${address} has the colours of ZFIT.`);
      assert.equal(await colour(`/p/preview/?token=${PREVIEW_TOKEN}-zfit-${kind}`), published, `${address} looks the same before and after it is published.`);
    }
    // An article can sell too: it gets the dialog and a cart button.
    await page.goto(`${site.base}/articles/healthy-eating/es-kopi-susu/`);
    await addToCart(page, '.mk-product button[data-product="syrup"]', 'plain');
    assert.equal(await page.locator('#syrup-cart-badge').innerText(), '1');
    assert.deepEqual(visitor.errors, []);
    await visitor.context.close();
  }
  done('previews are not counted and every screen fits');
  console.log('Marketing site checks passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const stop of stops.reverse()) await stop();
  fs.rmSync(work, { recursive: true, force: true });
});
