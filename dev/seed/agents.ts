import type { Seed } from './kit.ts'
import { audit } from '../../server/core/ctx.ts'
import type { Actor } from '../../server/core/actor.ts'
import { setVoice } from '../../server/modules/agents/voice.ts'
import type { Scope } from '../../shared/access.ts'
import type { BrandId } from '../../shared/brands.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/** Connected apps with some history, and how each brand writes. The connections have no keys, so nothing can use them. */
export function seed(kit: Seed) {
  voices(kit)
  const { db } = kit.app
  const client = (id: string, name: string, redirects: string[], kind: string) =>
    db.run('INSERT OR IGNORE INTO oauth_clients (id, name, redirects, info, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?)', id, name, JSON.stringify(redirects), JSON.stringify({ kind }), kit.now - 60 * DAY, kit.now - 3 * DAY)
  const claude = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
  const chatgpt = 'https://chatgpt.com/oauth/client.json'
  client(claude, 'Claude', ['https://claude.ai/api/mcp/auth_callback'], 'described')
  client(chatgpt, 'ChatGPT', ['https://chatgpt.com/connector/oauth/demo'], 'described')
  client('ap_demo0000000codex', 'Codex', ['http://127.0.0.1/callback'], 'registered')

  const connect = (id: string, who: { id: string; name: string }, app: { client: string; name: string; via: string }, brands: BrandId[], scopes: Scope[], since: number, days: number) => {
    const at = kit.now - since
    db.run(
      'INSERT OR IGNORE INTO agent_grants (id, user_id, client_id, name, via, brands, scopes, created_at, connected_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, who.id, app.client, app.name, app.via, JSON.stringify(brands), JSON.stringify(scopes), at, at, at + days * DAY,
    )
    const person: Actor = { type: 'user', id: who.id, name: who.name, owner: false, memberships: {}, sessionId: '' }
    for (const brand of brands) audit({ db, brand, actor: person, now: at }, 'agent.connected', { type: 'agent', id, name: app.name })
    return { id, user: who.id, brands, at }
  }
  type Made = ReturnType<typeof connect>
  const visits: { at: number; write: () => void }[] = []
  /** One visit: a few calls in a row, `gone` before now. */
  const visit = (to: Made, gone: number, calls: ([tool: string, target?: string] | [tool: string, target: string, why: string])[], brand: BrandId | null = to.brands[0]) => {
    let at = kit.now - gone
    if (at < to.at) return
    calls.forEach(([tool, target = '', why], i) => {
      at += (6 + ((i * 7) % 23)) * 1000
      const line = [at, to.id, to.user, tool === 'context_get' ? null : brand, tool, target, why ? 0 : 1, why ? JSON.stringify([why, {}]) : '', 9 + ((i * 13) % 41)]
      visits.push({ at, write: () => db.run('INSERT INTO agent_calls (at, grant_id, user_id, brand_id, tool, target, ok, note, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ...line) })
    })
    db.run('UPDATE agent_grants SET calls = calls + ?, used_at = max(coalesce(used_at, 0), ?) WHERE id=?', calls.length, at, to.id)
  }

  const web = { client: claude, name: 'Claude', via: 'claude.ai' }
  const chat = { client: chatgpt, name: 'ChatGPT', via: 'chatgpt.com' }
  const putri = { id: 'us_putri', name: 'Putri' }
  const writing: Scope[] = ['read', 'content.write', 'assets.write', 'campaigns.write', 'pages.write']

  // The posts of the demo that Claude wrote carry this id.
  const hers = connect('gr_demo_claude', putri, web, ['zero'], writing, 24 * DAY, 90)
  const wrote = db.all<{ id: string }>("SELECT id FROM posts WHERE brand_id='zero' AND created_by LIKE '%gr_demo_claude%' ORDER BY created_at DESC LIMIT 8").map((row) => row.id)
  const post = (i: number) => wrote[i % Math.max(1, wrote.length)] ?? ''
  for (let day = 23; day >= 2; day--) {
    if (day % 7 === 3 || day % 7 === 4) continue
    const calls: [string, string?][] = [['context_get'], ['briefing_get']]
    if (day % 3 !== 1) calls.push(['posts_list'], ['posts_get', post(day)], ['posts_revise', post(day)], ['posts_submit', post(day)])
    if (day % 4 === 0) calls.push(['accounts_list'], ['assets_list'], ['assets_get'], ['posts_create'])
    if (day % 5 === 0) calls.push(['posts_list'])
    visit(hers, day * DAY - (day % 6) * HOUR, calls)
  }
  visit(hers, 26 * HOUR, [['context_get'], ['posts_list'], ['posts_get', post(1)], ['posts_revise', post(1), 'The post is already approved, so nothing was changed.'], ['posts_propose_time', post(1)]])
  visit(hers, 19 * MINUTE, [['context_get'], ['briefing_get'], ['posts_list'], ['posts_get', post(0)], ['assets_list'], ['assets_get'], ['posts_revise', post(0)], ['posts_submit', post(0)]])

  const saris = connect('gr_demo_chatgpt', { id: 'us_sari', name: 'Sari' }, chat, ['zero', 'zfit'], ['read', 'content.write', 'campaigns.write', 'metrics.write', 'profit.read'], 41 * DAY, 90)
  for (let week = 5; week >= 0; week--) {
    visit(saris, week * 7 * DAY + 5 * HOUR, [['context_get'], ['briefing_get'], ['posts_list'], ['posts_list']])
    visit(saris, week * 7 * DAY + 4.8 * HOUR, [['briefing_get'], ['posts_list']], 'zfit')
  }
  visit(saris, 5 * HOUR - 6 * MINUTE, [['pages_create', '', 'This permission was not given.']])

  const wulan = connect('gr_demo_wulan', { id: 'us_wulan', name: 'Wulan' }, web, ['jenang-gemi'], ['read', 'content.write', 'assets.write'], 81 * DAY, 90)
  for (let week = 11; week >= 0; week--) visit(wulan, week * 7 * DAY + 28 * HOUR, [['context_get'], ['briefing_get'], ['posts_list'], ['posts_get'], ['posts_create']])

  // One that Putri tried on her own computer and ended again.
  const old = connect('gr_demo_codex', putri, { client: 'ap_demo0000000codex', name: 'Codex', via: 'local' }, ['zero'], ['read'], 16 * DAY, 30)
  visit(old, 15.9 * DAY, [['context_get'], ['posts_list'], ['posts_create', '', 'This permission was not given.']])
  db.run("UPDATE agent_grants SET revoked_at=?, revoked_by='us_putri' WHERE id='gr_demo_codex'", kit.now - 12 * DAY)
  for (const { write } of visits.sort((a, b) => a.at - b.at)) write()
  audit({ db, brand: 'zero', actor: { type: 'user', id: putri.id, name: putri.name, owner: false, memberships: {}, sessionId: '' }, now: kit.now - 12 * DAY }, 'agent.ended', { type: 'agent', id: 'gr_demo_codex', name: 'Codex' })
}

function voices(kit: Seed) {
  const write = (brand: BrandId, days: number, text: string) => kit.at(kit.now - days * DAY, () => setVoice(kit.ctx(brand, 'manager'), { text }))
  write(
    'zero',
    38,
    `Sapa pembaca dengan “kamu”. Hangat, santai, dan singkat: dua atau tiga kalimat sudah cukup.

Kata yang sering kami pakai: tanpa gula, tetap manis, resep sederhana, dapur rumah.

Jangan pernah: menjanjikan manfaat kesehatan atau berat badan, memakai kata “diet”, membandingkan dengan merek lain, atau menulis harga di caption.

Tutup dengan satu ajakan kecil, misalnya simpan resepnya atau coba besok pagi. Paling banyak satu emoji dan lima hashtag. #ZEROFoods selalu ada.`,
  )
  write(
    'zfit',
    30,
    `Sapa pembaca dengan “kamu”. Aktif dan jujur, seperti teman latihan. Kalimat pendek.

Bicara tentang kebiasaan harian: minum serat setelah makan, jalan pagi, tidur cukup.

Jangan pernah: klaim menurunkan berat badan, foto sebelum dan sesudah, atau kata “instan”. Untuk pertanyaan tentang penyakit, arahkan ke dokter.

#ZFIT dan #SeratHarian selalu ada.`,
  )
  write(
    'jenang-gemi',
    55,
    `Sapa pembaca dengan “Kak”. Lembut, sopan, dan bernostalgia: rasa rumah, resep turun-temurun, sarapan yang tenang.

Pakai nama bahan yang asli: aren, santan, pandan, klepon.

Jangan pernah: menyebut jamu sebagai obat, atau menjanjikan hasil. Cukup ceritakan rasanya dan cara menikmatinya.

Tutup dengan “Sugeng dhahar” untuk bubur. #JenangGemi selalu ada.`,
  )
}
