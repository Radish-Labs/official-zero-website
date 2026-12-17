import './commerce.css';
const CART_KEY = 'zero_products_cart_v1';
const WHATSAPP_PHONE = '6285842833973';
const CONFIGURED_INVENTORY_API_BASE_URL = (import.meta.env.VITE_ZERO_INVENTORY_API_BASE_URL || '').replace(/\/$/, '');
const CONFIGURED_ORDER_API_URL = (import.meta.env.VITE_ZERO_ORDER_API_URL || '').trim();
const CONFIGURED_VOUCHER_API_URL = (import.meta.env.VITE_ZERO_VOUCHER_API_URL || '').trim();
const CONFIGURED_COMMERCE_API_URL = (import.meta.env.VITE_ZERO_COMMERCE_API_URL || '').trim();
const COMMERCE_CHECKOUT_ENABLED = String(import.meta.env.VITE_ZERO_COMMERCE_ENABLED || '').toLowerCase() === 'true';
const currency = new Intl.NumberFormat('id-ID');
const DROPS_FRUIT_5ML_START_ISO = '2026-06-15T00:00:00+07:00';

export const ZERO_RELEASES = {
    dropsFruit5ml: {
        startsAt: new Date(DROPS_FRUIT_5ML_START_ISO),
        label: 'June 15',
        upcomingCopy: '5ml currently covers coffee flavors; fruit flavors unlock in 5ml on June 15. 10ml stays plain only, and 30ml carries the full range.',
        liveCopy: '5ml is now available for every flavor. 10ml stays plain only, and 30ml carries the full range.',
        upcomingShortCopy: '5ml coffee flavors now; fruit flavors join 5ml on June 15.',
        liveShortCopy: '5ml and 30ml carry the full flavor range; 10ml stays plain only.',
    },
};

export const isReleaseLive = (release, now = new Date()) => now >= release.startsAt;
export const isDropsFruit5mlLive = (now = new Date()) => isReleaseLive(ZERO_RELEASES.dropsFruit5ml, now);

