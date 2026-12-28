// Rules of zero-attribution.js, without a browser: which campaign link gets the credit, and what is reported.
import assert from 'node:assert/strict';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 1, 2, 0);
const COLLECT = 'https://marketing.example.test/api/site/zero/collect';
const plain = (value) => JSON.parse(JSON.stringify(value));
let now = START;
Date.now = () => now;

const createStorage = (blocked = false) => {
  const values = new Map();
  const guard = () => { if (blocked) throw new Error('Storage is blocked.'); };
  return {
    values,
    getItem: (key) => { guard(); return values.get(key) ?? null; },
    setItem: (key, value) => { guard(); values.set(key, String(value)); },
  };
};

const ON = { status: 200, body: { ok: true, collect: COLLECT } };
const OFF = { status: 200, body: { ok: false } };
/** One browser: localStorage is shared by its tabs. */
const createBrowser = ({ blocked = false, site = OFF } = {}) => ({ local: createStorage(blocked), blocked, site, beacons: [], requests: [] });
let copies = 0;

/** Opens an address in a tab. Every page load gets its own copy of the module, like in a browser. */
const openPage = async (browser, tab, address, { referrer = '', type = 'navigate', page = null, handoffs = [] } = {}) => {
  const url = new URL(address, 'https://zerofoods.id');
  tab.session ??= createStorage(browser.blocked);
  Object.assign(globalThis, {
    window: { location: url, localStorage: browser.local, sessionStorage: tab.session, crypto: globalThis.crypto, performance: { getEntriesByType: () => [{ type }] } },
    document: {
      referrer,
      querySelector: (selector) => (selector === '[data-mk-page]' && page ? { dataset: page } : null),
      querySelectorAll: (selector) => (selector === '[data-mk-handoff]' ? handoffs : []),
    },
    fetch: async (path) => {
      browser.requests.push(path);
      if (browser.site.status === 0) throw new TypeError('Failed to fetch');
      return { ok: browser.site.status === 200, json: async () => browser.site.body };
    },
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (target, blob) => { browser.beacons.push({ target, blob }); return true; } } });
  copies += 1;
  const module = await import(`../zero-attribution.js?copy=${copies}`);
  module.captureAttribution();
  module.initMarketingReports();
  await settle();
  return module;
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const stored = (browser) => JSON.parse(browser.local.values.get('mk_attribution_v1') || 'null');
const events = async (browser) => (await Promise.all(browser.beacons.map(async ({ blob }) => JSON.parse(await blob.text()).events))).flat();
const lines = async (browser) => (await events(browser)).map(({ event, brand, page }) => `${event} ${brand} ${page}`.trim());
const landing = { mkPage: 'landing/kopi-tanpa-gula', mkBrand: 'zero', mkCollect: COLLECT };

