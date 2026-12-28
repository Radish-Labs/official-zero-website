import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed, type Seed } from '../../dev/seed/kit.ts'
import * as posts from '../../server/modules/posts/service.ts'
import { contentOf } from '../../server/modules/posts/content.ts'
import { postInput } from '../../server/modules/publish/buffer.ts'
import { addAccount } from '../../server/modules/accounts/service.ts'
import { addFile, changeAsset } from '../../server/modules/media/service.ts'
import type { Problem } from '../../server/core/errors.ts'
import { isUntouched } from '../../shared/posts.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'
import { arrange, nextToReview, undoable, unscheduled, wayBack } from '../../client/features/review/order.ts'
import { compare, compareMedia } from '../../client/features/review/diff.ts'
import { createCampaign } from '../../server/modules/campaigns/service.ts'

/** Who may decide, and what exactly a decision covers. */
let seed: Seed
let home: string
const zero = 'zero' as const

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'zfm-review-'))
  seed = await openSeed({ APP_MODE: 'test', APP_HOME: home })
})
after(() => rmSync(home, { recursive: true, force: true }))

const refused = (status: number, code?: string) => (error: Problem) => {
  assert.equal(error.name, 'Problem', String(error))
  assert.equal(error.status, status, error.message)
  if (code) assert.equal(error.code, code, error.message)
  return true
}
const media = (...names: string[]) => names.map((name) => ({ assetId: seed.asset(zero, name), alt: '' }))
let day = 0
function write(who: 'creator' | 'claude' = 'claude', more: Partial<posts.NewPost> = {}, submit = true) {
  const { ids } = posts.createPosts(seed.ctx(zero, who), {
    submit,
    posts: [{ accountId: seed.account(zero, 'instagram'), format: 'feed', title: 'Es kopi tanpa gula', caption: 'Es kopi susu tanpa gula. #zerofoods', media: media('zero-coffee'), scheduledAt: seed.now + ++day * DAY, ...more }],
  })
  return posts.getPost(seed.ctx(zero), ids[0])
}
const approve = (id: string, who: 'approver' | 'creator' | 'claude' | 'manager' = 'approver') => {
  const { version, revision } = posts.getPost(seed.ctx(zero), id)
  return posts.approvePost(seed.ctx(zero, who), id, { version, revision })
}
const read = (id: string) => posts.getPost(seed.ctx(zero), id)

test('an approval names the revision and the person, and publishes nothing', () => {
  const post = write()
  const done = approve(post.id)
  assert.equal(done.status, 'approved')
  assert.equal(done.board, 'approved')
  assert.equal(done.delivery, 'none')
  assert.deepEqual([done.approved?.revision, done.approved?.by.type, done.approved?.by.name], [1, 'user', 'Dimas'])
})

test('only people with the right to approve can decide', async () => {
  const post = write()
  const { version, revision } = post
  for (const who of ['creator', 'viewer', 'claude'] as const) assert.throws(() => posts.approvePost(seed.ctx(zero, who), post.id, { version, revision }), refused(403), who)
  // Not even through the connection of somebody who may approve: the owner's own agent is still an agent.
  const agent = { ...seed.ctx(zero, 'claude') }
  agent.actor = { ...(agent.actor as any), memberships: { zero: { role: 'manager', profit: true } } }
  assert.throws(() => posts.approvePost(agent, post.id, { version, revision }), refused(403, 'person-only'))
  await assert.rejects(posts.sendBackPost(agent, post.id, { version, note: 'Lebih pendek' }), refused(403, 'person-only'))
  await assert.rejects(posts.holdPost(agent, post.id, { version }), refused(403, 'person-only'))
  await assert.rejects(posts.undoDecision(agent, post.id, { version }), refused(403, 'person-only'))
  // Somebody from another brand does not even learn that the post exists.
  assert.throws(() => posts.approvePost(seed.ctx('jenang-gemi', 'manager'), post.id, { version, revision }), refused(404))
  assert.equal(read(post.id).status, 'review')
})

test('an old version, an old revision and a second approval are refused', async () => {
  const post = write()
  const newer = await posts.revisePost(seed.ctx(zero), post.id, { version: post.version, caption: 'Es kopi susu, nol gula. #zerofoods' })
  assert.equal(newer.revision, 2)
  const dimas = seed.ctx(zero, 'approver')
  assert.throws(() => posts.approvePost(dimas, post.id, { version: post.version, revision: 1 }), refused(409, 'stale'))
  assert.throws(() => posts.approvePost(dimas, post.id, { version: newer.version, revision: 1 }), refused(409, 'stale'))
  const done = posts.approvePost(dimas, post.id, { version: newer.version, revision: 2 })
  assert.throws(() => posts.approvePost(dimas, post.id, { version: newer.version, revision: 2 }), refused(409, 'stale'))
  assert.throws(() => posts.approvePost(dimas, post.id, { version: done.version, revision: 2 }), refused(409))
  assert.equal(read(post.id).events.filter((e) => e.kind === 'approved').length, 1)
})