export const ZERO_PRODUCTS = {
    syrup: {
        slug: 'syrup',
        name: 'ZERO Syrup',
        checkoutLabel: 'ZERO Syrup',
        heroImage: '/ZERO Media/ZERO Syrup Renders/Plain.png',
        description: 'Zero-calorie syrup for coffee, refreshers, and daily drinks with a smoother finish than stevia.',
        options: [
            { id: 'plain', name: 'Plain', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Plain.jpg', description: 'No added flavor, just sweetness.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'hazelnut', name: 'Hazelnut', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Hazelnut.jpg', description: 'Nutty coffee-house profile.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'maple', name: 'Maple', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Maple.jpg', description: 'Warm maple sweetness for coffee and breakfast drinks.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'pumpkin-spice', name: 'Pumpkin Spice', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Pumpkinspice.jpg', description: 'Seasonal spice profile.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'caramel', name: 'Caramel', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Caramel.jpg', description: 'Classic caramel coffee syrup.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'salted-caramel', name: 'Salted Caramel', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Salted-Caramel.jpg', description: 'Caramel with a salted edge.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'butterscotch', name: 'Butterscotch', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Butterscotch.jpg', description: 'Deep buttery sweetness.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'vanilla', name: 'Vanilla', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Vanilla.jpg', description: 'Smooth vanilla profile.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'pistachio', name: 'Pistachio', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Pistachio.jpg', description: 'Nutty pistachio cafe flavor.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'pandan', name: 'Pandan', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Pandan.jpg', description: 'Fragrant pandan sweetness.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'strawberry', name: 'Strawberry', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Strawberry.jpg', description: 'Bright fruit sweetness.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'lychee', name: 'Lychee', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Lychee.jpg', description: 'Floral lychee profile.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'mango', name: 'Mango', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Mango.jpg', description: 'Tropical mango flavor.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'lemonade', name: 'Lemonade', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Lemonade.jpg', description: 'Citrus-forward lemonade sweetness.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'melon', name: 'Melon', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Melon.jpg', description: 'Sweet melon drink profile.', sizes: ['50ml', '250ml', '550ml'] },
            { id: 'mint', name: 'Mint', group: 'Other Flavors', image: '/ZERO Media/ZERO Syrup Images/Product Photos/Zero-Mint.jpg', description: 'Cool mint finish.', sizes: ['50ml', '250ml', '550ml'] },
        ],
        sizes: [
            { id: '50ml', label: '50ml', price: 10000, note: 'Sample size' },
            { id: '250ml', label: '250ml', price: 39000, note: 'Most popular' },
            { id: '550ml', label: '550ml', price: 69000, note: 'Best value' },
        ],
    },
    drops: {
        slug: 'drops',
        name: 'ZERO Drops',
        checkoutLabel: 'ZERO Drops',
        heroImage: '/ZERO Media/ZERO Drops Hero.png',
        description: 'Pocket-sized concentrated sweetness. Just 5 to 7 drops can sweeten a drink.',
        options: [
            { id: 'plain', name: 'Plain', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'The core all-purpose drops flavor.', sizes: ['5ml', '10ml', '30ml'] },
            { id: 'hazelnut', name: 'Hazelnut', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Nutty cafe profile for coffee drinks.', sizes: ['5ml', '30ml'] },
            { id: 'pumpkin-spice', name: 'Pumpkin Spice', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Warm spice notes for seasonal drinks.', sizes: ['5ml', '30ml'] },
            { id: 'caramel', name: 'Caramel', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Classic caramel sweetness.', sizes: ['5ml', '30ml'] },
            { id: 'butterscotch', name: 'Butterscotch', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Rich buttery sweetness in concentrated form.', sizes: ['5ml', '30ml'] },
            { id: 'pandan', name: 'Pandan', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Fragrant pandan profile for creative drinks.', sizes: ['5ml', '30ml'] },
            { id: 'pistachio', name: 'Pistachio', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Nutty drops for coffee and dessert drinks.', sizes: ['5ml', '30ml'] },
            { id: 'vanilla', name: 'Vanilla', group: 'Coffee Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Smooth vanilla sweetness.', sizes: ['5ml', '30ml'] },
            { id: 'strawberry-kiwi', name: 'Strawberry Kiwi', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Fruit-forward blend built for cold drinks.', sizes: ['30ml'] },
            { id: 'lychee-bloom', name: 'Lychee Bloom', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Floral lychee profile with a brighter finish.', sizes: ['30ml'] },
            { id: 'grapefruit', name: 'Grapefruit', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Crisp citrus bitterness balanced by sweetness.', sizes: ['30ml'] },
            { id: 'peach-mango', name: 'Peach Mango', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Soft peach layered with tropical mango.', sizes: ['30ml'] },
            { id: 'lemonade', name: 'Lemonade', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Bright lemonade flavor for water and sodas.', sizes: ['30ml'] },
            { id: 'cucumber-mint', name: 'Cucumber Mint', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Cooling fresh profile for light drinks.', sizes: ['30ml'] },
            { id: 'blue-raspberry', name: 'Blue Raspberry', group: 'Other Flavors', image: '/ZERO Media/ZERO Drops Hero.png', description: 'Candy-like berry flavor for bold mixed drinks.', sizes: ['30ml'] },
        ],
        sizes: [
            { id: '5ml', label: '5ml', price: 20000, note: 'Coffee flavors only' },
            { id: '10ml', label: '10ml', price: 30000, note: 'Plain only' },
            { id: '30ml', label: '30ml', price: 49000, note: 'All flavors' },
        ],
    },
    mapleTopping: {
        slug: 'maple-topping',
        name: 'ZERO Maple Topping',
        checkoutLabel: 'ZERO Maple Topping',
        heroImage: '/ZERO Media/ZERO Maple Topping Hero.png',
        description: 'A thick zero-calorie topping with real maple extract made for pancakes, yogurt, and heavier pours.',
        options: [
            { id: 'classic-maple', name: 'Classic Maple', group: 'Topping', image: '/ZERO Media/ZERO Maple Topping Hero.png', description: 'Thick maple topping for food applications. This is not the same as ZERO Maple Syrup for coffee.', sizes: ['550ml'] },
        ],
        sizes: [
            { id: '550ml', label: '550ml', price: 149000, note: 'Food topping format' },
        ],
    },
    zfitFiberSyrup: {
        slug: 'fiber-syrup',
        name: 'ZFIT Fiber Syrup',
        checkoutLabel: 'ZFIT Fiber Syrup',
        heroImage: '/ZERO Media/ZFIT/Fiber Syrup Carousel/Fiber Syrup 1.jpg',
        description: 'A prebiotic fiber syrup made for easy daily mixing.',
        options: [
            { id: 'unflavored', name: 'Unflavored', group: 'Fiber Syrup', image: '/ZERO Media/ZFIT/Fiber Syrup Carousel/Fiber Syrup 1.jpg', description: 'Prebiotic support without changing the drink profile.', sizes: ['250ml'] },
            { id: 'lemonade-pomegranate', name: 'Lemonade Pomegranate', group: 'Fiber Syrup', image: '/ZERO Media/ZFIT/Fiber Syrup Carousel/Fiber Syrup 1.jpg', description: 'A sweeter fiber syrup profile for water and cold drinks.', sizes: ['250ml'] },
        ],
        sizes: [
            { id: '250ml', label: '250ml', price: 129000, note: '6g fiber per serving' },
        ],
    },
    zfitAcvs: {
        slug: 'acvs',
        name: 'ZFIT ACVS',
        checkoutLabel: 'ZFIT ACVS',
        heroImage: '/ZERO Media/ZFIT/ACVS Carousel/ACVS 1.jpg',
        description: 'Apple cider vinegar syrup with the mother, built for easier daily use.',
        options: [
            { id: 'apple-cider-vinegar-syrup', name: 'Apple Cider Vinegar Syrup', group: 'ACVS', image: '/ZERO Media/ZFIT/ACVS Carousel/ACVS 1.jpg', description: 'Raw and unfiltered apple cider vinegar syrup.', sizes: ['100ml', '250ml'] },
        ],
        sizes: [
            { id: '100ml', label: '100ml', price: 29500, note: 'Trial size' },
            { id: '250ml', label: '250ml', price: 49500, note: 'Routine size' },
        ],
    },
};

if (isDropsFruit5mlLive()) {
    ZERO_PRODUCTS.drops.options.forEach((option) => {
        if (!option.sizes.includes('5ml')) {
            option.sizes = ['5ml', ...option.sizes];
        }
    });

    ZERO_PRODUCTS.drops.sizes = ZERO_PRODUCTS.drops.sizes.map((size) => (
        size.id === '5ml' ? { ...size, note: 'All flavors' } : size
    ));
}

export const formatPrice = (value) => `Rp${currency.format(value)}`;

const getDiscountPercent = (discount, basePrice, salePrice) => {
    if (!discount || !Number.isFinite(Number(basePrice)) || Number(basePrice) <= 0) return 0;
    if (discount.type === 'percent') return Math.round(Number(discount.amount || 0));
    return Math.round(((Number(basePrice) - Number(salePrice)) / Number(basePrice)) * 100);
};

const getDiscountDisplay = (discount, basePrice, salePrice) => {
    const discountAmount = Math.max(0, Math.round(Number(basePrice || 0) - Number(salePrice || 0)));
    const percent = getDiscountPercent(discount, basePrice, salePrice);
    const label = String(discount?.label || '').trim();
    if (!discount || discountAmount <= 0 || percent <= 0) {
        return {
            active: false,
            amount: 0,
            percent: 0,
            label: '',
            badge: '',
            message: '',
        };
    }

    return {
        active: true,
        amount: discountAmount,
        percent,
        label,
        badge: `-${percent}%`,
        message: `${formatPrice(discountAmount)} (${percent}%)${label ? ` ${label}` : ''}`,
    };
};

const getDiscountToneClass = (percent) => {
    const value = Number(percent) || 0;
    if (value >= 100) return 'discount-ribbon-100';
    if (value >= 75) return 'discount-ribbon-75';
    if (value >= 50) return 'discount-ribbon-50';
    if (value >= 25) return 'discount-ribbon-25';
    return 'discount-ribbon-10';
};

const PRODUCT_STICK_TO_IT_COPY = 'We do not use stevia because better-for-you only works when it is easy to keep using. Our view of healthy is the option that fits your daily routine, tastes clean, and helps you stick with it.';

const renderDiscountRibbon = (discount, extraClass = '') => {
    if (!discount?.active) return '';
    const classes = ['zero-discount-ribbon', getDiscountToneClass(discount.percent), extraClass].filter(Boolean).join(' ');
    const label = `${discount.badge}!`;
    return `<span class="${classes}">${escapeHtml(label)}</span>`;
};

const escapeHtml = (value) => String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

export const buildZeroSku = (productSlug, optionId, sizeId) => `ZERO-${String(productSlug).replace(/([a-z])([A-Z])/g, '$1-$2').toUpperCase()}-${String(optionId).toUpperCase()}-${String(sizeId).toUpperCase()}`;

const getInventoryCatalogUrls = () => {
    const candidates = [
        CONFIGURED_INVENTORY_API_BASE_URL,
        window.ZERO_INVENTORY_API_BASE_URL,
    ];

    const host = window.location.hostname.toLowerCase();
    if (host === 'zerofoods.id' || host === 'www.zerofoods.id') {
        candidates.push('https://admin.jenanggemi.com/api/zero-store/?action=catalog');
        candidates.push('https://api.zerofoods.id');
    }

    candidates.push(window.location.origin);

    return [...new Set(candidates
        .map((value) => String(value || '').replace(/\/$/, ''))
        .filter(Boolean)
        .map((value) => value.includes('/api/')
            ? value
            : `${value}/api/catalog`))];
};

const fetchZeroCatalog = async () => {
    const catalogUrls = getInventoryCatalogUrls();

    for (const catalogUrl of catalogUrls) {
        try {
            const response = await fetch(catalogUrl, {
                headers: { Accept: 'application/json' },
                credentials: 'omit',
                cache: 'no-store',
                signal: AbortSignal.timeout(10000),
            });
            if (!response.ok) throw new Error(`Inventory API ${response.status}`);
            const payload = await response.json();
            if (!Array.isArray(payload.data)) throw new Error('Invalid catalog response');
            return payload.data;
        } catch (error) {
            console.warn(`ZERO inventory catalog unavailable at ${catalogUrl}; trying fallback.`, error);
        }
    }

    return null;
};

let catalogRequest = null;
let catalogLoadedAt = 0;
export const loadZeroCatalog = (force = false) => {
    if (!catalogRequest || force || Date.now() - catalogLoadedAt > 30000) {
        catalogLoadedAt = Date.now();
        catalogRequest = fetchZeroCatalog();
    }
    return catalogRequest;
};

export const applyCatalogToProduct = (product, catalogRows) => {
    if (!Array.isArray(catalogRows)) return { ...product, catalogUnavailable: true };
    const rows = catalogRows.filter(row => row.product_slug === product.slug);
    const active = rows.filter(row => row.status !== 'inactive');
    const rowByKey = new Map(rows.map(row => [`${row.product_slug}:${row.option_id}:${row.size_id}`, row]));
    const knownOptions = new Map(product.options.map(option => [option.id, option]));
    const knownSizes = new Map(product.sizes.map(size => [size.id, size]));
    const optionIds = [...new Set([...product.options.map(option => option.id), ...active.map(row => row.option_id)])];
    const sizeIds = [...new Set(active.map(row => row.size_id))].sort((a, b) => parseFloat(a) - parseFloat(b));
    return {
        ...product,
        options: optionIds.map(id => {
            const optionRows = active.filter(row => row.option_id === id);
            if (!optionRows.length) return null;
            const known = knownOptions.get(id);
            const row = optionRows[0];
            const image = String(row.image_url || '');
            return {
                ...known, id, name: row.option_name || known?.name || id,
                group: row.option_group || known?.group || 'Other Flavors',
                image: /^(https:\/\/|\/(?!\/))/.test(image) ? image : known?.image || product.heroImage,
                sizes: optionRows.map(row => row.size_id),
            };
        }).filter(Boolean),
        sizes: sizeIds.map(id => ({ ...knownSizes.get(id), id, label: active.find(row => row.size_id === id)?.size_label || id,
            price: Number(active.find(row => row.size_id === id)?.price || 0) })),
        inventoryRows: rowByKey,
        catalogUnavailable: false,
    };
};

export const catalogSelectionPrice = (row, fallback = 0) => {
    if (row?.sale_price != null && Number.isFinite(Number(row.sale_price)) && Number(row.sale_price) >= 0) return Number(row.sale_price);
    if (row?.price != null && Number.isFinite(Number(row.price))) return Number(row.price);
    return Number(fallback) || 0;
};

// Publish offer values only when the same catalog that powers the chooser loaded.
export const syncSyrupOfferSchema = (schema, rows) => {
    const node = schema['@graph']?.find(entry => entry['@type'] === 'Product' && entry.name === 'ZERO Syrup');
    if (!node) return;
    const prices = (rows || [])
        .filter(row => row.product_slug === 'syrup' && row.status !== 'inactive' && row.available !== false)
        .filter(row => [row.sale_price, row.price].some(value => value != null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0))
        .map(row => catalogSelectionPrice(row))
        .filter(price => price >= 0);
    if (prices.length) {
        node.offers = {
            '@type': 'AggregateOffer',
            url: 'https://zerofoods.id/zero-syrup/',
            priceCurrency: 'IDR',
            lowPrice: Math.min(...prices),
            highPrice: Math.max(...prices),
            offerCount: prices.length,
        };
    }
};

export const loadCart = () => {
    try {
        return JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    } catch {
        return [];
    }
};

const saveCart = (cart) => {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    window.dispatchEvent(new CustomEvent('zero-cart-updated', { detail: { cart } }));
};

const trackCommerceEvent = (eventType, item = {}, ctaLocation = '') => {
    window.dispatchEvent(new CustomEvent('zero-commerce-event', {
        detail: {
            eventType,
            productCode: item.sku || item.key || '',
            productLabel: item.productName || item.label || '',
            flavorCode: item.optionId || '',
            flavorLabel: item.optionName || '',
            packageSize: item.sizeId || '',
            packageLabel: item.sizeLabel || item.sizeId || '',
            packagePrice: item.price || '',
            ctaLocation,
        },
    }));
};

const CUSTOMER_KEY = 'zero_products_customer_v1';

export const loadCheckoutCustomer = () => {
    try {
        const customer = JSON.parse(localStorage.getItem(CUSTOMER_KEY) || '{}');
        return {
            fullName: String(customer.fullName || ''),
            address: String(customer.address || ''),
            phone: String(customer.phone || ''),
            email: String(customer.email || ''),
            areaId: String(customer.areaId || ''),
            areaName: String(customer.areaName || ''),
            postalCode: String(customer.postalCode || ''),
        };
    } catch {
        return { fullName: '', address: '', phone: '', email: '', areaId: '', areaName: '', postalCode: '' };
    }
};

const saveCheckoutCustomer = (customer) => {
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify({
        fullName: String(customer.fullName || ''),
        address: String(customer.address || ''),
        phone: String(customer.phone || ''),
        email: String(customer.email || ''),
        areaId: String(customer.areaId || ''),
        areaName: String(customer.areaName || ''),
        postalCode: String(customer.postalCode || ''),
    }));
};

const buildCheckoutMessage = (cart, customer = {}, order = {}) => {
    const orderItems = new Map((Array.isArray(order.items) ? order.items : []).map((item) => [item.item_key, item]));
    const lines = [
        'Halo ZERO, saya ingin memesan produk ZERO.',
        '',
        `Order ID: ${order.order_id || ''}`,
        '',
        'Mohon jangan hapus atau ubah format pesanan ini agar admin bisa memproses dengan cepat.',
        '',
        'Detail pesanan:'
    ];

    let total = 0;
    cart.forEach((item, index) => {
        const authoritativeItem = orderItems.get(item.itemKey || '');
        const unitGrossPrice = Number(authoritativeItem?.unit_gross_price ?? item.basePrice ?? item.price ?? 0);
        const unitNetPrice = Number(authoritativeItem?.unit_net_price ?? item.price ?? 0);
        const lineTotal = unitNetPrice * item.quantity;
        total += lineTotal;
        const itemLabel = `${index + 1}. ${item.label}${item.sku ? ` [${item.sku}]` : ''} x${item.quantity}`;
        if (unitNetPrice < unitGrossPrice) {
            const baseLineTotal = unitGrossPrice * item.quantity;
            const discountLineTotal = (unitGrossPrice - unitNetPrice) * item.quantity;
            const discountPercent = unitGrossPrice > 0 ? Math.round((1 - (unitNetPrice / unitGrossPrice)) * 100) : 0;
            lines.push(`${itemLabel} = ${formatPrice(baseLineTotal)}`);
            lines.push(`   Discount: -${formatPrice(discountLineTotal)} (${discountPercent}%)`);
            lines.push(`   Net: ${formatPrice(lineTotal)}`);
            return;
        }
        lines.push(`${itemLabel} = ${formatPrice(lineTotal)}`);
    });

    if (order.voucher?.applied) {
        const behavior = order.voucher.stacking_mode === 'override'
            ? 'replaces other discounts'
            : 'applies on top of other discounts';
        lines.push('');
        lines.push(`Event voucher applied: ${Number(order.voucher.discount_percent || 0)}% (${behavior})`);
    }
    lines.push('');
    lines.push(`Total: ${formatPrice(Number(order.net_revenue ?? total))}`);
    lines.push('');
    lines.push(`Nama: ${String(customer.fullName || '').trim()}`);
    lines.push(`Alamat: ${String(customer.address || '').trim()}`);
    lines.push('Catatan:');

    return encodeURIComponent(lines.join('\n'));
};

const createCheckoutIdempotencyKey = () => window.crypto?.randomUUID
    ? `zero-${window.crypto.randomUUID()}`
    : `zero-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const getWebsiteOrderUrls = () => {
    const urls = [CONFIGURED_ORDER_API_URL, window.ZERO_ORDER_API_URL];
    if (['zerofoods.id', 'www.zerofoods.id'].includes(window.location.hostname.toLowerCase())) {
        urls.push('https://admin.jenanggemi.com/api/zero-website-orders/');
    }
    return [...new Set(urls.map((value) => String(value || '').trim()).filter(Boolean))];
};

const getVoucherValidationUrls = () => {
    const urls = [CONFIGURED_VOUCHER_API_URL, window.ZERO_VOUCHER_API_URL];
    if (['zerofoods.id', 'www.zerofoods.id'].includes(window.location.hostname.toLowerCase())) {
        urls.push('https://admin.jenanggemi.com/api/zero-store/?action=validate_voucher');
    }
    urls.push(`${window.location.origin}/api/zero-store/?action=validate_voucher`);
    return [...new Set(urls.map((value) => String(value || '').trim()).filter(Boolean))];
};

const validateVoucher = async (code, cart) => {
    const payload = {
        code,
        items: cart.map((item) => ({
            item_key: item.itemKey || '',
            quantity: Number(item.quantity || 0),
        })),
    };
    let lastError = new Error('Voucher service is unavailable.');
    for (const url of getVoucherValidationUrls()) {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                credentials: 'omit',
                body: JSON.stringify(payload),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.voucher?.applied) {
                const rejection = new Error(formatWebsiteOrderError(data.error, response.status));
                rejection.voucherRejected = response.status >= 400 && response.status < 500;
                throw rejection;
            }
            return data;
        } catch (error) {
            if (error?.voucherRejected) throw error;
            lastError = error instanceof Error ? error : lastError;
        }
    }
    throw lastError;
};

const formatWebsiteOrderError = (error, status) => {
    const message = String(error || '').trim();
    if (/SQLSTATE\[[A-Z0-9]+\]/i.test(message)) {
        return 'Website order service is unavailable.';
    }
    return message || `Order API ${status}`;
};

const createWebsiteOrder = async (cart, customer, idempotencyKey, voucherCode = '') => {
    const payload = {
        platform: 'zero_website',
        idempotency_key: idempotencyKey,
        customer: { name: customer.fullName, address: customer.address },
        voucher_code: voucherCode,
        items: cart.map((item) => ({
            item_key: item.itemKey || '',
            sku: item.sku || item.key || '',
            quantity: Number(item.quantity || 0),
        })),
    };
    let lastError = new Error('ZERO order service is unavailable.');
    for (const url of getWebsiteOrderUrls()) {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Idempotency-Key': idempotencyKey },
                credentials: 'omit',
                body: JSON.stringify(payload),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.order?.order_id) throw new Error(formatWebsiteOrderError(data.error, response.status));
            return data.order;
        } catch (error) {
            lastError = error instanceof Error ? error : lastError;
        }
    }
    throw lastError;
};

const getCommerceApiUrl = (action, query = {}) => {
    const configured = CONFIGURED_COMMERCE_API_URL || window.ZERO_COMMERCE_API_URL || '';
    if (!configured) throw new Error('ZERO commerce API is not configured.');
    const url = new URL(configured, window.location.origin);
    url.searchParams.set('action', action);
    Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    return url.toString();
};

const commerceRequest = async (action, { method = 'GET', body, query, idempotencyKey } = {}) => {
    const response = await fetch(getCommerceApiUrl(action, query), {
        method,
        headers: {
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        credentials: 'omit',
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
        throw new Error(String(data.error || `ZERO commerce API ${response.status}`));
    }
    return data;
};

const commerceCartPayload = (cart, voucherCode = '') => ({
    voucher_code: voucherCode,
    items: cart.map((item) => ({
        item_key: item.itemKey || '',
        sku: item.sku || item.key || '',
        quantity: Number(item.quantity || 0),
    })),
});

export const createCartStore = () => {
    let cart = loadCart();

    const emit = () => {
        saveCart(cart);
    };

    return {
        getCart() {
            return [...cart];
        },
        getCount() {
            return cart.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
        },
        getTotal() {
            return cart.reduce((sum, item) => sum + ((Number(item.price) || 0) * (Number(item.quantity) || 0)), 0);
        },
        getCheckoutUrl(customer = {}, order = {}) {
            if (!cart.length) return '#';
            return `https://api.whatsapp.com/send?phone=${WHATSAPP_PHONE}&text=${buildCheckoutMessage(cart, customer, order)}`;
        },
        addItem(item) {
            const existing = cart.find((entry) => entry.key === item.key);

            if (existing) {
                const quantity = Number(existing.quantity) + (item.quantity || 1);
                Object.assign(existing, item, {quantity});
            } else {
                cart.push({ ...item, quantity: item.quantity || 1 });
            }

            emit();
            trackCommerceEvent('add_to_cart', item, window.location.pathname);
        },
        updateQuantity(itemKey, delta) {
            const item = cart.find((entry) => entry.key === itemKey);
            if (!item) return;
            item.quantity += delta;
            if (Number.isFinite(item.stockAvailable)) item.unavailable = !item.catalogActive || item.quantity > item.stockAvailable;
            if (item.quantity <= 0) {
                cart = cart.filter((entry) => entry.key !== itemKey);
            }
            emit();
        },
        removeItem(itemKey) {
            cart = cart.filter((entry) => entry.key !== itemKey);
            emit();
        },
        clear() {
            cart = [];
            emit();
        },
        reconcileCatalog(rows) {
            if (!Array.isArray(rows)) return;
            const byKey = new Map(rows.map(row => [row.item_key || `${row.product_slug}:${row.option_id}:${row.size_id}`, row]));
            const before = JSON.stringify(cart);
            cart = cart.map(item => {
                const row = byKey.get(item.itemKey || `${item.productSlug}:${item.optionId}:${item.sizeId}`);
                if (!row) return {...item, unavailable: true};
                return {...item, sku: row.sku_code || row.sku || item.sku,
                    price: catalogSelectionPrice(row), basePrice: Number(row.price), discount: row.discount || null,
                    stockAvailable: Number(row.stock), catalogActive: Boolean(row.available),
                    unavailable: !row.available || Number(item.quantity) > Number(row.stock)};
            });
            if (JSON.stringify(cart) !== before) emit();
        },
        syncFromStorage() {
            cart = loadCart();
        },
    };
};

export const initUniversalCartDrawer = () => {
    const cartBubble = document.getElementById('syrup-cart-bubble');
    const cartBadge = document.getElementById('syrup-cart-badge');
    const store = createCartStore();

    if (!document.getElementById('zero-cart-drawer')) {
        document.body.insertAdjacentHTML('beforeend', `
            <div id="zero-cart-backdrop" class="zero-cart-backdrop" aria-hidden="true"></div>
            <aside id="zero-cart-drawer" class="zero-cart-drawer" aria-hidden="true" aria-label="Shopping cart" data-lenis-prevent>
                <div class="zero-cart-drawer-head">
                    <div>
                        <span class="showcase-badge">Cart</span>
                        <h2>Your ZERO Order</h2>
                    </div>
                    <button type="button" id="zero-cart-close" class="icon-btn zero-cart-close" aria-label="Close cart">
                        <span aria-hidden="true">×</span>
                    </button>
                </div>
                <div class="zero-cart-body">
                    <p id="zero-cart-empty" class="zero-cart-empty">Your cart is empty. Add a ZERO product to start the order.</p>
                    <div id="zero-cart-items" class="zero-cart-items"></div>
                    <div class="zero-cart-checkout-panel">
                        <form id="zero-cart-voucher-form" class="zero-cart-voucher" novalidate>
                            <label for="zero-cart-voucher-code">Event voucher</label>
                            <div>
                                <input id="zero-cart-voucher-code" type="password" minlength="4" maxlength="64" autocomplete="off" spellcheck="false" placeholder="Voucher code">
                                <button id="zero-cart-voucher-apply" type="submit" class="n-btn">Apply</button>
                            </div>
                            <p id="zero-cart-voucher-status" role="status" aria-live="polite"></p>
                        </form>
                        <div class="zero-cart-summary">
                            <div>
                                <span>Items</span>
                                <strong id="zero-cart-count">0 items</strong>
                            </div>
                            <div id="zero-cart-voucher-discount" hidden>
                                <span>Voucher</span>
                                <strong id="zero-cart-voucher-saving">-Rp0</strong>
                            </div>
                            <div>
                                <span>Total</span>
                                <strong id="zero-cart-total">Rp0</strong>
                            </div>
                        </div>
                        <div class="zero-cart-actions">
                            <button type="button" id="zero-cart-clear" class="n-btn">Clear Cart</button>
                            <a id="zero-cart-checkout" class="n-btn primary syrup-checkout-link disabled" href="#" target="_blank" aria-disabled="true">Checkout</a>
                        </div>
                        <p id="zero-cart-refresh-status" class="zero-cart-refresh-status" role="status" aria-live="polite"></p>
                        <p class="zero-cart-note">${COMMERCE_CHECKOUT_ENABLED ? 'Shipping is quoted by Biteship. Payment is processed securely by Duitku.' : 'Checkout opens WhatsApp with your order and total already formatted.'}</p>
                    </div>
                </div>
            </aside>
            <dialog id="zero-checkout-dialog" class="zero-checkout-dialog" aria-labelledby="zero-checkout-dialog-title" data-lenis-prevent>
                <form id="zero-checkout-form" method="dialog" class="zero-cart-customer" data-zero-checkout-customer>
                    <div class="zero-checkout-dialog-head">
                        <div>
                            <span class="showcase-badge">Checkout</span>
                            <h2 id="zero-checkout-dialog-title">Delivery Details</h2>
                        </div>
                        <button type="button" id="zero-checkout-close" class="icon-btn zero-cart-close" aria-label="Close checkout form">
                            <span aria-hidden="true">×</span>
                        </button>
                    </div>
                    <div class="zero-checkout-review"><span id="zero-checkout-review-count"></span><strong id="zero-checkout-review-total"></strong></div>
                    <label>
                        <span>Full Name</span>
                        <input id="zero-cart-full-name" type="text" autocomplete="name" maxlength="120" placeholder="Your full name">
                    </label>
                    <div id="zero-commerce-contact-fields" class="zero-commerce-contact-fields"${COMMERCE_CHECKOUT_ENABLED ? '' : ' hidden'}>
                        <label>
                            <span>Phone</span>
                            <input id="zero-cart-phone" type="tel" autocomplete="tel" maxlength="30" placeholder="08xxxxxxxxxx">
                        </label>
                        <label>
                            <span>Email</span>
                            <input id="zero-cart-email" type="email" autocomplete="email" maxlength="160" placeholder="you@example.com">
                        </label>
                    </div>
                    <div id="zero-commerce-location" class="zero-commerce-location"${COMMERCE_CHECKOUT_ENABLED ? '' : ' hidden'}>
                        <label>
                            <span>District or postal code</span>
                            <input id="zero-cart-area-search" type="search" autocomplete="off" maxlength="120" placeholder="Search Biteship location">
                        </label>
                        <div id="zero-cart-area-results" class="zero-commerce-area-results" role="listbox" hidden></div>
                        <p id="zero-cart-selected-area" class="zero-commerce-selected-area">No Biteship area selected.</p>
                    </div>
                    <label>
                        <span>Detailed Delivery Address</span>
                        <textarea id="zero-cart-address" autocomplete="street-address" maxlength="500" rows="3" placeholder="Street, building number, RT/RW, landmark"></textarea>
                    </label>
                    <div id="zero-commerce-rates" class="zero-commerce-rates"${COMMERCE_CHECKOUT_ENABLED ? '' : ' hidden'}>
                        <div class="zero-commerce-rates-head">
                            <span>Shipping service</span>
                            <button id="zero-cart-get-rates" type="button" class="n-btn">Get rates</button>
                        </div>
                        <div id="zero-cart-rate-options" class="zero-commerce-rate-options"></div>
                        <p id="zero-cart-commerce-total" class="zero-commerce-total" hidden></p>
                    </div>
                    <p id="zero-cart-customer-error" class="zero-cart-form-error" hidden>Please add your full name and delivery address before checkout.</p>
                    <div class="zero-cart-actions">
                        <button type="button" id="zero-checkout-cancel" class="n-btn">Cancel</button>
                        <button type="submit" class="n-btn primary">${COMMERCE_CHECKOUT_ENABLED ? 'Pay with Duitku' : 'Continue to WhatsApp'}</button>
                    </div>
                </form>
            </dialog>
        `);
    }

    const drawer = document.getElementById('zero-cart-drawer');
    const backdrop = document.getElementById('zero-cart-backdrop');
    const cartItems = document.getElementById('zero-cart-items');
    const cartCount = document.getElementById('zero-cart-count');
    const cartTotal = document.getElementById('zero-cart-total');
    const voucherForm = document.getElementById('zero-cart-voucher-form');
    const voucherInput = document.getElementById('zero-cart-voucher-code');
    const voucherApplyButton = document.getElementById('zero-cart-voucher-apply');
    const voucherStatus = document.getElementById('zero-cart-voucher-status');
    const voucherDiscount = document.getElementById('zero-cart-voucher-discount');
    const voucherSaving = document.getElementById('zero-cart-voucher-saving');
    const emptyState = document.getElementById('zero-cart-empty');
    const checkoutLink = document.getElementById('zero-cart-checkout');
    const clearButton = document.getElementById('zero-cart-clear');
    const closeButton = document.getElementById('zero-cart-close');
    const checkoutDialog = document.getElementById('zero-checkout-dialog');
    const checkoutForm = document.getElementById('zero-checkout-form');
    const checkoutCloseButton = document.getElementById('zero-checkout-close');
    const checkoutCancelButton = document.getElementById('zero-checkout-cancel');
    const fullNameInput = document.getElementById('zero-cart-full-name');
    const addressInput = document.getElementById('zero-cart-address');
    const phoneInput = document.getElementById('zero-cart-phone');
    const emailInput = document.getElementById('zero-cart-email');
    const areaSearchInput = document.getElementById('zero-cart-area-search');
    const areaResults = document.getElementById('zero-cart-area-results');
    const selectedAreaText = document.getElementById('zero-cart-selected-area');
    const getRatesButton = document.getElementById('zero-cart-get-rates');
    const rateOptions = document.getElementById('zero-cart-rate-options');
    const commerceTotal = document.getElementById('zero-cart-commerce-total');
    const customerError = document.getElementById('zero-cart-customer-error');
    const checkoutSubmitButton = checkoutForm?.querySelector('button[type="submit"]');
    let checkoutIdempotencyKey = '';
    let checkoutPublicToken = '';
    let appliedVoucher = null;
    let appliedVoucherCode = '';
    let appliedCartSignature = '';
    let selectedArea = null;
    let selectedRate = null;
    let quotedCartSignature = '';
    let areaSearchTimer = 0;

    const cartSignature = (cart) => cart
        .map((item) => `${item.itemKey || item.key}:${Number(item.quantity || 0)}:${Number(item.price || 0)}:${Number(item.basePrice || 0)}`)
        .sort()
        .join('|');

    const clearRates = (message = '') => {
        selectedRate = null;
        quotedCartSignature = '';
        if (rateOptions) rateOptions.innerHTML = message ? `<p>${escapeHtml(message)}</p>` : '';
        if (commerceTotal) commerceTotal.hidden = true;
    };

    const clearAppliedVoucher = (message = '') => {
        appliedVoucher = null;
        appliedVoucherCode = '';
        appliedCartSignature = '';
        if (COMMERCE_CHECKOUT_ENABLED) clearRates('Voucher changed. Refresh shipping rates.');
        if (voucherDiscount) voucherDiscount.hidden = true;
        if (voucherStatus) {
            voucherStatus.textContent = message;
            voucherStatus.dataset.state = message ? 'notice' : '';
        }
    };

    const setCustomerError = (message = '') => {
        if (!customerError) return;
        customerError.hidden = !message;
        customerError.textContent = message;
    };

    const getCustomer = () => ({
        fullName: String(fullNameInput?.value || '').trim(),
        address: String(addressInput?.value || '').trim(),
        phone: String(phoneInput?.value || '').trim(),
        email: String(emailInput?.value || '').trim(),
        areaId: String(selectedArea?.id || ''),
        areaName: String(selectedArea?.name || ''),
        postalCode: String(selectedArea?.postal_code || ''),
    });

    const hasRequiredAddressContent = (address = '') => /[\p{L}\p{N}]/u.test(String(address));

    const isCustomerComplete = () => {
        const customer = getCustomer();
        if (!COMMERCE_CHECKOUT_ENABLED) {
            return customer.fullName.length > 1 && hasRequiredAddressContent(customer.address);
        }
        return customer.fullName.length > 1
            && hasRequiredAddressContent(customer.address)
            && customer.phone.replace(/\D/g, '').length >= 8
            && customer.email.includes('@')
            && Boolean(customer.areaId);
    };

    const setSelectedArea = (area) => {
        selectedArea = area?.id ? area : null;
        if (selectedAreaText) {
            selectedAreaText.textContent = selectedArea ? selectedArea.name : 'No Biteship area selected.';
            selectedAreaText.dataset.state = selectedArea ? 'selected' : '';
        }
        if (areaSearchInput && selectedArea) areaSearchInput.value = selectedArea.name;
        if (areaResults) areaResults.hidden = true;
        clearRates(selectedArea ? 'Click “Get rates” to load live Biteship prices.' : '');
        syncCheckoutCustomer();
    };

    const renderRates = (rates, itemsSubtotal, totalWeightGrams) => {
        if (!rateOptions) return;
        selectedRate = null;
        rateOptions.innerHTML = '';
        rates.forEach((rate, index) => {
            const label = document.createElement('label');
            label.className = 'zero-commerce-rate';
            label.innerHTML = `
                <input type="radio" name="zero-shipping-rate" value="${index}">
                <span>
                    <strong>${escapeHtml(`${rate.courier_name} ${rate.courier_service_name}`)}</strong>
                    <small>${escapeHtml(rate.courier_duration || 'Delivery estimate unavailable')} · ${formatPrice(rate.shipping_price)}</small>
                </span>
            `;
            label.querySelector('input')?.addEventListener('change', () => {
                selectedRate = rate;
                if (commerceTotal) {
                    commerceTotal.hidden = false;
                    commerceTotal.textContent = `Products ${formatPrice(itemsSubtotal)} + shipping ${formatPrice(rate.shipping_price)} = ${formatPrice(rate.payment_total)} · ${totalWeightGrams} g`;
                }
                setCustomerError('');
            });
            rateOptions.appendChild(label);
        });
    };

    const syncCheckoutCustomer = () => {
        const customer = getCustomer();
        saveCheckoutCustomer(customer);
        if (isCustomerComplete()) {
            setCustomerError('');
        }
        return customer;
    };

    const openCheckoutDialog = () => {
        const savedCustomer = loadCheckoutCustomer();
        if (fullNameInput) fullNameInput.value = savedCustomer.fullName;
        if (addressInput) addressInput.value = savedCustomer.address;
        if (phoneInput) phoneInput.value = savedCustomer.phone;
        if (emailInput) emailInput.value = savedCustomer.email;
        setSelectedArea(savedCustomer.areaId ? {
            id: savedCustomer.areaId,
            name: savedCustomer.areaName,
            postal_code: savedCustomer.postalCode,
        } : null);
        setCustomerError('');

        if (checkoutDialog?.showModal) {
            checkoutDialog.showModal();
        } else {
            checkoutDialog?.setAttribute('open', '');
        }

        requestAnimationFrame(() => {
            if (!fullNameInput?.value.trim()) {
                fullNameInput?.focus();
            } else {
                addressInput?.focus();
            }
        });
    };

    const closeCheckoutDialog = () => {
        if (checkoutDialog?.close) {
            checkoutDialog.close();
        } else {
            checkoutDialog?.removeAttribute('open');
        }
        setCustomerError('');
    };

    const savedCustomer = loadCheckoutCustomer();
    if (fullNameInput) fullNameInput.value = savedCustomer.fullName;
    if (addressInput) addressInput.value = savedCustomer.address;
    if (phoneInput) phoneInput.value = savedCustomer.phone;
    if (emailInput) emailInput.value = savedCustomer.email;
    selectedArea = savedCustomer.areaId ? {
        id: savedCustomer.areaId,
        name: savedCustomer.areaName,
        postal_code: savedCustomer.postalCode,
    } : null;
    if (selectedAreaText && selectedArea) {
        selectedAreaText.textContent = selectedArea.name;
        selectedAreaText.dataset.state = 'selected';
    }

    const syncBubble = () => {
        if (!cartBubble || !cartBadge) return;
        const count = store.getCount();
        cartBadge.textContent = String(count);
        cartBubble.classList.toggle('has-items', count > 0);
    };

    const render = () => {
        store.syncFromStorage();
        const cart = store.getCart();
        if (selectedRate && cartSignature(cart) !== quotedCartSignature) {
            clearRates('Cart changed. Refresh the shipping rates.');
        }
        if (appliedVoucher && cartSignature(cart) !== appliedCartSignature) {
            clearAppliedVoucher('Cart changed. Apply the voucher again to refresh the discount.');
        }
        cartItems.innerHTML = '';

        if (!cart.length) {
            emptyState?.classList.remove('hide');
        } else {
            emptyState?.classList.add('hide');
        }

        cart.forEach((item) => {
            const itemNode = document.createElement('div');
            const basePrice = Number(item.basePrice || item.price || 0);
            const discount = getDiscountDisplay(item.discount, basePrice, item.price);
            itemNode.className = 'zero-cart-item';
            itemNode.innerHTML = `
                <div>
                    <strong>${escapeHtml(item.label)}</strong>
                    ${renderDiscountRibbon(discount, 'zero-discount-ribbon-inline')}
                    <span>${formatPrice(item.price)} each${discount.active ? ` · was ${formatPrice(basePrice)}` : ''}</span>
                    ${item.unavailable ? '<small class="zero-cart-unavailable">This quantity is unavailable. Update or remove this item.</small>' : ''}
                </div>
                <div class="syrup-cart-controls">
                    <button type="button" data-cart-action="decrease" data-item-key="${escapeHtml(item.key)}" aria-label="Decrease quantity by one">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                            <path d="M5 12h14"></path>
                        </svg>
                    </button>
                    <span class="syrup-cart-quantity" aria-label="Quantity">${item.quantity}</span>
                    <button type="button" data-cart-action="increase" data-item-key="${escapeHtml(item.key)}" aria-label="Increase quantity by one">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                            <path d="M12 5v14"></path>
                            <path d="M5 12h14"></path>
                        </svg>
                    </button>
                    <button type="button" class="syrup-cart-remove" data-cart-action="remove" data-item-key="${escapeHtml(item.key)}" aria-label="Remove ${escapeHtml(item.label)} from cart">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M3 6h18"></path>
                            <path d="M8 6V4h8v2"></path>
                            <path d="M19 6l-1 14H6L5 6"></path>
                            <path d="M10 11v5"></path>
                            <path d="M14 11v5"></path>
                        </svg>
                    </button>
                </div>
            `;
            cartItems.appendChild(itemNode);
        });

        const count = store.getCount();
        const subtotal = store.getTotal();
        const voucherTotal = Number(appliedVoucher?.pricing?.total);
        const total = appliedVoucher && Number.isFinite(voucherTotal) ? voucherTotal : subtotal;
        const voucherSavings = Math.max(0, subtotal - total);
        cartCount.textContent = `${count} item${count === 1 ? '' : 's'}`;
        cartTotal.textContent = formatPrice(total);
        const reviewCount = document.getElementById('zero-checkout-review-count');
        const reviewTotal = document.getElementById('zero-checkout-review-total');
        if (reviewCount) reviewCount.textContent = cartCount.textContent;
        if (reviewTotal) reviewTotal.textContent = formatPrice(total);
        if (voucherDiscount) voucherDiscount.hidden = !appliedVoucher || voucherSavings <= 0;
        if (voucherSaving) voucherSaving.textContent = `-${formatPrice(voucherSavings)}`;
        syncBubble();

        if (!cart.length || cart.some(item => item.unavailable)) {
            checkoutLink?.setAttribute('aria-disabled', 'true');
            checkoutLink?.classList.add('disabled');
            if (checkoutLink) checkoutLink.href = '#';
        } else {
            checkoutLink?.removeAttribute('aria-disabled');
            checkoutLink?.classList.remove('disabled');
            if (checkoutLink) checkoutLink.href = '#';
        }
    };

    let refreshingCatalog = null;
    const refreshCartPrices = (force = false) => {
        if (refreshingCatalog) return refreshingCatalog;
        refreshingCatalog = (async () => {
        const status = document.getElementById('zero-cart-refresh-status');
        if (status) status.textContent = 'Checking current prices…';
        try {
            const rows = await loadZeroCatalog(force);
            if (!rows) {
                if (status) status.textContent = 'Unable to load current prices. Please reload and try again.';
                return false;
            }
            store.syncFromStorage();
            store.reconcileCatalog(rows);
            render();
            const unavailable = store.getCart().some(item => item.unavailable);
            if (status) status.textContent = unavailable ? 'This quantity is unavailable. Update or remove this item.' : '';
            return !unavailable;
        } finally { refreshingCatalog = null; }
        })();
        return refreshingCatalog;
    };

    const openDrawer = () => {
        void refreshCartPrices();
        drawer?.classList.add('active');
        backdrop?.classList.add('active');
        drawer?.setAttribute('aria-hidden', 'false');
        backdrop?.setAttribute('aria-hidden', 'false');
        document.body.classList.add('cart-drawer-open');
        render();
    };

    const closeDrawer = () => {
        drawer?.classList.remove('active');
        backdrop?.classList.remove('active');
        drawer?.setAttribute('aria-hidden', 'true');
        backdrop?.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('cart-drawer-open');
    };

    cartBubble?.addEventListener('click', openDrawer);
    closeButton?.addEventListener('click', closeDrawer);
    backdrop?.addEventListener('click', closeDrawer);
    clearButton?.addEventListener('click', () => {
        store.clear();
        clearAppliedVoucher('');
        if (voucherInput) voucherInput.value = '';
        render();
    });

    voucherForm?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const code = String(voucherInput?.value || '').trim();
        const cart = store.getCart();
        if (!cart.length) {
            clearAppliedVoucher('Add an item before applying a voucher.');
            return;
        }
        if (code.length < 4) {
            clearAppliedVoucher('Enter the voucher code from the event.');
            voucherInput?.focus();
            return;
        }
        if (voucherApplyButton) voucherApplyButton.disabled = true;
        if (voucherStatus) {
            voucherStatus.textContent = 'Checking voucher...';
            voucherStatus.dataset.state = 'notice';
        }
        try {
            const result = await validateVoucher(code, cart);
            appliedVoucher = result;
            appliedVoucherCode = code;
            appliedCartSignature = cartSignature(cart);
            if (COMMERCE_CHECKOUT_ENABLED) clearRates('Voucher changed the item total. Refresh shipping rates.');
            if (voucherStatus) {
                const percent = Number(result.voucher?.discount_percent || 0);
                const behavior = result.voucher?.stacking_mode === 'override'
                    ? 'replaces other discounts'
                    : 'applies on top of other discounts';
                voucherStatus.textContent = `${percent}% voucher applied — ${behavior}.`;
                voucherStatus.dataset.state = 'success';
            }
            render();
        } catch (error) {
            clearAppliedVoucher(error instanceof Error ? error.message : 'Unable to apply this voucher.');
            if (voucherStatus) voucherStatus.dataset.state = 'error';
        } finally {
            if (voucherApplyButton) voucherApplyButton.disabled = false;
        }
    });

    fullNameInput?.addEventListener('input', () => {
        syncCheckoutCustomer();
        render();
    });

    addressInput?.addEventListener('input', () => {
        syncCheckoutCustomer();
        render();
    });

    phoneInput?.addEventListener('input', syncCheckoutCustomer);
    emailInput?.addEventListener('input', syncCheckoutCustomer);

    areaSearchInput?.addEventListener('input', () => {
        if (!COMMERCE_CHECKOUT_ENABLED) return;
        selectedArea = null;
        if (selectedAreaText) {
            selectedAreaText.textContent = 'No Biteship area selected.';
            selectedAreaText.dataset.state = '';
        }
        clearRates('');
        window.clearTimeout(areaSearchTimer);
        const query = areaSearchInput.value.trim();
        if (query.length < 3) {
            if (areaResults) areaResults.hidden = true;
            return;
        }
        areaSearchTimer = window.setTimeout(async () => {
            if (!areaResults) return;
            areaResults.hidden = false;
            areaResults.innerHTML = '<p>Searching Biteship areas…</p>';
            try {
                const result = await commerceRequest('areas', { query: { q: query } });
                areaResults.innerHTML = '';
                if (!result.areas.length) {
                    areaResults.innerHTML = '<p>No matching area found.</p>';
                    return;
                }
                result.areas.forEach((area) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.setAttribute('role', 'option');
                    button.textContent = area.name;
                    button.addEventListener('click', () => setSelectedArea(area));
                    areaResults.appendChild(button);
                });
            } catch (error) {
                areaResults.innerHTML = `<p>${escapeHtml(error instanceof Error ? error.message : 'Area search failed.')}</p>`;
            }
        }, 400);
    });

    getRatesButton?.addEventListener('click', async () => {
        if (!selectedArea) {
            setCustomerError('Search for and select a Biteship destination area first.');
            areaSearchInput?.focus();
            return;
        }
        getRatesButton.disabled = true;
        clearRates('Loading live Biteship rates…');
        setCustomerError('');
        try {
            const cart = store.getCart();
            const result = await commerceRequest('rates', {
                method: 'POST',
                body: {
                    ...commerceCartPayload(cart, appliedVoucherCode),
                    destination_area_id: selectedArea.id,
                    destination_area_name: selectedArea.name,
                    destination_postal_code: selectedArea.postal_code,
                },
            });
            quotedCartSignature = cartSignature(cart);
            renderRates(result.rates, result.items_subtotal, result.total_weight_grams);
        } catch (error) {
            clearRates(error instanceof Error ? error.message : 'Unable to load shipping rates.');
        } finally {
            getRatesButton.disabled = false;
        }
    });

    checkoutLink?.addEventListener('click', async (event) => {
        event.preventDefault();
        if (checkoutLink.classList.contains('disabled')) {
            return;
        }

        if (await refreshCartPrices(true)) openCheckoutDialog();
    });

    checkoutCloseButton?.addEventListener('click', closeCheckoutDialog);
    checkoutCancelButton?.addEventListener('click', closeCheckoutDialog);
    checkoutDialog?.addEventListener('click', (event) => {
        if (event.target === checkoutDialog) {
            closeCheckoutDialog();
        }
    });

    checkoutForm?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const customer = syncCheckoutCustomer();
        if (!isCustomerComplete()) {
            setCustomerError(COMMERCE_CHECKOUT_ENABLED
                ? 'Add your name, phone, email, detailed address, and select a Biteship area.'
                : 'Please add your full name and delivery address before checkout.');
            if (!customer.fullName) {
                fullNameInput?.focus();
            } else {
                addressInput?.focus();
            }
            return;
        }

        const popup = window.open('', '_blank');
        checkoutIdempotencyKey ||= createCheckoutIdempotencyKey();
        checkoutPublicToken ||= `zero-public-${createCheckoutIdempotencyKey()}-${createCheckoutIdempotencyKey()}`;
        if (checkoutSubmitButton) checkoutSubmitButton.disabled = true;
        setCustomerError(COMMERCE_CHECKOUT_ENABLED ? 'Creating your Duitku payment…' : 'Creating your order ID...');
        try {
            if (COMMERCE_CHECKOUT_ENABLED) {
                if (!selectedRate) {
                    throw new Error('Select a Biteship shipping service before payment.');
                }
                const cart = store.getCart();
                const result = await commerceRequest('checkout', {
                    method: 'POST',
                    idempotencyKey: checkoutIdempotencyKey,
                    body: {
                        ...commerceCartPayload(cart, appliedVoucherCode),
                        idempotency_key: checkoutIdempotencyKey,
                        public_token: checkoutPublicToken,
                        quote_token: selectedRate.quote_token,
                        customer: {
                            name: customer.fullName,
                            phone: customer.phone,
                            email: customer.email,
                            address: customer.address,
                        },
                    },
                });
                cart.forEach((item) => trackCommerceEvent('checkout_click', { ...item, orderCode: result.checkout.order_id }, 'Duitku checkout'));
                checkoutIdempotencyKey = '';
                checkoutPublicToken = '';
                if (popup) {
                    popup.opener = null;
                    popup.location.href = result.checkout.payment_url;
                } else {
                    window.location.href = result.checkout.payment_url;
                }
                closeCheckoutDialog();
                return;
            }
            const order = await createWebsiteOrder(store.getCart(), customer, checkoutIdempotencyKey, appliedVoucherCode);
            store.getCart().forEach((item) => trackCommerceEvent('checkout_click', { ...item, orderCode: order.order_id }, 'Cart checkout'));
            const checkoutUrl = store.getCheckoutUrl(customer, order);
            checkoutIdempotencyKey = '';
            if (popup) {
                popup.opener = null;
                popup.location.href = checkoutUrl;
            } else {
                window.location.href = checkoutUrl;
            }
            closeCheckoutDialog();
        } catch (error) {
            popup?.close();
            setCustomerError(error instanceof Error ? error.message : 'Unable to create the website order.');
        } finally {
            if (checkoutSubmitButton) checkoutSubmitButton.disabled = false;
        }
    });

    cartItems?.addEventListener('click', (event) => {
        const target = event.target.closest('[data-cart-action]');
        if (!target) return;
        if (target.dataset.cartAction === 'remove') {
            store.removeItem(target.dataset.itemKey);
            render();
            return;
        }
        const delta = target.dataset.cartAction === 'increase' ? 1 : -1;
        store.updateQuantity(target.dataset.itemKey, delta);
        render();
    });

    window.addEventListener('zero-cart-updated', render);
    window.addEventListener('storage', render);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeDrawer();
        }
    });

    render();

    return {
        openDrawer,
        closeDrawer,
        render,
        store,
    };
};

export const initProductPage = ({
    product,
    dom,
    defaultOptionId,
    defaultSizeId,
    onAdd,
}) => {
    const optionGrid = document.getElementById(dom.optionGridId);
    const sizeSelector = document.getElementById(dom.sizeSelectorId);
    const selectedName = document.getElementById(dom.selectedNameId);
    const selectedDescription = document.getElementById(dom.selectedDescriptionId);
    const selectedImage = document.getElementById(dom.selectedImageId);
    const selectedGroup = document.getElementById(dom.selectedGroupId);
    const selectedPrice = document.getElementById(dom.selectedPriceId);
    const selectedSizeNote = document.getElementById(dom.selectedSizeNoteId);
    const addButton = document.getElementById(dom.addButtonId);

    if (!optionGrid || !sizeSelector || !addButton) return null;

    let selectedOptionId = product.options.some(option => option.id === defaultOptionId) ? defaultOptionId : product.options[0]?.id;
    let selectedSizeId = defaultSizeId || product.sizes[0]?.id;

    const findOption = (optionId) => product.options.find((option) => option.id === optionId);
    const findSize = (sizeId) => product.sizes.find((size) => size.id === sizeId);
    const findInventoryRow = (optionId, sizeId) => product.inventoryRows?.get(`${product.slug}:${optionId}:${sizeId}`) || null;
    const priceForSelection = (size, inventoryRow) => {
        return catalogSelectionPrice(inventoryRow, size?.price);
    };
    const originalPriceForSelection = (inventoryRow, salePrice) => {
        const basePrice = Number(inventoryRow?.price);
        return Number.isFinite(basePrice) && basePrice > 0 && basePrice !== salePrice ? basePrice : null;
    };
    const discountForSelection = (inventoryRow, salePrice) => {
        const basePrice = Number(inventoryRow?.price);
        return getDiscountDisplay(inventoryRow?.discount, basePrice, salePrice);
    };

    const getAvailableSizeIds = (optionId) => findOption(optionId)?.sizes || [];

    const ensureValidSize = () => {
        const availableSizeIds = getAvailableSizeIds(selectedOptionId);
        if (!availableSizeIds.includes(selectedSizeId)) {
            selectedSizeId = availableSizeIds[0];
        }
    };

    const renderSizeSelector = () => {
        const availableSizeIds = getAvailableSizeIds(selectedOptionId);

        sizeSelector.innerHTML = product.sizes.map((size) => {
            const isAvailable = availableSizeIds.includes(size.id);
            const inventoryRow = findInventoryRow(selectedOptionId, size.id);
            const inStock = !product.catalogUnavailable && Boolean(inventoryRow?.available);
            const disabled = !isAvailable || !inStock;
            const displayPrice = priceForSelection(size, inventoryRow);
            const originalPrice = originalPriceForSelection(inventoryRow, displayPrice);
            const discount = discountForSelection(inventoryRow, displayPrice);
            const sizeAriaLabel = `${product.name} ${size.label} ${formatPrice(displayPrice)}${disabled ? ' unavailable' : ''}`;
            return `
                <button type="button" class="syrup-size-chip${size.id === selectedSizeId ? ' active' : ''}${discount.active ? ' has-discount' : ''}" data-size-id="${escapeHtml(size.id)}" aria-pressed="${size.id === selectedSizeId}" aria-label="${escapeHtml(sizeAriaLabel)}" ${disabled ? 'disabled' : ''}>
                    <strong>${escapeHtml(size.label)}</strong>
                    <span class="zero-size-price-row">
                        <span class="zero-size-price">${formatPrice(displayPrice)}</span>
                        ${renderDiscountRibbon(discount)}
                    </span>
                    ${originalPrice ? `<small class="zero-size-compare">${formatPrice(originalPrice)}</small>` : ''}
                    ${!inStock ? '<small class="zero-size-stock">Sold out</small>' : ''}
                </button>
            `;
        }).join('');
    };

    const updateSelectionPanel = () => {
        ensureValidSize();
        const option = findOption(selectedOptionId);
        const size = findSize(selectedSizeId);
        if (!option || !size) {
            addButton.disabled = true;
            addButton.textContent = 'Sold Out';
            if (selectedPrice) selectedPrice.textContent = '';
            if (selectedSizeNote) selectedSizeNote.textContent = 'No sizes are currently available.';
            return;
        }

        if (selectedName) selectedName.textContent = option.name;
        if (selectedDescription) selectedDescription.textContent = PRODUCT_STICK_TO_IT_COPY;
        if (selectedImage) {
            selectedImage.src = option.image;
            selectedImage.alt = `${option.name} ${product.name}`;
        }
        if (selectedGroup) selectedGroup.textContent = option.group;
        const inventoryRow = findInventoryRow(option.id, size.id);
        const displayPrice = priceForSelection(size, inventoryRow);
        const originalPrice = originalPriceForSelection(inventoryRow, displayPrice);
        const discount = discountForSelection(inventoryRow, displayPrice);
        if (selectedPrice) {
            selectedPrice.innerHTML = `
                <span class="zero-price-line">${formatPrice(displayPrice)}${originalPrice ? ` <small>was ${formatPrice(originalPrice)}</small>` : ''}</span>
                ${renderDiscountRibbon(discount, 'zero-discount-ribbon-inline')}
            `;
        }
        if (selectedSizeNote) {
            selectedSizeNote.textContent = product.catalogUnavailable ? 'Unable to load current prices. Please reload and try again.' : '';
        }
        if (addButton) {
            addButton.disabled = product.catalogUnavailable || !inventoryRow?.available;
            addButton.textContent = addButton.disabled ? 'Sold Out' : 'Add To Cart';
        }

        Array.from(optionGrid.querySelectorAll('[data-option-id]')).forEach((button) => {
            button.classList.toggle('active', button.dataset.optionId === selectedOptionId);
            button.setAttribute('aria-pressed', String(button.dataset.optionId === selectedOptionId));
        });

        renderSizeSelector();
    };

    optionGrid.innerHTML = product.options.map((option) => `
        <button type="button" class="syrup-choice-card" data-option-id="${escapeHtml(option.id)}" aria-label="Choose ${escapeHtml(option.name)} ${escapeHtml(product.name)}">
            <strong>${escapeHtml(option.name)}</strong>
        </button>
    `).join('');

    updateSelectionPanel();

    optionGrid.addEventListener('click', (event) => {
        const target = event.target.closest('[data-option-id]');
        if (!target) return;
        selectedOptionId = target.dataset.optionId;
        updateSelectionPanel();
    });

    sizeSelector.addEventListener('click', (event) => {
        const target = event.target.closest('[data-size-id]');
        if (!target || target.hasAttribute('disabled')) return;
        selectedSizeId = target.dataset.sizeId;
        updateSelectionPanel();
    });

    addButton.addEventListener('click', () => {
        const option = findOption(selectedOptionId);
        const size = findSize(selectedSizeId);
        if (!option || !size) return;
        const inventoryRow = findInventoryRow(option.id, size.id);
        if (product.catalogUnavailable || !inventoryRow?.available) return;
        const selectedSku = inventoryRow?.sku_code || inventoryRow?.sku || buildZeroSku(product.slug, option.id, size.id);
        const selectedPrice = priceForSelection(size, inventoryRow);

        const labelParts = [product.checkoutLabel];
        if (product.options.length > 1 || option.name !== product.checkoutLabel) {
            labelParts.push(option.name);
        }
        if (size.label) {
            labelParts.push(size.label);
        }

        onAdd?.({
            key: selectedSku || `${product.slug}:${option.id}:${size.id}`,
            itemKey: inventoryRow?.item_key || `${product.slug}:${option.id}:${size.id}`,
            sku: selectedSku,
            productSlug: product.slug,
            productName: product.checkoutLabel,
            optionId: option.id,
            optionName: option.name,
            sizeId: size.id,
            sizeLabel: size.label,
            label: labelParts.join(' - '),
            price: selectedPrice,
            basePrice: Number(inventoryRow?.price || selectedPrice),
            discount: inventoryRow?.discount || null,
            quantity: 1,
        });
    });

    return {
        getSelection() {
            return {
                option: findOption(selectedOptionId),
                size: findSize(selectedSizeId),
            };
        },
    };
};
