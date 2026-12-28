// Paying online: what the checkout (zero-online-checkout.js) and the payment page (payment-status.js) share.
// The words in both languages, the questions to the shop's server, and what this browser remembers about an order that is
// not paid yet. Only used with VITE_ZERO_COMMERCE_ENABLED=true. Without it people order by WhatsApp, as before.
import { getZeroLanguage } from './zero-i18n.js';

const CONFIGURED_COMMERCE_API_URL = (import.meta.env.VITE_ZERO_COMMERCE_API_URL || '').trim();
const CART_KEY = 'zero_products_cart_v1'; // The cart of zero-products.js.
const ATTEMPT_KEY = 'zero_online_checkout_v1';
const WAITING_KEY = 'zero_online_order_v1';
const HELP_PHONE = '6285842833973';
const PAYMENT_COMPANIES = { doku: 'DOKU', duitku: 'Duitku' };

// [English, Indonesian]. A text that needs an amount or a name is a function.
const WORDS = {
    // Cart and checkout
    drawerNote: [
        'Shipping is added at checkout. You pay online in the last step.',
        'Ongkos kirim ditambahkan saat checkout. Anda membayar online di langkah terakhir.',
    ],
    phone: ['Phone', 'Nomor HP'],
    email: ['Email', 'Email'],
    address: ['Address', 'Alamat'],
    area: ['District or postal code', 'Kecamatan atau kode pos'],
    areaExample: ['For example Ngaglik or 55581', 'Misalnya Ngaglik atau 55581'],
    areaHint: ['Type at least 3 letters, then choose your district from the list.', 'Ketik minimal 3 huruf, lalu pilih kecamatan Anda dari daftar.'],
    areaSearching: ['Searching…', 'Mencari…'],
    areaPick: ['Choose your district from the list.', 'Pilih kecamatan Anda dari daftar.'],
    areaNone: ['Nothing found. Please check the spelling, or type your postal code.', 'Tidak ditemukan. Periksa ejaannya, atau ketik kode pos Anda.'],
    areaFailed: ['The search did not work. Please try again in a moment.', 'Pencarian belum berhasil. Silakan coba lagi sebentar lagi.'],
    courier: ['Courier', 'Kurir'],
    courierHint: ['Choose your district first. The couriers and their prices then appear here.', 'Pilih kecamatan Anda dulu. Kurir dan ongkos kirimnya akan muncul di sini.'],
    courierLoading: ['Loading couriers and prices…', 'Memuat kurir dan ongkos kirim…'],
    courierFailed: ['The shipping prices did not load.', 'Ongkos kirim belum berhasil dimuat.'],
    courierNone: ['No courier brings our products to this district yet.', 'Belum ada kurir yang mengantar ke kecamatan ini.'],
    duration: [(text) => text, (text) => text.replace(/\bdays?\b/gi, 'hari').replace(/\bhours?\b/gi, 'jam')], // "2 - 3 days"
    moreCouriers: [(count) => `Show ${count} more`, (count) => `Tampilkan ${count} lainnya`],
    products: ['Products', 'Produk'],
    shipping: ['Shipping', 'Ongkos kirim'],
    total: ['Total', 'Total'],
    pay: [(amount) => (amount ? `Pay ${amount}` : 'Pay'), (amount) => (amount ? `Bayar ${amount}` : 'Bayar')],
    opening: ['Opening the payment page…', 'Membuka halaman pembayaran…'],
    needName: ['Please add your full name.', 'Mohon isi nama lengkap Anda.'],
    needPhone: ['Please add your phone number, for example 0812 3456 7890.', 'Mohon isi nomor HP Anda, misalnya 0812 3456 7890.'],
    needEmail: ['Please add your email address.', 'Mohon isi alamat email Anda.'],
    needAddress: ['Please add your street and house number.', 'Mohon isi nama jalan dan nomor rumah Anda.'],
    needArea: ['Please choose your district from the list.', 'Mohon pilih kecamatan Anda dari daftar.'],
    needCourier: ['Please wait for the shipping price, then check the total.', 'Mohon tunggu ongkos kirimnya, lalu periksa totalnya.'],
    checkDetails: ['Please check your phone number, email and address.', 'Mohon periksa lagi nomor HP, email, dan alamat Anda.'],
    priceChanged: ['The price has changed. Please check the new total before you pay.', 'Harganya berubah. Mohon periksa total yang baru sebelum membayar.'],
    soldOut: ['Something in your cart has just sold out. Please check your cart.', 'Ada produk di keranjang Anda yang baru saja habis. Mohon periksa keranjang Anda.'],
    voucherGone: [
        'Your voucher can no longer be used, so we took it off. Please check the new total.',
        'Voucher Anda sudah tidak berlaku, jadi kami melepasnya. Mohon periksa total yang baru.',
    ],
    payOff: ['Online payment is not available right now.', 'Pembayaran online sedang tidak tersedia.'],
    payPageFailed: ['The payment page did not open. Nothing has been paid. Please try again.', 'Halaman pembayaran belum terbuka. Belum ada yang dibayar. Silakan coba lagi.'],
    cannotCheck: [
        'We cannot check your last payment right now. Please try again in a few minutes, so that you do not pay twice.',
        'Pembayaran terakhir Anda belum bisa dicek. Silakan coba lagi beberapa menit lagi, supaya Anda tidak membayar dua kali.',
    ],
    noConnection: [
        'We could not reach the shop. Nothing has been paid. Please check your internet connection and try again.',
        'Toko belum bisa dihubungi. Belum ada yang dibayar. Periksa koneksi internet Anda, lalu coba lagi.',
    ],
    tryAgain: ['Try again', 'Coba lagi'],

    // Who takes the money, said openly before anybody pays
    runsThrough: [(company) => `Payment runs through ${company}.`, (company) => `Pembayaran diproses melalui ${company}.`],
    receives: [(name) => `${name} receives it for ZERO Foods.`, (name) => `${name} menerimanya untuk ZERO Foods.`],
    testNote: ['Test payment: no real money is taken and nothing is sent.', 'Pembayaran tes: tidak ada uang sungguhan yang diambil dan tidak ada barang yang dikirim.'],

    // Payment page
    checkingTitle: ['Checking your payment…', 'Mengecek pembayaran Anda…'],
    waitingTitle: ['Waiting for your payment', 'Menunggu pembayaran Anda'],
    waitingText: ['Already paid? This page updates by itself, usually within a minute.', 'Sudah membayar? Halaman ini diperbarui sendiri, biasanya dalam satu menit.'],
    payBefore: [(moment) => `Please pay before ${moment}.`, (moment) => `Mohon bayar sebelum ${moment}.`],
    continuePayment: ['Continue to payment', 'Lanjut ke pembayaran'],
    paidTitle: ['Payment received. Thank you!', 'Pembayaran diterima. Terima kasih!'],
    paidText: [
        (courier) => `We are packing your order. ${courier || 'The courier'} brings it to the address you gave us.`,
        (courier) => `Kami sedang mengemas pesanan Anda. ${courier || 'Kurir'} akan mengantarkannya ke alamat yang Anda berikan.`,
    ],
    paidTracking: ['Your tracking number will appear on this page.', 'Nomor resi Anda akan muncul di halaman ini.'],
    paidTestText: [
        (courier) => `With a real payment we would now pack the order, and ${courier || 'the courier'} would bring it.`,
        (courier) => `Pada pembayaran sungguhan, kami sekarang mengemas pesanannya, lalu ${courier || 'kurir'} mengantarkannya.`,
    ],
    differsTitle: ['We need to look at your payment', 'Kami perlu memeriksa pembayaran Anda'],
    differsText: [
        'We received a payment, but the amount does not match your order. Please do not pay again. We will sort it out with you.',
        'Kami menerima pembayaran, tetapi jumlahnya tidak sesuai dengan pesanan Anda. Mohon jangan membayar lagi. Kami akan membereskannya bersama Anda.',
    ],
    failedTitle: ['The payment did not go through', 'Pembayaran belum berhasil'],
    failedText: [
        'Your order is saved. You can pay again, also in another way. Did money leave your account? Then message us first.',
        'Pesanan Anda masih tersimpan. Anda bisa membayar lagi, juga dengan cara lain. Saldo Anda sudah terpotong? Hubungi kami dulu.',
    ],
    expiredTitle: ['The time to pay has run out', 'Waktu pembayaran sudah habis'],
    expiredText: ['Your order is saved. Open a new payment page to pay for it.', 'Pesanan Anda masih tersimpan. Buka halaman pembayaran baru untuk membayarnya.'],
    closedText: ['This order can no longer be paid. Please order again.', 'Pesanan ini sudah tidak bisa dibayar. Silakan pesan lagi.'],
    cartKept: ['Your cart is still there.', 'Keranjang Anda masih tersimpan.'],
    payAgain: ['Pay again', 'Bayar lagi'],
    orderAgain: ['Order again', 'Pesan lagi'],
    unreachableTitle: ['We cannot check your payment right now', 'Pembayaran Anda belum bisa dicek'],
    unreachableText: [
        'Your order is safe. Check your internet connection and try again. Already paid? Then please do not pay a second time.',
        'Pesanan Anda aman. Periksa koneksi internet Anda, lalu coba lagi. Sudah membayar? Mohon jangan membayar dua kali.',
    ],
    unknownTitle: ['We cannot find this order', 'Pesanan ini tidak ditemukan'],
    unknownText: [
        'The link may not be complete. Have you paid? Then message us and we will find your order.',
        'Tautannya mungkin tidak lengkap. Sudah membayar? Hubungi kami, dan kami akan mencari pesanan Anda.',
    ],
    laterChecks: ['No connection right now. The last known state is shown.', 'Koneksi sedang terputus. Yang tampil adalah status terakhir.'],
    orderNumber: ['Order number', 'Nomor pesanan'],
    amountPaid: ['Paid', 'Dibayar'],
    amountToPay: ['To pay', 'Total bayar'],
    trackingNumber: ['Tracking number', 'Nomor resi'],
    backToShop: ['Back to the shop', 'Kembali ke toko'],
    messageUs: ['Message us on WhatsApp', 'Hubungi kami di WhatsApp'],
    help: ['Questions? Message us on WhatsApp', 'Ada pertanyaan? Hubungi kami di WhatsApp'],
};