test('a material change takes the approval away, whoever makes it', async () => {
  const changes: Parameters<typeof posts.revisePost>[2][] = [
    { version: 0, caption: 'Teks lain' },
    { version: 0, media: media('zero-group') },
    { version: 0, media: [{ assetId: seed.asset(zero, 'zero-coffee'), alt: 'Segelas es kopi' }] },
    { version: 0, format: 'carousel', media: media('zero-slide-1', 'zero-slide-2') },
    { version: 0, link: 'https://zerofoods.id/p/kopi/' },
    { version: 0, firstComment: '#tanpagula' },
    { version: 0, options: { aiGenerated: true } },
  ]
  for (const change of changes)
    for (const who of ['claude', 'approver'] as const) {
      const done = approve(write().id)
      const next = await posts.revisePost(seed.ctx(zero, who), done.id, { ...change, version: done.version })
      assert.deepEqual([next.status, next.approved, next.revision, next.changed], ['review', null, 2, true], JSON.stringify(change))
      assert.equal(next.before?.caption, done.caption)
      assert.ok(next.events.some((e) => e.kind === 'approval_lost'))
    }
})

test('the name, the campaign and an unchanged save do not touch an approval', async () => {
  const done = approve(write().id)
  const renamed = await posts.revisePost(seed.ctx(zero), done.id, { version: done.version, title: 'Kopi susu', caption: done.caption, media: done.media.map(({ assetId, alt }) => ({ assetId, alt })) })
  assert.deepEqual([renamed.status, renamed.title, renamed.revision], ['approved', 'Kopi susu', 1])
  // Claude wrote this version, and a new name does not make it somebody else's.
  assert.equal(renamed.revisions[0].by.name, 'Claude')
  assert.equal(posts.getRevision(seed.ctx(zero), done.id, 1).content.title, 'Kopi susu')
})

test('LinkedIn shows the title of a PDF, so it belongs to what was approved', async () => {
  const account = addAccount(seed.ctx(zero, 'manager'), { platform: 'linkedin', handle: 'ZERO Foods' })
  const path = join(home, 'resep.pdf')
  writeFileSync(path, '%PDF-1.4\n%%EOF\n')
  const pdf = addFile(seed.ctx(zero), path, 'resep.pdf')
  const paper = (more: Partial<posts.NewPost> = {}) => write('claude', { accountId: account.id, title: 'Buku resep', media: [{ assetId: pdf.id, alt: '' }], ...more })
  const sent = (id: string) => (postInput(contentOf(seed.ctx(zero), seed.app.db.get('SELECT * FROM posts WHERE id=?', id)!), { id: 'ch', service: 'linkedin', type: 'page' }, ['f'], null) as any).assets[0].document.title

  const done = approve(paper().id)
  for (const who of ['claude', 'approver'] as const) {
    const again = who === 'claude' ? done : approve(done.id)
    const next = await posts.revisePost(seed.ctx(zero, who), done.id, { version: again.version, title: 'Sembuh dari diabetes, kata ' + who })
    assert.deepEqual([next.status, next.approved, next.before?.title], ['review', null, again.title], who)
  }
  // What it is called in the library never goes out, so somebody who renames the file there changes nothing.
  const other = approve(paper().id)
  changeAsset(seed.ctx(zero), pdf.id, { title: 'Sembuh dari diabetes' })
  assert.deepEqual([read(other.id).status, sent(other.id)], ['approved', 'Buku resep'])
  assert.throws(() => paper({ title: '' }), refused(422, 'not-ready'), 'somebody has to write a title that everybody reads')
})

test('an approver may move an approved post, and everybody else suggests', async () => {
  const done = approve(write().id)
  const when = done.scheduledAt! + 3 * HOUR
  for (const who of ['creator', 'claude'] as const) {
    await assert.rejects(posts.movePost(seed.ctx(zero, who), done.id, { version: done.version, scheduledAt: when }), refused(403, 'propose'))
    await assert.rejects(posts.revisePost(seed.ctx(zero, who), done.id, { version: done.version, scheduledAt: when }), refused(403, 'propose'))
  }
  const moved = await posts.movePost(seed.ctx(zero, 'approver'), done.id, { version: done.version, scheduledAt: when })
  assert.deepEqual([moved.status, moved.scheduledAt, moved.approved?.revision], ['approved', when, 1])
  const asked = posts.proposeTime(seed.ctx(zero, 'claude'), done.id, { version: moved.version, scheduledAt: when + DAY, note: 'Jam ramai' })
  assert.deepEqual([asked.status, asked.scheduledAt, asked.proposal?.at], ['approved', when, when + DAY])
  await assert.rejects(posts.answerProposal(seed.ctx(zero, 'claude'), done.id, { version: asked.version, accept: true }), refused(403))
  const taken = await posts.answerProposal(seed.ctx(zero, 'approver'), done.id, { version: asked.version, accept: true })
  assert.deepEqual([taken.status, taken.scheduledAt, taken.proposal], ['approved', when + DAY, null])
})

