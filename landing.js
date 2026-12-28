import './catalog.js';
import { ZERO_PRODUCTS } from './zero-products.js';
import { translateText } from './zero-i18n.js';

// Marketing only names the products of a page. Names, pictures, prices and the cart come from this
// shop. catalog.js, which already runs the catalog page, does the rest with the elements made here.
const CARD_IMAGES = {
    zfitFiberSyrup: '/ZERO Media/ZFIT/Fiber Syrup Carousel/Fiber Syrup 3.jpg',
    zfitAcvs: '/ZERO Media/ZFIT/ACVS Carousel/ACVS 4.jpg',
};

const createElement = (tag, properties = {}, children = []) => {
    const element = Object.assign(document.createElement(tag), properties);
    element.append(...children);
    return element;
};

// Phones from before 2022 have no Object.hasOwn.
const isProduct = (key) => Object.keys(ZERO_PRODUCTS).includes(key);

const buildCard = (key, language) => {
    const product = ZERO_PRODUCTS[key];
    const isCampaignPhoto = key in CARD_IMAGES;
    const photo = createElement('img', {
        src: CARD_IMAGES[key] || product.heroImage, alt: product.name, width: 1080, height: 1080, loading: 'lazy', decoding: 'async',
    });
    const price = createElement('strong', { textContent: language === 'id' ? 'Memuat harga…' : 'Loading price…' });
    price.dataset.catalogPrice = '';
    const sizes = createElement('span');
    sizes.dataset.catalogSizes = '';
    const button = createElement('button', {
        type: 'button', className: 'n-btn primary quick-add-trigger', textContent: language === 'id' ? 'Pilih varian' : 'Choose a variant',
    });
    button.dataset.product = key;
    button.setAttribute('aria-label', `${button.textContent}: ${product.name}`);
    const card = createElement('article', { className: 'mk-product' }, [
        createElement('div', { className: `mk-product-image${isCampaignPhoto ? ' is-photo' : ''}` }, [photo]),
        createElement('div', { className: 'mk-product-copy' }, [
            createElement('h3', { textContent: product.name }),
            createElement('p', { textContent: translateText(product.description, language) }),
            createElement('div', { className: 'mk-product-price' }, [price, sizes]),
            button,
        ]),
    ]);
    card.dataset.catalogProduct = key;
    return card;
};

const fillProducts = (block, language) => {
    const keys = [...new Set(block.dataset.mkProducts.split(',').map((key) => key.trim()))]
        .filter(isProduct);
    if (!keys.length) {
        block.hidden = true;
        return;
    }
    const grid = createElement('div', { className: 'mk-product-grid' }, keys.map((key) => buildCard(key, language)));
    grid.dataset.count = Math.min(keys.length, 3);
    block.append(grid);
};

// A link cannot be disabled or opened with the space bar, so the buy links become real buttons.
const createBuyButton = (link) => {
    if (!isProduct(link.dataset.mkBuy)) {
        if (!document.getElementById('produk')) link.href = '/catalog/';
        return;
    }
    const button = createElement('button', { type: 'button', className: `${link.className} quick-add-trigger` }, [...link.childNodes]);
    button.dataset.product = link.dataset.mkBuy;
    link.replaceWith(button);
};

const createDialog = () => {
    if (document.getElementById('quick-add-modal')) return;
    const close = createElement('button', { type: 'button', className: 'quick-add-close', textContent: '×' });
    close.setAttribute('aria-label', 'Close modal');
    const dialog = createElement('dialog', { id: 'quick-add-modal', className: 'quick-add-modal' }, [
        close, createElement('div', { id: 'quick-add-container' }),
    ]);
    dialog.setAttribute('aria-labelledby', 'quick-add-title');
    dialog.setAttribute('data-lenis-prevent', '');
    // The styles of this dialog belong to .catalog-page.
    document.body.append(createElement('div', { className: 'catalog-page' }, [dialog]));
};

// Articles have no cart button of their own. Without one nobody could reach the cart after adding a product.
const createCartButton = () => {
    if (document.getElementById('syrup-cart-bubble')) return;
    document.body.insertAdjacentHTML('beforeend', `
        <button id="syrup-cart-bubble" class="syrup-cart-fab" type="button" aria-label="Open cart and checkout">
            <svg class="syrup-cart-fab-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="20" r="1.3"></circle><circle cx="18" cy="20" r="1.3"></circle><path d="M3 4h2.2l2.3 10.2a1 1 0 0 0 .98.78H18.4a1 1 0 0 0 .97-.76L21 8H7.1"></path></svg>
            <span id="syrup-cart-badge" class="syrup-cart-badge" aria-label="Cart item count">0</span>
        </button>`);
};

// A link to a YouTube video plays right here. The player itself is only loaded after a click.
const initVideoLink = (link) => {
    let id = '';
    try {
        const url = new URL(link.href);
        if (/(^|\.)youtu\.be$/.test(url.hostname)) id = url.pathname.slice(1);
        else if (/(^|\.)youtube(-nocookie)?\.com$/.test(url.hostname)) id = url.searchParams.get('v') || url.pathname.split('/').pop();
    } catch {
        return;
    }
    if (!/^[\w-]{11}$/.test(id)) return;
    if (!link.querySelector('img')) link.style.backgroundImage = `url("https://i.ytimg.com/vi/${id}/hqdefault.jpg")`;
    link.addEventListener('click', (event) => {
        event.preventDefault();
        const player = createElement('iframe', {
            src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`, title: link.textContent.trim() || 'Video', allowFullscreen: true,
        });
        player.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
        link.replaceWith(player);
        player.focus();
    });
};

// catalog.js writes its notes in English. The page has a language of its own, so they are translated here.
const translateCatalogNotes = (page, language) => {
    const translate = (element) => {
        const text = translateText(element.textContent, language);
        if (text !== element.textContent) element.textContent = text;
    };
    new MutationObserver((changes) => changes.forEach(({ target, addedNodes }) => {
        if (target instanceof Element && target.matches('[data-catalog-price]')) translate(target);
        addedNodes.forEach((node) => { if (node instanceof Element && node.matches('.catalog-availability')) translate(node); });
    })).observe(page, { childList: true, subtree: true });
};

document.querySelectorAll('link[data-late-font]').forEach((link) => { link.media = 'all'; });
document.querySelectorAll('.mk-page').forEach((page) => {
    const language = page.lang === 'en' ? 'en' : 'id';
    const products = [...page.querySelectorAll('[data-mk-products]')];
    products.forEach((block) => fillProducts(block, language));
    const first = products.find((block) => !block.hidden);
    if (first && !document.getElementById('produk')) first.id = 'produk';
    page.querySelectorAll('a[data-mk-buy]').forEach(createBuyButton);
    page.querySelectorAll('.mk-video a[href]').forEach(initVideoLink);
    if (!page.querySelector('.quick-add-trigger')) return;
    createDialog();
    createCartButton();
    translateCatalogNotes(page, language);
});
