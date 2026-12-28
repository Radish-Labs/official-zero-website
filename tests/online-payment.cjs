// Paying online, from the cart to "Payment received", in a real browser with the size of a desktop and of a phone.
// Nothing outside this computer is contacted: the shop's server and the payment page are small stand-ins (at the end of this file),
// and every other address is blocked. The site is built twice into a temporary folder: with online payment, and without it.
//
//   npm run test:online-payment            ZERO_TEST_SHOTS=/some/folder also saves a picture of every step.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.ZERO_TEST_PORT || 4910);
const [site, whatsappSite, server, bank] = [port, port + 1, port + 2, port + 3].map((number) => `http://127.0.0.1:${number}`);
const shots = process.env.ZERO_TEST_SHOTS || '';
const executablePath = process.env.CHROMIUM_PATH || undefined;
const hasCampaigns = fs.existsSync(path.join(root, 'zero-attribution.js'));

const DEVICES = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const CUSTOMER = { name: 'Sari Dewi', phone: '0812 3456 7890', email: 'sari@example.com', address: 'Jl. Contoh No. 12, RT 03/RW 05' };
const SYRUP = {
    item_key: 'syrup:plain:250ml', product_slug: 'syrup', product_name: 'ZERO Syrup', option_id: 'plain', option_name: 'Plain', size_id: '250ml',
    size_label: '250ml', price: 45000, sale_price: 40500, sku_code: 'SKU-PLAIN-250', sku_linked: true, status: 'active', available: true, stock: 20,
    discount: { type: 'percent', amount: 10 },
};
const HAZELNUT = { ...SYRUP, item_key: 'syrup:hazelnut:250ml', option_id: 'hazelnut', option_name: 'Hazelnut', sku_code: 'SKU-HAZELNUT-250' };
const cartItem = (row, quantity = 1) => ({
    key: `ZERO-SYRUP-${row.option_id.toUpperCase()}-250ML`, itemKey: row.item_key, sku: row.sku_code, productSlug: 'syrup', productName: 'ZERO Syrup',
    optionId: row.option_id, optionName: row.option_name, sizeId: '250ml', sizeLabel: '250ml', label: `ZERO Syrup - ${row.option_name} - 250ml`,
    price: row.sale_price, basePrice: row.price, discount: row.discount, quantity,
});
// Words of the companies behind the scenes. Customers never have to read them.
const INSIDE_WORDS = /callback|webhook|biteship|sandbox|verified|duitku/i;

const shop = createShop();
const bankPages = createBank();
let browser;
let device = 'desktop';

/** A new visitor. The cart is filled the way the shop fills it, and only this computer can be reached. */
const visit = async ({ language = 'en', cart = [cartItem(SYRUP)], customer = null } = {}) => {
    shop.reset();
    const context = await browser.newContext({ ...DEVICES[device], reducedMotion: 'reduce' });
    await context.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
    await context.addInitScript(([lang, items, saved]) => {
        localStorage.setItem('zero_language_v1', lang);
        localStorage.setItem('zero_language_manual_v1', 'true');
        if (localStorage.getItem('test_started')) return;
        localStorage.setItem('test_started', 'yes');
        localStorage.setItem('zero_products_cart_v1', JSON.stringify(items));
        if (saved) localStorage.setItem('zero_products_customer_v1', JSON.stringify(saved));
    }, [language, cart, customer]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return {
        context,
        page,
        async close() {
            assert.deepEqual(errors, [], 'no script errors');
            await context.close();
        },
    };
};

const picture = async (page, name) => {
    if (!shots) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(shots, `${device}-${name}.png`) });
};

const cartOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('zero_products_cart_v1') || '[]').map((item) => [item.optionId, item.quantity]));
const text = (page, selector) => page.locator(selector).innerText();
const heading = (page, words) => page.getByRole('heading', { level: 1, name: words, exact: true }).waitFor();
const payButton = (page) => page.locator('#zero-online-pay');
const waitForTotal = (page, amount) => page.waitForFunction((label) => document.querySelector('#zero-online-pay').textContent.endsWith(label), amount);

const openCheckout = async (page, address = `${site}/catalog/`) => {
    if (address) await page.goto(address);
    await page.locator('#syrup-cart-bubble').click();
    await page.waitForFunction(() => document.querySelector('#zero-cart-refresh-status').textContent === '');
    await page.locator('#zero-cart-checkout').click();
    await page.locator('#zero-checkout-dialog[open]').waitFor();
};

const fillIn = async (page) => {
    await page.locator('#zero-cart-full-name').fill(CUSTOMER.name);
    await page.locator('#zero-cart-phone').fill(CUSTOMER.phone);
    await page.locator('#zero-cart-email').fill(CUSTOMER.email);
    await page.locator('#zero-cart-address').fill(CUSTOMER.address);
    await page.locator('#zero-cart-area-search').fill('Ngaglik');
    await page.getByRole('option', { name: /Ngaglik, Sleman/ }).click();
};