test('sent back, revised by an agent, marked as changed, approved', async () => {
  const post = write()
  await assert.rejects(posts.sendBackPost(seed.ctx(zero, 'approver'), post.id, { version: post.version, note: ' ' }), refused(400))
  const back = await posts.sendBackPost(seed.ctx(zero, 'approver'), post.id, { version: post.version, note: 'Tolong sebut botol 250 ml.' })
  assert.deepEqual([back.status, back.note?.text, back.note?.by?.name, back.seenRevision], ['sent_back', 'Tolong sebut botol 250 ml.', 'Dimas', 1])

  const claude = seed.ctx(zero, 'claude')
  const first = await posts.revisePost(claude, post.id, { version: back.version, caption: 'Es kopi susu dengan sirup 250 ml.' })
  assert.deepEqual([first.status, first.revision], ['sent_back', 2])
  // It keeps working on the same revision until it asks for a review.
  const second = await posts.revisePost(claude, post.id, { version: first.version, caption: 'Es kopi susu dengan sirup ZERO 250 ml.', note: 'Ukuran botol ditambahkan.', submit: true })
  assert.deepEqual([second.status, second.revision, second.changed], ['review', 2, true])
  assert.equal(second.note?.text, 'Tolong sebut botol 250 ml.')
  assert.deepEqual([second.reply?.text, second.reply?.by?.type], ['Ukuran botol ditambahkan.', 'agent'])
  assert.deepEqual([second.before?.revision, second.before?.caption], [1, post.caption])
  assert.equal(posts.listPosts(seed.ctx(zero), { board: 'review', limit: 200 }).items.find((p) => p.id === post.id)?.changed, true)

  const done = approve(post.id)
  assert.deepEqual([done.status, done.approved?.revision, done.changed, done.before, done.note], ['approved', 2, false, null, null])
})

test('it is known whether anything changed since a post was sent back', async () => {
  const [approver, creator] = [seed.ctx(zero, 'approver'), seed.ctx(zero, 'creator')]
  const post = write('creator')
  const back = () => posts.sendBackPost(approver, post.id, { version: read(post.id).version, note: 'Kalimat pertama terlalu umum.' })
  assert.equal(isUntouched(post), false, 'nobody sent it back yet')
  const first = await back()
  assert.equal(isUntouched(first), true)
  // The note may have been answered in another way, so it can be sent as it is. The approver can see that too.
  const same = posts.submitPost(creator, post.id, { version: first.version, note: 'Sudah dibahas lewat WhatsApp.' })
  assert.deepEqual([same.status, same.changed, isUntouched(same)], ['review', false, true])

  // Another time can be exactly what was asked for.
  const second = await back()
  const moved = await posts.movePost(creator, post.id, { version: second.version, scheduledAt: post.scheduledAt! + HOUR })
  assert.deepEqual([moved.status, isUntouched(moved)], ['sent_back', false])
  const third = await posts.sendBackPost(approver, post.id, { version: posts.submitPost(creator, post.id, { version: moved.version }).version, note: 'Lebih pendek.' })
  assert.equal(isUntouched(third), true, 'what changed before the new note does not count')
  const revised = await posts.revisePost(creator, post.id, { version: third.version, caption: 'Es kopi, tanpa gula.' })
  assert.deepEqual([revised.status, isUntouched(revised)], ['sent_back', false])

  // A decision that was taken back never happened.
  const other = write('creator')
  const wrong = await posts.sendBackPost(approver, other.id, { version: other.version, note: 'Salah pencet.' })
  const undone = await posts.undoDecision(approver, other.id, { version: wrong.version })
  assert.deepEqual([undone.status, isUntouched(undone)], ['review', false])
})

test('a campaign or a working title can be all that the note asked for, and both stand in the history', async () => {
  const [approver, creator] = [seed.ctx(zero, 'approver'), seed.ctx(zero, 'creator')]
  const { campaign } = createCampaign(creator, { name: 'Kopi susu tanpa gula' })
  for (const change of [{ campaignId: campaign.id }, { title: 'Es kopi, foto baru' }]) {
    const back = await posts.sendBackPost(approver, write('creator').id, { version: 1, note: 'Masukkan ke kampanye kopi, atau beri nama lain.' })
    const next = await posts.revisePost(creator, back.id, { version: back.version, ...change })
    assert.deepEqual([next.status, next.revision, isUntouched(next)], ['sent_back', 1, false], JSON.stringify(change))
    assert.equal(isUntouched(posts.submitPost(creator, back.id, { version: next.version })), false)
  }
  const post = write('creator')
  const { version } = await posts.revisePost(creator, post.id, { version: 1, campaignId: campaign.id, title: 'Kopi' })
  const { events } = await posts.revisePost(creator, post.id, { version, campaignId: null, caption: post.caption })
  assert.deepEqual(events.slice(0, 3).map(({ kind, by, data }) => [kind, by.name, data]), [
    ['filed', 'Putri', { from: campaign.id, to: null, name: null }],
    ['named', 'Putri', { from: 'Es kopi tanpa gula', to: 'Kopi' }],
    ['filed', 'Putri', { from: null, to: campaign.id, name: 'Kopi susu tanpa gula' }],
  ])
})

