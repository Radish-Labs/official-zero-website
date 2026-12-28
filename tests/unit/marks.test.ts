import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentFor, openWorld } from './agents.kit.ts'
import { marksIn, withoutMarks } from '../../shared/marks.ts'
import { autoName, checkAll, emptyDraft, fixFor, gather, solved, titleFrom, type Draft, type Target } from '../../shared/compose.ts'
import { issuesOf } from '../../shared/posts.ts'

/** What ChatGPT copies along with a text, and everything that only looks like it. */

test('the marks go and every word stays, in captions as ChatGPT writes them', () => {
  for (const [pasted, clean, marks] of [
    ['**Resep baru minggu ini**', 'Resep baru minggu ini', '**'],
    ['__Teh__ lemon', 'Teh lemon', '__'],
    ['## Cara bikin', 'Cara bikin', '##'],
    ['# Kopi susu tanpa gula\n\n**Bahan:**\n- 2 sdm **ZERO Syrup**\n- 200 ml susu\n\n**Cara bikin:**\n1. *Seduh* kopi\n2. Tuang susu\n\n#KopiSusu #TanpaGula', 'Kopi susu tanpa gula\n\nBahan:\n- 2 sdm ZERO Syrup\n- 200 ml susu\n\nCara bikin:\n1. Seduh kopi\n2. Tuang susu\n\n#KopiSusu #TanpaGula', '# **'],
    ['☕ **Kopi susu, tapi tanpa gula?** Bisa banget!\n\nCukup *dua tetes* ZERO Drops. Cek _link di bio_ ya 👆\n\n#zero_foods #kopi_susu', '☕ Kopi susu, tapi tanpa gula? Bisa banget!\n\nCukup dua tetes ZERO Drops. Cek link di bio ya 👆\n\n#zero_foods #kopi_susu', '**'],
    ['🔥**PROMO AKHIR TAHUN**🔥\nHanya **Rp25.000**/botol, hemat **50%**!', '🔥PROMO AKHIR TAHUN🔥\nHanya Rp25.000/botol, hemat 50%!', '**'],
    ['**Zero Foods**-nya sudah sampai? **Kopi**nya jangan lupa.', 'Zero Foods-nya sudah sampai? Kopinya jangan lupa.', '**'],
    ['***Baru!*** **Kopi *susu* dingin** dan **teh *lemon***, "**manis**" (**tanpa gula**)', 'Baru! Kopi susu dingin dan teh lemon, "manis" (tanpa gula)', '*** **'],
    ['### Opsi #2\n**Jenang Gemi**, camilan khas Kudus', 'Opsi #2\nJenang Gemi, camilan khas Kudus', '### **'],
    ['Pakai kode `ZERO10` sebelum 31 Desember.', 'Pakai kode ZERO10 sebelum 31 Desember.', '`'],
    ['Ini captionnya:\n\n```text\nTeh lemon dingin 🍋\n\n#TehLemon\n```', 'Ini captionnya:\n\nTeh lemon dingin 🍋\n\n#TehLemon', '```'],
    [':::writing{variant="social_post" id="48291"}\nSiang panas? **Es kopi** dulu.\n:::', 'Siang panas? Es kopi dulu.', '::: **'],
    ['\\#TanpaGula \\#ZeroFoods dari @zero\\_foods', '#TanpaGula #ZeroFoods dari @zero_foods', '\\'],
    ['Pesan di [zerofoods.id](https://zerofoods.id) atau [tanya dulu](https://zerofoods.id/tanya_kami?a_b=c_d).', 'Pesan di https://zerofoods.id atau tanya dulu (https://zerofoods.id/tanya_kami?a_b=c_d).', '[ ]( )'],
    ['Gula darah stabil.:contentReference[oaicite:3]{index=3} Cocok untuk sahur【4†source】.', 'Gula darah stabil. Cocok untuk sahur.', '【 】'],
    ['**Three ways to enjoy iced tea** 🍹\n\n- **Lemon:** fresh and light\n- **Peach:** _sweet_, no sugar\n\nWhich one is yours?', 'Three ways to enjoy iced tea 🍹\n\n- Lemon: fresh and light\n- Peach: sweet, no sugar\n\nWhich one is yours?', '**'],
    // A backslash says that the star behind it is one, for example the star of a footnote.
    ['**Promo Gajian!**\nDiskon **50%**\\* untuk semua varian.\n\n\\*Syarat & ketentuan berlaku.', 'Promo Gajian!\nDiskon 50%* untuk semua varian.\n\n*Syarat & ketentuan berlaku.', '** \\'],
    ['\\***Gratis ongkir\\*** se-Jawa, bunyinya \\*sruput\\*', '*Gratis ongkir* se-Jawa, bunyinya *sruput*', '** \\'],
    ['Diskon 50%\\*\\* untuk semua varian\n\\*\\*S&K berlaku', 'Diskon 50%** untuk semua varian\n**S&K berlaku', '\\'],
    // Bold words that go on in the next line.
    ['**Kopi Susu Tanpa Gula\nManisnya Dapat, Gulanya Nol!**', 'Kopi Susu Tanpa Gula\nManisnya Dapat, Gulanya Nol!', '**'],
    ['**Promo Gajian**\n🔥 **Beli 2 gratis 1  \nsampai *Minggu*\\*,\nselama masih ada** 🔥\n\n- **Kopi**\n- Teh', 'Promo Gajian\n🔥 Beli 2 gratis 1  \nsampai Minggu*,\nselama masih ada 🔥\n\n- Kopi\n- Teh', '** \\'],
    ['“**Kopi susu\ntanpa gula?**” Tentu!\n\n**...dan ternyata**\n**enak**', '“**Kopi susu\ntanpa gula?**” Tentu!\n\n...dan ternyata\nenak', '**'],
    // The star of a footnote inside of slanted words.
    ['**Promo Gajian!**\nDiskon **50%**\\* untuk semua varian.\n\n*\\*Syarat & ketentuan berlaku.*\n_\\*khusus hari ini_', 'Promo Gajian!\nDiskon 50%* untuk semua varian.\n\n*Syarat & ketentuan berlaku.\n*khusus hari ini', '** \\'],
  ]) {
    assert.equal(withoutMarks(pasted), clean)
    assert.equal(marksIn(pasted).join(' '), marks, pasted)
    assert.deepEqual([withoutMarks(clean), marksIn(clean)], [clean, []], 'and a second time changes nothing')
  }
})