export const say = (key, ...values) => {
    const text = WORDS[key][getZeroLanguage() === 'id' ? 1 : 0];
    return typeof text === 'function' ? text(...values) : text;
};

/** Fills every element that names its words in data-say (text) or data-say-placeholder. */
export const sayAll = (root) => {
    root.querySelectorAll('[data-say]').forEach((element) => { element.textContent = say(element.dataset.say); });
    root.querySelectorAll('[data-say-placeholder]').forEach((element) => { element.placeholder = say(element.dataset.sayPlaceholder); });
};

export const formatRupiah = (value) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0))}`;

/** Which company handles the payment and who receives it. Empty when the server did not say: a name is never made up. */
export const describeReceiver = (provider, receiver) => {
    const company = PAYMENT_COMPANIES[String(provider || '').toLowerCase()] || '';
    const name = String(receiver || '').trim();
    return [company && say('runsThrough', company), name && name !== company && say('receives', name)].filter(Boolean).join(' ');
};

/** Opens a chat with the shop. The message is in Indonesian, like every message from this website. */
export const helpLink = (orderId = '') => {
    const text = orderId ? `Halo ZERO, saya ingin bertanya tentang pembayaran pesanan ${orderId}.` : 'Halo ZERO, saya ingin bertanya tentang pembayaran pesanan saya.';
    return `https://api.whatsapp.com/send?phone=${HELP_PHONE}&text=${encodeURIComponent(text)}`;
};