test('after a hold the note is there again, and a time that the approver chose is no change by the writer', async () => {
  const [approver, creator] = [seed.ctx(zero, 'approver'), seed.ctx(zero, 'creator')]
  const post = write('creator')
  const back = await posts.sendBackPost(approver, post.id, { version: 1, note: 'Fotonya terlalu gelap.' })
  const held = await posts.holdPost(approver, post.id, { version: back.version, note: 'Tunggu stok' })
  assert.equal(held.note?.text, 'Tunggu stok')
  const next = posts.releasePost(approver, post.id, { version: held.version })
  assert.deepEqual([next.status, next.note?.text, next.note?.by?.name, next.note?.at], ['sent_back', 'Fotonya terlalu gelap.', 'Dimas', back.note?.at])
  assert.equal(isUntouched(next), true)
  const moved = await posts.movePost(approver, post.id, { version: next.version, scheduledAt: post.scheduledAt! + HOUR })
  assert.equal(isUntouched(moved), true, 'the approver moved it, and the photo still is too dark')
  const own = await posts.movePost(creator, post.id, { version: moved.version, scheduledAt: post.scheduledAt! + 2 * HOUR })
  assert.equal(isUntouched(own), false)
  // Held twice: the first note belongs to the hold before, and the one that sent it back still counts.
  const other = await posts.sendBackPost(approver, write('creator').id, { version: 1, note: 'Lebih pendek.' })
  let now = other
  for (const why of ['Tunggu harga', 'Tunggu foto']) {
    now = await posts.holdPost(approver, other.id, { version: now.version, note: why })
    now = posts.releasePost(approver, other.id, { version: now.version })
  }
  assert.equal(now.note?.text, 'Lebih pendek.')
  // A hold of something else leaves no note behind.
  const plain = await posts.holdPost(approver, write('creator').id, { version: 1, note: 'Tunggu stok' })
  assert.equal(posts.releasePost(approver, plain.id, { version: plain.version }).note, null)
})

test('a topic alone does not send a post back, and Hold keeps it as a plain word', async () => {
  const approver = seed.ctx(zero, 'approver')
  const post = write()
  for (const note of ['Teks:', ' Teks: ', 'Foto:\nTanggal:']) await assert.rejects(posts.sendBackPost(approver, post.id, { version: post.version, note }), refused(400), note)
  assert.equal(read(post.id).status, 'review')
  const back = await posts.sendBackPost(approver, post.id, { version: post.version, note: 'Teks: lebih pendek\nFoto:' })
  assert.deepEqual([back.status, back.note?.text], ['sent_back', 'Teks: lebih pendek\nFoto:'])

  const reasons = [['Stok:', 'Stok'], ['Stok:\nTanggal: tunggu kabar', 'Stok\nTanggal: tunggu kabar'], ['Tunggu stok', 'Tunggu stok']]
  for (const [typed, kept] of reasons) {
    const one = write()
    const held = await posts.holdPost(approver, one.id, { version: one.version, note: typed })
    assert.deepEqual([held.status, held.note?.text], ['hold', kept])
  }
})

test('an approval waits while a post is on hold, but not for other content', async () => {
  const done = approve(write().id)
  const held = await posts.holdPost(seed.ctx(zero, 'approver'), done.id, { version: done.version, note: 'Tunggu stok' })
  assert.deepEqual([held.status, held.note?.text], ['hold', 'Tunggu stok'])
  assert.equal(posts.releasePost(seed.ctx(zero, 'approver'), done.id, { version: held.version }).status, 'approved')

  const again = await posts.holdPost(seed.ctx(zero, 'approver'), done.id, { version: read(done.id).version })
  const changed = await posts.revisePost(seed.ctx(zero, 'claude'), done.id, { version: again.version, caption: 'Lain' })
  assert.deepEqual([changed.status, changed.approved], ['hold', null])
  assert.equal(posts.releasePost(seed.ctx(zero, 'approver'), done.id, { version: changed.version }).status, 'review')

  // Sending a held post for review asks for a new decision.
  const third = approve(write().id)
  const parked = await posts.holdPost(seed.ctx(zero, 'approver'), third.id, { version: third.version })
  const sent = posts.submitPost(seed.ctx(zero), third.id, { version: parked.version })
  assert.deepEqual([sent.status, sent.approved], ['review', null])
})

