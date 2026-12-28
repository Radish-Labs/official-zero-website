// The online part of the checkout dialog: phone, email, district, courier, the total with shipping and the button that opens the
// payment page. zero-products.js owns the cart and the dialog, and uses this only with VITE_ZERO_COMMERCE_ENABLED=true.
import {
    checkoutAttempt, commerceRequest, describeReceiver, forgetAttempt, helpLink, paymentPageUrl, readLastCourier, rememberOrder, say, sayAll,
} from './zero-online-payment.js';

// The campaign link that brought a visitor belongs to the order. When zero-attribution.js is part of this site, it goes along.
const [campaign] = Object.values(import.meta.glob('./zero-attribution.js', { eager: true }));

const SHORT_LIST = 4;
// The server keeps a shipping price for 15 minutes. One minute is left for the way there.
const PRICE_IS_GOOD_MS = 14 * 60 * 1000;
// Where the customer cannot get any further alone, a link to our WhatsApp follows.
const NEEDS_HELP = ['courierNone', 'payOff', 'differsText'];

export const ONLINE_CONTACT_FIELDS = `
    <div class="zero-commerce-contact-fields" data-i18n-skip>
        <label>
            <span data-say="phone"></span>
            <input id="zero-cart-phone" type="tel" autocomplete="tel" maxlength="30" placeholder="0812 3456 7890">
        </label>
        <label>
            <span data-say="email"></span>
            <input id="zero-cart-email" type="email" autocomplete="email" maxlength="128" placeholder="nama@email.com">
        </label>
    </div>`;

export const ONLINE_DELIVERY_FIELDS = `
    <div class="zero-commerce-location" data-i18n-skip>
        <label>
            <span data-say="area"></span>
            <input id="zero-cart-area-search" type="text" enterkeyhint="search" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="zero-cart-area-results" aria-describedby="zero-cart-area-hint" autocomplete="off" maxlength="120" data-say-placeholder="areaExample">
        </label>
        <p id="zero-cart-area-hint" class="zero-commerce-hint" role="status"></p>
        <div id="zero-cart-area-results" class="zero-commerce-area-results" role="listbox" aria-labelledby="zero-cart-area-hint" hidden></div>
    </div>
    <div class="zero-commerce-rates" data-i18n-skip>
        <span id="zero-cart-courier-label" data-say="courier"></span>
        <p id="zero-cart-courier-hint" class="zero-commerce-hint" role="status"></p>
        <button id="zero-cart-get-rates" type="button" class="n-btn" data-say="tryAgain" hidden></button>
        <div id="zero-cart-rate-options" class="zero-commerce-rate-options" role="radiogroup" aria-labelledby="zero-cart-courier-label" tabindex="-1"></div>
        <button id="zero-cart-more-couriers" type="button" class="zero-commerce-more" hidden></button>
    </div>
    <dl id="zero-cart-commerce-total" class="zero-commerce-total" data-i18n-skip hidden></dl>`;

export const ONLINE_PAY_BUTTON = `
    <div class="zero-online-pay" data-i18n-skip>
        <p id="zero-cart-customer-error" class="zero-cart-form-error" role="alert" hidden></p>
        <p id="zero-online-test" class="zero-test-note" data-say="testNote" hidden></p>
        <p id="zero-online-receiver" class="zero-online-receiver" hidden></p>
        <button id="zero-online-pay" type="submit" class="n-btn primary zero-pay-button"></button>
    </div>`;

const courierId = (rate) => `${rate.courier_company || rate.courier_name}:${rate.courier_type || rate.courier_service_name}`;
const courierName = (rate) => `${rate.courier_name} ${rate.courier_service_name}`.trim();