/** Everybody can read, reach and press it: no inside words, nothing cut off at the side, buttons of at least 44 pixels. */
const checkLooks = async (page, where, name) => {
    const problems = await page.locator(where).evaluate((element) => {
        const isShown = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
        const small = [...element.querySelectorAll('button, a, input[type=text], input[type=tel], input[type=email], label:has(input[type=radio])')].filter(isShown)
            .map((node) => [node.id || node.textContent.trim(), Math.round(node.getBoundingClientRect().height)]).filter(([, height]) => height < 44);
        const wide = [...element.querySelectorAll('*')].filter(isShown).filter((node) => {
            const box = node.getBoundingClientRect();
            return box.left < -0.5 || box.right > document.documentElement.clientWidth + 0.5;
        }).map((node) => node.id || node.className || node.tagName);
        return { small, wide, isScrolling: document.documentElement.scrollWidth > window.innerWidth };
    });
    assert.deepEqual(problems, { small: [], wide: [], isScrolling: false }, `${device}: ${name}`);
    assert.doesNotMatch(await text(page, where), INSIDE_WORDS, `${device}: ${name}`);
    assert.doesNotMatch(await text(page, where), /undefined|null|NaN|\[object/, `${device}: ${name}`);
};

const steps = {
    async 'order, pay, "Payment received", cart empty'() {
        const { page, context, close } = await visit({ cart: [cartItem(SYRUP, 2)] });
        await openCheckout(page, `${site}/catalog/?utm_source=instagram&utm_medium=paid_social&utm_campaign=ZFM-7K2QXA`);
        await picture(page, 'checkout-1-empty');
        await checkLooks(page, '#zero-checkout-dialog', 'empty checkout');
        await payButton(page).click();
        assert.equal(await text(page, '#zero-cart-customer-error'), 'Please add your full name.');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'zero-cart-full-name', 'the first missing field gets the focus');
        assert.equal(shop.count('checkout'), 0);

        await page.locator('#zero-cart-area-search').fill('Ngaglik');
        await page.getByRole('option', { name: /Ngaglik, Sleman/ }).waitFor();
        await picture(page, 'checkout-2-district');
        await fillIn(page);
        await waitForTotal(page, 'Rp91.000');
        assert.equal(await payButton(page).innerText(), 'Pay Rp91.000');
        assert.equal(await text(page, '#zero-online-receiver'), 'Payment runs through DOKU. EZkart receives it for ZERO Foods.');
        assert.equal(await page.locator('.zero-commerce-rate').count(), 4, 'a short list of couriers');
        assert.equal(await page.locator('.zero-commerce-rate').first().locator('input').isChecked(), true, 'the cheapest courier is chosen');
        await page.locator('.zero-commerce-rate', { hasText: 'JNE Reguler' }).click();
        await waitForTotal(page, 'Rp99.000');
        assert.deepEqual((await text(page, '#zero-cart-commerce-total')).split(/\s*\n\s*/), ['Products', 'Rp81.000', 'Shipping', 'Rp18.000', 'Total', 'Rp99.000']);
        await checkLooks(page, '#zero-checkout-dialog', 'filled checkout');
        await picture(page, 'checkout-3-filled');
        await page.locator('#zero-cart-commerce-total').scrollIntoViewIfNeeded();
        await picture(page, 'checkout-4-total');

        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        assert.equal(context.pages().length, 1, 'the payment page opens in the same tab');
        const [order] = shop.orders.values();
        const { body, key } = shop.last('checkout');
        assert.equal(key, body.idempotency_key);
        assert.deepEqual(body.items, [{ item_key: SYRUP.item_key, sku: SYRUP.sku_code, quantity: 2 }]);
        assert.deepEqual(body.customer, CUSTOMER);
        assert.equal(body.quote_token, 'quote-jne-reg-18000');
        if (hasCampaigns) assert.equal(body.attribution?.campaign, 'ZFM-7K2QXA', 'the campaign goes along');

        await page.locator('#later').click();
        await heading(page, 'Waiting for your payment');
        assert.match(await text(page, '#payment-message'), /^Please pay before \d\d:\d\d\. Already paid\?/);
        assert.match(await text(page, '#payment-details'), /To pay\s+Rp99\.000\s+Order number\s+ZF-TEST-1\s+Courier\s+JNE Reguler/);
        assert.equal(await text(page, '#payment-receiver'), 'Payment runs through DOKU. EZkart receives it for ZERO Foods.');
        assert.deepEqual(await cartOf(page), [['plain', 2]], 'the cart stays until the payment is confirmed');
        await checkLooks(page, 'body', 'waiting');
        await picture(page, 'status-waiting');

        await page.getByRole('link', { name: 'Continue to payment' }).click();
        await page.waitForURL(`${bank}/**`);
        await page.locator('#pay').click();
        await heading(page, 'Payment received. Thank you!');
        assert.match(await text(page, '#payment-message'), /We are packing your order\. JNE Reguler brings it to the address you gave us\. Your tracking number will appear on this page\./);
        assert.match(await text(page, '#payment-details'), /Paid\s+Rp99\.000\s+Order number\s+ZF-TEST-1\s+Courier\s+JNE Reguler/);
        assert.deepEqual(await cartOf(page), []);
        await checkLooks(page, 'body', 'paid');
        await picture(page, 'status-paid');
        order.waybill = 'JNE0012345678';
        await page.getByText('JNE0012345678').waitFor();
        await picture(page, 'status-paid-tracking');

        // Opening the page again later must not empty a new cart.
        await page.evaluate((items) => localStorage.setItem('zero_products_cart_v1', JSON.stringify(items)), [cartItem(HAZELNUT)]);
        await page.reload();
        await heading(page, 'Payment received. Thank you!');
        assert.deepEqual(await cartOf(page), [['hazelnut', 1]]);

        await page.getByRole('link', { name: 'Back to the shop' }).click();
        await page.waitForURL(`${site}/`);
        await page.locator('#syrup-cart-bubble').waitFor();
        assert.equal(shop.orders.size, 1);
        await close();
    },

    async 'failed, then "Pay again"'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        await payButton(page).click();
        await page.locator('#fail').click();
        await heading(page, 'The payment did not go through');
        await checkLooks(page, 'body', 'failed');
        await picture(page, 'status-failed');
        assert.deepEqual(await cartOf(page), [['plain', 1]]);

        shop.switches.payAgain = 'cannot_check';
        await page.getByRole('button', { name: 'Pay again' }).click();
        await page.getByText('We cannot check your last payment right now.').waitFor();
        shop.switches.payAgain = '';
        const first = page.url();
        await page.getByRole('button', { name: 'Pay again' }).dblclick();
        await page.waitForURL(`${bank}/**`);
        assert.notEqual(page.url(), first);
        assert.equal(shop.count('pay_again'), 2, 'a double click opens one page');
        await page.locator('#pay').click();
        await heading(page, 'Payment received. Thank you!');
        assert.deepEqual(await cartOf(page), []);
        assert.equal(shop.orders.size, 1, 'still the same order');
        await close();
    },

    async 'the time to pay runs out'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        await payButton(page).click();
        await page.locator('#expire').click();
        await heading(page, 'The time to pay has run out');
        await checkLooks(page, 'body', 'run out');
        await picture(page, 'status-run-out');
        await page.getByRole('button', { name: 'Pay again' }).click();
        await page.waitForURL(`${bank}/**`);
        await page.locator('#expire').click();
        await heading(page, 'The time to pay has run out');

        // After a day the order is closed for good, and the same cart makes a new order.
        const [order] = shop.orders.values();
        order.isTooOld = true;
        await page.reload();
        await page.getByText('This order can no longer be paid. Please order again. Your cart is still there.').waitFor();
        await picture(page, 'status-closed');
        await page.getByRole('link', { name: 'Order again' }).click();
        await openCheckout(page, '');
        await waitForTotal(page, 'Rp50.500');
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        assert.equal(shop.orders.size, 2);
        await close();
    },

    async 'without an answer about who receives the money there is no line, and paying still works'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.optionsFail = true;
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        assert.equal(await page.locator('#zero-online-receiver').isVisible(), false);
        assert.doesNotMatch(await text(page, '#zero-checkout-dialog'), /DOKU|EZkart/);
        await picture(page, 'checkout-no-receiver');
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        await close();
    },

    async 'online payment is switched off on the server'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.isOff = true;
        await openCheckout(page);
        await page.getByText('Online payment is not available right now.').waitFor();
        assert.match(await page.getByRole('link', { name: 'Message us on WhatsApp' }).getAttribute('href'), /^https:\/\/api\.whatsapp\.com\/send\?phone=6285842833973&/);
        await payButton(page).click();
        assert.equal(shop.count('checkout'), 0);
        await picture(page, 'checkout-switched-off');
        await close();
    },

    async 'the shop cannot be reached'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.isDown = true;
        await openCheckout(page);
        await page.locator('#zero-cart-get-rates').waitFor();
        await payButton(page).click();
        await page.waitForFunction(() => document.querySelector('#zero-cart-customer-error').textContent === 'The shipping prices did not load.');
        await picture(page, 'checkout-no-prices');
        shop.switches.isDown = false;
        await (device === 'phone' ? payButton(page) : page.locator('#zero-cart-get-rates')).click(); // Both ask for the prices once more.
        await waitForTotal(page, 'Rp50.500');
        assert.equal(await page.locator('#zero-cart-customer-error').isVisible(), false);

        shop.switches.isDown = true;
        await payButton(page).click();
        await page.getByText('We could not reach the shop. Nothing has been paid.').waitFor();
        await picture(page, 'checkout-unreachable');
        await checkLooks(page, '#zero-checkout-dialog', 'unreachable');
        shop.switches.isDown = false;
        shop.switches.checkout = 'payment_unavailable';
        await payButton(page).click();
        await page.getByText('The payment page did not open. Nothing has been paid. Please try again.').waitFor();
        shop.switches.checkout = '';
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        assert.equal(shop.orders.size, 1, 'the second try continues the same order');

        shop.switches.isDown = true;
        await page.locator('#later').click();
        await heading(page, 'We cannot check your payment right now');
        await checkLooks(page, 'body', 'unreachable');
        await picture(page, 'status-unreachable');
        shop.switches.isDown = false;
        await page.getByRole('button', { name: 'Try again' }).click();
        await heading(page, 'Waiting for your payment');
        // Later on, a lost connection does not take away what is known.
        shop.switches.isDown = true;
        await page.getByText('No connection right now. The last known state is shown.').waitFor();
        await heading(page, 'Waiting for your payment');
        await picture(page, 'status-connection-lost');
        await close();
    },

    async 'one order: double click, reload while ordering, and the way back'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.delay = 5000; // Long enough to press again and to reload before the answer comes.
        await openCheckout(page);
        await page.locator('.zero-commerce-rate', { hasText: 'JNE Reguler' }).click();
        await waitForTotal(page, 'Rp58.500');
        await payButton(page).dblclick();
        assert.equal(await payButton(page).innerText(), 'Opening the payment page…');
        await picture(page, 'checkout-busy');
        await shop.until('checkout');
        await payButton(page).click({ force: true });
        assert.equal(shop.count('checkout'), 1, 'one request for a double click');

        await page.reload();
        await openCheckout(page, '');
        await waitForTotal(page, 'Rp58.500'); // The courier is still the one that was chosen.
        shop.switches.delay = 0;
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        assert.equal(shop.count('checkout'), 2);
        assert.equal(shop.orders.size, 1, 'a reload continues the same order');

        // Back, and then paying again: the same order once more, with its own payment page.
        await page.goBack();
        await openCheckout(page, '');
        await waitForTotal(page, 'Rp58.500');
        await payButton(page).click();
        await heading(page, 'Waiting for your payment');
        assert.equal(shop.orders.size, 1);

        // Another cart is another order.
        await page.goto(`${site}/catalog/`);
        await page.evaluate((items) => localStorage.setItem('zero_products_cart_v1', JSON.stringify(items)), [cartItem(SYRUP), cartItem(HAZELNUT)]);
        await openCheckout(page);
        await waitForTotal(page, 'Rp99.000');
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        assert.equal(shop.orders.size, 2);
        assert.equal(new Set([...shop.orders.values()].map((order) => order.token)).size, 2);
        await close();
    },

    async 'prices that changed, products and vouchers that are gone'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        shop.switches.checkout = 'old_quote';
        shop.switches.extraShipping = 2000;
        await payButton(page).click();
        await page.getByText('The price has changed. Please check the new total before you pay.').waitFor();
        await waitForTotal(page, 'Rp52.500');
        assert.equal(shop.orders.size, 0, 'nothing is ordered for an amount the customer has not seen');
        shop.switches.checkout = 'sold_out';
        await payButton(page).click();
        await page.getByText('Something in your cart has just sold out. Please check your cart.').waitFor();
        shop.switches.checkout = 'start_again';
        await payButton(page).click();
        await page.waitForURL(`${bank}/**`);
        const keys = shop.requests.filter((request) => request.action === 'checkout').map((request) => request.key);
        assert.notEqual(keys.at(-1), keys.at(-2), 'an order that can never be paid is replaced by a new one');
        await close();
    },

    async 'test payments say so'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.mode = 'sandbox';
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        const note = 'Test payment: no real money is taken and nothing is sent.';
        assert.equal(await text(page, '#zero-online-test'), note);
        await checkLooks(page, '#zero-checkout-dialog', 'test checkout');
        await picture(page, 'checkout-test');
        await payButton(page).click();
        await page.locator('#pay').click();
        await heading(page, 'Payment received. Thank you!');
        assert.equal(await text(page, '#payment-test'), note);
        assert.match(await text(page, '#payment-message'), /^With a real payment we would now pack the order/);
        await picture(page, 'status-test');
        await close();
    },

    async 'another amount than the order, an unknown order, a link that is cut off'() {
        const { page, close } = await visit();
        shop.orders.set('ZF-TEST-9', { ...shop.createOrder('ZF-TEST-9'), needsHelp: true });
        await page.goto(`${site}/payment-status?order=ZF-TEST-9&token=${shop.orders.get('ZF-TEST-9').token}`);
        await heading(page, 'We need to look at your payment');
        assert.match(await page.getByRole('link', { name: 'Message us on WhatsApp' }).getAttribute('href'), /phone=6285842833973&text=.*ZF-TEST-9/);
        assert.equal(await page.getByRole('button').filter({ hasText: /pay/i }).count(), 0, 'nobody pays twice');
        await checkLooks(page, 'body', 'other amount');
        await picture(page, 'status-other-amount');
        await page.goto(`${site}/payment-status?order=ZF-TEST-9&token=wrong`);
        await heading(page, 'We cannot find this order');
        await checkLooks(page, 'body', 'unknown');
        await picture(page, 'status-unknown');
        const asked = shop.count('status');
        await page.goto(`${site}/payment-status`);
        await heading(page, 'We cannot find this order');
        assert.equal(shop.count('status'), asked);
        await close();
    },

    async 'checks every 5 seconds, after a minute every 30, and never while the page is hidden'() {
        const { page, close } = await visit();
        const order = shop.createOrder('ZF-TEST-7');
        shop.orders.set(order.id, order);
        await page.clock.install();
        await page.goto(`${site}/payment-status?order=${order.id}&token=${order.token}`);
        await heading(page, 'Waiting for your payment');
        const during = async (seconds) => {
            const before = shop.count('status');
            for (let passed = 0; passed < seconds; passed += 5) {
                await page.clock.runFor(5000);
                await page.waitForTimeout(40); // The answer takes real time.
            }
            return shop.count('status') - before;
        };
        const between = (value, low, high, name) => assert(value >= low && value <= high, `${name}: ${value} checks`);
        between(await during(55), 10, 12, 'first minute');
        between(await during(125), 3, 5, 'two minutes later');
        const hide = (isHidden) => page.evaluate((value) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
            document.dispatchEvent(new Event('visibilitychange'));
        }, isHidden);
        await hide(true);
        assert.equal(await during(120), 0, 'no checks while nobody looks');
        const before = shop.count('status');
        order.state = 'paid';
        await hide(false);
        await heading(page, 'Payment received. Thank you!');
        assert.equal(shop.count('status'), before + 1, 'looks right away when somebody comes back');
        await close();
    },

    async 'a server from before these states, and a phone from before 2022'() {
        const { page, context, close } = await visit({ customer: shop.savedCustomer });
        shop.switches.isOldServer = true;
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        assert.equal(await page.locator('#zero-online-receiver').isVisible(), false);
        // iPhones with iOS 15 have no AbortSignal.timeout. The catalogue still needs it, so it is taken away only here.
        await page.evaluate(() => { delete AbortSignal.timeout; });
        await context.addInitScript(() => { if (window.location.pathname.startsWith('/payment-status')) delete AbortSignal.timeout; });
        await payButton(page).click();
        await page.locator('#later').click();
        await heading(page, 'Waiting for your payment');
        shop.orders.get('ZF-TEST-1').state = 'paid';
        await heading(page, 'Payment received. Thank you!');
        assert.deepEqual(await cartOf(page), []);
        await close();
    },

    async 'everything with the keyboard'() {
        const { page, close } = await visit();
        await openCheckout(page);
        const press = (key) => page.keyboard.press(key);
        const isMarked = async (name) => assert.equal(await page.evaluate(() => {
            const element = document.activeElement.closest('.zero-commerce-rate') || document.activeElement;
            const style = getComputedStyle(element);
            return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) || style.boxShadow !== 'none';
        }), true, `you can see where you are: ${name}`);
        await page.waitForFunction(() => document.activeElement.id === 'zero-cart-full-name');
        for (const value of [CUSTOMER.name, CUSTOMER.phone, CUSTOMER.email, CUSTOMER.address, 'Ngaglik']) {
            await isMarked(value);
            await page.keyboard.type(value);
            if (value !== 'Ngaglik') await press('Tab');
        }
        await page.getByRole('option').first().waitFor();
        await press('ArrowDown');
        await isMarked('district');
        await press('Escape');
        assert.equal(await page.locator('#zero-checkout-dialog').getAttribute('open'), '', 'Escape closes only the list');
        assert.equal(await page.getByRole('option').count(), 0);
        await page.keyboard.type(' ');
        await page.getByRole('option').first().waitFor();
        await press('ArrowDown');
        await press('Enter');
        await waitForTotal(page, 'Rp50.500');
        await press('Tab');
        await isMarked('courier');
        await press('ArrowDown');
        await waitForTotal(page, 'Rp58.500');
        await press('Tab');
        await isMarked('more couriers');
        await press('Enter');
        assert.equal(await page.locator('.zero-commerce-rate').count(), 6);
        await press('Tab');
        await isMarked('pay');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'zero-online-pay');
        await press('Enter');
        await page.waitForURL(`${bank}/**`);
        await page.locator('#fail').click();
        await heading(page, 'The payment did not go through');
        assert.equal(await page.locator('#payment-state').getAttribute('role'), 'status', 'changes are read out');
        for (let count = 0; count < 9 && await page.evaluate(() => document.activeElement.textContent) !== 'Pay again'; count += 1) await press('Tab');
        await isMarked('pay again');
        await press('Enter');
        await page.waitForURL(`${bank}/**`);
        await close();
    },

    async 'in Indonesian'() {
        const { page, close } = await visit({ language: 'id' });
        await openCheckout(page);
        await fillIn(page);
        await waitForTotal(page, 'Rp50.500');
        assert.equal(await payButton(page).innerText(), 'Bayar Rp50.500');
        assert.equal(await text(page, '#zero-online-receiver'), 'Pembayaran diproses melalui DOKU. EZkart menerimanya untuk ZERO Foods.');
        assert.match(await text(page, '.zero-commerce-rates'), /4 - 6 hari/);
        await checkLooks(page, '#zero-checkout-dialog', 'Indonesian checkout');
        assert.doesNotMatch(await text(page, '#zero-checkout-dialog'), /address|courier|shipping|payment|your|please/i);
        await picture(page, 'id-checkout');
        await page.locator('#zero-cart-commerce-total').scrollIntoViewIfNeeded();
        await picture(page, 'id-checkout-total');
        await payButton(page).click();
        for (const [button, title, name] of [
            ['#later', 'Menunggu pembayaran Anda', 'waiting'],
            ['#fail', 'Pembayaran belum berhasil', 'failed'],
            ['#expire', 'Waktu pembayaran sudah habis', 'run-out'],
            ['#pay', 'Pembayaran diterima. Terima kasih!', 'paid'],
        ]) {
            await page.locator(button).click();
            await heading(page, title);
            assert.doesNotMatch(await text(page, 'main'), /your|please|payment|order/i);
            assert.equal(await page.evaluate(() => document.documentElement.lang), 'id');
            await checkLooks(page, 'body', `Indonesian: ${name}`);
            await picture(page, `id-status-${name}`);
            if (name === 'waiting') await page.getByRole('link', { name: 'Lanjut ke pembayaran' }).click();
            else if (name !== 'paid') await page.getByRole('button', { name: 'Bayar lagi' }).click();
        }
        await page.locator('#zero-language-toggle').click();
        await heading(page, 'Payment received. Thank you!');
        await close();
    },

    async 'the secret token of an order never reaches the statistics'() {
        const { page, close } = await visit({ customer: shop.savedCustomer });
        await openCheckout(page);
        await waitForTotal(page, 'Rp50.500');
        await payButton(page).click();
        await page.locator('#pay').click();
        await heading(page, 'Payment received. Thank you!');
        const { token } = shop.orders.get('ZF-TEST-1');
        await page.getByRole('link', { name: 'Back to the shop' }).click();
        await page.waitForURL(`${site}/`);
        await shop.untilStatistics((event) => event.event_type === 'page_view' && event.page_path === '/');
        // Even when a statistics script runs on the page itself one day.
        await page.evaluate((address) => window.history.replaceState(null, '', address), `/payment-status?order=ZF-TEST-1&token=${token}#top`);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('zero-commerce-event', { detail: { eventType: 'test' } })));
        const event = await shop.untilStatistics((entry) => entry.event_type === 'test');
        assert.equal(event.page_url, `${site}/payment-status`);
        assert(!JSON.stringify(shop.statistics).includes(token));
        assert.match(JSON.stringify(shop.statistics), /ZF-|checkout_click/, 'the statistics themselves still work');
        await close();
    },

    async 'without the setting people order by WhatsApp, as before'() {
        const { page, context, close } = await visit();
        await context.addInitScript(() => {
            window.open = () => ({ opener: null, close() {}, location: { set href(value) { window.testChat = value; } } });
        });
        await openCheckout(page, `${whatsappSite}/catalog/`);
        assert.equal(await page.locator('#zero-cart-drawer .zero-cart-note').innerText(), 'Checkout opens WhatsApp with your order and total already formatted.');
        assert.deepEqual(await page.locator('#zero-checkout-form :is(input, textarea, button)').evaluateAll((all) => all.map((element) => element.id || element.textContent.trim())),
            ['zero-checkout-close', 'zero-cart-full-name', 'zero-cart-address', 'zero-checkout-cancel', 'Continue to WhatsApp']);
        await picture(page, 'whatsapp-checkout');
        const code = await page.evaluate(async () => (await Promise.all([...document.querySelectorAll('script[src], link[rel=modulepreload]')]
            .map(async (element) => (await fetch(element.src || element.href)).text()))).join(''));
        assert.match(code, /zero-checkout-cancel/);
        assert.doesNotMatch(code, /zero-online-pay/, 'visitors do not load the online checkout');
        await page.getByRole('button', { name: 'Continue to WhatsApp' }).click();
        assert.equal(await text(page, '#zero-cart-customer-error'), 'Please add your full name and delivery address before checkout.');
        await page.locator('#zero-cart-full-name').fill(CUSTOMER.name);
        await page.locator('#zero-cart-address').fill(CUSTOMER.address);
        await page.getByRole('button', { name: 'Continue to WhatsApp' }).click();
        await page.waitForFunction(() => window.testChat);
        const chat = new URL(await page.evaluate(() => window.testChat));
        assert.equal(chat.origin + chat.pathname, 'https://api.whatsapp.com/send');
        assert.match(chat.searchParams.get('text'), /ZF-TEST-WA[\s\S]*40\.500[\s\S]*Sari Dewi/);
        assert.deepEqual(shop.requests.map((request) => request.action), ['whatsapp'], 'nothing about online payment is asked');
        assert.deepEqual(shop.last('whatsapp').body.items, [{ item_key: SYRUP.item_key, sku: SYRUP.sku_code, quantity: 1 }]);
        await close();
    },
};

