// A small Marketing app for tests: the feed, the links and the collector of docs/MARKETING-INTEGRATION.md,
// and the public article feed of Executive. It can also be slow, be down or take something offline.
// To look at the pages by hand: node tests/fake-marketing.mjs 4777
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const MEDIA_ROOT = new URL('../public/ZERO Media/', import.meta.url);
const MEDIA = {
  'cafe.jpg': 'ZERO Syrup Images/Carousel/Syrup Carousel 1.jpg',
  'range.jpg': 'ZERO Syrup Images/Carousel/Syrup Carousel 2.jpg',
  'shelf.jpg': 'ZERO Syrup Images/Carousel/Syrup Carousel 3.jpg',
  'mini.png': 'ZERO Syrup Images/Carousel/Syrup Meet Mini.png',
  'drops.jpg': 'ZERO Drops Images/Carousel/ZERO Drops Carousel 1.jpg',
  'pocket.jpg': 'ZERO Drops Images/Carousel/ZERO Drops Carousel 3.jpg',
  'pour.jpg': 'ZERO Maple Topping Images/Carousel/Maple Topping Carousel 2.jpg',
  'team.jpg': 'social/about-social-teaser.jpg',
  'zfit-hero.png': 'ZFIT/Hero/ZFIT Hero.png',
  'fiber.jpg': 'ZFIT/Fiber Syrup Carousel/Fiber Syrup 3.jpg',
  'acvs.jpg': 'ZFIT/ACVS Carousel/ACVS 4.jpg',
};
const PUBLISHED = Date.UTC(2026, 11, 20, 3, 0);
const UPDATED = Date.UTC(2026, 11, 26, 9, 30);