test('while an approved post is on hold, its time is still up to the approvers', async () => {
  const [done, other] = [approve(write().id), write()]
  const held = await posts.holdPost(seed.ctx(zero, 'approver'), done.id, { version: done.version, note: 'Tunggu stok' })
  const wish = done.scheduledAt! + 3 * HOUR
  for (const who of ['creator', 'claude'] as const) {
    const ctx = seed.ctx(zero, who)
    await assert.rejects(posts.movePost(ctx, done.id, { version: held.version, scheduledAt: wish }), refused(403, 'propose'), who)
    await assert.rejects(posts.movePost(ctx, done.id, { version: held.version, scheduledAt: null }), refused(403, 'propose'), who)
    await assert.rejects(posts.revisePost(ctx, done.id, { version: held.version, scheduledAt: wish }), refused(403, 'propose'), who)
    await assert.rejects(posts.swapPosts(ctx, { a: { id: other.id, version: read(other.id).version }, b: { id: done.id, version: held.version } }), refused(403, 'propose'), who)
    await assert.rejects(posts.removePost(ctx, done.id, { version: held.version }), refused(403), who)
  }
  assert.equal(read(other.id).scheduledAt, other.scheduledAt, 'half a trade is taken back')
  // They can suggest a time, as for any other approved post. It waits for the answer of an approver.
  const asked = posts.proposeTime(seed.ctx(zero, 'claude'), done.id, { version: held.version, scheduledAt: wish })
  const free = posts.releasePost(seed.ctx(zero, 'approver'), done.id, { version: asked.version })
  assert.deepEqual([free.status, free.scheduledAt, free.proposal?.at], ['approved', done.scheduledAt, wish])

  // An approver may move it. And a post that nobody approved yet stays free for its writer.
  const again = await posts.holdPost(seed.ctx(zero, 'approver'), done.id, { version: free.version })
  assert.equal((await posts.movePost(seed.ctx(zero, 'approver'), done.id, { version: again.version, scheduledAt: wish })).scheduledAt, wish)
  const open = await posts.holdPost(seed.ctx(zero, 'approver'), other.id, { version: read(other.id).version })
  assert.equal((await posts.movePost(seed.ctx(zero), other.id, { version: open.version, scheduledAt: wish })).scheduledAt, wish)
})

test('on hold, an approved post is guarded as before: a writer suggests a time and deletes nothing', async () => {
  const done = approve(write().id)
  const held = await posts.holdPost(seed.ctx(zero, 'approver'), done.id, { version: done.version, note: 'Tunggu stok' })
  const when = done.scheduledAt! + 5 * HOUR
  for (const who of ['creator', 'claude'] as const) {
    const ctx = seed.ctx(zero, who)
    for (const scheduledAt of [when, null]) {
      await assert.rejects(posts.movePost(ctx, done.id, { version: held.version, scheduledAt }), refused(403, 'propose'))
      await assert.rejects(posts.revisePost(ctx, done.id, { version: held.version, scheduledAt }), refused(403, 'propose'))
    }
    await assert.rejects(posts.removePost(ctx, done.id, { version: held.version }), refused(403))
  }
  assert.deepEqual([read(done.id).status, read(done.id).scheduledAt], ['hold', done.scheduledAt])
  const asked = posts.proposeTime(seed.ctx(zero), done.id, { version: held.version, scheduledAt: when })
  assert.deepEqual([asked.status, asked.proposal?.at], ['hold', when])
  const taken = await posts.answerProposal(seed.ctx(zero, 'approver'), done.id, { version: asked.version, accept: true })
  assert.deepEqual([taken.status, taken.scheduledAt], ['hold', when])
  assert.equal(posts.releasePost(seed.ctx(zero, 'approver'), done.id, { version: taken.version }).status, 'approved')

  // Without an approval behind it, a post on hold is still the business of its writer.
  const open = write()
  const parked = await posts.holdPost(seed.ctx(zero, 'approver'), open.id, { version: open.version })
  assert.equal((await posts.movePost(seed.ctx(zero), open.id, { version: parked.version, scheduledAt: when })).scheduledAt, when)
})

test('two posts trade their times together or not at all', async () => {
  const [a, b] = [approve(write().id), approve(write().id)]
  const swap = (who: 'approver' | 'creator') => {
    const [one, two] = [read(a.id), read(b.id)]
    return posts.swapPosts(seed.ctx(zero, who), { a: { id: one.id, version: one.version }, b: { id: two.id, version: two.version } })
  }
  const times = () => [read(a.id).scheduledAt, read(b.id).scheduledAt]
  await assert.rejects(swap('creator'), refused(403, 'propose'))
  // One of the two times is over by now.
  await seed.at(a.scheduledAt! + HOUR, () => assert.rejects(swap('approver'), refused(422, 'past')))
  assert.deepEqual(times(), [a.scheduledAt, b.scheduledAt])
  assert.ok(!read(a.id).events.some((e) => e.kind === 'moved'), 'the first one never moved')
  await swap('approver')
  assert.deepEqual(times(), [b.scheduledAt, a.scheduledAt])
})