export const createOnlineCheckout = ({ dialog, store, formatPrice, getVoucherCode, saveCustomer, refreshCart, dropVoucher, trackOrder }) => {
    const find = (id) => dialog.querySelector(`#${id}`);
    const nameInput = find('zero-cart-full-name');
    const phoneInput = find('zero-cart-phone');
    const emailInput = find('zero-cart-email');
    const addressInput = find('zero-cart-address');
    const areaInput = find('zero-cart-area-search');
    const areaHint = find('zero-cart-area-hint');
    const areaList = find('zero-cart-area-results');
    const courierHint = find('zero-cart-courier-hint');
    const courierRetry = find('zero-cart-get-rates');
    const courierList = find('zero-cart-rate-options');
    const moreCouriers = find('zero-cart-more-couriers');
    const totals = find('zero-cart-commerce-total');
    const messageLine = find('zero-cart-customer-error');
    const testLine = find('zero-online-test');
    const receiverLine = find('zero-online-receiver');
    const payButton = find('zero-online-pay');

    let area = null;
    let areaWord = 'areaHint';
    let areaQuestion = 0;
    let areaTimer = 0;
    let rates = [];
    let rate = null;
    let itemsTotal = 0;
    let courierWord = 'courierHint';
    let courierQuestion = 0;
    let everyCourier = false;
    let wantedCourier = readLastCourier();
    let askedCart = '';
    let pricedAt = 0;
    let shop = null;
    let shopQuestion = null;
    let paying = false;
    let message = '';
    let messageDetail = '';

    const show = (element, text) => {
        element.textContent = text;
        element.hidden = !text;
    };
    const showWord = (element, word, detail = '') => {
        show(element, [word && say(word), detail].filter(Boolean).join(' '));
        if (!NEEDS_HELP.includes(word)) return;
        const link = document.createElement('a');
        link.href = helpLink();
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = say('messageUs');
        element.append(' ', link);
    };
    const cartContent = () => JSON.stringify([store.getCart().map((item) => [item.itemKey || item.key, item.quantity, item.price]), getVoucherCode()]);
    const cartBody = () => ({
        voucher_code: getVoucherCode(),
        items: store.getCart().map((item) => ({
            item_key: item.itemKey || '',
            sku: item.sku || item.key || '',
            quantity: Number(item.quantity || 0),
        })),
    });

    // Message above the button. It is kept as a word, so that it follows when the language changes. The detail is for whoever is
    // testing: the server only sends one in test mode.
    const tell = (word = '', detail = '') => {
        message = word;
        messageDetail = detail;
        showWord(messageLine, word, detail);
    };

    const showPayButton = () => {
        payButton.textContent = paying ? say('opening') : say('pay', rate ? formatPrice(rate.payment_total) : '');
        // Not "disabled": the button would lose the focus of people who use the keyboard. pay() ignores the second click.
        payButton.setAttribute('aria-disabled', String(paying));
        payButton.setAttribute('aria-busy', String(paying));
    };

    const showShop = () => {
        const isOpen = Boolean(shop) && shop.enabled !== false;
        show(receiverLine, isOpen ? describeReceiver(shop.provider, shop.paid_through) : '');
        testLine.hidden = !isOpen || shop.mode !== 'sandbox';
        if (shop && !isOpen) tell('payOff');
    };

    /** Who takes the payment. Without an answer nothing is said about it, and it is asked again with the next shipping price. */
    const loadShop = () => {
        if (shop || shopQuestion) return;
        shopQuestion = commerceRequest('options', { seconds: 10 })
            .then((answer) => { shop = answer; showShop(); }, () => {})
            .finally(() => { shopQuestion = null; });
    };

    const showTotals = () => {
        totals.hidden = !rate;
        totals.replaceChildren(...(rate ? [['products', itemsTotal], ['shipping', rate.shipping_price], ['total', rate.payment_total]] : []).map(([word, amount]) => {
            const row = document.createElement('div');
            const label = document.createElement('dt');
            const value = document.createElement('dd');
            label.textContent = say(word);
            value.textContent = formatPrice(amount);
            row.append(label, value);
            return row;
        }));
        showPayButton();
    };

    const showCouriers = () => {
        showWord(courierHint, courierWord);
        courierRetry.hidden = courierWord !== 'courierFailed';
        const shown = everyCourier || rates.indexOf(rate) >= SHORT_LIST ? rates : rates.slice(0, SHORT_LIST);
        courierList.replaceChildren(...shown.map((entry) => {
            const label = document.createElement('label');
            const input = document.createElement('input');
            const name = document.createElement('strong');
            const duration = document.createElement('small');
            const price = document.createElement('b');
            label.className = 'zero-commerce-rate';
            input.type = 'radio';
            input.name = 'zero-shipping-rate';
            input.checked = entry === rate;
            name.textContent = courierName(entry);
            duration.textContent = say('duration', String(entry.courier_duration || ''));
            price.textContent = formatPrice(entry.shipping_price);
            input.addEventListener('change', () => {
                rate = entry;
                wantedCourier = courierId(entry);
                tell();
                showTotals();
            });
            label.append(input, name, price, duration);
            return label;
        }));
        show(moreCouriers, shown.length < rates.length ? say('moreCouriers', rates.length - shown.length) : '');
        showTotals();
    };

    /** Asks what shipping costs for this cart and district. The courier that was chosen before stays chosen, else the cheapest. */
    const loadCouriers = async () => {
        courierQuestion += 1;
        const question = courierQuestion;
        askedCart = cartContent();
        rates = [];
        rate = null;
        courierWord = area ? 'courierLoading' : 'courierHint';
        showCouriers();
        if (!area || !store.getCount()) return;
        try {
            const answer = await commerceRequest('rates', {
                method: 'POST',
                seconds: 35,
                body: {
                    ...cartBody(),
                    destination_area_id: area.id,
                    destination_area_name: area.name,
                    destination_postal_code: area.postal_code,
                },
            });
            if (question !== courierQuestion) return;
            rates = answer.rates || [];
            rate = rates.find((entry) => courierId(entry) === wantedCourier) || rates[0] || null;
            itemsTotal = answer.items_subtotal;
            pricedAt = Date.now();
            courierWord = rates.length ? '' : 'courierNone';
        } catch (error) {
            if (question !== courierQuestion) return;
            courierWord = /no shipping services/i.test(error.message) ? 'courierNone' : 'courierFailed';
            if (await explainCart(error)) return;
        }
        // The message above the button may be about the prices, when somebody pressed "Pay" before they were there.
        if (['needCourier', 'courierFailed', 'courierNone'].includes(message)) tell(courierWord);
        showCouriers();
        loadShop();
    };

    /** The cart itself is the problem: a voucher that ended or a product that sold out. */
    const explainCart = async (error) => {
        if (!error.refused) return false;
        if (/voucher/i.test(error.message) && getVoucherCode()) {
            dropVoucher(); // This changes the cart, so new prices are asked right away (cartChanged).
            tell('voucherGone');
            return true;
        }
        if (/stock|inactive|not linked|website price/i.test(error.message)) {
            showCouriers();
            tell('soldOut');
            await refreshCart();
            return true;
        }
        return false;
    };

    const showArea = () => {
        showWord(areaHint, areaWord);
        areaList.hidden = areaWord !== 'areaPick';
        areaInput.setAttribute('aria-expanded', String(!areaList.hidden));
        // On a phone the list would open behind the keyboard or the payment button.
        if (!areaList.hidden) areaInput.parentElement.scrollIntoView({ block: 'start' });
    };

    const chooseArea = (chosen) => {
        area = chosen;
        areaInput.value = chosen.name;
        areaInput.removeAttribute('aria-invalid');
        areaWord = '';
        showArea();
        tell();
        saveCustomer();
        // The chosen button is gone. The next thing to decide is the courier, and no keyboard has to open for that.
        courierList.focus({ preventScroll: true });
        void loadCouriers();
    };

    const searchArea = async (text) => {
        areaQuestion += 1;
        const question = areaQuestion;
        areaWord = 'areaSearching';
        showArea();
        try {
            const { areas = [] } = await commerceRequest('areas', { query: { q: text } });
            if (question !== areaQuestion) return;
            areaList.replaceChildren(...areas.map((entry) => {
                const option = document.createElement('button');
                option.type = 'button';
                option.setAttribute('role', 'option');
                option.textContent = entry.name;
                option.addEventListener('click', () => chooseArea(entry));
                return option;
            }));
            areaWord = areas.length ? 'areaPick' : 'areaNone';
        } catch {
            if (question !== areaQuestion) return;
            areaWord = 'areaFailed';
        }
        showArea();
    };

    areaInput.addEventListener('input', () => {
        window.clearTimeout(areaTimer);
        areaQuestion += 1; // An answer that is still on its way is about the old text.
        areaWord = 'areaHint';
        showArea();
        if (area) {
            area = null;
            saveCustomer();
            void loadCouriers();
        }
        const text = areaInput.value.trim();
        if (text.length >= 3) areaTimer = window.setTimeout(searchArea, 400, text);
    });

    // Arrow keys walk through the found districts, Escape closes only the list.
    const walkAreas = (event) => {
        if (areaList.hidden) return;
        const options = [...areaList.children];
        const place = options.indexOf(document.activeElement);
        if (event.key === 'ArrowDown') (options[place + 1] || options[place]).focus();
        else if (event.key === 'ArrowUp' && place >= 0) (options[place - 1] || areaInput).focus();
        else if (event.key === 'Escape') {
            areaWord = 'areaHint';
            areaInput.focus();
            showArea();
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };
    areaInput.addEventListener('keydown', (event) => {
        // Enter in the search box is for searching, not for paying.
        if (event.key === 'Enter') event.preventDefault();
        walkAreas(event);
    });
    areaList.addEventListener('keydown', walkAreas);
    [nameInput, phoneInput, emailInput, addressInput].forEach((input) => input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        tell();
        saveCustomer();
    }));
    courierRetry.addEventListener('click', () => void loadCouriers());
    moreCouriers.addEventListener('click', () => {
        everyCourier = true;
        showCouriers();
        courierList.querySelectorAll('input')[SHORT_LIST]?.focus();
    });

    const findMissing = (customer) => [
        [customer.fullName.length > 1, 'needName', nameInput],
        [customer.phone.replace(/\D/g, '').length >= 8, 'needPhone', phoneInput],
        [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customer.email), 'needEmail', emailInput],
        [customer.address.length >= 5 && /[\p{L}\p{N}]/u.test(customer.address), 'needAddress', addressInput],
        [area, 'needArea', areaInput],
        [rate, courierWord === 'courierNone' ? courierWord : 'needCourier', null],
    ].find(([isThere]) => !isThere);

    /** New shipping prices. True when the total is still the one the customer has seen. */
    const refreshPrices = async () => {
        const seen = rate?.payment_total;
        await loadCouriers();
        if (rate && rate.payment_total === seen) return true;
        if (rate) tell('priceChanged');
        else if (!message) tell(courierWord);
        return false;
    };

    const createOrder = (attempt, customer) => commerceRequest('checkout', {
        method: 'POST',
        seconds: 60,
        idempotencyKey: attempt.key,
        body: {
            ...cartBody(),
            idempotency_key: attempt.key,
            public_token: attempt.token,
            quote_token: rate.quote_token,
            customer: { name: customer.fullName, phone: customer.phone, email: customer.email, address: customer.address },
            attribution: campaign?.getAttribution(),
        },
    });

    const explain = async (error) => {
        if (await explainCart(error)) return;
        if (error.code === 'cannot_check') tell('cannotCheck');
        else if (error.code === 'needs_help') tell('differsText');
        else if (error.refused && /address, phone/i.test(error.message)) tell('checkDetails');
        else if (error.refused && /not enabled/i.test(error.message)) tell('payOff');
        else tell(error.status ? 'payPageFailed' : 'noConnection', error.detail);
    };

    // Everything that makes an order this order and no other one.
    const describeOrder = (customer) => ({
        items: store.getCart().map((item) => [item.itemKey || item.key, Number(item.quantity)]),
        area: area.id,
        courier: courierId(rate),
        total: rate.payment_total,
        customer: [customer.fullName, customer.phone, customer.email, customer.address],
    });

    /** Makes the order and opens the payment page in this tab: phones block a second window. */
    const pay = async () => {
        if (paying) return;
        if (shop?.enabled === false) {
            tell('payOff');
            return;
        }
        const customer = saveCustomer();
        const missing = findMissing(customer);
        [nameInput, phoneInput, emailInput, addressInput, areaInput].forEach((input) => input.removeAttribute('aria-invalid'));
        if (missing) {
            tell(missing[1]);
            missing[2]?.setAttribute('aria-invalid', 'true');
            missing[2]?.focus();
            if (!missing[2]) courierList.parentElement.scrollIntoView({ block: 'start' });
            if (courierWord === 'courierFailed' && !missing[2]) void loadCouriers();
            return;
        }

        paying = true;
        let leaving = false;
        tell();
        showPayButton();
        const leave = (address) => {
            leaving = true;
            window.location.assign(address);
        };
        try {
            if (Date.now() - pricedAt > PRICE_IS_GOOD_MS && !(await refreshPrices())) return;
            const cart = store.getCart();
            let attempt = checkoutAttempt(describeOrder(customer));
            if (attempt.order) {
                // Ordered already and then came back: the payment page knows whether it is paid.
                leave(paymentPageUrl(attempt.order, attempt.token));
                return;
            }
            let answer;
            try {
                answer = await createOrder(attempt, customer);
            } catch (error) {
                // The price is too old, or this order can never be paid. Then once more, but only for the amount the customer has seen.
                const isOldPrice = error.refused && /quote|refresh the rates/i.test(error.message);
                if (!isOldPrice && !error.startAgain) throw error;
                if (error.startAgain) forgetAttempt();
                if (!(await refreshPrices())) return;
                attempt = checkoutAttempt(describeOrder(customer));
                answer = await createOrder(attempt, customer);
            }
            const { order_id: orderId, payment_url: address } = answer.checkout;
            rememberOrder(attempt, orderId, cart);
            trackOrder(cart, orderId);
            void campaign?.reportCheckout(cart, orderId);
            // An order without a payment page is not lost: our own page can open one.
            leave(/^https?:\/\//.test(address) ? address : paymentPageUrl(orderId, attempt.token));
        } catch (error) {
            console.warn('ZERO online checkout:', error);
            await explain(error);
        } finally {
            paying = leaving;
            showPayButton();
        }
    };

    // "Back" on the payment page can bring this page back exactly as it was left, with the button still busy.
    window.addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        paying = false;
        showPayButton();
    });

    window.addEventListener('zero-language-change', () => {
        sayAll(document);
        tell(message, messageDetail);
        showShop();
        showArea();
        showCouriers();
    });

    sayAll(document);
    showCouriers();
    showArea();

    return {
        /** What only the online checkout asks for. It is stored with the rest of the customer's details in this browser. */
        getDetails: () => ({
            phone: phoneInput.value.trim(),
            email: emailInput.value.trim(),
            areaId: area?.id || '',
            areaName: area?.name || '',
            postalCode: area?.postal_code || '',
        }),
        open: (saved) => {
            phoneInput.value = saved.phone;
            emailInput.value = saved.email;
            area = saved.areaId ? { id: saved.areaId, name: saved.areaName, postal_code: saved.postalCode } : null;
            areaInput.value = area?.name || '';
            areaWord = area ? '' : 'areaHint';
            everyCourier = false;
            showArea();
            tell();
            loadShop();
            void loadCouriers();
            // Everything filled in already? Then no keyboard has to cover the total on a phone.
            window.requestAnimationFrame(() => [nameInput, phoneInput, emailInput, addressInput, areaInput].find((input) => !input.value.trim())?.focus());
        },
        /** Shipping prices belong to one cart. When it changed, for example in another tab, they are asked again. */
        cartChanged: () => {
            if (dialog.open && askedCart !== cartContent()) void loadCouriers();
        },
        pay,
    };
};