/** Every block of the contract, written exactly the way the Marketing app renders it. */
const coffeePage = (img) => `
<section class="mk-hero"><div><small>Resep kopi rumahan</small><h1>Kopi susu manis, tanpa gula</h1><p>ZERO Syrup larut di minuman dingin dan panas. Pilih rasa kesukaan Anda, tuang secukupnya, lalu aduk.</p><p><a class="mk-button" data-mk-buy="syrup" href="#produk">Tambah ke keranjang</a> <a class="mk-button" href="/go/k7m2qd" data-mk-handoff="shopee">Beli di Shopee</a></p></div><figure><img src="${img('cafe.jpg')}" alt="Botol ZERO Syrup di samping segelas kopi" width="1080" height="1080" decoding="async"></figure></section>
<section class="mk-text"><h2>Rasa kafe, dari dapur sendiri</h2><p>Kopi susu di rumah sering terasa kurang karena sirupnya. Kami membuat rasa yang biasa Anda pesan di kafe: Hazelnut, Caramel, Vanilla, sampai Pandan.</p><p>Semua rasa memakai botol yang sama, jadi Anda bisa mencoba yang kecil dulu. Lihat <a href="/lab-tests/">hasil uji lab</a> kami untuk detailnya.</p></section>
<section class="mk-points"><h2>Kenapa memakai ZERO Syrup</h2><ul><li><h3>Nol kalori</h3><p>Manisnya tetap ada tanpa tambahan gula.</p></li><li><h3>Larut di es</h3><p>Tidak perlu air panas untuk mengaduknya.</p></li><li><h3>16 rasa</h3><p>Rasa kopi dan rasa buah untuk minuman lain.</p></li></ul></section>
<section class="mk-split"><figure><img src="${img('shelf.jpg')}" alt="Pilihan botol ZERO Syrup" width="1080" height="1080" loading="lazy" decoding="async"></figure><div><h2>Mulai dari botol kecil</h2><p>Ukuran 50 ml cukup untuk beberapa gelas. Kalau sudah ketemu rasa favorit, lanjutkan dengan 250 ml atau 550 ml.</p><p><a class="mk-button" href="/lab-tests">Lihat hasil lab</a> <a class="mk-button" data-mk-buy="syrup" href="#produk">Pilih rasa</a></p></div></section>
<section class="mk-steps"><h2>Segelas kopi dalam tiga langkah</h2><ol><li><h3>Seduh</h3><p>Siapkan satu shot espresso atau kopi tubruk yang sudah disaring.</p></li><li><h3>Tuang</h3><p>Tambahkan 15 ml ZERO Syrup dan 120 ml susu dingin.</p></li><li><h3>Aduk</h3><p>Isi gelas dengan es, aduk sebentar, dan nikmati.</p></li></ol></section>
<div class="mk-products" data-mk-products="syrup,drops,mapleTopping"><h2>Pilih produk Anda</h2><p>Harga dan stok selalu yang terbaru dari toko kami.</p></div>
<p><a class="mk-button" href="https://www.tokopedia.com/zerofoods?ref&#61;landing" data-mk-handoff="tokopedia" rel="noopener nofollow">Beli di Tokopedia</a> <a class="mk-button" href="https://wa.me/6285842833973?text&#61;Halo%20ZERO%2C%20saya%20mau%20tanya" data-mk-handoff="whatsapp" rel="noopener nofollow">Tanya lewat WhatsApp</a></p>
<figure class="mk-quote"><blockquote><p>Sekarang saya tidak mampir ke kafe lagi sebelum kerja. Hazelnut-nya pas untuk kopi susu.</p></blockquote><figcaption><strong>Contoh kutipan pelanggan</strong>, Bandung (<a href="https://www.instagram.com/p/contoh/" rel="noopener nofollow">sumber</a>)</figcaption></figure>
<section class="mk-compare"><h2>Syrup atau Drops?</h2><table><thead><tr><th></th><th scope="col">ZERO Syrup</th><th scope="col">ZERO Drops</th></tr></thead><tbody><tr><th scope="row">Takaran</th><td>15 ml per gelas</td><td>5 sampai 7 tetes</td></tr><tr><th scope="row">Cocok untuk</th><td>Dapur dan meja kopi</td><td>Tas dan meja kantor</td></tr><tr><th scope="row">Pilihan rasa</th><td>Rasa kopi dan buah</td><td>Rasa kopi dan buah</td></tr></tbody></table></section>
<figure class="mk-image"><img src="${img('team.jpg')}" alt="ZERO di media sosial" width="1080" height="1080" loading="lazy" decoding="async"><figcaption>Resep baru kami bagikan setiap minggu di media sosial.</figcaption></figure>
<section class="mk-gallery"><h2>Satu dapur, banyak rasa</h2><figure><img src="${img('mini.png')}" alt="ZERO Syrup ukuran mini" width="1080" height="1080" loading="lazy" decoding="async"></figure><figure><img src="${img('range.jpg')}" alt="Deretan ZERO Syrup" width="1080" height="1080" loading="lazy" decoding="async"></figure><figure><img src="${img('pour.jpg')}" alt="ZERO Maple Topping dituang" width="1080" height="1080" loading="lazy" decoding="async"></figure></section>
<figure class="mk-video"><iframe src="https://www.youtube-nocookie.com/embed/zerodemo001" title="Kopi susu hazelnut dalam satu menit" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><figcaption>Kopi susu hazelnut dalam satu menit</figcaption></figure>
<aside class="mk-note"><p><strong>Info pengiriman.</strong> Pesanan sebelum pukul 14.00 kami kirim di hari yang sama.</p></aside>
<section class="mk-faq"><h2>Yang sering ditanyakan</h2><details><summary>Berapa takaran untuk satu gelas?</summary><p>Mulai dari 15 ml, lalu sesuaikan dengan selera Anda.</p></details><details><summary>Bisa untuk minuman panas?</summary><p>Bisa. Tuang setelah minuman selesai diseduh, lalu aduk.</p></details><details><summary>Bagaimana cara memesan?</summary><p>Pilih rasa dan ukuran, isi alamat, lalu lanjutkan pesanan lewat WhatsApp.</p></details></section>
<p><a class="mk-button" data-mk-buy="syrup" href="#produk">Pesan ZERO Syrup</a></p>
`;