/**
 * Asks the shop's server. The error of a failed question says what happened: `status` 0 when the server could not be reached,
 * `refused` when it understood and said no, with a fixed word for the reason in `code`. `startAgain` means that this order can never
 * be paid, so a new one is needed. The message itself is written for developers; customers never get to see it.
 */
export const commerceRequest = async (action, { method = 'GET', body, query = {}, idempotencyKey, seconds = 20 } = {}) => {
    const configured = CONFIGURED_COMMERCE_API_URL || window.ZERO_COMMERCE_API_URL || '';
    if (!configured) throw new Error('ZERO commerce API is not configured.');
    const url = new URL(configured, window.location.origin);
    url.searchParams.set('action', action);
    Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, String(value)));

    let status = 0;
    let data = null;
    let cause;
    try {
        const response = await fetch(url, {
            method,
            headers: {
                Accept: 'application/json',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
            },
            credentials: 'omit',
            cache: 'no-store',
            signal: AbortSignal.timeout?.(seconds * 1000), // Phones from before 2022 do not have it. They wait longer.
            body: body ? JSON.stringify(body) : undefined,
        });
        status = response.status;
        data = await response.json();
        if (response.ok && data?.ok) return data;
    } catch (error) {
        cause = error;
    }
    throw Object.assign(new Error(`${action}: ${data?.error || cause?.message || `no usable answer (${status})`}`, { cause }), {
        status,
        refused: status >= 400 && status < 500 && Boolean(data?.error),
        code: String(data?.code || ''),
        startAgain: Boolean(data?.start_again),
        detail: String(data?.detail || ''),
    });
};