test('Undo of a deletion brings the post back as it was', async () => {
  const dimas = () => seed.ctx(zero, 'approver')
  const round = async (id: string, back: 'approver' | 'creator' = 'approver') => {
    const before = read(id)
    await posts.removePost(dimas(), id, { version: before.version })
    // Its address does not say that there is nothing: it says what happened, and offers the way back.
    assert.throws(() => posts.getPost(dimas(), id), (error: any) => error.status === 404 && error.code === 'deleted' && error.vars.title === before.title)
    assert.throws(() => posts.getPost(seed.ctx('jenang-gemi', 'approver'), id), (error: any) => error.status === 404 && error.code === 'missing', 'another brand hears nothing of it')
    assert.throws(() => read(id), refused(404))
    return { before, after: posts.restorePost(seed.ctx(zero, back), id) }
  }
  const parts = (p: ReturnType<typeof read>) => [p.status, p.heldFrom, p.note?.text, p.scheduledAt, p.approved?.revision]
  const review = write()
  const sent = write()
  await posts.sendBackPost(dimas(), sent.id, { version: sent.version, note: 'Harga salah' })
  const held = write()
  await posts.holdPost(dimas(), held.id, { version: held.version, note: 'Tunggu stok' })
  const parked = approve(write().id)
  await posts.holdPost(dimas(), parked.id, { version: parked.version, note: 'Tunggu foto' })
  for (const id of [write('creator', {}, false).id, review.id, sent.id, held.id, parked.id, approve(write().id).id]) {
    const { before, after } = await round(id)
    assert.deepEqual(parts(after), parts(before), before.status)
  }
  // An approver decided to delete these. A writer who brings them back brings back the text, not the approval.
  const { after } = await round(approve(write().id).id, 'creator')
  assert.deepEqual([after.status, after.approved], ['review', null])
  const { after: waits } = await round(parked.id, 'creator')
  assert.deepEqual([waits.status, waits.approved], ['hold', null])
  assert.equal(posts.releasePost(dimas(), parked.id, { version: waits.version }).status, 'review')
})

test('two people who change the same queued post at once do not overwrite each other', async () => {
  const done = approve(write().id)
  // As if Buffer had it, so that every change has to wait for Buffer first.
  seed.app.db.run("UPDATE posts SET delivery='scheduled' WHERE id=?", done.id)
  const both = await Promise.allSettled([
    posts.revisePost(seed.ctx(zero, 'creator'), done.id, { version: done.version, caption: 'Dari Putri' }),
    posts.revisePost(seed.ctx(zero, 'approver'), done.id, { version: done.version, caption: 'Dari Dimas' }),
    posts.sendBackPost(seed.ctx(zero, 'manager'), done.id, { version: done.version, note: 'Dari Sari' }),
  ])
  const won = both.filter((r) => r.status === 'fulfilled')
  assert.ok(won.length <= 1, 'one change at most')
  for (const r of both) if (r.status === 'rejected') refused(409)(r.reason)
  const now = read(done.id)
  assert.equal(now.caption, won.length ? 'Dari Putri' : done.caption)
  assert.equal(now.revision, won.length ? 2 : 1)
})

test('undo takes back your own last decision and nothing else', async () => {
  const dimas = () => seed.ctx(zero, 'approver')
  const post = write()
  const done = approve(post.id)
  await assert.rejects(posts.undoDecision(seed.ctx(zero, 'manager'), post.id, { version: done.version }), refused(409, 'too-late'))
  const open = await posts.undoDecision(dimas(), post.id, { version: done.version })
  assert.deepEqual([open.status, open.approved, open.seenRevision], ['review', null, 0])
  await assert.rejects(posts.undoDecision(dimas(), post.id, { version: open.version }), refused(409, 'too-late'))

  // The note and the answer of the round before come back too.
  const back = await posts.sendBackPost(dimas(), post.id, { version: open.version, note: 'Satu' })
  const answer = await posts.revisePost(seed.ctx(zero, 'claude'), post.id, { version: back.version, caption: 'Baru', note: 'Diganti', submit: true })
  const wrong = await posts.sendBackPost(dimas(), post.id, { version: answer.version, note: 'Salah pencet' })
  const restored = await posts.undoDecision(dimas(), post.id, { version: wrong.version })
  assert.deepEqual([restored.status, restored.note?.text, restored.reply?.text, restored.before?.revision, restored.changed], ['review', 'Satu', 'Diganti', 1, true])
  assert.ok(restored.events.every((e) => !e.data || !('was' in e.data)), 'the page does not get the copy')

  // Once the post has moved on, the decision stays.
  const last = approve(post.id)
  const moved = await posts.movePost(dimas(), post.id, { version: last.version, scheduledAt: last.scheduledAt! + HOUR })
  await assert.rejects(posts.undoDecision(dimas(), post.id, { version: moved.version }), refused(409, 'too-late'))
  const other = approve(write().id)
  await assert.rejects(seed.at(seed.now + 11 * MINUTE, () => posts.undoDecision(dimas(), other.id, { version: other.version })), refused(409, 'too-late'))
})

