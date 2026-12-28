// The page a customer comes back to after paying. Coming back proves nothing: whether the order is paid is asked from the shop's
// server, again and again while the customer waits. The address holds the order number and its private token, so a reload is fine.
import { initZeroI18n, getZeroLanguage } from './zero-i18n.js';
import { commerceRequest, describeReceiver, emptyPaidCart, forgetOrder, formatRupiah, hasCart, helpLink, say, sayAll } from './zero-online-payment.js';

const MINUTE = 60 * 1000;
const CLOCK = 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18';
const CHECK = 'M5 13l4.5 4.5L19 7.5';
const ATTENTION = 'M12 7v6M12 17h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18';

const address = new URLSearchParams(window.location.search);
const token = address.get('token') || '';
// Only something that looks like an order number is shown on the page.
const orderId = /^[\w-]{1,60}$/.test(address.get('order') || '') ? address.get('order') : '';
const find = (id) => document.getElementById(id);

let order = null; // The last answer about this order.
let problem = ''; // Why there is no answer: "unreachable" or "unknown".
let notice = ''; // A word for something that went wrong while the page already shows an order.
let isOpening = false; // A new payment page is on its way.
let fastUntil = 0;
let paidUntil = 0;
let timer = 0;
let question = 0;

const formatMoment = (iso) => {
    const moment = new Date(iso);
    const isToday = moment.toDateString() === new Date().toDateString();
    return new Intl.DateTimeFormat(getZeroLanguage() === 'id' ? 'id-ID' : 'en-GB', { timeStyle: 'short', ...(isToday ? {} : { dateStyle: 'medium' }) }).format(moment);
};

const isWebAddress = (text) => /^https?:\/\//.test(text || '');
const isTest = () => order?.mode === 'sandbox' || order?.state === 'test_paid';

const readState = () => {
    if (!order) return problem || 'checking';
    if (order.needs_help) return 'differs';
    if (order.state === 'test_paid') return 'paid';
    // A server from before these states only knows payment_status.
    return order.state || { PAID: 'paid', FAILED: 'failed' }[order.payment_status] || 'waiting';
};

/** What the page says and offers in each state. actions: [word, address or function], the first one is the main button. */
const describe = (state) => {
    if (state === 'checking') return { icon: CLOCK, text: '', actions: [] };
    if (state === 'waiting') {
        return {
            icon: CLOCK,
            text: [order.expires_at && say('payBefore', formatMoment(order.expires_at)), say('waitingText')].filter(Boolean).join(' '),
            actions: isWebAddress(order.payment_url) ? [['continuePayment', order.payment_url]] : [],
        };
    }
    if (state === 'paid') {
        const text = isTest() ? say('paidTestText', order.courier) : [say('paidText', order.courier), !order.waybill_id && say('paidTracking')].filter(Boolean).join(' ');
        return { icon: CHECK, tone: 'good', text, actions: [['backToShop', '/']] };
    }
    if (state === 'failed' || state === 'expired') {
        if (order.can_pay_again) return { icon: state === 'failed' ? ATTENTION : CLOCK, tone: 'stop', text: say(`${state}Text`), actions: [['payAgain', payAgain]] };
        return { icon: ATTENTION, tone: 'stop', text: [say('closedText'), hasCart() && say('cartKept')].filter(Boolean).join(' '), actions: [['orderAgain', '/catalog']] };
    }
    if (state === 'differs') return { icon: ATTENTION, tone: 'stop', text: say('differsText'), actions: [['messageUs', helpLink(orderId)]] };
    if (state === 'unreachable') return { icon: ATTENTION, tone: 'stop', text: say('unreachableText'), actions: [['tryAgain', tryAgain]] };
    return { icon: ATTENTION, tone: 'stop', text: say('unknownText'), actions: [['messageUs', helpLink(orderId)], ['backToShop', '/']] };
};

const createRow = ([word, value, className = '']) => {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    const text = document.createElement('dd');
    row.className = className;
    label.textContent = say(word);
    text.textContent = value;
    row.append(label, text);
    return row;
};

const createAction = ([word, target], index) => {
    const button = document.createElement(typeof target === 'string' ? 'a' : 'button');
    button.className = `n-btn zero-pay-button${index ? '' : ' primary'}`;
    button.textContent = isOpening && word === 'payAgain' ? say('opening') : say(word);
    if (typeof target === 'string') {
        button.href = target;
    } else {
        button.type = 'button';
        button.setAttribute('aria-disabled', String(isOpening));
        button.addEventListener('click', target);
    }
    return button;
};

/** Only touches what changed, so that a screen reader does not read the same page out every five seconds. */
const change = (element, key, value) => {
    if (element[key] !== value) element[key] = value;
};

