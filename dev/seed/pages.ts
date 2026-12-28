import type { Seed } from './kit.ts'
import { addDays, at, dayOf, HOUR, MINUTE } from '../../shared/time.ts'
import { newBlock, newButton, type Block, type PageFull, type PageInput, type PageKind } from '../../shared/pages.ts'
import type { BrandId } from '../../shared/brands.ts'
import * as pages from '../../server/modules/pages/service.ts'

/**
 * Landing pages and articles in every state: online, ready, waiting for a review, sent back, changed after a review, and just begun.
 * The words are invented for the demo. They hold no medical promises, and no real customer is quoted.
 */
type Who = 'creator' | 'claude' | 'manager'
type Draft = { kind: PageKind; title: string; slug: string } & PageInput

export async function seed(kit: Seed) {
  const { now } = kit
  const ago = (days: number, clock = '10:00') => at(addDays(dayOf(now), -days), clock)

  const write = (brand: BrandId, who: Who, when: number, draft: Draft) => kit.at(when, () => pages.createPage(kit.ctx(brand, who), draft as any))
  const submit = (brand: BrandId, who: Who, when: number, page: PageFull, note = '') => kit.at(when, () => pages.submitPage(kit.ctx(brand, who), page.id, { version: page.version, note }))
  const approve = (brand: BrandId, when: number, page: PageFull) => kit.at(when, () => pages.approvePage(kit.ctx(brand, 'approver'), page.id, { version: page.version, revision: page.revision }))
  const publish = (brand: BrandId, when: number, page: PageFull) => kit.at(when, () => pages.publishPage(kit.ctx(brand, 'approver'), page.id, { version: page.version, revision: page.revision }))
  const sendBack = (brand: BrandId, when: number, page: PageFull, note: string) => kit.at(when, () => pages.sendBackPage(kit.ctx(brand, 'approver'), page.id, { version: page.version, note }))
  const revise = (brand: BrandId, who: Who, when: number, page: PageFull, change: PageInput) => kit.at(when, () => pages.savePage(kit.ctx(brand, who), page.id, { version: page.version, ...change }))
  const online = (brand: BrandId, who: Who, days: number, draft: Draft) => {
    const review = submit(brand, who, ago(days, '10:20'), write(brand, who, ago(days, '09:10'), draft))
    return publish(brand, ago(days, '14:05'), approve(brand, ago(days, '14:00'), review))
  }
  const swap = (blocks: Block[], index: number, change: object) => blocks.map((b, i) => (i === index ? ({ ...b, ...change } as Block) : b))

  /* ---- ZERO ---- */
  const zero = (name: string, alt: string) => ({ assetId: kit.asset('zero', name), alt })
  const zeroNote = newBlock('note', { text: 'Informasi di halaman ini bukan saran medis. Jika Anda memiliki kondisi kesehatan tertentu, tanyakan kepada dokter atau ahli gizi Anda.' })

  const coffee = online('zero', 'creator', 24, {
    kind: 'landing',
    title: 'Kopi susu tanpa gula',
    slug: 'kopi-tanpa-gula',
    summary: 'Satu tuang ZERO Syrup, dan kopi susu Anda tetap manis tanpa tambahan gula.',
    seo: { title: 'Kopi susu tanpa gula dengan ZERO Syrup', description: 'Manis yang sama, tanpa tambahan gula. Lihat cara membuat es kopi susu di rumah dengan ZERO Syrup.' },
    blocks: [
      newBlock('hero', {
        eyebrow: 'Untuk peminum kopi',
        title: 'Tetap manis. Tanpa gula.',
        text: 'Satu tuang ZERO Syrup cukup untuk segelas es kopi susu. Rasanya akrab, gulanya tidak ada.',
        image: zero('zero-coffee', 'Tiga botol ZERO Syrup di atas meja gelap, dikelilingi biji kopi'),
        buttons: [newButton('product', 'syrup', 'Beli ZERO Syrup'), newButton('website', '/lab-tests/', 'Lihat hasil lab')],
      }),
      newBlock('points', {
        title: 'Kenapa cocok untuk kopi',
        items: [
          { title: 'Langsung larut', text: 'Cair sejak awal, jadi tidak ada gula yang mengendap di dasar gelas.' },
          { title: '3,48 kkal per 100 gram', text: 'Satu porsi hampir tidak menambah kalori pada minuman Anda.' },
          { title: 'Gula tidak terdeteksi', text: 'Hasil uji laboratorium kami bisa Anda baca sendiri di [halaman uji lab](/lab-tests/).' },
        ],
      }),
      newBlock('steps', {
        title: 'Es kopi susu dalam tiga langkah',
        items: [
          { title: 'Tuang', text: 'Masukkan 20 ml ZERO Syrup ke dalam gelas berisi es.' },
          { title: 'Tambah susu', text: 'Tuang 120 ml susu dingin, lalu aduk sebentar.' },
          { title: 'Siram kopi', text: 'Akhiri dengan satu shot espresso atau 60 ml kopi pekat.' },
        ],
      }),
      newBlock('products', { title: 'Pilih rasa Anda', keys: ['syrup', 'drops'] }),
      newBlock('faq', {
        title: 'Yang sering ditanyakan',
        items: [
          { title: 'Apakah rasanya sama seperti gula?', text: 'Manisnya mirip, dengan akhir yang lebih ringan. Mulai dari takaran kecil, lalu sesuaikan dengan selera Anda.' },
          { title: 'Bisa untuk minuman panas?', text: 'Bisa. Tuang setelah minuman jadi, lalu aduk.' },
          { title: 'Berapa lama tahan setelah dibuka?', text: 'Simpan di kulkas setelah dibuka, dan ikuti tanggal yang tercetak di botol.' },
        ],
      }),
      zeroNote,
    ],
  })

  const family = write('zero', 'claude', ago(2, '15:40'), {
    kind: 'landing',
    title: 'Paket hemat untuk serumah',
    slug: 'paket-hemat-serumah',
    summary: 'Syrup, Drops, dan Maple Topping untuk kopi, teh, dan sarapan di rumah.',
    seo: { title: 'Paket hemat ZERO untuk serumah' },
    blocks: [
      newBlock('hero', {
        eyebrow: 'Promo',
        title: 'Satu paket untuk serumah.',
        text: 'Syrup untuk kopi, Drops untuk teh, Maple Topping untuk pancake. Semua manis, tanpa tambahan gula.',
        image: zero('zero-group', 'Deretan botol ZERO Syrup dengan berbagai rasa'),
        buttons: [newButton('product', 'syrup', 'Pilih paket Anda')],
      }),
      newBlock('products', { title: 'Isi paketnya', keys: ['syrup', 'drops', 'mapleTopping'] }),
      newBlock('split', {
        side: 'right',
        image: zero('zero-fruit', 'Tiga botol ZERO Syrup di antara stroberi dan mangga'),
        title: 'Rasa buah untuk sore hari.',
        text: 'Strawberry, Mango, dan Lychee enak untuk teh, soda, atau yogurt. Takarannya sama seperti sirup biasa: tuang secukupnya.\n\n- 3,48 kkal per 100 gram\n- Gula tidak terdeteksi menurut uji laboratorium kami',
        buttons: [newButton('website', '/zero-syrup/', 'Lihat semua rasa')],
      }),
      newBlock('steps', {
        title: 'Cara ikut promo',
        items: [
          { title: 'Pilih paket', text: 'Masukkan produk yang Anda suka ke keranjang.' },
          { title: 'Isi alamat', text: 'Harga paket langsung terlihat sebelum Anda memesan.' },
          { title: 'Tunggu di rumah', text: 'Pesanan dikirim dari Yogyakarta.' },
        ],
      }),
      zeroNote,
    ],
  })
  submit('zero', 'claude', ago(2, '15:55'), family, 'Halaman promo untuk pembeli yang sudah punya Syrup. Mohon cek urutan produk dan judul besarnya.')

  let guide = online('zero', 'creator', 33, {
    kind: 'article',
    title: 'Cara mengganti gula di kopi susu tanpa mengubah rasanya',
    slug: 'mengganti-gula-di-kopi-susu',
    topic: 'healthy-eating',
    author: 'Putri, tim ZERO',
    summary: 'Takaran, urutan menuang, dan tiga kesalahan kecil yang membuat kopi terasa hambar.',
    seo: { image: kit.asset('zero', 'zero-coffee') },
    blocks: [
      newBlock('text', {
        text: 'Banyak orang berhenti di hari ketiga. Bukan karena tidak kuat tanpa gula, tetapi karena kopinya terasa berbeda. Padahal yang perlu diubah sering kali hanya takaran dan urutannya.\n\n## Mulai dari takaran yang Anda kenal\n\nSatu sendok makan gula kira-kira setara dengan **15 sampai 20 ml** ZERO Syrup dalam segelas es kopi susu. Mulailah dari 15 ml. Rasa manis lebih mudah ditambah daripada dikurangi.',
      }),
      newBlock('image', { image: zero('zero-group', 'Deretan botol ZERO Syrup dengan berbagai rasa'), caption: 'Untuk kopi susu, mulai dari rasa yang paling akrab di lidah Anda.' }),
      newBlock('text', {
        text: '## Urutan yang membuat perbedaan\n\n1. Sirup lebih dulu, langsung di atas es.\n2. Susu dingin, lalu aduk pelan.\n3. Kopi terakhir, supaya lapisannya tetap terlihat.\n\n## Tiga kesalahan yang sering terjadi\n\n- Menuang terlalu banyak di hari pertama, lalu merasa kemanisan.\n- Mengganti kopi dan pemanis di hari yang sama. Ubah satu hal dulu.\n- Lupa mengaduk sampai ke dasar gelas.\n\nIngin tahu apa isi botolnya? Semua [hasil uji lab](/lab-tests/) bisa Anda baca.',
      }),
      newBlock('products', { title: 'Produk di artikel ini', keys: ['syrup'] }),
      zeroNote,
    ],
  })
  // The version from a month ago stays online while somebody writes the next one.
  guide = revise('zero', 'creator', now - 3 * HOUR, guide, {
    title: 'Mengganti gula di kopi susu, tanpa mengubah rasanya',
    summary: 'Takaran, urutan menuang, dan empat kesalahan kecil yang membuat kopi terasa hambar.',
    blocks: swap(guide.doc.blocks, 2, {
      text: '## Urutan yang membuat perbedaan\n\n1. Sirup lebih dulu, langsung di atas es.\n2. Susu dingin, lalu aduk pelan sekitar sepuluh detik.\n3. Kopi terakhir, supaya lapisannya tetap terlihat.\n\n## Empat kesalahan yang sering terjadi\n\n- Menuang terlalu banyak di hari pertama, lalu merasa kemanisan.\n- Mengganti kopi dan pemanis di hari yang sama. Ubah satu hal dulu.\n- Lupa mengaduk sampai ke dasar gelas.\n- Memakai es yang sudah setengah cair, sehingga kopinya encer.\n\nIngin tahu apa isi botolnya? Semua [hasil uji lab](/lab-tests/) bisa Anda baca.',
    }),
  })

  const label = write('zero', 'creator', ago(5, '11:10'), {
    kind: 'article',
    title: 'Membaca label gula dalam satu menit',
    slug: 'membaca-label-gula',
    topic: 'healthy-eating',
    author: 'Putri, tim ZERO',
    summary: 'Tiga angka di belakang kemasan yang paling berguna, dan satu yang sering menipu.',
    seo: { image: kit.asset('zero', 'zero-mini') },
    blocks: [
      newBlock('text', {
        text: 'Label gizi terlihat rumit, tetapi Anda hanya perlu tiga angka: **takaran saji**, **gula total**, dan **jumlah sajian per kemasan**.\n\n## Mulai dari takaran saji\n\nSemua angka di label berlaku untuk satu sajian, bukan satu kemasan. Botol 500 ml sering berisi dua sampai tiga sajian.\n\n## Lalu gula total\n\nEmpat gram gula kira-kira satu sendok teh. Kalikan dengan jumlah sajian yang benar-benar Anda minum.',
      }),
      newBlock('compare', {
        title: 'Contoh hitungan',
        columns: ['Per sajian', 'Per botol 500 ml'],
        rows: [
          { label: 'Takaran', cells: ['200 ml', '2,5 sajian'] },
          { label: 'Gula total', cells: ['16 g', '40 g'] },
          { label: 'Kira-kira', cells: ['4 sendok teh', '10 sendok teh'] },
        ],
      }),
      newBlock('image', { image: zero('zero-fruit', 'Tiga botol ZERO Syrup di antara stroberi dan mangga'), caption: '' }),
      zeroNote,
    ],
  })
  sendBack('zero', ago(4, '16:25'), submit('zero', 'creator', ago(5, '11:45'), label), 'Tabelnya sudah jelas. Judul “yang sering menipu” belum dijawab di teks: tambahkan satu paragraf tentang istilah lain untuk gula. Foto buahnya tidak cocok, tolong pakai foto label kemasan.')

  approve(
    'zero',
    ago(1, '13:30'),
    submit(
      'zero',
      'claude',
      ago(1, '11:05'),
      write('zero', 'claude', ago(1, '10:50'), {
        kind: 'article',
        title: 'Es teh lemon untuk siang yang panas',
        slug: 'es-teh-lemon',
        topic: 'keeping-fit',
        author: 'Tim ZERO',
        summary: 'Resep empat bahan yang bisa disiapkan pagi hari dan diminum sampai sore.',
        seo: { image: kit.asset('zero', 'zero-fruit') },
        blocks: [
          newBlock('image', { image: zero('zero-fruit', 'Tiga botol ZERO Syrup di antara stroberi dan mangga'), caption: 'Untuk teh lemon, mulai dari rasa Lychee atau Mango.' }),
          newBlock('text', { text: 'Teh dingin yang enak dimulai dari teh yang tidak terlalu lama diseduh. Tiga menit sudah cukup.\n\n## Bahan untuk satu liter\n\n- 3 kantong teh hitam\n- 1 liter air, setengahnya panas\n- 1 buah lemon, diiris tipis\n- 60 sampai 80 ml ZERO Syrup rasa Lychee' }),
          newBlock('steps', {
            title: 'Cara membuat',
            items: [
              { title: 'Seduh', text: 'Rendam teh dalam 500 ml air panas selama tiga menit, lalu angkat kantongnya.' },
              { title: 'Dinginkan', text: 'Tambahkan 500 ml air dingin, irisan lemon, dan ZERO Syrup.' },
              { title: 'Simpan', text: 'Masukkan ke kulkas. Paling segar jika habis di hari yang sama.' },
            ],
          }),
          newBlock('products', { title: 'Produk di artikel ini', keys: ['syrup'] }),
        ],
      }),
      'Resep ringan untuk minggu depan. Semua takaran sudah saya hitung untuk satu liter.',
    ),
  )

  write('zero', 'creator', now - 40 * MINUTE, {
    kind: 'landing',
    title: 'Halaman untuk pengikut kreator kopi',
    slug: 'kreator-kopi',
    template: 'creator',
  } as any)

  /* ---- ZFIT ---- */
  const zfit = (name: string, alt: string) => ({ assetId: kit.asset('zfit', name), alt })
  const zfitNote = newBlock('note', { text: 'Informasi di halaman ini bukan saran medis. Serat bekerja paling baik bersama air putih dan makanan yang beragam.' })

  const fiber = online('zfit', 'creator', 19, {
    kind: 'landing',
    title: 'Serat harian yang mudah diminum',
    slug: 'serat-setiap-hari',
    summary: 'ZFIT Fiber Syrup menambahkan 6 gram serat ke minuman yang sudah Anda minum setiap hari.',
    seo: { title: 'ZFIT Fiber Syrup: 6 gram serat per sajian' },
    blocks: [
      newBlock('hero', {
        eyebrow: 'ZFIT Fiber Syrup',
        title: 'Serat Anda, dalam satu tuang.',
        text: '6 gram serat di setiap sajian. Tuang ke air, teh, atau smoothie, lalu lanjutkan hari Anda.',
        image: zfit('zfit-fiber-2', 'Botol ZFIT Fiber Syrup dan seorang pria yang memegang botolnya, latar hijau'),
        buttons: [newButton('product', 'zfitFiberSyrup', 'Beli Fiber Syrup')],
      }),
      newBlock('points', {
        title: 'Dibuat untuk rutinitas',
        items: [
          { title: '6 gram per sajian', text: 'Jumlah yang sama setiap kali, jadi mudah dihitung.' },
          { title: 'Dua pilihan', text: 'Unflavored untuk dicampur ke apa saja, Lemonade Pomegranate untuk air dingin.' },
          { title: 'Botol 250 ml', text: 'Muat di pintu kulkas dan di tas olahraga.' },
        ],
      }),
      newBlock('split', {
        side: 'left',
        image: zfit('zfit-fiber-1', 'Botol ZFIT Fiber Syrup dan seorang perempuan yang memegang gelas, latar merah muda'),
        title: 'Kapan sebaiknya diminum?',
        text: 'Pilih satu waktu yang tetap, misalnya bersama sarapan. Mulai dari setengah sajian selama beberapa hari, dan minum cukup air putih.',
        buttons: [],
      }),
      newBlock('products', { title: 'Pilih Fiber Syrup Anda', keys: ['zfitFiberSyrup'] }),
      newBlock('faq', {
        title: 'Yang sering ditanyakan',
        items: [
          { title: 'Apakah terasa kental?', text: 'Tidak. Setelah diaduk, minuman Anda tetap ringan.' },
          { title: 'Bisa dicampur ke minuman panas?', text: 'Bisa. Aduk sampai larut sebelum diminum.' },
        ],
      }),
      zfitNote,
    ],
  })

  approve(
    'zfit',
    ago(1, '17:10'),
    submit(
      'zfit',
      'creator',
      ago(2, '10:35'),
      write('zfit', 'creator', ago(2, '09:20'), {
        kind: 'landing',
        title: 'Kenalan dengan ACVS',
        slug: 'kenalan-dengan-acvs',
        summary: 'Cuka apel dengan rasa yang lebih bersahabat, dalam botol 100 ml dan 250 ml.',
        blocks: [
          newBlock('hero', {
            eyebrow: 'Baru',
            title: 'Cuka apel, tanpa drama.',
            text: 'Semua yang Anda cari dari cuka apel, dengan rasa yang membuat Anda mau mengulanginya besok.',
            image: zfit('zfit-acvs-1', 'Dua gelas minuman cuka apel dengan irisan apel dan kayu manis'),
            buttons: [newButton('product', 'zfitAcvs', 'Coba ACVS')],
          }),
          newBlock('steps', {
            title: 'Cara minum',
            items: [
              { title: 'Ukur', text: 'Tuang satu sajian ke dalam gelas.' },
              { title: 'Campur', text: 'Tambahkan 200 ml air dingin. Jangan diminum langsung dari botol.' },
              { title: 'Nikmati', text: 'Minum bersama makanan, lalu bilas mulut dengan air putih.' },
            ],
          }),
          newBlock('gallery', { title: '', images: [zfit('zfit-acvs-2', 'Segelas minuman cuka apel dengan es dan irisan apel'), zfit('zfit-acvs-3', 'Botol ZFIT ACVS dengan daftar empat keunggulan'), zfit('zfit-acvs-4', 'Seorang perempuan memegang gelas di samping botol ZFIT ACVS')] }),
          newBlock('products', { title: 'Dua ukuran botol', keys: ['zfitAcvs'] }),
          zfitNote,
        ],
      }),
    ),
  )

  const count = online('zfit', 'creator', 27, {
    kind: 'article',
    title: 'Berapa banyak serat yang Anda makan hari ini?',
    slug: 'berapa-banyak-serat',
    topic: 'keeping-fit',
    author: 'Rani, tim ZFIT',
    summary: 'Cara menghitung serat dari satu hari makan biasa, tanpa aplikasi dan tanpa timbangan.',
    seo: { image: kit.asset('zfit', 'zfit-fiber-1') },
    blocks: [
      newBlock('text', { text: 'Coba ingat makanan Anda kemarin. Nasi, telur, sepotong tempe, dan mungkin satu buah. Enak dan mengenyangkan, tetapi seratnya sering di bawah dugaan.\n\n## Hitungan cepat\n\nTidak perlu tepat sampai gram terakhir. Cukup tahu kelompoknya.' }),
      newBlock('compare', {
        title: '',
        columns: ['Porsi', 'Serat kira-kira'],
        rows: [
          { label: 'Nasi putih', cells: ['1 piring', '1 g'] },
          { label: 'Tempe', cells: ['2 potong', '3 g'] },
          { label: 'Pepaya', cells: ['1 mangkuk', '3 g'] },
          { label: 'Sayur bening', cells: ['1 mangkuk', '3 g'] },
          { label: 'ZFIT Fiber Syrup', cells: ['1 sajian', '6 g'] },
        ],
      }),
      newBlock('text', { text: '## Tambah pelan-pelan\n\nTambahkan satu sumber serat setiap beberapa hari, dan minum lebih banyak air. Tubuh Anda perlu waktu untuk terbiasa.\n\nIngin cara yang paling praktis? Baca [halaman Fiber Syrup](/p/serat-setiap-hari/).' }),
      newBlock('products', { title: 'Produk di artikel ini', keys: ['zfitFiberSyrup'] }),
    ],
  })

  // Sent back once, corrected by Claude, and with the reviewer again: this one carries the mark “Changed”.
  const sour = write('zfit', 'claude', ago(6, '09:30'), {
    kind: 'article',
    title: 'Minum cuka apel tanpa mengernyit',
    slug: 'cuka-apel-tanpa-mengernyit',
    topic: 'healthy-eating',
    author: 'Rani, tim ZFIT',
    summary: 'Lima campuran sederhana untuk Anda yang tidak suka rasa asam yang tajam.',
    seo: { image: kit.asset('zfit', 'zfit-acvs-1') },
    blocks: [
      newBlock('text', { text: 'Cuka apel ampuh untuk semua orang, tetapi rasanya sering membuat berhenti di hari kedua. Lima campuran ini membuatnya lebih mudah.' }),
      newBlock('points', {
        title: 'Lima campuran',
        items: [
          { title: 'Air soda dan es', text: 'Gelembungnya membuat rasa asam terasa lebih ringan.' },
          { title: 'Teh melati dingin', text: 'Aromanya menutup bau cuka.' },
          { title: 'Jeruk peras', text: 'Asam bertemu asam, dengan manis alami dari buah.' },
          { title: 'Air kelapa', text: 'Cocok setelah olahraga.' },
          { title: 'Semangka blender', text: 'Segar untuk siang hari.' },
        ],
      }),
      newBlock('image', { image: zfit('zfit-acvs-2', 'Segelas minuman cuka apel dengan es dan irisan apel'), caption: 'Campur dengan minimal 200 ml cairan.' }),
      zfitNote,
    ],
  })
  const sourBack = sendBack('zfit', ago(4, '10:10'), submit('zfit', 'claude', ago(6, '09:40'), sour, 'Draf pertama dari ide Rani.'), 'Kalimat pertama terdengar seperti janji kesehatan. Tolong ganti, dan tambahkan produk di bagian akhir.')
  const sourNew = revise('zfit', 'claude', ago(3, '08:15'), sourBack, {
    blocks: [
      ...swap(sourBack.doc.blocks, 0, { text: 'Banyak orang penasaran dengan cuka apel, lalu berhenti di hari kedua karena rasanya. Lima campuran ini membuatnya lebih mudah diminum.' }).slice(0, 3),
      newBlock('products', { title: 'Produk di artikel ini', keys: ['zfitAcvs'] }),
      zfitNote,
    ],
  })
  submit('zfit', 'claude', ago(3, '08:20'), sourNew, 'Kalimat pertama sudah diganti dan produk ACVS ada di bagian akhir.')

  /* ---- Jenang Gemi ---- */
  const jg = (name: string, alt: string) => ({ assetId: kit.asset('jenang-gemi', name), alt })
  const jgNote = newBlock('note', { text: 'Jenang Gemi bukan obat dan kami tidak mengklaim dapat menyembuhkan penyakit apa pun.' })

  const breakfast = online('jenang-gemi', 'creator', 21, {
    kind: 'landing',
    title: 'Sarapan hangat, siap dalam dua menit',
    slug: 'sarapan-hangat',
    summary: 'Bubur pati garut yang lembut di perut, dari satu sachet dan segelas kecil air.',
    seo: { title: 'Bubur Jenang Gemi: sarapan hangat dalam dua menit' },
    blocks: [
      newBlock('hero', {
        eyebrow: 'Bubur pati garut',
        title: 'Pagi yang tenang dimulai dari semangkuk bubur',
        text: 'Satu sachet, sedikit air, dua menit di atas api kecil. Sarapan hangat Anda sudah siap sebelum rumah mulai ramai.',
        image: jg('jg-bowls', 'Empat mangkuk Bubur Jenang Gemi dengan rasa yang berbeda'),
        buttons: [newButton('product', 'bubur', 'Pesan bubur'), newButton('whatsapp', '0812-0000-0000', 'Tanya kami')],
      }),
      newBlock('points', {
        title: 'Disukai karena sederhana',
        items: [
          { title: 'Pati garut asli', text: 'Bahan yang sudah lama dikenal di dapur Jawa.' },
          { title: 'Lembut', text: 'Teksturnya halus, nyaman untuk memulai hari.' },
          { title: 'Empat rasa', text: 'Original, Gula Aren, Vanilla, dan Klepon.' },
        ],
      }),
      newBlock('steps', {
        title: 'Cara menyeduh',
        items: [
          { title: 'Larutkan', text: 'Campur satu sachet dengan sekitar 100 ml air, lalu aduk sampai rata.' },
          { title: 'Masak', text: 'Panaskan dengan api kecil sekitar dua menit sambil terus diaduk.' },
          { title: 'Sajikan', text: 'Angkat saat sudah kental dan bening, lalu nikmati selagi hangat.' },
        ],
      }),
      newBlock('products', { title: 'Pilih paket Anda', keys: ['bubur'] }),
      newBlock('faq', {
        title: 'Yang sering ditanyakan',
        items: [
          { title: 'Isi satu kotak berapa?', text: 'Tersedia pilihan 15, 30, dan 60 sachet.' },
          { title: 'Bisa dimasak lebih kental?', text: 'Bisa. Kurangi airnya sedikit demi sedikit sampai sesuai selera Anda.' },
          { title: 'Apakah ini obat?', text: 'Bukan. Jenang Gemi adalah makanan untuk rutinitas harian Anda.' },
        ],
      }),
      jgNote,
    ],
  })

  submit(
    'jenang-gemi',
    'claude',
    ago(1, '09:25'),
    write('jenang-gemi', 'claude', ago(1, '09:05'), {
      kind: 'landing',
      title: 'Rasa Klepon sudah datang',
      slug: 'rasa-klepon',
      summary: 'Wangi pandan dan manis gula aren, sekarang dalam semangkuk bubur hangat.',
      blocks: [
        newBlock('hero', {
          eyebrow: 'Rasa baru',
          title: 'Klepon, tetapi dalam mangkuk',
          text: 'Wangi pandan, manis gula aren, dan hangatnya bubur pati garut. Rasa jajanan pasar untuk pagi Anda.',
          image: jg('jg-klepon', 'Semangkuk Bubur Jenang Gemi rasa Klepon yang hijau'),
          buttons: [newButton('product', 'bubur', 'Coba rasa Klepon')],
        }),
        newBlock('split', {
          side: 'right',
          image: jg('jg-bowl', 'Semangkuk bubur hangat di atas kain goni'),
          title: 'Resep rumah, langkah yang sama',
          text: 'Cara menyeduhnya tidak berubah: satu sachet, sekitar 100 ml air, dua menit di atas api kecil. Taburi kelapa parut jika Anda suka.',
          buttons: [],
        }),
        newBlock('products', { title: 'Pesan sekarang', keys: ['bubur'] }),
        jgNote,
      ],
    }),
    'Halaman peluncuran rasa Klepon. Gambar utama memakai foto sachet dari pustaka.',
  )

  const evening = online('jenang-gemi', 'creator', 30, {
    kind: 'article',
    title: 'Empat cara menikmati bubur garut di luar jam sarapan',
    slug: 'empat-cara-menikmati-bubur',
    topic: 'Resep',
    author: 'Agus, tim Jenang Gemi',
    summary: 'Dari camilan sore sampai pencuci mulut, dengan satu sachet yang sama.',
    seo: { image: kit.asset('jenang-gemi', 'jg-bowls') },
    blocks: [
      newBlock('text', { text: 'Bubur garut identik dengan pagi hari. Padahal semangkuk kecil di sore hari sama nyamannya, apalagi saat hujan.\n\n## 1. Dengan pisang hangat\n\nPanggang irisan pisang sebentar di wajan, lalu letakkan di atas bubur rasa Original.\n\n## 2. Sebagai pencuci mulut\n\nMasak rasa Vanilla sedikit lebih kental, tuang ke gelas kecil, dan dinginkan satu jam.' }),
      newBlock('image', { image: jg('jg-vanilla', 'Semangkuk Bubur Jenang Gemi rasa Vanilla'), caption: 'Rasa Vanilla paling cocok untuk disajikan dingin.' }),
      newBlock('text', { text: '## 3. Dengan taburan kacang\n\nSangrai kacang tanah, tumbuk kasar, dan taburkan di atas rasa Gula Aren.\n\n## 4. Untuk berbagi\n\nMasak dua sachet sekaligus dengan 200 ml air. Cukup untuk tiga mangkuk kecil.' }),
      newBlock('products', { title: 'Produk di artikel ini', keys: ['bubur'] }),
    ],
  })

  sendBack(
    'jenang-gemi',
    ago(2, '14:50'),
    submit(
      'jenang-gemi',
      'creator',
      ago(3, '13:15'),
      write('jenang-gemi', 'creator', ago(3, '11:40'), {
        kind: 'article',
        title: 'Mengenal pati garut, dari umbi sampai mangkuk',
        slug: 'mengenal-pati-garut',
        topic: 'Bahan',
        author: 'Agus, tim Jenang Gemi',
        summary: 'Dari mana asalnya, bagaimana diolah, dan kenapa teksturnya begitu lembut.',
        seo: { image: kit.asset('jenang-gemi', 'jg-box') },
        blocks: [
          newBlock('text', { text: 'Garut adalah umbi yang tumbuh baik di tanah Jawa. Bentuknya memanjang, warnanya putih, dan patinya sangat halus.\n\n## Dari umbi menjadi pati\n\nUmbi dicuci, diparut, lalu diperas dengan air. Endapan putih yang tersisa dikeringkan dan digiling. Dari proses inilah pati garut berasal.\n\n## Kenapa terasa lembut\n\nButirannya kecil dan mudah larut. Saat dipanaskan, pati berubah dari putih susu menjadi bening dan kental.' }),
          newBlock('image', { image: jg('jg-original', 'Semangkuk Bubur Jenang Gemi rasa Original'), caption: '' }),
          newBlock('products', { title: 'Produk di artikel ini', keys: ['bubur'] }),
        ],
      }),
    ),
    'Bagus dan mudah dibaca. Tolong ganti fotonya dengan foto umbi garut, karena di sini kita belum menjual. Tambahkan juga satu kalimat tentang siapa yang menanamnya.',
  )

  submit(
    'jenang-gemi',
    'creator',
    now - 5 * HOUR,
    write('jenang-gemi', 'creator', now - 6 * HOUR, {
      kind: 'article',
      title: 'Jamu gula aren untuk sore hari',
      slug: 'jamu-gula-aren-sore-hari',
      topic: 'Panduan',
      author: 'Agus, tim Jenang Gemi',
      summary: 'Cara menyeduh Jamu Gemi supaya rasa kunyitnya hangat dan tidak pahit.',
      seo: { image: kit.asset('jenang-gemi', 'jg-jamu') },
      blocks: [
        newBlock('image', { image: jg('jg-jamu-pour', 'Satu sachet Jamu Gemi dituang ke dalam gelas'), caption: 'Tuang perlahan sambil diaduk.' }),
        newBlock('text', { text: 'Jamu tidak harus pahit. Jamu Gemi memakai gula aren, kunyit, pati garut, dan psyllium husk, sehingga rasanya bulat dan hangat.\n\n## Takaran yang pas\n\nSatu sachet untuk **150 ml** air hangat. Aduk sampai larut, diamkan sebentar, lalu minum sebelum mengental.' }),
        newBlock('products', { title: 'Produk di artikel ini', keys: ['jamu'] }),
      ],
    }),
  )

  countVisits(kit, [
    [coffee, 74, 0.032],
    [guide, 38, 0.012],
    [fiber, 41, 0.027],
    [count, 22, 0.008],
    [breakfast, 63, 0.041],
    [evening, 17, 0.014],
  ])
}

/** Totals as the websites report them: visitors who came without a campaign link. Always the same numbers for the same day. */
function countVisits(kit: Seed, list: [PageFull, perDay: number, orders: number][]) {
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (const [page, perDay, share] of list) {
    const since = Math.min(29, Math.floor((kit.now - page.liveAt!) / (24 * HOUR)))
    for (let day = since; day >= 0; day--) {
      const date = addDays(dayOf(kit.now), -day)
      const visits = Math.round(perDay * (0.55 + random() * 0.8) * (day === 0 ? 0.4 : 1))
      const numbers = { visit: visits, product: Math.round(visits * 0.36), cart: Math.round(visits * share * 2.4), checkout: Math.round(visits * share + random() * 0.8) }
      for (const [event, n] of Object.entries(numbers)) {
        if (n) kit.app.db.run("INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES (?, ?, '', ?, ?, ?) ON CONFLICT (brand_id, day, link_code, event, page_id) DO UPDATE SET n = n + excluded.n", brandOf(kit, page.id), date, event, page.id, n)
      }
    }
  }
}
const brandOf = (kit: Seed, id: string): string => kit.app.db.get('SELECT brand_id FROM pages WHERE id=?', id)!.brand_id