test('a description that is added in the library later does not block or change a post', async () => {
  const asset = seed.asset(zero, 'zero-drops')
  changeAsset(seed.ctx(zero), asset, { alt: '' })
  const post = write('creator', { media: [{ assetId: asset, alt: '' }] })
  const done = approve(post.id)
  changeAsset(seed.ctx(zero), asset, { alt: 'Botol tetes ZERO' })
  const saved = await posts.revisePost(seed.ctx(zero), done.id, { version: done.version, media: [{ assetId: asset, alt: '' }] })
  assert.deepEqual([saved.status, saved.revision], ['approved', 1])
  const fresh = write('creator', { media: [{ assetId: asset, alt: '' }] })
  assert.equal(fresh.media[0].alt, 'Botol tetes ZERO')
  assert.equal(approve(fresh.id).status, 'approved')
})

test('a YouTube draft without a title can still be approved later', async () => {
  const post = write('creator', { accountId: seed.account(zero, 'youtube'), format: 'short', title: '', caption: 'Resep es kopi\nTanpa gula', media: media('zero-reel') }, false)
  assert.equal(post.title, 'Resep es kopi')
  const cleared = await posts.revisePost(seed.ctx(zero), post.id, { version: post.version, title: '' })
  const sent = posts.submitPost(seed.ctx(zero), post.id, { version: cleared.version })
  assert.equal(approve(sent.id).status, 'approved')
  // Here the title is public, so a new one needs a new look.
  const renamed = await posts.revisePost(seed.ctx(zero), post.id, { version: read(post.id).version, title: 'Es kopi 1 menit' })
  assert.deepEqual([renamed.status, renamed.revision], ['review', 2])
})

test('a copy keeps the choices that its network knows, and has the link where it works there', () => {
  const link = 'https://zerofoods.id/resep'
  const film = write('creator', { accountId: seed.account(zero, 'youtube'), format: 'short', media: media('zero-reel'), options: { privacy: 'private', aiGenerated: true, category: '22' } }, false)
  const { ids } = posts.copyPost(seed.ctx(zero, 'creator'), film.id, { accountIds: [seed.account(zero, 'youtube'), seed.account(zero, 'tiktok'), seed.account(zero, 'facebook')] })
  assert.deepEqual(ids.map((id) => read(id).options), [{ aiGenerated: true, category: '22', privacy: 'private' }, { aiGenerated: true }, {}])
  const photo = write('creator', { accountId: seed.account(zero, 'facebook'), caption: 'Resep baru', link }, false)
  assert.equal(photo.caption, 'Resep baru\n\n' + link)
  const copies = posts.copyPost(seed.ctx(zero, 'creator'), photo.id, { accountIds: [seed.account(zero, 'facebook'), seed.account(zero, 'instagram')] })
  assert.deepEqual(copies.ids.map((id) => read(id).caption), ['Resep baru\n\n' + link, 'Resep baru'])
})

test('a post with a problem cannot be approved', () => {
  const post = write('creator', { accountId: seed.account(zero, 'facebook'), format: 'text', media: [], caption: '' }, false)
  assert.ok(post.issues.some((i) => i.level === 'block'))
  assert.throws(() => approve(post.id), refused(422, 'not-ready'))
})

test('the comparison marks words and slides', () => {
  const words = compare('Beli 2 gratis 1, hanya hari ini!', 'Beli 2 gratis 1 sampai Minggu!')
  assert.equal(words.filter((p) => p.kind !== 'new').map((p) => p.text).join(''), 'Beli 2 gratis 1, hanya hari ini!')
  assert.equal(words.filter((p) => p.kind !== 'old').map((p) => p.text).join(''), 'Beli 2 gratis 1 sampai Minggu!')
  assert.ok(words.some((p) => p.kind === 'same' && p.text.startsWith('Beli 2 gratis 1')))
  assert.deepEqual(compare('sama', 'sama'), [{ kind: 'same', text: 'sama' }])
  const item = (assetId: string, alt = '') => ({ assetId, alt })
  assert.deepEqual(
    compareMedia([item('a'), item('b'), item('c')], [item('a'), item('c'), item('d')]).map((s) => s.kind),
    ['same', 'same', 'new', 'gone'],
  )
  assert.deepEqual(compareMedia([item('a'), item('b'), item('c')], [item('c'), item('a'), item('b')]).map((s) => s.kind), ['moved', 'same', 'same'])
  assert.deepEqual(compareMedia([item('a'), item('b')], [item('a')]).map((s) => s.kind), ['same', 'gone'])
  assert.deepEqual(compareMedia([item('a')], [item('a', 'Kopi')]).map((s) => s.kind), ['alt'])
})