test('what only looks like a mark stays exactly as it is', () => {
  for (const text of [
    'Manisnya dapat, gulanya nol.\n\nGeser untuk kenalan dengan ZERO Syrup, dari kopi pagi sampai es buah sore.\n\n#ZEROSyrup #TanpaGula #KopiSusu',
    '#kopi_susu #resep_kopi #tanpa_gula_2026',
    '# kopi #teh #susu',
    '#1 di hati pencinta kopi',
    'Harga Rp50.000 jadi Rp35.000* 🎉\n*Syarat & ketentuan berlaku',
    'Diskon 50%** untuk semua varian\n**Selama persediaan masih ada',
    'Diskon 50%**, gratis ongkir** ke seluruh Jawa\n**S&K berlaku',
    'Diskon 50%**\n**S&K berlaku\nGratis ongkir**\n**Min. belanja Rp200.000',
    'Gratis ongkir (se-Jawa)**; cicilan 0%**, hanya hari ini**\n**Khusus member',
    '**S&K berlaku\n\nGratis ongkir** hari ini',
    'Pemenang minggu ini:\n1. **ri dari Solo\n2. Sa** dari Kudus',
    'Selamat kepada pemenang!\n🎁 **ri dari Solo\n🎁 Sa** dari Kudus',
    'Harga promo Rp **.000\nHemat sampai 6**',
    'Diskon sampai **% hari ini\nKode: KOPI**',
    'Diskon sampai **% hari ini, kode KOPI**',
    'Harga promo Rp ***.000, WA 0812****5678',
    'Cihuy \\*o*/ \\*^o^*/ akhirnya libur',
    'Gratis ongkir* se-Jawa, cicilan 0%* (*min. belanja Rp200.000)',
    '*) Harga dapat berubah.\n**) Khusus pembelian di website.',
    '*sruput* ahh, segarnya',
    '*Promo hari ini* khusus untuk grup WhatsApp ini, _jangan sampai lewat_',
    'Selamat Jum`at, semoga do`a kita dikabulkan',
    'Selamat `Idul Fitri, mohon ma`af lahir dan batin',
    'Pemenang: @si**ta, @bu**di dan 0812**5678, 0813****4321',
    'Kata mereka: "K***L banget sih, a*****g enaknya"',
    'Follow @zero_foods_id, @__zero__ dan @_kopi_susu_',
    'https://zerofoods.id/p/__promo__/a_b_c?utm_source=ig_bio&utm_campaign=ZERO_0012',
    'Menu minggu ini\n___\nKopi susu\n____________\nTeh lemon\n---\nEs buah\n***\n* * *',
    'Lengkapi kalimatnya: kopi tanpa ___ itu seperti __ tanpa __.',
    'Nama: ______\nTanggal: __/__/____\nNilai: __/10',
    'Bahan:\n- 2 sdm sirup\n- 200 ml susu\n\n* aduk rata\n+ es batu\n• sajikan',
    '1. Seduh kopi\n2) Tuang susu\n- [ ] Foto dulu',
    '> 100 pelanggan sudah coba\n>> Klik link di bio <<',
    'Makin segar (*^_^*) ^_^ -_- T_T (*_*) \\(^o^)/ ¯\\_(ツ)_/¯',
    'Porsi 2 * 3 = 6, ukuran 10*10*5 cm, rasio 1:2 ~ 1:3',
    '~~Rp50.000~~ Rp35.000',
    '## PROMO ##\n::: HARI INI :::\n** DISKON **',
    '【PROMO】 [KHUSUS HARI INI] (terbatas)',
    'Kirim ke [nama kota] (Jabodetabek saja)',
    'C:\\foto\\kopi_susu.jpg',
    '5 bahan, 3 langkah, 0 gula.\n\nTim ☕ atau tim 🍵? Tulis di komentar 👇',
    '',
  ])
    assert.deepEqual([withoutMarks(text), marksIn(text)], [text, []])
})