const read = (storage, key) => {
    try {
        return JSON.parse(window[storage].getItem(key) || 'null');
    } catch {
        return null;
    }
};

/** null forgets the value. */
const write = (storage, key, value) => {
    try {
        if (value === null) window[storage].removeItem(key);
        else window[storage].setItem(key, JSON.stringify(value));
    } catch {
        // A browser without storage still gets its order; it only forgets it on a reload.
    }
};

let attemptOnThisPage = null;
const readAttempt = () => read('sessionStorage', ATTEMPT_KEY) || attemptOnThisPage;
const keepAttempt = (attempt) => {
    attemptOnThisPage = attempt;
    write('sessionStorage', ATTEMPT_KEY, attempt);
    return attempt;
};

const createSecret = () => [...window.crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The key and the private token for the order that is about to be made. The same content (products, person, courier, total) gets
 * the same pair again, also after a reload, and the server answers the same key with the same order. So neither a double click nor
 * a reload makes a second order. `order` is filled when this content was ordered already and is still waiting for its payment.
 */
export const checkoutAttempt = (content) => {
    const attempt = readAttempt();
    const isSettled = attempt?.order && read('localStorage', WAITING_KEY)?.order !== attempt.order;
    if (attempt && !isSettled && JSON.stringify(attempt.content) === JSON.stringify(content)) return attempt;
    return keepAttempt({ content, key: `zero-${createSecret()}`, token: `zero-public-${createSecret()}`, order: '' });
};

export const readLastCourier = () => readAttempt()?.content?.courier || '';

/** The order exists. The cart stays until the payment is confirmed, which can happen in another tab: hence localStorage. */
export const rememberOrder = (attempt, orderId, cart) => {
    keepAttempt({ ...attempt, order: orderId });
    write('localStorage', WAITING_KEY, { order: orderId, items: cart.map((item) => [item.key, Number(item.quantity) || 0]) });
};

export const forgetAttempt = () => keepAttempt(null);

/** Nobody has to pay this order any more, so ordering the same again makes a new one. */
export const forgetOrder = (orderId) => {
    if (readAttempt()?.order === orderId) forgetAttempt();
    if (read('localStorage', WAITING_KEY)?.order === orderId) write('localStorage', WAITING_KEY, null);
};

export const hasCart = () => Boolean(read('localStorage', CART_KEY)?.length);

/** Takes the paid products out of the cart, once. Whatever was added later stays, also when the page is opened again. */
export const emptyPaidCart = (orderId) => {
    const waiting = read('localStorage', WAITING_KEY);
    if (waiting?.order === orderId) {
        const paid = new Map(waiting.items);
        const left = (read('localStorage', CART_KEY) || [])
            .map((item) => ({ ...item, quantity: Number(item.quantity) - (paid.get(item.key) || 0) }))
            .filter((item) => item.quantity > 0);
        write('localStorage', CART_KEY, left.length ? left : null);
    }
    forgetOrder(orderId);
};

export const paymentPageUrl = (orderId, token) => `/payment-status?${new URLSearchParams({ order: orderId, token })}`;