test('the row of posts keeps its order, and the next post to review comes after this one first', () => {
  const card = (id: string, at: number | null, board = 'review') => ({ id, board, scheduledAt: at, liveAt: null }) as any
  const cards = new Map([card('a', 10), card('b', 20), card('c', 30), card('d', null)].map((one) => [one.id, one]))
  const all = [...cards.values()]
  const order = arrange([], cards, [all[3], all[1], all[0]], () => false)
  assert.deepEqual(order, ['a', 'b', 'd'], 'by time, and without a date at the end')
  assert.deepEqual(arrange(order, cards, all, () => false), ['a', 'b', 'c', 'd'], 'a new one goes to its place')
  cards.set('a', card('a', 99))
  assert.deepEqual(arrange(['a', 'b', 'c'], cards, [card('a', 99), all[1], all[2]], () => false), ['a', 'b', 'c'], 'nothing jumps when a time changes')
  assert.deepEqual(arrange(['a', 'b', 'c'], cards, [all[2]], (id) => id === 'b'), ['b', 'c'], 'a decided one stays, others leave')

  const row = [card('a', 1), card('b', 2, 'approved'), card('c', 3), card('d', 4, 'sent_back')]
  assert.equal(nextToReview(row, 'b')?.id, 'c')
  assert.equal(nextToReview(row, 'c')?.id, 'a', 'then the ones before')
  assert.equal(nextToReview([card('a', 1)], 'a'), undefined, 'never the same post again')
})

test('Undo is only offered for your own fresh decision', () => {
  const event = (kind: string, id: string, at = Date.now()) => ({ kind, at, by: { id } }) as any
  const post = (events: any[], delivery = 'none') => ({ events, delivery }) as any
  assert.ok(undoable(post([event('approved', 'me')]), 'me'))
  assert.ok(undoable(post([event('scheduled', ''), event('approved', 'me')], 'scheduled'), 'me'), 'Buffer may have it already')
  assert.equal(undoable(post([event('approved', 'you')]), 'me'), null)
  assert.equal(undoable(post([event('moved', 'me'), event('approved', 'me')]), 'me'), null, 'something else happened since')
  assert.equal(undoable(post([event('approved', 'me', Date.now() - 11 * 60_000)]), 'me'), null)
  assert.equal(undoable(post([event('approved', 'me')], 'live'), 'me'), null)
})

test('approved posts are offered for scheduling, and the ones for an account without a connection are told apart', () => {
  const NOW = seed.now
  const card = (id: string, more: object) => ({ id, board: 'approved', accountId: 'ig', scheduledAt: NOW + 5 * HOUR, liveAt: null, ...more }) as any
  const accounts = [{ id: 'ig', linked: true, connection: { id: 'cn' } }, { id: 'shop', linked: false, connection: null }, { id: 'gone', linked: true, connection: null }] as any
  const posts = [card('b', {}), card('a', { scheduledAt: NOW + HOUR }), card('review', { board: 'review' }), card('there', { board: 'scheduled' }), card('late', { scheduledAt: NOW - HOUR }), card('never', { scheduledAt: null }), card('shop', { accountId: 'shop' }), card('gone', { accountId: 'gone' }), card('removed', { accountId: 'no such account' })]
  const ids = (open: ReturnType<typeof unscheduled>) => [open.ready, open.hand, open.timeless].map((list) => list.map((post) => post.id))
  assert.deepEqual(ids(unscheduled(posts, accounts, NOW)), [['a', 'b'], ['gone', 'shop'], ['late', 'never']])
  assert.deepEqual(ids(unscheduled(posts, undefined, NOW)), [[], [], ['late', 'never']], 'nothing is offered before the accounts are known')
})

test('closing the review never leads out of the brand', () => {
  assert.equal(wayBack('zero', 'calendar'), '/zero/calendar')
  assert.equal(wayBack('zero', 'campaigns/ca_1'), '/zero/campaigns/ca_1')
  assert.equal(wayBack('zero', '/zero/calendar?view=list'), '/zero/calendar?view=list')
  for (const from of [null, '', 'https://example.com', '//example.com', '/zfit/calendar', '/zero/review/po_1', 'review', '../zfit', '\\\\example.com']) assert.equal(wayBack('zero', from), '/zero/calendar', String(from))
})