test('a very long text does not hold up anybody', () => {
  const started = performance.now()
  for (const piece of ['**a ', ' **a', ' __a', '`a ', '[a', '[a](https://', '# ', '【', '\n```', '{', ' ', '*', '_', '\\#a', '**a\n', 'a**\n', '**a\n\n', 'a** **b\n', '\\*', '\\*a'])
    for (const text of [piece.repeat(65_000 / piece.length), '## a' + piece.repeat(65_000 / piece.length)]) (withoutMarks(text), marksIn(text))
  const took = performance.now() - started
  assert.ok(took < 6000, `${Math.round(took)} ms`)
})

const media = [{ kind: 'video' as const, width: 1080, height: 1920, durationMs: 20_000, bytes: 9_000_000 }]
const say = (platform: 'instagram' | 'youtube', texts: { title?: string; caption?: string; firstComment?: string }) =>
  issuesOf(platform, { format: platform === 'youtube' ? 'short' : 'reel', title: 'Judul', caption: 'Halo', firstComment: '', link: '', media, ...texts }).map(({ level, message, vars }) => [level, message.replace('{marks}', String(vars?.marks))])

test('the checks name the marks, and who would see them', () => {
  const marked = '**Kopi**\n## Cara'
  assert.deepEqual(say('instagram', { caption: marked }), [['warn', 'People would see the formatting marks “##”, “**” in the caption.']])
  assert.deepEqual(say('instagram', { firstComment: marked }), [['warn', 'People would see the formatting marks “##”, “**” in the first comment.']])
  assert.deepEqual(say('instagram', { title: '**Kopi**' }), [['warn', 'The title has the formatting marks “**”. Only your team reads it.']], 'Instagram shows no title')
  assert.deepEqual(say('youtube', { title: '**Kopi**' }), [['warn', 'People would see the formatting marks “**” in the title.']])
  assert.deepEqual(say('youtube', { title: 'Kopi #1', caption: 'Kopi *susu*\n- satu\n#kopi_susu' }), [])
})