/** The same blocks with loose elements and other tags. The styles may not depend on one exact structure. */
const fitPage = (img) => `
<section class="mk-hero">
  <h1>Serat harian yang mudah dicampur</h1>
  <p>ZFIT Fiber Syrup larut di air dan minuman dingin. Satu takaran berisi 6 gram serat.</p>
  <a class="mk-button" data-mk-buy="zfitFiberSyrup" href="#produk">Pilih rasa</a>
  <a class="mk-button" href="/go/w4x5yz" data-mk-handoff="whatsapp">Tanya lewat WhatsApp</a>
  <figure><img src="${img('fiber.jpg')}" alt="ZFIT Fiber Syrup"></figure>
</section>
<ul class="mk-points">
  <li>6 gram serat per takaran</li>
  <li>Tanpa rasa atau Lemonade Pomegranate</li>
  <li>Botol 250 ml yang muat di pintu kulkas</li>
  <li>Bisa dicampur ke air, teh, atau jus</li>
</ul>
<section class="mk-split">
  <div><h2>Pasangkan dengan ACVS</h2><p>Sirup cuka apel dari ZFIT hadir dalam botol 100 ml dan 250 ml.</p><ul><li>Campur 15 ml ke segelas air dingin</li><li>Tambahkan es dan irisan lemon</li></ul></div>
  <figure><img src="${img('acvs.jpg')}" alt="ZFIT ACVS"></figure>
</section>
<div class="mk-steps"><h2>Rutinitas sederhana</h2><div><div><h3>Takar</h3><p>Satu takaran untuk satu gelas.</p></div><div><h3>Campur</h3><p>Tuang ke 200 ml air dingin.</p></div><div><h3>Minum</h3><p>Paling enak saat baru dibuat.</p></div></div></div>
<div class="mk-products" data-mk-products="zfitFiberSyrup,zfitAcvs"></div>
<blockquote class="mk-quote"><p>Saya simpan di meja kerja supaya tidak lupa.</p><cite>Contoh kutipan pelanggan, Depok</cite></blockquote>
<section class="mk-faq"><h2>Pertanyaan</h2><details open><summary>Kapan waktu terbaik meminumnya?</summary><p>Kapan saja. Pilih jam yang mudah Anda ingat.</p></details><details><summary>Apakah rasanya manis?</summary><p>Varian tanpa rasa tidak mengubah rasa minuman Anda.</p></details></section>
`;

const articleBody = (img) => `
<figure class="mk-image"><img src="${img('range.jpg')}" alt="Pilihan rasa ZERO Syrup" width="1080" height="1080" decoding="async"><figcaption>Hazelnut dan Caramel paling mudah dipadukan dengan kopi.</figcaption></figure>
<section class="mk-text"><p>Es kopi susu di rumah bisa seenak di kafe. Kuncinya ada di urutan, bukan di mesin yang mahal.</p><h2>Mulai dari kopi yang pekat</h2><p>Seduh kopi dua kali lebih pekat dari biasanya, karena es akan mengencerkannya.</p><ul><li>Pakai 18 gram kopi untuk 120 ml air.</li><li>Dinginkan dulu sebelum bertemu susu.</li></ul></section>
<section class="mk-steps"><h2>Urutannya</h2><ol><li><h3>Sirup</h3><p>Tuang 15 ml ke dasar gelas.</p></li><li><h3>Susu dan es</h3><p>Isi gelas sampai tiga perempat.</p></li><li><h3>Kopi</h3><p>Tuang perlahan di atas es.</p></li></ol></section>
<aside class="mk-note"><p>Ingin lebih ringan? Kurangi sirupnya jadi 10 ml.</p></aside>
<div class="mk-products" data-mk-products="syrup"><h2>Yang dipakai di resep ini</h2></div>
<p><a class="mk-button" href="/go/k7m2qd" data-mk-handoff="shopee">Beli di Shopee</a></p>
`;

const page = (kind, slug, brand, title, summary, html, extra = {}) => ({
  kind, slug, brand, lang: 'id', title, summary, html, products: [], topic: null, author: null, minutes: null, revision: 3,
  published_at: PUBLISHED, updated_at: UPDATED, ...extra, seo: { title: '', description: '', image: '', index: true, ...extra.seo },
});