(async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-online-payment-'));
    const servers = [];
    try {
        const { build } = await import('vite');
        for (const [name, isOnline] of [['online', true], ['whatsapp', false]]) {
            Object.assign(process.env, {
                VITE_ZERO_COMMERCE_ENABLED: String(isOnline),
                VITE_ZERO_COMMERCE_API_URL: `${server}/api/zero-commerce/`,
                VITE_ZERO_ORDER_API_URL: `${server}/api/website-orders/`,
                VITE_ZERO_ANALYTICS_ENDPOINT: `${server}/statistics`,
                VITE_ZERO_INVENTORY_API_BASE_URL: '',
            });
            await build({ root, logLevel: 'error', build: { outDir: path.join(folder, name), emptyOutDir: true, copyPublicDir: false } });
        }
        if (shots) fs.mkdirSync(shots, { recursive: true });
        for (const [listener, number] of [
            [serveSite(path.join(folder, 'online')), port],
            [serveSite(path.join(folder, 'whatsapp')), port + 1],
            [shop.listener, port + 2],
            [bankPages, port + 3],
        ]) {
            const running = http.createServer(listener);
            servers.push(running);
            await new Promise((resolve, reject) => running.once('error', reject).listen(number, '127.0.0.1', resolve));
        }
        // A page can still send something while it closes, and visit() cannot stop that. This way it reaches nobody.
        const nowhere = { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' };
        browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'], proxy: nowhere });
        const only = process.argv[2] || '';
        for (device of Object.keys(DEVICES)) {
            for (const [name, step] of Object.entries(steps)) {
                if (!`${device}: ${name}`.includes(only) || (device === 'phone' && name.includes('keyboard'))) continue;
                const startedAt = Date.now();
                await step().catch((error) => { throw new Error(`${device}: ${name}`, { cause: error }); });
                console.log(`ok  ${device}: ${name} (${((Date.now() - startedAt) / 1000).toFixed(1)} s)`);
            }
        }
        console.log('Online payment checks passed.');
    } finally {
        await browser?.close();
        for (const running of servers) {
            running.closeAllConnections();
            running.close();
        }
        fs.rmSync(folder, { recursive: true, force: true });
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

// ---------------------------------------------------------------------------------------------------------------- stand-ins

/** The built website, with the short addresses it has online: /catalog/ is catalog.html. */
function serveSite(folder) {
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
    return (request, response) => {
        const name = decodeURIComponent(new URL(request.url, site).pathname).replace(/\/$/, '') || '/index';
        if (name === '/api/catalog') {
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ data: [SYRUP, HAZELNUT] }));
            return;
        }
        const file = [path.join(folder, `${name}.html`), path.join(folder, name), path.join(root, 'public', name)]
            .find((candidate) => !path.relative(root, candidate).includes('.env') && fs.existsSync(candidate) && fs.statSync(candidate).isFile());
        response.statusCode = file ? 200 : 404;
        response.setHeader('Content-Type', types[path.extname(file || '')] || 'application/octet-stream');
        if (file) fs.createReadStream(file).pipe(response);
        else response.end();
    };
}

