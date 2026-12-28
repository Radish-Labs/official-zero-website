import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actorFor, openSeed, type Seed } from '../../dev/seed/kit.ts'
import { seed as seedPosts } from '../../dev/seed/posts.ts'
import * as posts from '../../server/modules/posts/service.ts'
import { createCampaign } from '../../server/modules/campaigns/service.ts'
import { Problem } from '../../server/core/errors.ts'
import { indonesian } from '../../client/i18n/index.ts'
import { calendar } from '../../client/i18n/calendar.ts'
import { slotOn } from '../../shared/compose.ts'
import { LONGEST, aim, byDay, daysOfWeek, inOrder, inTwo, isLate, matches, momentOf, monthWeek, queue, stepDay, weeksBetween, widen, type Aim } from '../../client/features/calendar/plan.ts'
import { BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { BOARD, type PostCard } from '../../shared/posts.ts'
import { DAY, MINUTE, addDays, at, clockOf, dayOf } from '../../shared/time.ts'

const NOW = at('2026-12-28', '14:00')
const homes: string[] = []
const kits: Seed[] = []
async function open(now: number): Promise<Seed> {
  const home = mkdtempSync(join(tmpdir(), 'zfm-calendar-'))
  homes.push(home)
  const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home }, now)
  kits.push(kit)
  await seedPosts(kit)
  return kit
}
const wide = (kit: Seed, brand: BrandId, who: 'creator' | 'approver' = 'approver') => posts.board(kit.ctx(brand, who), { from: addDays(dayOf(kit.now), -60), to: addDays(dayOf(kit.now), 60) })