/** Marketing never sends these, and they are in no list. But the website may not trust it blindly. */
const HOSTILE = Object.entries({
  'gambar-jahat': '<p>Halo</p><img src="/x" alt=">" onerror="window.broken = 1">',
  'bingkai-jahat': '<p>Halo</p><iframe title="x"srcdoc="<script>parent.broken = 1</script>"></iframe>',
  'rincian-jahat': '<p>Halo</p><details title=">" open ontoggle="window.broken = 1"><summary>Halo</summary></details>',
  'barang-asing': '<style>body { display: none }</style><p style="position: fixed">Atribut onclick= dan javascript: hanya teks di sini.</p>'
    + '<form action="https://evil.test"><input name="kartu"></form><iframe src="https://evil.test/embed/abcdef"></iframe><button>Bayar</button>',
}).flatMap(([slug, html]) => ['landing', 'article'].map((kind) => page(kind, slug, 'zero', 'Bukan dari Marketing', '', html, { topic: kind === 'article' ? 'healthy-eating' : null })));

export const PREVIEW_TOKEN = 'pratinjau-uji.abcdefgh12345678';

/** Starts the server. Change `state` during a test to make something go wrong. */
export const startFakeMarketing = async (port = 0) => {
  const state = { mode: 'ok', executive: 'ok', gone: new Set(), missing: new Set(), requests: [], events: [], origins: [], base: '' };
  const img = (name) => `${state.base}/api/site/zero/media/${name}`;
  const pages = () => [
    page('landing', 'kopi-tanpa-gula', 'zero', 'Kopi susu manis, tanpa gula', 'Sirup nol kalori untuk kopi susu di rumah.', coffeePage(img),
      { products: ['syrup', 'drops', 'mapleTopping'], seo: { title: 'Kopi Tanpa Gula | ZERO', description: 'Sirup nol kalori untuk "kopi susu" & minuman dingin.', image: img('cafe.jpg') } }),
    page('landing', 'serat-harian', 'zfit', 'Serat harian yang mudah dicampur', 'ZFIT Fiber Syrup untuk minuman dingin.', fitPage(img), { products: ['zfitFiberSyrup', 'zfitAcvs'], seo: { index: false } }),
    page('landing', 'berbahaya', 'zero', 'Berbahaya', '', '<section class="mk-text"><p>Halo</p><script>alert(1)</script></section>'),
    page('article', 'es-kopi-susu', 'zero', 'Es kopi susu seperti di kafe', 'Urutan yang benar untuk es kopi susu di rumah.', articleBody(img),
      { topic: 'healthy-eating', author: 'Tim Dapur ZERO', minutes: 4, products: ['syrup'], seo: { image: img('cafe.jpg') } }),
    page('article', 'sama-persis', 'zero', 'Versi Marketing', 'Topik dan slug ini juga ada di Executive.', '<section class="mk-text"><p>Isi dari Marketing.</p></section>', { topic: 'healthy-eating', author: 'Marketing', minutes: 1 }),
    page('article', 'tidak-diindeks', 'zfit', 'Catatan khusus', 'Tidak untuk mesin pencari.', '<section class="mk-text"><p>Isi.</p></section>', { topic: 'keeping-fit', author: 'Marketing', minutes: 1, seo: { index: false } }),
  ];
  const drafts = {
    [PREVIEW_TOKEN]: () => ({ ...pages()[0], slug: 'belum-terbit', title: 'Halaman uji', published_at: null }),
    [`${PREVIEW_TOKEN}-artikel`]: () => ({ ...pages()[3], slug: 'artikel-baru', title: 'Artikel uji', published_at: null }),
    ...Object.fromEntries(['landing', 'article'].map((kind) => [`${PREVIEW_TOKEN}-zfit-${kind}`,
      () => ({ ...pages().find((entry) => entry.kind === kind && entry.brand === 'zfit'), slug: 'zfit-belum-terbit', published_at: null })])),
  };
  const links = {
    k7m2qd: { brand: 'zero', kind: 'marketplace', url: 'https://shopee.co.id/zerofoods?af_sub=k7m2qd' },
    w4x5yz: { brand: 'zfit', kind: 'whatsapp', url: 'https://wa.me/6285842833973?text=Halo%20ZFIT' },
    p2p2p2: { brand: 'zero', kind: 'page', url: 'https://zerofoods.id/p/kopi-tanpa-gula/?mk=p2p2p2&utm_campaign=ZERO-0012' },
    bad234: { brand: 'zero', kind: 'url', url: 'http://example.test/tidak-aman' },
    bad345: { brand: 'zero', kind: 'url', url: 'javascript:alert(1)' },
    xyzgo2: { brand: 'zero', kind: 'url', url: 'https://zerofoods.id/go/xyzgo2' },
  };
  const stories = () => [
    { topic: 'healthy-eating', slug: 'sama-persis', title: 'Versi Executive', excerpt: 'Dari Executive.', body_html: '<p>Isi dari Executive.</p>', status: 'published', scheduled_at_utc: '2026-11-02T02:00:00Z' },
    { topic: 'losing-weight', slug: 'cerita-lama', title: 'Cerita lama', excerpt: 'Dari Executive.', body_html: '<p>Isi lama.</p>', status: 'published', scheduled_at_utc: '2026-10-02T02:00:00Z' },
  ];

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const send = (status, body, type = 'application/json') => {
      response.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
      response.end(body === null ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    if (url.pathname === '/api/public-blog/') {
      state.requests.push(url.pathname + url.search);
      if (state.executive === 'down') return send(502, 'Bad gateway', 'text/html');
      return send(200, { ok: true, available: state.executive !== 'hidden', visibility: state.executive === 'hidden' ? 'hidden' : 'live', posts: state.executive === 'hidden' ? [] : stories() });
    }
    if (!url.pathname.startsWith('/api/site/zero/')) return send(404, { ok: false });
    const path = url.pathname.slice('/api/site/zero'.length);
    if (path.startsWith('/media/') && MEDIA[path.slice(7)]) {
      const file = await readFile(new URL(MEDIA[path.slice(7)], MEDIA_ROOT));
      return send(200, file, path.endsWith('.png') ? 'image/png' : 'image/jpeg');
    }
    const kind = url.searchParams.get('kind');
    const slug = url.searchParams.get('slug');
    state.requests.push(`${request.method} ${path}${url.search}`);
    if (state.mode === 'slow') return setTimeout(() => send(200, { ok: true }), 6000);
    if (state.mode === 'down') return send(502, '<h1>Bad gateway</h1>', 'text/html');
    if (state.mode === 'broken') return send(200, '{"ok":true,"page":{"kind":"landing"', 'application/json');
    if (state.mode === 'empty') return send(200, { ok: true });
    if (state.mode === 'huge') return send(200, { ok: true, page: { kind, slug, html: 'x'.repeat(60e6) }, pages: [], url: 'https://zerofoods.id/' });
    if (path === '/collect' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      state.events.push(...JSON.parse(body).events);
      state.origins.push(`${request.headers.origin || ''} ${request.headers['content-type']}`);
      return send(204, null);
    }
    if (path === '/page') {
      if (state.gone.has(slug)) return send(410, { ok: false, gone: true });
      const found = state.missing.has(slug) ? null : [...pages(), ...HOSTILE].find((item) => item.kind === kind && item.slug === slug);
      return found ? send(200, { ok: true, page: found }) : send(404, { ok: false });
    }
    if (path === '/pages') {
      return send(200, { ok: true, pages: pages().filter((item) => item.kind === kind && !state.gone.has(item.slug))
        .map(({ html, products, lang, author, minutes, revision, seo, ...item }) => ({ ...item, image: seo.image, index: seo.index })) });
    }
    if (path === '/preview') {
      const draft = drafts[url.searchParams.get('token')];
      return draft ? send(200, { ok: true, page: draft() }) : send(404, { ok: false });
    }
    const code = path.match(/^\/link\/(\w+)$/)?.[1];
    return links[code] ? send(200, { ok: true, code, ...links[code] }) : send(404, { ok: false });
  });
  await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  state.base = `http://127.0.0.1:${server.address().port}`;
  state.close = () => { server.closeAllConnections(); server.close(); };
  // Refuses connections, the way the real app does while it starts.
  state.sleep = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  state.wake = () => new Promise((resolve) => { server.listen(new URL(state.base).port, '127.0.0.1', resolve); });
  return state;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const state = await startFakeMarketing(Number(process.argv[2] || 4777));
  console.log(`MARKETING_URL=${state.base}`);
}