test('one press takes them out, only where it was pressed', () => {
  const [ig, yt]: Target[] = [{ id: 'ig', platform: 'instagram', slots: [] }, { id: 'yt', platform: 'youtube', slots: [] }]
  const draft: Draft = { ...emptyDraft(), accountIds: ['ig', 'yt'], shared: { ...emptyDraft().shared, title: '__Kopi__', caption: '**Kopi** susu', media: media as never }, own: { yt: { caption: '## Kopi' } } }
  const press = (from: Draft, targets: Target[], spot: 'caption' | 'title') => {
    const [found] = gather(checkAll(from, targets, 0), spot)
    const fix = fixFor(found.issue, checkAll(from, found.targets, 0)[0].version)!
    assert.equal(fix.label, 'Take them out')
    return solved(from, [ig, yt], found.targets, fix, 0)
  }
  const shared = press(draft, [ig], 'caption')
  assert.deepEqual([shared.shared.caption, shared.own.yt.caption], ['Kopi susu', '## Kopi'])
  const own = press(draft, [yt], 'caption')
  assert.deepEqual([own.shared.caption, own.own.yt.caption], ['**Kopi** susu', 'Kopi'])
  assert.equal(press(draft, [ig, yt], 'title').shared.title, 'Kopi')
})

test('the name of a post in the calendar and a suggested title have no marks', () => {
  assert.equal(autoName('**Resep baru minggu ini**\nlanjut'), 'Resep baru minggu ini')
  assert.equal(autoName('**Kopi Susu Tanpa Gula\nManisnya Dapat!**'), 'Kopi Susu Tanpa Gula', 'the bold words go on in the next line')
  assert.equal(titleFrom('## Es kopi **susu** #kopi'), 'Es kopi susu')
})

test('Claude and ChatGPT hear about their marks, and their text stays as they wrote it', async () => {
  const world = await openWorld()
  try {
    const agent = await agentFor(world, 'putri')
    const caption = '**Resep baru minggu ini**\n\n## Cara bikin\n- Seduh\n- Tuang\n\n#kopi_susu'
    const { posts } = await agent.call('posts_create', { accounts: [{ account_id: 'ac_zero_fb' }], title: '**Resep baru**', caption })
    const post = await agent.call('posts_get', { post_id: posts[0].post_id })
    assert.deepEqual([post.title, post.caption], ['**Resep baru**', caption])
    assert.deepEqual([post.must_fix, post.worth_checking], [[], ['People would see the formatting marks “##”, “**” in the caption.', 'The title has the formatting marks “**”. Only your team reads it.']])
    const better = await agent.call('posts_revise', { post_id: post.post_id, version: post.version, title: 'Resep baru', caption: withoutMarks(caption), note: 'Tanpa tanda format.' })
    assert.deepEqual(better.worth_checking, [])
    const page = await agent.call('pages_create', { kind: 'article', title: '**Lima cara** menikmati kopi', summary: 'Singkat saja.' })
    assert.match(JSON.stringify(page), /Visitors would see the formatting mark “\*\*”\./)
  } finally {
    world.close()
  }
})
