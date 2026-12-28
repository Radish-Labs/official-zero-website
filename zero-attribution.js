// Remembers which campaign link brought a visitor, hands it to the checkout and tells
// the Marketing app about visits, carts and checkouts.
// The last campaign link of the past 30 days gets the credit. A direct visit changes nothing.
// Nothing about a person is stored or sent, and nothing here may ever stop the shop.
const STORAGE_KEY = 'mk_attribution_v1';
const VISIT_KEY = 'mk_visit_v1';
const SITE_ENDPOINT = '/mk/site.json';
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const CLOCK_SLACK_MS = 24 * 60 * 60 * 1000;
const LINK_CODE = /^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/;
// Someone may put an e-mail address or a phone number in a campaign field. It is left out.
const PERSONAL = /[^\s@]+@[^\s@]+\.[a-z]{2,}|(?:^|\D)(?:\+?62|0)8\d{7,11}(?!\d)/i;
const ZFIT_PRODUCTS = ['fiber-syrup', 'acvs'];
const PRODUCT_PAGES = { 'zero-syrup': 'zero', 'zero-drops': 'zero', 'zero-maple-topping': 'zero', zfit: 'zfit' };
const ONCE_PER_VISIT = ['visit', 'product', 'cart'];

// Used when the browser blocks storage: the link still counts on this page.
let currentTouches = null;
let currentVisit = null;
let collector = Promise.resolve('');

const clean = (value, length = 120) => {
    // Cut between characters: half an emoji at the end would make the whole order unreadable for the server.
    const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, length).replace(/[\ud800-\udbff]$/, '');
    return PERSONAL.test(text) ? '' : text;
};

const read = (storage, key) => {
    try {
        const value = JSON.parse(window[storage].getItem(key) || 'null');
        return value && typeof value === 'object' ? value : null;
    } catch {
        return null;
    }
};

const write = (storage, key, value) => {
    try {
        window[storage].setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
};

const createMark = () => window.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 24)
    || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

const isFresh = (touch) => {
    const age = Date.now() - Number(touch?.at);
    // The clock of a phone can be ahead when the link is opened, and right again before the order.
    return age > -CLOCK_SLACK_MS && age < KEEP_MS;
};

const referrerHost = () => {
    try {
        const host = new URL(document.referrer).hostname;
        return host === window.location.hostname ? '' : clean(host);
    } catch {
        return '';
    }
};

const readTouch = () => {
    const query = new URLSearchParams(window.location.search);
    const link = String(query.get('mk') || '').trim().toLowerCase();
    const touch = {
        link: LINK_CODE.test(link) ? link : '',
        campaign: clean(query.get('utm_campaign')),
        source: clean(query.get('utm_source')),
        medium: clean(query.get('utm_medium')),
        content: clean(query.get('utm_content')),
        term: clean(query.get('utm_term')),
        landing: clean(window.location.pathname, 200),
        referrer: referrerHost(),
        at: Date.now(),
    };
    return touch.link || touch.campaign ? touch : null;
};

const touchId = (touch) => `${touch.link}|${touch.campaign}`;

const readVisit = () => {
    const saved = read('sessionStorage', VISIT_KEY) || currentVisit;
    return saved?.mark && Array.isArray(saved.sent) && Array.isArray(saved.links)
        ? saved
        : { mark: createMark(), page: '', sent: [], links: [] };
};

// Reloading a page, or going back to it, is not another click on its campaign link.
const isReplay = (touch, visit) => {
    const type = window.performance?.getEntriesByType?.('navigation')[0]?.type;
    return (type === 'reload' || type === 'back_forward') && visit.links.includes(touchId(touch));
};

// Call this once per page, before analytics starts.
export const captureAttribution = () => {
    try {
        const touch = readTouch();
        if (!touch) return;
        const visit = readVisit();
        if (isReplay(touch, visit)) return;

        const stored = read('localStorage', STORAGE_KEY);
        currentTouches = { last: touch, first: stored?.first || stored?.last || touch };
        write('localStorage', STORAGE_KEY, currentTouches);

        // Another campaign link in the same tab starts a new visit.
        if (visit.links[visit.links.length - 1] !== touchId(touch)) {
            Object.assign(visit, { mark: createMark(), page: '', sent: [], links: [...visit.links, touchId(touch)].slice(-20) });
        }
        currentVisit = visit;
        write('sessionStorage', VISIT_KEY, visit);
    } catch (error) {
        console.warn('ZERO attribution skipped.', error);
    }
};

