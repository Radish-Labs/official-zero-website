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
  type Call = [tool: string, target?: string, why?: string]
  const visits: { at: number; write: () => void }[] = []
  /** One visit: a few calls in a row, from this moment on. A tool of a part that is not here yet is left out. */
  const visit = (to: Made, start: number, wanted: Call[], brand: BrandId | null = to.brands[0]) => {
    const calls = wanted.filter(([tool, , why]) => why || kit.app.tools.find(tool))
    let at = start
    if (at < to.at || !calls.length) return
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

  /** The calls that lead to what the history of the brand shows, so that both tell the same story. */
  const STEPS: Record<string, (target: string) => Call[]> = {
    'post.created': () => [['accounts_list'], ['assets_list'], ['posts_create']],
    'post.revised': (id) => [['posts_list'], ['posts_get', id], ['posts_revise', id]],
    'post.submitted': (id) => [['posts_list'], ['posts_get', id], ['posts_revise', id], ['posts_submit', id]],
    'page.created': () => [['page_guide'], ['pages_create']],
    'page.revised': (id) => [['pages_get', id], ['pages_save', id]],
    'page.submitted': (id) => [['pages_submit', id]],
    'campaign.created': () => [['campaigns_list'], ['campaigns_create']],
    'link.created': () => [['campaigns_list'], ['links_create']],
  }
  /** Claude for one person in one brand: what it did in the other parts of the demo, and a look around on some other days. */
  const works = (id: string, who: { id: string; name: string }, brand: BrandId) => {
    const did = db.all<{ at: number; action: string; target_id: string; born: number | null }>(
      'SELECT l.at, l.action, l.target_id, p.created_at AS born FROM audit_log l LEFT JOIN posts p ON p.id = l.target_id WHERE l.actor_id=? AND l.brand_id=? ORDER BY l.at, l.id', id, brand,
    )
    const since = Math.min(80 * DAY, Math.max(24 * DAY, kit.now - (did[0]?.at ?? kit.now) + 2 * DAY))
    const to = connect(id, who, web, [brand], writing, since, 90)
    const together: (typeof did)[] = []
    for (const one of did) {
      const last = together.at(-1)
      if (last && one.at - last.at(-1)!.at < 30 * MINUTE) last.push(one)
      else together.push([one])
    }
    for (const group of together) {
      const calls = group.flatMap((one) => (one.action === 'post.submitted' && one.born === one.at ? STEPS['post.created'] : (STEPS[one.action] ?? (() => [])))(one.target_id))
      visit(to, group[0].at - 90_000, [['context_get'], ...(group.length > 1 ? ([['briefing_get']] as Call[]) : []), ...calls.filter(([tool, target], i) => target || calls.findIndex(([other]) => other === tool) === i)])
    }
    for (let day = Math.floor(since / DAY) - 1; day >= 1; day--) if (day % 7 !== 3 && day % 3 !== 1) visit(to, kit.now - day * DAY - (day % 5) * HOUR, [['context_get'], ['briefing_get'], ...(day % 2 ? ([['posts_list']] as Call[]) : ([['analytics_overview'], ['analytics_content']] as Call[]))])
    return to
  }

  const hers = works('gr_demo_claude', putri, 'zero')
  const approved = db.get<{ id: string }>("SELECT id FROM posts WHERE brand_id='zero' AND status='approved' AND delivery='none' AND approved_at < ? ORDER BY approved_at DESC LIMIT 1", kit.now - 27 * HOUR)
  if (approved) visit(hers, kit.now - 26 * HOUR, [['context_get'], ['posts_list'], ['posts_get', approved.id], ['posts_revise', approved.id, 'The post is already approved, so nothing was changed.']])
  works('gr_demo_claude_rani', { id: 'us_rani', name: 'Rani' }, 'zfit')
  works('gr_demo_claude_agus', { id: 'us_agus', name: 'Agus' }, 'jenang-gemi')

  const saris = connect('gr_demo_chatgpt', { id: 'us_sari', name: 'Sari' }, chat, ['zero', 'zfit'], ['read', 'content.write', 'campaigns.write', 'metrics.write', 'profit.read'], 41 * DAY, 90)
  for (let week = 5; week >= 0; week--) {
    visit(saris, kit.now - week * 7 * DAY - 5 * HOUR, [['context_get'], ['briefing_get'], ['analytics_overview'], ['profit_campaigns'], ['posts_list']])
    visit(saris, kit.now - week * 7 * DAY - 4.8 * HOUR, [['briefing_get'], ['analytics_overview'], ['posts_list']], 'zfit')
  }
  visit(saris, kit.now - 5 * HOUR + 6 * MINUTE, [['pages_create', '', 'This permission was not given.']])

  const wulan = connect('gr_demo_wulan', { id: 'us_wulan', name: 'Wulan' }, web, ['jenang-gemi'], ['read', 'content.write', 'assets.write'], 81 * DAY, 90)
  for (let week = 11; week >= 0; week--) visit(wulan, kit.now - week * 7 * DAY - 28 * HOUR, [['context_get'], ['briefing_get'], ['analytics_overview'], ['campaigns_list'], ['posts_list']])

  // One that Putri tried on her own computer and ended again.
  const old = connect('gr_demo_codex', putri, { client: 'ap_demo0000000codex', name: 'Codex', via: 'local' }, ['zero'], ['read'], 16 * DAY, 30)
  visit(old, kit.now - 15.9 * DAY, [['context_get'], ['posts_list'], ['posts_create', '', 'This permission was not given.']])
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