let kit: Seed
before(async () => void (kit = await open(NOW)))
after(() => {
  for (const k of kits) k.app.db.close()
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

/** A post that only exists on paper. */
let serial = 0
const post = (over: Partial<PostCard> & { when?: string | null } = {}): PostCard => {
  const { when = '2026-12-30 19:00', ...rest } = over
  const [day, clock] = when?.split(' ') ?? []
  return {
    id: `po_${++serial}`, version: 1, revision: 1, title: 'Es kopi', excerpt: 'Es kopi tanpa gula', accountId: 'ac_1', platform: 'instagram', handle: 'zero', format: 'feed', status: 'review', delivery: 'none', board: 'review',
    scheduledAt: when ? at(day, clock) : null, liveAt: null, liveUrl: null, changed: false, cover: null, mediaCount: 0, campaign: null, proposal: null,
    ...rest,
  } as unknown as PostCard
}
const ctx = (list: PostCard[], over: Partial<Aim> = {}): Aim => ({ posts: list, now: NOW, approver: true, slots: () => ['11:30', '19:00'], ...over })

describe('the demo posts', () => {
  it('fill five weeks behind and four weeks ahead for every brand', () => {
    const size: Record<BrandId, number> = { zero: 38, 'jenang-gemi': 24, zfit: 18 }
    for (const brand of BRAND_IDS) {
      const { posts: all } = wide(kit, brand)
      assert.ok(all.length >= size[brand], `${brand} has ${all.length}`)
      const moments = all.map(momentOf).filter((m): m is number => m !== null)
      assert.ok(Math.min(...moments) < NOW - 28 * DAY, brand)
      assert.ok(Math.max(...moments) > NOW + 18 * DAY, brand)
      assert.ok(all.some((p) => momentOf(p) === null), `${brand} has posts without a date`)
      const used = new Set(all.map((p) => p.accountId))
      assert.deepEqual(kit.app.db.all<{ id: string }>('SELECT id FROM accounts WHERE brand_id=?', brand).filter((a) => !used.has(a.id)), [], `${brand} uses all its accounts`)
    }
  })
  it('show every state that people decide on', () => {
    const { posts: all } = wide(kit, 'zero')
    for (const state of ['draft', 'review', 'sent_back', 'hold', 'approved', 'live']) assert.ok(all.some((p) => p.board === state), state)
    assert.ok(all.some((p) => p.changed && p.board === 'review'), 'something was changed after a note')
    assert.ok(all.some((p) => p.proposal), 'somebody suggests another time')
    assert.ok(all.filter((p) => p.board === 'sent_back' || p.board === 'hold').every((p) => p.remark), 'and says why')
    assert.ok([...byDay(all).values()].some((day) => day.length >= 4 && momentOf(day[0]) !== null), 'one day is busy')
  })
  it('go to two accounts of the same network, so everybody sees that each post names its account', () => {
    const instagram = new Set(wide(kit, 'zero').posts.filter((p) => p.platform === 'instagram' && p.scheduledAt! > NOW).map((p) => p.handle))
    assert.deepEqual([...instagram].sort(), ['zerofoods.demo', 'zeroresep.demo'])
  })
  it('are live in the past, and nothing in the future is', () => {
    for (const brand of BRAND_IDS)
      for (const p of wide(kit, brand).posts) {
        if (p.board === 'live') assert.ok(p.liveAt! <= NOW && p.liveUrl && p.status === 'approved', p.title)
        else assert.ok(p.scheduledAt === null || p.scheduledAt > NOW, `${p.title} is late`)
      }
  })
  it('changed what the note about them says', () => {
    const { id } = wide(kit, 'zero').posts.find((p) => p.title === 'Empat rasa untuk es batu warna-warni')!
    const { reply, media, before } = posts.getPost(kit.ctx('zero', 'approver'), id)
    assert.match(reply!.text, /foto stroberi saya pindah ke depan/)
    assert.deepEqual([before!.media, media].map((files) => files.map((one) => one.title)), [['zero-group', 'zero-fruit', 'zero-slide-2'], ['zero-fruit', 'zero-group', 'zero-slide-2']])
  })
  it('never promise anything about health', () => {
    const risky = /menyembuh|mengobati|obat|diabetes|kolesterol|menurunkan (berat|gula|tensi)|pelangsing|detoks|\bBPOM\b|dijamin|100%/i
    for (const row of kit.app.db.all<{ title: string; caption: string }>('SELECT title, caption FROM posts')) assert.doesNotMatch(`${row.title} ${row.caption}`, risky)
  })
  it('work at any time of the day', async () => {
    for (const clock of ['00:20', '08:05', '23:40']) {
      const other = await open(at('2026-12-28', clock))
      for (const brand of BRAND_IDS) {
        const { posts: all } = wide(other, brand)
        assert.equal(all.length, wide(kit, brand).posts.length, `${brand} at ${clock}`)
        for (const p of all) assert.ok(p.board === 'live' ? p.liveAt! <= other.now : p.scheduledAt === null || p.scheduledAt > other.now, `${p.title} at ${clock}`)
      }
    }
  })
})

describe('the answer for the calendar', () => {
  it('has the days that were asked for, and what waits in other weeks apart', () => {
    const ctx = kit.ctx('zero', 'approver')
    const today = dayOf(NOW)
    const one = posts.board(ctx, { from: today, to: today })
    assert.ok(one.posts.every((p) => momentOf(p) === null || dayOf(momentOf(p)!) === today))
    assert.ok(one.waiting.length > 0)
    assert.ok(one.waiting.every((p) => p.scheduledAt !== null && dayOf(p.scheduledAt) !== today && (['review', 'sent_back', 'hold'].includes(p.board) || p.proposal || p.board === 'failed' || p.board === 'approved')))
    const ids = [...one.posts, ...one.waiting].map((p) => p.id)
    assert.equal(new Set(ids).size, ids.length, 'and nothing twice')
    const open = wide(kit, 'zero').posts.filter((p) => p.board === 'review').length
    assert.equal([...one.posts, ...one.waiting].filter((p) => p.board === 'review').length, open, 'so the number of posts to review is always right')
  })
  it('splits the same counts by account and campaign', () => {
    for (const brand of BRAND_IDS) {
      const { counts, groups } = wide(kit, brand)
      for (const state of ['draft', 'review', 'sent_back', 'hold', 'approved', 'scheduled', 'live', 'failed'] as const)
        assert.equal(groups.filter((g) => g.board === state).reduce((sum, g) => sum + g.n, 0), counts[state], `${brand} ${state}`)
    }
  })
  it('finds every word wherever it stands, also late in a caption', () => {
    const ctx = kit.ctx('zero', 'approver')
    const [post, ...others] = posts.findPosts(ctx, { q: 'produknya' }).items
    assert.equal(post.title, 'Es kopi susu tanpa gula, resep 1 menit')
    assert.deepEqual([others.length, post.excerpt.includes('produknya')], [0, false], 'no card shows the word')
    const none = { status: '', account: '', campaign: '' } as const
    assert.equal(matches(post, { ...none, q: 'produknya' }), false, 'so the page alone would miss it')
    assert.ok(matches(post, { ...none, q: 'produknya' }, new Set(posts.findPosts(ctx, { q: 'produknya' }).ids)))
    const found = (q: string) => posts.findPosts(ctx, { q, limit: 200 }).items.map((p) => p.id)
    assert.ok(found('PRODUKNYA kopi').includes(post.id), 'words in any order, with large or small letters')
    assert.deepEqual(found('produknya mangga'), [], 'and all of them')
    assert.deepEqual(found(post.id), [post.id])
  })
  it('does not take the start of every id for the word PO', async () => {
    const own = await open(NOW)
    const ctx = own.ctx('zero', 'approver')
    const found = (q: string) => posts.findPosts(ctx, { q, limit: 200 }).items.map((p) => p.id)
    const before = found('PO')
    const [first, ...rest] = posts.listPosts(ctx, { limit: 200 }).items.filter((p) => !before.includes(p.id))
    assert.ok(rest.length > before.length, `${before.length} posts`)
    own.app.db.run("UPDATE posts SET title='PO Lebaran dibuka' WHERE id=?", first.id)
    assert.deepEqual(found('po').sort(), [...before, first.id].sort())
    assert.deepEqual(found('po_'), [])
  })
  it('keeps the posts closest to now when a list has to end somewhere', () => {
    const ctx = kit.ctx('zero', 'approver')
    const away = (p: { liveAt: number | null; scheduledAt: number | null }) => Math.abs((p.liveAt ?? p.scheduledAt ?? Infinity) - NOW)
    const all = posts.listPosts(ctx, { limit: 200 }).items
    const { items, more } = posts.listPosts(ctx, { order: 'near', limit: 12 })
    assert.equal(more, true)
    assert.deepEqual(items.map(away), all.map(away).sort((a, b) => a - b).slice(0, 12))
    assert.ok(items.some((p) => p.board === 'live') && items.some((p) => p.board !== 'live'), 'before now and after it')
  })
  it('counts and lists by one rule, and the page agrees for everything that a card knows', async () => {
    const own = await open(NOW)
    const ctx = own.ctx('zero', 'approver')
    const { id, code, name } = createCampaign(ctx, { name: 'Segar tanpa gula' }).campaign
    own.app.db.run("UPDATE posts SET campaign_id=? WHERE brand_id='zero' AND account_id IN (?, ?)", id, own.account('zero', 'instagram'), own.account('zero', 'youtube'))
    own.app.db.run("UPDATE posts SET title='Rasa KAFÉ di rumah' WHERE id=?", posts.listPosts(ctx, { limit: 1 }).items[0].id)
    const all = posts.listPosts(ctx, { limit: 200 })
    assert.equal(all.more, false)
    const ids = (filter: Parameters<typeof posts.listPosts>[1]) => posts.listPosts(ctx, { ...filter, limit: 200 }).items.map((p) => p.id).sort()
    // The words of a campaign, in its name and in its code, lead to its posts.
    assert.deepEqual(ids({ q: code.toLowerCase() }), ids({ campaign: id }))
    assert.deepEqual(ids({ q: `${name} ${code}` }), ids({ campaign: id }))
    const filters = [{}, { account: kit.account('zero', 'tiktok') }, { account: 'instagram' }, { campaign: id }, { campaign: code }, { q: name }, { q: 'kopi' }, { q: 'zerofoods.demo' }, { q: 'tiktok kopi' }, { q: 'KAFÉ' }, { account: 'instagram', campaign: code, q: 'gula' }]
    for (const filter of filters) {
      const words = JSON.stringify(filter)
      const { counts, ids } = posts.findPosts(ctx, { ...filter, limit: 1 })
      const fits: string[] = []
      for (const board of BOARD) {
        const list = posts.listPosts(ctx, { ...filter, board, limit: 200 }).items
        assert.equal(counts[board], list.length, `${words} ${board}`)
        assert.ok(list.every((p) => p.board === board))
        fits.push(...list.map((p) => p.id))
      }
      assert.ok(fits.length > 0, words)
      if (filter.q) assert.deepEqual([...ids!].sort(), [...fits].sort(), words)
      const page = all.items.filter((p) => matches(p, { status: '', account: '', campaign: '', q: '', ...filter }, ids && new Set(ids)))
      assert.deepEqual(page.map((p) => p.id).sort(), fits.sort(), words)
      const month = posts.board(ctx, { from: addDays(dayOf(NOW), -60), to: addDays(dayOf(NOW), 60), ...filter })
      assert.deepEqual([...month.posts, ...month.waiting].map((p) => p.id).sort(), fits, `the review around a post, ${words}`)
      assert.deepEqual(month.counts, counts)
    }
  })
  it('never shows the posts of another brand', () => {
    const mine = new Set(wide(kit, 'zero').posts.map((p) => p.id))
    for (const p of [...wide(kit, 'zfit').posts, ...wide(kit, 'jenang-gemi').posts]) assert.ok(!mine.has(p.id))
  })
})

describe('a post on another day', () => {
  const clock = (goal: ReturnType<typeof aim>) => (goal.kind === 'move' || goal.kind === 'suggest' ? goal.at && `${dayOf(goal.at)} ${clockOf(goal.at)}` : goal.kind)
  it('keeps its time of day', () => {
    const p = post()
    assert.equal(clock(aim(p, '2027-01-05', '', ctx([p]))), '2027-01-05 19:00')
  })
  it('makes room for the others of the same account, and only for those', () => {
    const p = post()
    const same = post({ when: '2027-01-05 19:00' })
    assert.equal(clock(aim(p, '2027-01-05', '', ctx([p, same]))), '2027-01-05 21:00')
    const other = post({ when: '2027-01-05 19:00', accountId: 'ac_2' })
    assert.equal(clock(aim(p, '2027-01-05', '', ctx([p, other]))), '2027-01-05 19:00')
  })
  it('goes back to its own time when it leaves that day again', () => {
    const p = post({ when: '2027-01-05 21:00' })
    assert.equal(clock(aim(p, '2027-01-06', '', ctx([p], { own: () => '19:00' }))), '2027-01-06 19:00')
  })
  it('takes a usual time that is still free when it never had one', () => {
    const p = post({ when: null })
    assert.equal(clock(aim(p, '2027-01-05', '', ctx([p]))), '2027-01-05 11:30')
    assert.equal(clock(aim(p, '2027-01-05', '', ctx([p, post({ when: '2027-01-05 11:30' })]))), '2027-01-05 19:00')
    assert.equal(clock(aim(p, '2026-12-28', '', ctx([p]))), '2026-12-28 19:00', 'half past eleven has passed today')
  })
  it('never lands in the past', () => {
    const p = post()
    assert.deepEqual(aim(p, '2026-12-27', '', ctx([p])), { kind: 'no', why: 'That day has passed.' })
    const early = post({ when: '2026-12-30 08:00' })
    const goal = aim(early, '2026-12-28', '', ctx([early]))
    assert.ok(goal.kind === 'move' && goal.at! > NOW, 'today it moves to later today')
    assert.deepEqual(aim(early, '2026-12-28', '', ctx([early], { now: at('2026-12-28', '23:50') })), { kind: 'no', why: 'It is too late for today.' })
  })
  it('says so when a day is full', () => {
    const p = post()
    const day = Array.from({ length: 48 }, (_, i) => post({ when: `2027-01-05 ${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}` }))
    const goal = aim(p, '2027-01-05', '', ctx([p, ...day.map((d) => ({ ...d, scheduledAt: d.scheduledAt! + 10 * MINUTE }))]))
    assert.deepEqual(goal, { kind: 'no', why: 'This day is full for this account.' })
  })
  it('stays when it is live or on its way out', () => {
    for (const delivery of ['live', 'sending', 'unsure'] as const) assert.equal(aim(post({ delivery }), '2027-01-05', '', ctx([])).kind, 'no')
    assert.equal(aim(post({ delivery: 'scheduled', status: 'approved' }), '2027-01-05', '', ctx([])).kind, 'move')
  })
  it('is only a suggestion when it is approved and somebody else decides', () => {
    // On hold, the approval of before still stands.
    for (const p of [post({ status: 'approved', board: 'approved' }), post({ status: 'hold', heldFrom: 'approved', board: 'hold' })]) {
      assert.equal(aim(p, '2027-01-05', '', ctx([p], { approver: false })).kind, 'suggest')
      assert.equal(aim(p, '', '', ctx([p], { approver: false })).kind, 'no')
      assert.equal(aim(p, '2027-01-05', '', ctx([p])).kind, 'move')
    }
    const waits = post({ status: 'hold', heldFrom: 'review', board: 'hold' })
    assert.equal(aim(waits, '2027-01-05', '', ctx([waits], { approver: false })).kind, 'move')
  })
  it('trades times with a post of the same day', () => {
    const [a, b] = [post({ when: '2026-12-30 09:00' }), post({ when: '2026-12-30 19:00', accountId: 'ac_2' })]
    const goal = aim(a, '2026-12-30', b.id, ctx([a, b]))
    assert.ok(goal.kind === 'trade' && goal.other.id === b.id)
    assert.equal(aim(a, '2026-12-30', '', ctx([a, b])).kind, 'stay')
    assert.equal(aim(a, '2026-12-30', a.id, ctx([a, b])).kind, 'stay')
    assert.equal(aim(a, '2026-12-30', b.id, ctx([a, { ...b, status: 'approved' }], { approver: false })).kind, 'no')
  })
  it('loses its date in the tray', () => {
    assert.deepEqual(aim(post(), '', '', ctx([])), { kind: 'move', at: null })
    assert.deepEqual(aim(post({ when: null }), '', '', ctx([])), { kind: 'stay' })
  })
  it('finds the nearest free moment between seven and nine', () => {
    const taken = [at('2027-01-05', '19:00')]
    assert.equal(slotOn('2027-01-05', '19:30', [], NOW), at('2027-01-05', '19:30'))
    assert.equal(slotOn('2027-01-05', '19:30', taken, NOW), at('2027-01-05', '21:00'), 'the nearest one with two hours of room')
    assert.equal(slotOn('2027-01-05', '20:30', taken, NOW), at('2027-01-05', '21:00'))
    const busy = [...Array(8).keys()].map((i) => at('2027-01-05', `${String(7 + 2 * i).padStart(2, '0')}:00`))
    assert.equal(slotOn('2027-01-05', '19:00', busy, NOW), at('2027-01-05', '20:00'), 'on a busy day one hour has to do')
    assert.ok(slotOn('2027-01-05', '06:00', [at('2027-01-05', '06:00')], NOW)! >= at('2027-01-05', '07:00'))
  })
  it('moves by a day and by a week with the keyboard', () => {
    assert.equal(stepDay(post(), 1, NOW), '2026-12-31')
    assert.equal(stepDay(post(), 7, NOW), '2027-01-06')
    assert.equal(stepDay(post({ when: null }), 1, NOW), '2026-12-28')
  })
})

describe('the page and the server agree', () => {
  it('about every move that the page allows', async () => {
    const own = await open(NOW)
    const day = addDays(dayOf(NOW), 40)
    let moved = 0
    for (const { id } of wide(own, 'zero').posts) {
      const list = wide(own, 'zero').posts
      const p = list.find((x) => x.id === id)!
      const goal = aim(p, day, '', { posts: list, now: NOW, approver: true, slots: () => ['11:30', '19:00'] })
      if (goal.kind === 'no') {
        if (p.board === 'live') await assert.rejects(posts.movePost(own.ctx('zero', 'approver'), id, { version: p.version, scheduledAt: at(day, '19:00') }), Problem)
        continue
      }
      assert.ok(goal.kind === 'move')
      await posts.movePost(own.ctx('zero', 'approver'), id, { version: p.version, scheduledAt: goal.at })
      const now = wide(own, 'zero').posts.find((x) => x.id === id)!
      assert.equal(now.scheduledAt, goal.at)
      assert.equal(now.status, p.status, 'a new time never changes the approval')
      moved++
    }
    assert.ok(moved > 8, `${moved} moved`)
    const there = byDay(wide(own, 'zero').posts).get(day)!
    for (const [i, p] of there.entries()) for (const q of there.slice(i + 1)) if (p.accountId === q.accountId) assert.ok(Math.abs(p.scheduledAt! - q.scheduledAt!) >= 30 * MINUTE, 'and they keep some distance')
  })
  it('that a creator suggests a time for an approved post, and an approver decides', async () => {
    const own = await open(NOW)
    const p = wide(own, 'zero').posts.find((x) => x.board === 'approved' && !x.proposal)!
    const day = addDays(dayOf(NOW), 25)
    const goal = aim(p, day, '', { posts: [], now: NOW, approver: false, slots: () => [] })
    assert.ok(goal.kind === 'suggest')
    await assert.rejects(posts.movePost(own.ctx('zero', 'creator'), p.id, { version: p.version, scheduledAt: goal.at }), Problem)
    posts.proposeTime(own.ctx('zero', 'creator'), p.id, { version: p.version, scheduledAt: goal.at })
    const asked = wide(own, 'zero').posts.find((x) => x.id === p.id)!
    assert.equal(asked.proposal!.at, goal.at)
    assert.equal(asked.scheduledAt, p.scheduledAt, 'it stays where it is until then')
    await posts.answerProposal(own.ctx('zero', 'approver'), p.id, { version: asked.version, accept: true })
    const done = wide(own, 'zero').posts.find((x) => x.id === p.id)!
    assert.deepEqual([done.scheduledAt, done.proposal, done.status], [goal.at, null, 'approved'])
  })
  it('that two posts trade times together or not at all', async () => {
    const own = await open(NOW)
    const [a, b] = wide(own, 'zero').posts.filter((x) => x.board === 'review' && x.scheduledAt)
    await assert.rejects(posts.swapPosts(own.ctx('zero', 'approver'), { a: { id: a.id, version: a.version }, b: { id: b.id, version: b.version + 5 } }), Problem)
    const still = wide(own, 'zero').posts
    assert.deepEqual([still.find((x) => x.id === a.id)!.scheduledAt, still.find((x) => x.id === b.id)!.scheduledAt], [a.scheduledAt, b.scheduledAt])
    await posts.swapPosts(own.ctx('zero', 'approver'), { a: { id: a.id, version: a.version }, b: { id: b.id, version: b.version } })
    const now = wide(own, 'zero').posts
    assert.deepEqual([now.find((x) => x.id === a.id)!.scheduledAt, now.find((x) => x.id === b.id)!.scheduledAt], [b.scheduledAt, a.scheduledAt])
  })
  it('that somebody who only looks moves nothing', async () => {
    const p = wide(kit, 'zero').posts.find((x) => x.board === 'review' && x.scheduledAt)!
    const person = actorFor('zero', 'creator')
    assert.ok(person.type === 'user')
    const viewer = kit.app.ctx({ ...person, memberships: { zero: { role: 'viewer', profit: false } } }, 'zero')
    await assert.rejects(posts.movePost(viewer, p.id, { version: p.version, scheduledAt: p.scheduledAt! + DAY }))
  })
})

describe('filters and lists', () => {
  const none = { status: '', account: '', campaign: '', q: '' } as const
  const p = post({ title: 'Mangga atau stroberi?', excerpt: 'Pilih satu', platform: 'tiktok', accountId: 'ac_tt', campaign: { id: 'ca_1', code: 'ZERO-0011', name: 'Segar' } })
  it('match status, account or network, campaign by id or code, and every word', () => {
    assert.ok(matches(p, none))
    assert.ok(matches(p, { ...none, status: 'review' }) && !matches(p, { ...none, status: 'live' }))
    assert.ok(matches(p, { ...none, account: 'ac_tt' }) && matches(p, { ...none, account: 'tiktok' }) && !matches(p, { ...none, account: 'instagram' }))
    assert.ok(matches(p, { ...none, campaign: 'ca_1' }) && matches(p, { ...none, campaign: 'ZERO-0011' }) && !matches(p, { ...none, campaign: 'ca_2' }))
    assert.ok(matches(p, { ...none, q: '  STROBERI mangga ' }) && matches(p, { ...none, q: 'zero-0011' }) && !matches(p, { ...none, q: 'mangga kopi' }))
  })
  it('put what goes out first at the start of the review, and what has no date at the end', () => {
    const [late, soon, never] = [post({ when: '2027-01-09 10:00' }), post({ when: '2026-12-29 10:00' }), post({ when: null })]
    assert.deepEqual(queue([never, late, soon, post({ board: 'draft' })]).map((x) => x.id), [soon.id, late.id, never.id])
    assert.deepEqual([late, soon].sort(inOrder)[0], soon)
  })
  it('know what is late: not what Buffer has, and not what is live', () => {
    const past = '2026-12-27 10:00'
    assert.ok(isLate(post({ when: past }), NOW))
    assert.ok(!isLate(post({ when: past, delivery: 'live' }), NOW) && !isLate(post({ when: past, delivery: 'scheduled' }), NOW) && !isLate(post(), NOW))
  })
})

describe('the name of an account where there is little room', () => {
  it('keeps the end that tells it from the others of its network', () => {
    assert.deepEqual(inTwo('zerofoods.resep', ['zerofoods.demo']), ['zerofoods.', 'resep'])
    assert.deepEqual(inTwo('zerofoods.demo', ['zerofoods.resep']), ['zerofoods.', 'demo'])
    assert.deepEqual(inTwo('ZERO Foods Bandung', ['ZERO Foods Demo', 'ZERO Foods Bali']), ['ZERO Foods ', 'Bandung'], 'whole words, also when they begin with the same letters')
    assert.deepEqual(inTwo('kopisusu21', ['kopisusu22']), ['kopisus', 'u21'], 'at least three letters')
    assert.deepEqual(inTwo('zerofoods', ['zerofoods.demo']), ['zerofo', 'ods'], 'one name is the start of the other')
  })
  it('stays in one piece when it is alone, or when its first letters are enough', () => {
    assert.deepEqual(inTwo('zerofoods.demo', []), ['zerofoods.demo', ''])
    assert.deepEqual(inTwo('zerofoods.demo', ['jenanggemi.demo', 'zfit.demo']), ['zerofoods.demo', ''])
    assert.deepEqual(inTwo('zf', ['zfit']), ['zf', ''])
  })
  it('tells any two apart, also when nothing but the end fits', () => {
    const names = ['zerofoods', 'zero.foods', 'zero_foods', 'zerofoods.id', 'zerofoods.demo', 'zerofoods.demo.resep', 'ZeroFoods.Resep', 'zeroresep.demo', 'ZERO Foods Demo', 'ZERO Foods Bandung', 'zero🍓', 'zero🍋', 'zfit.demo']
    for (const name of names) {
      const others = names.filter((other) => other !== name)
      assert.equal(inTwo(name, others).join(''), name)
      for (const other of others) {
        const [[, mine], [, theirs]] = [inTwo(name, [other]), inTwo(other, [name])]
        // Five letters fit everywhere, so such a short name is always there in full.
        const whole = [...name].length <= 5
        assert.ok(mine ? mine.toLowerCase() !== theirs.toLowerCase() : whole || name.slice(0, 3) !== other.slice(0, 3), `${name} and ${other} both end as “${mine}”`)
      }
    }
  })
})

describe('weeks', () => {
  it('run from Monday to Sunday across months and years', () => {
    assert.deepEqual(daysOfWeek('2026-12-28'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
    assert.deepEqual(weeksBetween('2026-12-30', '2027-01-12'), ['2026-12-28', '2027-01-04', '2027-01-11'])
  })
  it('step to the week that has the first day of the next or the last month', () => {
    assert.equal(monthWeek('2026-12-28', 1), '2027-02-01')
    assert.equal(monthWeek('2026-12-28', -1), '2026-11-30')
    assert.equal(monthWeek('2026-12-14', 1), '2026-12-28')
  })
  it('load more in both directions, and never more than a year at once', () => {
    const start = { from: '2026-12-21', to: '2027-02-07' }
    assert.deepEqual(widen(start, '2026-12-28'), { from: '2026-12-21', to: '2027-02-14' })
    let far = start
    for (let i = 0; i < 40; i++) far = widen(far, addDays(far.to, 1), 0, 6)
    assert.equal(weeksBetween(far.from, far.to).length, LONGEST)
    assert.ok(far.to > '2030')
    const back = widen(far, addDays(far.from, -70), 1, 6)
    assert.ok(back.from < far.from && weeksBetween(back.from, back.to).length <= LONGEST)
  })
})

describe('the words of the calendar', () => {
  const folder = new URL('../../client/features/calendar/', import.meta.url)
  const read = (name: string) => readFileSync(new URL(name, folder), 'utf8')
  it('are all there in Indonesian, also those that a rule or a list brings along', () => {
    const keys = new Set<string>()
    for (const name of readdirSync(folder).filter((f) => /\.tsx?$/.test(f))) {
      const source = read(name)
      for (const m of source.matchAll(/(?<![\w.$])t\('((?:[^'\\]|\\.)+)'/g)) keys.add(m[1].replace(/\\(.)/g, '$1'))
      for (const m of source.matchAll(/(?<![\w.$])tn\([^']+'([^']+)', '([^']+)'/g)) keys.add(m[1]).add(m[2])
    }
    for (const m of read('plan.ts').matchAll(/(?:why: |return |\? |: )'([A-Z][^']+\.)'/g)) keys.add(m[1])
    for (const m of (read('words.ts') + read('lead.tsx')).matchAll(/\b(?:label|title): '([^']+)'/g)) keys.add(m[1])
    assert.ok(keys.size > 120, `only ${keys.size} found`)
    // The page for live streams has the same English name, and the shell translates that one.
    assert.deepEqual([...keys].filter((key) => key !== 'Live' && !Object.hasOwn(indonesian, key)), [])
  })
  it('keep their placeholders', () => {
    const names = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
    for (const [english, own] of Object.entries(calendar)) assert.deepEqual(names(own), names(english), english)
  })
})