// The "attribution" field of an order. It is undefined when there is nothing to say,
// so JSON.stringify leaves it out and the order looks the same as before.
export const getAttribution = () => {
    try {
        const touches = read('localStorage', STORAGE_KEY) || currentTouches;
        const last = touches?.last;
        if (!isFresh(last) || !(last.link || last.campaign)) return undefined;
        const first = touches.first || last;
        const text = (name) => clean(last[name], name === 'landing' ? 200 : 120);
        return {
            link: text('link'),
            campaign: text('campaign'),
            source: text('source'),
            medium: text('medium'),
            content: text('content'),
            term: text('term'),
            landing: text('landing'),
            referrer: text('referrer'),
            at: Number(last.at),
            first_link: clean(first.link),
            first_at: Number(first.at) || Number(last.at),
        };
    } catch {
        return undefined;
    }
};

const isAddress = (value) => typeof value === 'string' && /^https?:\/\/[^\s]+$/.test(value);
const brandOf = (productSlug) => (ZFIT_PRODUCTS.includes(productSlug) ? 'zfit' : 'zero');

// Where events go. Pages from the Marketing app carry the address. The other pages are plain files,
// so they ask this website once per tab. An empty answer: Marketing is off.
const findCollector = async (page, visit) => {
    if (isAddress(page?.dataset.mkCollect)) return page.dataset.mkCollect;
    if (typeof visit.collector === 'string') return visit.collector;
    const response = await fetch(SITE_ENDPOINT, { headers: { Accept: 'application/json' }, credentials: 'omit', priority: 'low' });
    const site = response.ok ? await response.json() : {};
    return isAddress(site.collect) ? site.collect : '';
};

const report = async (event, brands, start = '') => {
    try {
        const address = await collector;
        if (!address || !navigator.sendBeacon) return;
        const visit = readVisit();
        const link = getAttribution()?.link || '';
        const sent = [...visit.sent];
        const events = [];
        const add = (name, brand, page) => {
            const key = `${name}:${brand}`;
            if (sent.includes(key)) return;
            if (ONCE_PER_VISIT.includes(name)) sent.push(key);
            // An order with both brands is one order of the page, so only the first of the two reports names the page.
            const named = events.some((one) => one.event === name);
            events.push({ event: name, link, page: (!named && page) || '', brand, mark: visit.mark });
        };
        // Both brands have their own numbers. Somebody who comes for ZERO and buys ZFIT is a visitor of ZFIT too,
        // from the first thing of ZFIT that happens. The page where the visit started has counted this person already.
        new Set(brands).forEach((brand) => {
            add('visit', brand, start);
            add(event, brand, visit.page);
        });
        // Without storage nobody could tell a second page from a second visit, so nothing is counted.
        if (!events.length || !write('sessionStorage', VISIT_KEY, { ...visit, sent })) return;
        // text/plain needs no permission request (preflight) from the browser.
        navigator.sendBeacon(address, new Blob([JSON.stringify({ events })], { type: 'text/plain' }));
    } catch {
        // Counting must never interrupt the storefront.
    }
};

// Counts this visit once per tab, a product page when somebody opens one, and the way to a marketplace or WhatsApp.
export const initMarketingReports = () => {
    try {
        const page = document.querySelector('[data-mk-page]');
        const visit = readVisit();
        const start = page?.dataset.mkPage || '';
        if (start) visit.page = start;
        // null: no answer, so the next page asks again.
        collector = findCollector(page, visit).catch(() => null).then((address) => {
            // Keep the answer for the next pages of this tab. While Marketing is off, a visit without a campaign link leaves nothing behind.
            if (address || (address === '' && read('sessionStorage', VISIT_KEY))) write('sessionStorage', VISIT_KEY, { ...readVisit(), page: visit.page, collector: address });
            return address;
        });
        const path = window.location.pathname.split('/')[1];
        const brand = page?.dataset.mkBrand || PRODUCT_PAGES[path] || 'zero';
        report(PRODUCT_PAGES[path] ? 'product' : 'visit', [brand], start);
        // Links to /go/ are counted by the server. The other buttons lead straight to a marketplace or to WhatsApp.
        document.querySelectorAll('[data-mk-handoff]').forEach((link) => link.addEventListener('click', () => {
            if (link.hostname !== window.location.hostname) report('handoff', [brand]);
        }));
    } catch {
        // Counting must never interrupt the storefront.
    }
};

export const reportProduct = (productSlug) => report('product', [brandOf(productSlug)]);

export const reportCart = (productSlug) => report('cart', [brandOf(productSlug)]);

// Only an order that got a number counts. One order can hold products of both brands.
export const reportCheckout = (cart, orderId) => (orderId
    ? report('checkout', cart.map((item) => brandOf(item.productSlug)))
    : undefined);