const tests = {
  async 'without Marketing a visit without a campaign link stores nothing and leaves the order as it was'() {
    const browser = createBrowser();
    const tab = {};
    const page = await openPage(browser, tab, '/?utm_source=google&utm_medium=cpc', { referrer: 'https://www.google.com/search?q=zero' });
    assert.deepEqual([browser.local.values.size, tab.session.values.size], [0, 0]);
    assert.equal(page.getAttribution(), undefined);
    assert.equal(JSON.stringify({ items: [], attribution: page.getAttribution() }), '{"items":[]}');
    page.reportCart('syrup'); page.reportCheckout([{ productSlug: 'syrup' }], 'ZERO-1'); await settle();
    assert.deepEqual([browser.requests, browser.beacons], [['/mk/site.json'], []], 'Only this website is asked, and nothing is sent.');
    assert.deepEqual([browser.local.values.size, tab.session.values.size], [0, 0]);
  },

  async 'with Marketing every visit, cart and checkout counts, with or without a campaign link'() {
    for (const [address, slug, brand] of [['/catalog/', 'syrup', 'zero'], ['/zfit/?utm_source=google', 'fiber-syrup', 'zfit']]) {
      const browser = createBrowser({ site: ON });
      const tab = {};
      await openPage(browser, tab, address);
      const page = await openPage(browser, tab, '/catalog/');
      page.reportCart(slug); await settle();
      page.reportCheckout([{ productSlug: slug }], 'ZERO-1'); await settle();
      const sent = await events(browser);
      for (const name of ['visit', 'cart', 'checkout']) assert.equal(sent.filter((event) => event.event === name && event.brand === brand).length, 1, `One ${name} for ${brand}.`);
      assert.ok(sent.every((event) => event.link === '' && event.page === ''));
      assert.equal(page.getAttribution(), undefined, 'The order says nothing, because there was no campaign.');
      assert.deepEqual([browser.requests, browser.local.values.size], [['/mk/site.json'], 0], 'One question per tab, and nothing outlives it.');
    }
  },

  async 'a campaign link is stored with every field of the agreement'() {
    const browser = createBrowser();
    const page = await openPage(browser, {}, '/p/kopi-tanpa-gula/?mk=K7M2QD&utm_campaign=ZERO-0012&utm_source=instagram&utm_medium=bio&utm_content=foto-1&utm_term=kopi&nama=Budi',
      { referrer: 'https://l.instagram.com/?u=secret&e=token' });
    const touch = { link: 'k7m2qd', campaign: 'ZERO-0012', source: 'instagram', medium: 'bio', content: 'foto-1', term: 'kopi', landing: '/p/kopi-tanpa-gula/', referrer: 'l.instagram.com', at: START };
    assert.deepEqual(stored(browser), { last: touch, first: touch });
    assert.deepEqual(page.getAttribution(), { ...touch, first_link: 'k7m2qd', first_at: START });
    assert.deepEqual(Object.keys(page.getAttribution()), ['link', 'campaign', 'source', 'medium', 'content', 'term', 'landing', 'referrer', 'at', 'first_link', 'first_at']);
  },

  async 'the last link wins, the first is kept and direct visits change nothing'() {
    const browser = createBrowser();
    await openPage(browser, {}, '/?mk=k7m2qd&utm_campaign=ZERO-0012');
    now += 5 * DAY;
    let page = await openPage(browser, {}, '/catalog/', { referrer: 'https://www.google.com/' });
    assert.equal(page.getAttribution().link, 'k7m2qd');
    assert.equal(stored(browser).last.at, START, 'A direct visit does not extend the 30 days.');
    now += 5 * DAY;
    page = await openPage(browser, {}, '/zfit/?utm_campaign=ZFIT-0003&utm_source=tiktok');
    assert.deepEqual([page.getAttribution().link, page.getAttribution().campaign, page.getAttribution().first_link, page.getAttribution().first_at], ['', 'ZFIT-0003', 'k7m2qd', START]);
    now += DAY;
    page = await openPage(browser, {}, '/');
    assert.equal(page.getAttribution().campaign, 'ZFIT-0003');
  },

  async 'the credit ends after 30 days and a new link starts again'() {
    const browser = createBrowser();
    let page = await openPage(browser, {}, '/?mk=k7m2qd');
    now = START + 30 * DAY - 1000;
    assert.equal(page.getAttribution().link, 'k7m2qd', 'Still valid just before the end.');
    now = START + 30 * DAY;
    assert.equal(page.getAttribution(), undefined);
    page = await openPage(browser, {}, '/');
    assert.equal(page.getAttribution(), undefined);
    page = await openPage(browser, {}, '/?mk=w4x5yz');
    assert.deepEqual([page.getAttribution().link, page.getAttribution().first_link], ['w4x5yz', 'k7m2qd']);
    now = START - DAY;
    assert.equal(page.getAttribution(), undefined, 'A time in the future is not trusted.');
  },

  async 'a clock that was ahead at the click does not lose the campaign'() {
    for (const ahead of [60 * 1000, 3 * 60 * 60 * 1000, 23 * 60 * 60 * 1000]) {
      const browser = createBrowser();
      now = START + ahead;
      const page = await openPage(browser, {}, '/?mk=k7m2qd');
      now = START;
      assert.equal(page.getAttribution()?.link, 'k7m2qd', `${ahead / 60000} minutes ahead.`);
    }
  },

  async 'wrong codes, contact details and broken storage are ignored'() {
    for (const code of ['', 'abc', 'k7m2q1', 'k7m2qdd', 'kopi0l', '<b>abc']) {
      const browser = createBrowser();
      await openPage(browser, {}, `/?mk=${encodeURIComponent(code)}`);
      assert.equal(stored(browser), null, `"${code}" is no link code.`);
    }
    const browser = createBrowser();
    await openPage(browser, {}, `/?mk=k7m2qd&utm_campaign=ZERO-0012&utm_content=${encodeURIComponent('budi@example.com')}&utm_term=${encodeURIComponent('+6281234567890')}&utm_source=${'x'.repeat(500)}&utm_medium=a%00b%0Ac`);
    const { last } = stored(browser);
    assert.deepEqual([last.content, last.term, last.medium, last.source.length], ['', '', 'abc', 120]);
    await openPage(browser, {}, '/?utm_campaign=120215348900810&utm_term=0812345');
    assert.deepEqual([stored(browser).last.campaign, stored(browser).last.term], ['120215348900810', '0812345'], 'An ad number is not a phone number.');
    await openPage(browser, {}, `/?mk=k7m2qd&utm_content=${encodeURIComponent(`${'a'.repeat(119)}🍓`)}&utm_term=${encodeURIComponent(`${'a'.repeat(118)}🍓`)}`);
    assert.deepEqual([stored(browser).last.content, stored(browser).last.term], ['a'.repeat(119), `${'a'.repeat(118)}🍓`], 'An emoji is never cut in half.');
    browser.local.values.set('mk_attribution_v1', '{"last":');
    const page = await openPage(browser, {}, '/');
    assert.equal(page.getAttribution(), undefined);
    browser.local.values.set('mk_attribution_v1', '{"last":{"at":"soon","link":"k7m2qd"}}');
    assert.equal(page.getAttribution(), undefined);
  },

  async 'blocked storage never throws and the link still counts on this page'() {
    const browser = createBrowser({ blocked: true });
    const page = await openPage(browser, {}, '/p/kopi-tanpa-gula/?mk=k7m2qd', { page: landing });
    assert.equal(page.getAttribution().link, 'k7m2qd');
    page.reportCart('syrup'); page.reportCheckout([{ productSlug: 'syrup' }], 'ZERO-1'); await settle();
    assert.equal(browser.beacons.length, 0, 'Without storage every page would look like a new visit.');
  },

  async 'a reload is not another click'() {
    const browser = createBrowser();
    const tab = {};
    await openPage(browser, tab, '/?mk=k7m2qd');
    now += DAY;
    await openPage(browser, {}, '/?mk=w4x5yz');
    now += DAY;
    await openPage(browser, tab, '/?mk=k7m2qd', { type: 'reload' });
    assert.equal(stored(browser).last.link, 'w4x5yz');
    await openPage(browser, tab, '/?mk=k7m2qd', { type: 'back_forward' });
    assert.equal(stored(browser).last.link, 'w4x5yz');
    await openPage(browser, {}, '/?mk=k7m2qd', { type: 'reload' });
    assert.equal(stored(browser).last.link, 'k7m2qd', 'A restored tab that never counted the link does count it.');
  },

  async 'visit once per tab, cart once per visit, checkout only with an order number'() {
    const browser = createBrowser();
    const tab = {};
    let page = await openPage(browser, tab, '/p/kopi-tanpa-gula/?mk=k7m2qd&utm_campaign=ZERO-0012', { page: landing });
    page = await openPage(browser, tab, '/p/kopi-tanpa-gula/', { page: landing });
    page.reportCart('syrup'); page.reportCart('drops'); await settle();
    page = await openPage(browser, tab, '/catalog/');
    page.reportCart('maple-topping');
    page.reportCheckout([{ productSlug: 'syrup' }], ''); page.reportCheckout([{ productSlug: 'syrup' }], undefined); await settle();
    page.reportCheckout([{ productSlug: 'syrup' }, { productSlug: 'drops' }], 'ZERO-1'); await settle();
    const sent = await events(browser);
    assert.deepEqual(sent.map((event) => event.event), ['visit', 'cart', 'checkout']);
    assert.deepEqual(Object.keys(sent[0]), ['event', 'link', 'page', 'brand', 'mark']);
    assert.ok(sent.every((event) => event.link === 'k7m2qd' && event.page === 'landing/kopi-tanpa-gula' && event.brand === 'zero' && event.mark === sent[0].mark));
    assert.match(sent[0].mark, /^[0-9a-z]{16,24}$/);
    assert.ok(browser.beacons.every(({ target, blob }) => target === COLLECT && blob.type === 'text/plain'));
    assert.deepEqual(browser.requests, [], 'The page of the Marketing app already carried the address.');
    await openPage(browser, {}, '/p/kopi-tanpa-gula/', { page: landing });
    assert.notEqual((await events(browser)).at(-1).mark, sent[0].mark, 'Another tab is another visit.');
  },

  async 'every product counts for its own brand'() {
    const browser = createBrowser();
    const page = await openPage(browser, {}, '/p/serat-harian/', { page: { ...landing, mkPage: 'landing/serat-harian', mkBrand: 'zfit' } });
    for (const slug of ['fiber-syrup', 'syrup', 'acvs', 'drops']) page.reportCart(slug);
    page.reportProduct('acvs');
    page.reportCheckout([{ productSlug: 'syrup' }, { productSlug: 'fiber-syrup' }, { productSlug: 'acvs' }], 'ZERO-2'); await settle();
    assert.deepEqual((await events(browser)).map(({ event, brand, link }) => `${event}:${brand}:${link}`), ['visit:zfit:', 'cart:zfit:', 'visit:zero:', 'cart:zero:', 'product:zfit:', 'checkout:zero:', 'checkout:zfit:'],
      'Every brand that has a cart or an order also has the visit.');
  },

  async 'a visit counts where it starts, and what follows for the landing page that was opened last'() {
    const browser = createBrowser({ site: ON });
    const tab = {};
    let page = await openPage(browser, tab, '/p/kopi-tanpa-gula/', { page: landing });
    page = await openPage(browser, tab, '/catalog/');
    page.reportCart('acvs'); page.reportCart('syrup'); await settle();
    page = await openPage(browser, tab, '/p/serat-harian/', { page: { ...landing, mkPage: 'landing/serat-harian', mkBrand: 'zfit' } });
    page.reportCheckout([{ productSlug: 'acvs' }], 'ZERO-5'); await settle();
    assert.deepEqual(await lines(browser), ['visit zero landing/kopi-tanpa-gula', 'visit zfit', 'cart zfit landing/kopi-tanpa-gula', 'cart zero landing/kopi-tanpa-gula', 'checkout zfit landing/serat-harian']);
  },

  async 'a page counts a person and an order once, also when both brands are in it'() {
    const browser = createBrowser({ site: ON });
    const tab = {};
    let page = await openPage(browser, tab, '/p/kopi-tanpa-gula/', { page: landing });
    page.reportCart('acvs'); page.reportCart('syrup'); await settle();
    page.reportCheckout([{ productSlug: 'acvs' }, { productSlug: 'syrup' }], 'ZERO-6'); await settle();
    page = await openPage(browser, tab, '/p/kopi-tanpa-gula/', { page: landing, type: 'reload' });
    await settle();
    const seen = await lines(browser);
    assert.deepEqual(seen.filter((line) => /^(?:visit|checkout)/.test(line)), ['visit zero landing/kopi-tanpa-gula', 'visit zfit', 'checkout zfit landing/kopi-tanpa-gula', 'checkout zero']);
  },

  async 'a button that leads straight to a marketplace or to WhatsApp counts here'() {
    const browser = createBrowser();
    const handoff = (href) => {
      const link = new URL(href, 'https://zerofoods.id');
      return { hostname: link.hostname, addEventListener: (type, listener) => { link[type] = listener; }, press: () => link.click() };
    };
    const [shop, chat, short] = ['https://www.tokopedia.com/zero', 'https://wa.me/6285842833973', '/go/k7m2qd'].map(handoff);
    await openPage(browser, {}, '/p/serat-harian/', { page: { ...landing, mkPage: 'landing/serat-harian', mkBrand: 'zfit' }, handoffs: [shop, chat, short] });
    for (const button of [shop, shop, chat, short]) button.press();
    await settle();
    assert.deepEqual(await lines(browser), ['visit zfit landing/serat-harian', ...Array(3).fill('handoff zfit landing/serat-harian')], 'The server already counts the way over /go/.');
  },

  async 'other pages ask this website once per tab where to report'() {
    const browser = createBrowser({ site: ON });
    const tab = {};
    await openPage(browser, tab, '/zfit/?mk=k7m2qd');
    await openPage(browser, tab, '/catalog/');
    const page = await openPage(browser, tab, '/catalog/');
    page.reportCart('syrup'); await settle();
    assert.deepEqual(browser.requests, ['/mk/site.json']);
    assert.deepEqual(await lines(browser), ['visit zfit', 'product zfit', 'visit zero', 'cart zero'], 'One visit for each brand, however many pages follow.');
    await openPage(browser, tab, '/?mk=w4x5yz');
    const sent = await events(browser);
    assert.deepEqual([sent.length, sent.at(-1).event, sent.at(-1).link], [5, 'visit', 'w4x5yz'], 'A different campaign link starts a new visit.');
    assert.notEqual(sent.at(-1).mark, sent[0].mark);
  },

  async 'without Marketing, or with Marketing down, the shop does not notice'() {
    for (const status of [200, 404, 500, 0]) {
      const browser = createBrowser({ site: { status, body: { ok: false } } });
      const tab = {};
      let page = await openPage(browser, tab, '/?mk=k7m2qd');
      page = await openPage(browser, tab, '/catalog/');
      page.reportCart('syrup'); page.reportCheckout([{ productSlug: 'syrup' }], 'ZERO-3'); await settle();
      assert.equal(browser.beacons.length, 0);
      assert.equal(page.getAttribution().link, 'k7m2qd', 'The order still carries the campaign link.');
      if (status) assert.equal(browser.requests.length, 1, 'One question per tab is enough.');
    }
  },

  async 'nothing about a person is stored or sent'() {
    const browser = createBrowser();
    const page = await openPage(browser, {}, '/p/kopi-tanpa-gula/?mk=k7m2qd&email=budi@example.com&phone=081234567890&token=secret', { page: landing, referrer: 'https://mail.example.com/inbox/budi@example.com' });
    page.reportCheckout([{ productSlug: 'syrup', customer: 'Budi' }], 'ZERO-4'); await settle();
    const everything = JSON.stringify([...browser.local.values, await events(browser), plain(page.getAttribution())]);
    assert.doesNotMatch(everything, /budi|0812|secret|inbox|ZERO-4/i);
  },
};

for (const [name, test] of Object.entries(tests)) {
  now = START;
  await test();
  console.log(`ok - ${name}`);
}
console.log(`Attribution: ${Object.keys(tests).length} checks passed.`);