/** The shop's server: the same questions and answers as /api/zero-commerce/ of the Executive dashboard. */
function createShop() {
    const COURIERS = [
        ['jne', 'oke', 'JNE', 'OKE', '4 - 6 days', 10000], ['jne', 'reg', 'JNE', 'Reguler', '2 - 3 days', 18000], ['sicepat', 'reg', 'SiCepat', 'Reguler', '2 - 3 days', 18500],
        ['anteraja', 'reg', 'AnterAja', 'Reguler', '2 - 4 days', 19000], ['jnt', 'ez', 'J&T', 'EZ', '2 - 3 days', 21000], ['grab', 'instant', 'Grab', 'Instant', '1 - 3 hours', 64000],
    ];
    const made = {
        orders: new Map(),
        requests: [],
        statistics: [],
        switches: {},
        savedCustomer: { fullName: CUSTOMER.name, address: CUSTOMER.address, phone: CUSTOMER.phone, email: CUSTOMER.email, areaId: 'AREA-1', areaName: 'Ngaglik, Sleman, DI Yogyakarta. 55581', postalCode: '55581' },
        reset: () => {
            made.orders.clear();
            made.requests.length = 0;
            made.statistics.length = 0;
            made.switches = {};
        },
        count: (action) => made.requests.filter((request) => request.action === action).length,
        last: (action) => made.requests.filter((request) => request.action === action).at(-1),
        until: async (action) => {
            while (!made.count(action)) await new Promise((resolve) => { setTimeout(resolve, 20); });
        },
        untilStatistics: async (isWanted) => {
            for (let tries = 0; tries < 250; tries += 1) {
                const event = made.statistics.find(isWanted);
                if (event) return event;
                await new Promise((resolve) => { setTimeout(resolve, 20); });
            }
            throw new Error('These statistics never came.');
        },
        createOrder: (id, token = randomUUID().repeat(2)) => ({ id, token, total: 58500, courier: 'JNE Reguler', state: 'waiting', page: randomUUID(), waybill: '', minutes: 60 }),
    };

    class Refusal extends Error {
        constructor(status, message, code = '', startAgain = false) {
            super(message);
            this.answer = [status, { ok: false, error: message, ...(code ? { code } : {}), ...(startAgain ? { start_again: true } : {}) }];
        }
    }
    const modeOf = () => made.switches.mode || 'production';
    const isOver = (order) => ['failed', 'expired'].includes(order.state);
    const pageOf = (order) => ({ payment_url: `${bank}/page/${order.page}`, expires_at: new Date(Date.now() + order.minutes * 60000).toISOString() });
    const itemsTotal = (items) => items.reduce((sum, item) => sum + [SYRUP, HAZELNUT].find((row) => row.item_key === item.item_key).sale_price * item.quantity, 0);
    const findOrder = (id, token) => {
        const order = made.orders.get(id);
        if (!order) throw new Refusal(409, 'ZERO commerce order was not found.');
        if (order.token !== token) throw new Refusal(422, 'Order status token is invalid.');
        return order;
    };

    const actions = {
        options: () => {
            if (made.switches.isOldServer) throw new Refusal(404, 'Unknown ZERO commerce action.');
            if (made.switches.optionsFail) throw new Refusal(500, 'ZERO commerce service is unavailable.');
            return { provider: 'doku', paid_through: 'EZkart', mode: modeOf(), enabled: !made.switches.isOff };
        },
        areas: ({ query }) => {
            assert(query.get('q').trim().length >= 3, 'the search starts at three letters');
            return { areas: [
                { id: 'AREA-1', name: 'Ngaglik, Sleman, DI Yogyakarta. 55581', postal_code: '55581', city: 'Sleman', province: 'DI Yogyakarta' },
                { id: 'AREA-2', name: 'Ngaglik, Blitar, Jawa Timur. 66172', postal_code: '66172', city: 'Blitar', province: 'Jawa Timur' },
            ] };
        },
        rates: ({ body }) => {
            assert.equal(body.destination_area_id, 'AREA-1');
            const subtotal = itemsTotal(body.items);
            return { items_subtotal: subtotal, total_weight_grams: 500, rates: COURIERS.map(([company, type, name, service, duration, price]) => {
                const shipping = price + (made.switches.extraShipping || 0);
                return { courier_company: company, courier_type: type, courier_name: name, courier_service_name: service, courier_duration: duration, shipping_price: shipping,
                    payment_total: subtotal + shipping, expires_at: Math.floor(Date.now() / 1000) + 900, quote_token: `quote-${company}-${type}-${shipping}` };
            }) };
        },
        checkout: async ({ body, key }) => {
            const wish = made.switches.checkout;
            if (wish === 'old_quote' || wish === 'sold_out') {
                made.switches.checkout = '';
                throw new Refusal(422, wish === 'old_quote' ? 'Shipping quote expired. Please refresh the rates.' : 'An order item does not have enough stock.');
            }
            if (wish === 'start_again') {
                made.switches.checkout = '';
                throw new Refusal(409, 'This order is more than a day old and prices may have changed. Please order again.', 'order_too_old', true);
            }
            assert(body.public_token.length >= 32 && body.public_token.length <= 150);
            // The order is made first. Then the payment page may still fail, and the next try with the same key continues with this order.
            let order = [...made.orders.values()].find((entry) => entry.key === key);
            const [, company, type, shipping] = body.quote_token.split('-');
            const [, , name, service] = COURIERS.find((entry) => entry[0] === company && entry[1] === type);
            if (!order) {
                order = { ...made.createOrder(`ZF-TEST-${made.orders.size + 1}`, body.public_token), key, total: itemsTotal(body.items) + Number(shipping), courier: `${name} ${service}` };
                made.orders.set(order.id, order);
            }
            if (order.token !== body.public_token) throw new Refusal(409, 'This checkout attempt already exists. Start a new checkout if payment was not opened.');
            if (wish === 'payment_unavailable') throw new Refusal(503, 'The payment page could not be opened. Please try again in a moment.', wish);
            await new Promise((resolve) => { setTimeout(resolve, made.switches.delay || 0); });
            return { checkout: { order_id: order.id, payment_total: order.total, public_token: order.token, mode: modeOf(), ...pageOf(order) } };
        },
        status: ({ query }) => {
            const order = findOrder(query.get('order'), query.get('token'));
            const isPaid = order.state === 'paid';
            const known = { order_id: order.id, payment_status: isPaid ? 'PAID' : order.state === 'failed' ? 'FAILED' : 'PENDING', shipment_status: '', courier: order.courier,
                tracking_id: '', waybill_id: order.waybill, payment_total: order.total, mode: modeOf() };
            if (made.switches.isOldServer) return { order: known };
            return { order: { ...known, state: isPaid && modeOf() === 'sandbox' ? 'test_paid' : order.state, ...pageOf(order), ...(isPaid || isOver(order) || order.needsHelp ? { payment_url: '' } : {}),
                can_pay_again: isOver(order) && !order.isTooOld, needs_help: Boolean(order.needsHelp), paid_through: 'EZkart', provider: 'doku', paid_at: null } };
        },
        pay_again: ({ body }) => {
            const order = findOrder(body.order, body.token);
            if (made.switches.payAgain) throw new Refusal(409, 'We cannot check your last payment right now.', made.switches.payAgain);
            if (order.state === 'paid') throw new Refusal(409, 'This order is already paid.', 'order_paid');
            if (order.isTooOld) throw new Refusal(409, 'This order is more than a day old and prices may have changed. Please order again.', 'order_too_old', true);
            Object.assign(order, { state: 'waiting', page: randomUUID() });
            return { checkout: { order_id: order.id, payment_total: order.total, mode: modeOf(), ...pageOf(order) } };
        },
        whatsapp: ({ body }) => ({ order: { order_id: 'ZF-TEST-WA', net_revenue: itemsTotal(body.items), items: [] } }),
    };

    made.listener = async (request, response) => {
        const url = new URL(request.url, server);
        let sent = '';
        for await (const part of request) sent += part;
        const { origin } = request.headers;
        response.setHeader('Access-Control-Allow-Origin', origin || '*');
        // The same headers as the real server, so that a header it does not allow is noticed here.
        response.setHeader('Access-Control-Allow-Headers', url.pathname === '/api/zero-commerce/' ? 'Content-Type, X-Idempotency-Key' : 'Content-Type, X-Idempotency-Key, Idempotency-Key');
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        if (request.method === 'OPTIONS') return response.writeHead(204).end();
        if (url.pathname === '/statistics') {
            made.statistics.push(JSON.parse(sent));
            return response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        }
        if (made.switches.isDown) return request.socket.destroy();
        const action = url.pathname === '/api/website-orders/' ? 'whatsapp' : url.searchParams.get('action');
        const asked = { action, method: request.method, query: url.searchParams, body: sent ? JSON.parse(sent) : null, key: request.headers['x-idempotency-key'] || '' };
        made.requests.push(asked);
        let answer;
        try {
            assert.equal(origin, action === 'whatsapp' ? whatsappSite : site, 'only our own website may ask');
            answer = [action === 'checkout' ? 201 : 200, { ok: true, ...await actions[action](asked) }];
        } catch (error) {
            if (!(error instanceof Refusal)) console.error(error);
            answer = error instanceof Refusal ? error.answer : [500, { ok: false, error: 'ZERO commerce service is unavailable.' }];
        }
        return response.writeHead(answer[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(answer[1]));
    };
    return made;
}

/** The page of the payment company. Every button brings the customer back to our website, as the real one does. */
function createBank() {
    return (request, response) => {
        const [, , page, result] = request.url.split('/');
        const order = [...shop.orders.values()].find((entry) => entry.page === page);
        if (!order) return response.writeHead(404).end();
        if (result && result !== 'later') order.state = result;
        if (result) return response.writeHead(303, { Location: `${site}/payment-status?${new URLSearchParams({ order: order.id, token: order.token })}` }).end();
        const button = (id, state) => `<form method="post" action="/page/${page}/${state}"><button id="${id}">${id}</button></form>`;
        return response.writeHead(200, { 'Content-Type': 'text/html' })
            .end(`<!doctype html><title>Payment page</title><h1>${order.total}</h1>${button('pay', 'paid')}${button('fail', 'failed')}${button('expire', 'expired')}${button('later', 'later')}`);
    };
}