let shown = '';
let mainAction = '';
const draw = () => {
    const state = readState();
    const { icon, tone = '', text, actions } = describe(state);
    const title = say(`${state}Title`);
    const canPay = actions.some(([word]) => word === 'continuePayment' || word === 'payAgain');
    const rows = order ? [
        [state === 'paid' ? 'amountPaid' : canPay ? 'amountToPay' : 'total', formatRupiah(order.payment_total), 'is-amount'],
        ['orderNumber', order.order_id],
        ['courier', order.courier],
        ['trackingNumber', order.waybill_id],
    ].filter(([, value]) => value) : orderId ? [['orderNumber', orderId]] : [];

    change(document, 'title', `${title} | ZERO`);
    change(find('payment-title'), 'textContent', title);
    change(find('payment-message'), 'textContent', text);
    change(find('payment-notice'), 'textContent', notice && say(notice));
    find('payment-notice').hidden = !notice;
    find('payment-test').hidden = !isTest();
    find('payment-mark').dataset.tone = tone;
    find('payment-mark').firstElementChild.setAttribute('d', icon);

    const parts = JSON.stringify([getZeroLanguage(), rows, actions.map(([word, target]) => [word, String(target)]), isOpening]);
    if (parts === shown) return;
    shown = parts;
    const hadFocus = find('payment-actions').contains(document.activeElement);
    find('payment-details').hidden = !rows.length;
    find('payment-details').replaceChildren(...rows.map(createRow));
    find('payment-actions').replaceChildren(...actions.map(createAction));
    const receiver = canPay ? describeReceiver(order.provider, order.paid_through) : '';
    find('payment-receiver').textContent = receiver;
    find('payment-receiver').hidden = !receiver;
    find('payment-help').parentElement.hidden = actions.some(([word]) => word === 'messageUs');
    // The button somebody has just pressed is replaced. With the keyboard you then continue at the new one or at the news.
    const isSameButton = actions[0]?.[0] === mainAction;
    mainAction = actions[0]?.[0] || '';
    if (hadFocus) (isSameButton ? find('payment-actions').firstElementChild : find('payment-title')).focus();
};

/** Every 5 seconds in the first minute, then every 30, and only while somebody looks at the page. */
const plan = () => {
    window.clearTimeout(timer);
    const state = readState();
    const isDone = state === 'unknown' || (state === 'paid' && (order.waybill_id || Date.now() > paidUntil));
    if (isDone || isOpening || document.hidden) return;
    timer = window.setTimeout(check, Date.now() < fastUntil ? 5000 : 30000);
};

const learn = (answer) => {
    const wasPaid = order && readState() === 'paid';
    order = answer;
    problem = '';
    notice = '';
    const state = readState();
    if (state === 'paid') {
        emptyPaidCart(orderId);
        // The tracking number often follows a few seconds after the payment.
        if (!wasPaid) paidUntil = Date.now() + MINUTE;
    } else if ((state === 'failed' || state === 'expired') && !order.can_pay_again) {
        forgetOrder(orderId);
    }
};

async function check() {
    window.clearTimeout(timer);
    question += 1;
    const asked = question;
    try {
        const answer = await commerceRequest('status', { query: { order: orderId, token }, seconds: 15 });
        if (asked !== question) return;
        learn(answer.order);
    } catch (error) {
        if (asked !== question) return;
        console.warn('ZERO payment page:', error);
        if (order) notice = 'laterChecks';
        else problem = error.refused && (error.status === 422 || /not found/i.test(error.message)) ? 'unknown' : 'unreachable';
    }
    draw();
    plan();
}

function tryAgain() {
    problem = '';
    draw();
    startChecking();
}

/** A payment page that ran out or failed is replaced by a new one for the same order. */
async function payAgain() {
    if (isOpening) return;
    isOpening = true;
    notice = '';
    question += 1; // An answer that is still on its way is about the old payment page.
    window.clearTimeout(timer);
    draw();
    try {
        const { checkout } = await commerceRequest('pay_again', { method: 'POST', seconds: 60, body: { order: orderId, token } });
        if (!isWebAddress(checkout.payment_url)) throw new Error('No payment page in the answer');
        window.location.assign(checkout.payment_url);
    } catch (error) {
        console.warn('ZERO payment page:', error);
        isOpening = false;
        // Refused for good, for example because it was paid in the meantime: the state says why.
        const isSettled = error.startAgain || ['order_paid', 'needs_help'].includes(error.code);
        await check();
        if (!isSettled) notice = error.code === 'cannot_check' ? 'cannotCheck' : error.status ? 'payPageFailed' : 'noConnection';
        draw();
    }
}

function startChecking() {
    fastUntil = Date.now() + MINUTE;
    void check();
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) window.clearTimeout(timer);
    else if (!isOpening && readState() !== 'unknown') startChecking();
});
window.addEventListener('pageshow', (event) => {
    // "Back" from the payment page brings this page back as it was left, with the button still busy.
    if (!event.persisted) return;
    isOpening = false;
    startChecking();
});
window.addEventListener('zero-language-change', () => {
    sayAll(document);
    find('payment-help').textContent = say('help');
    draw();
});

find('payment-help').href = helpLink(orderId);
if (!orderId || !token) problem = 'unknown';
initZeroI18n(); // Fills in all words, now and whenever the language changes.
if (!problem) startChecking();
