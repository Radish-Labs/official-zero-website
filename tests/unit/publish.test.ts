import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp, type App } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import { copyTo } from '../../server/core/db.ts'
import type { Ctx } from '../../server/core/ctx.ts'
import { Problem } from '../../server/core/errors.ts'
import { changeAccount } from '../../server/modules/accounts/service.ts'
import { activity } from '../../server/modules/agents/activity.ts'
import * as posts from '../../server/modules/posts/service.ts'
import * as publish from '../../server/modules/publish/service.ts'
import { createCampaign } from '../../server/modules/campaigns/service.ts'
import * as connections from '../../server/modules/publish/connections.ts'
import { attention } from '../../server/modules/publish/attention.ts'
import { postInput, retryAfter } from '../../server/modules/publish/buffer.ts'
import { actorFor, openSeed } from '../../dev/seed/kit.ts'
import { KEYS, start, type Fake } from '../../dev/fakes/buffer.ts'
import type { BrandId } from '../../shared/brands.ts'
import { can } from '../../server/core/actor.ts'
import { attentionOf } from '../../server/modules/overview/service.ts'
import { blocks, issuesOf, waitingFor } from '../../shared/posts.ts'
import { DELIVERY_WORDS, deliverySentence, needsEdit } from '../../shared/publish.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/**
 * The whole way from an approval to a published post, against a strict stand-in for Buffer. Every world has its own home, its own
 * clock and its own Buffer, so a test can stop the time, lose an answer or kill the process at the worst moment.
 */
const NOW = Date.parse('2027-01-12T03:00:00Z')
const temporary = mkdtempSync(join(tmpdir(), 'zfm-publish-'))
const template = join(temporary, 'template')
let assets: Record<string, string> = {}

before(async () => {
  const kit = await openSeed({ APP_MODE: 'test', APP_HOME: template }, NOW)
  assets = Object.fromEntries(kit.app.db.all('SELECT id, brand_id, title FROM assets').map((a) => [a.title, a.id]))
  kit.app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  kit.app.db.close?.()
})
const open: Fake[] = []
after(async () => {
  for (const fake of open) await fake.close()
  rmSync(temporary, { recursive: true, force: true })
})

type World = {
  app: App
  fake: Fake
  /** Moves the clock of the app and of Buffer. */
  pass(ms: number): void
  /** Lets the time go by in small steps, with the background work running. */
  live(ms: number, step?: number): Promise<void>
  ctx(who: Parameters<typeof actorFor>[1], brand?: BrandId): Ctx
  /** A new process on the same data. What was in memory is gone. */
  restart(): void
  write(more?: Record<string, unknown>, accountId?: string): string
  approve(id: string): void
  approved(more?: Record<string, unknown>, accountId?: string): string
  post(id: string): any
  delivery(id: string): any
  asked(op: string): number
}

let count = 0
async function world(options: { connect?: boolean } = {}): Promise<World> {
  const home = join(temporary, 'w' + ++count)
  cpSync(template, home, { recursive: true })
  // One millisecond more than a full minute: real moments are odd as often as even, and half of one cannot be stored.
  const clock = { now: NOW + 1 }
  const fake = await start(0, { now: () => clock.now })
  open.push(fake)
  const boot = () => {
    const app = createApp(loadConfig({ APP_MODE: 'test', APP_HOME: home, ENDPOINT_BUFFER: fake.url }), () => clock.now)
    return app
  }
  const w: World = {
    app: boot(),
    fake,
    pass: (ms) => void (clock.now += ms),
    async live(ms, step = 5000) {
      const end = clock.now + ms
      while (clock.now < end) {
        clock.now = Math.min(end, clock.now + step)
        await w.app.jobs.run()
      }
    },
    ctx: (who, brand = 'zero') => w.app.ctx(actorFor(brand, who), brand),
    restart: () => void (w.app = boot()),
    write(more = {}, accountId = 'ac_zero_ig') {
      return posts.createPosts(w.ctx('creator'), {
        posts: [{ accountId, format: 'feed', title: 'Kopi susu tanpa gula', caption: 'Kopi susu tanpa gula pasir.\nCoba pagi ini.', media: [{ assetId: assets['zero-coffee'], alt: 'Segelas kopi susu' }], scheduledAt: clock.now + 2 * HOUR, ...more } as any],
        submit: true,
      }).ids[0]
    },
    approve(id) {
      const post = w.post(id)
      posts.approvePost(w.ctx('approver'), id, { version: post.version, revision: post.revision })
    },
    approved(more, accountId) {
      const id = w.write(more, accountId)
      w.approve(id)
      return id
    },
    post: (id) => w.app.db.get('SELECT * FROM posts WHERE id=?', id),
    delivery: (id) => w.app.db.get('SELECT * FROM deliveries WHERE post_id=? ORDER BY rowid DESC LIMIT 1', id),
    asked: (op) => fake.state.asked.filter((a) => a.op === op).length,
  }
  if (options.connect !== false) await link(w)
  return w
}

/** Connects ZERO and gives each account its channel. */
async function link(w: World) {
  const { id } = await connections.connect(w.ctx('manager'), { key: KEYS.zero, expiresOn: '2027-06-30' })
  connections.setChannels(w.ctx('manager'), id, {
    links: [
      { channelId: 'ch_zero_ig', accountId: 'ac_zero_ig' },
      { channelId: 'ch_zero_tt', accountId: 'ac_zero_tt' },
      { channelId: 'ch_zero_fb', accountId: 'ac_zero_fb' },
      { channelId: 'ch_zero_yt', accountId: 'ac_zero_yt' },
    ],
  })
  return id
}
const version = (w: World, id: string) => ({ version: w.post(id).version as number })
const problem = (code: string, status?: number) => (error: unknown) => error instanceof Problem && error.code === code && (!status || error.status === status)

describe('from an approval to a published post', () => {
  test('schedules at Buffer, and says live only with a link', async () => {
    const w = await world()
    const id = w.approved()
    assert.equal(w.post(id).delivery, 'none', 'an approval alone publishes nothing')
    assert.equal(w.fake.state.posts.length, 0)
    w.fake.control({ linkMs: 5 * MINUTE })

    const full = await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(full.delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
    const there = w.fake.state.posts[0]
    assert.equal(there.dueAt, w.post(id).scheduled_at)
    assert.equal(there.text, 'Kopi susu tanpa gula pasir.\nCoba pagi ini.')
    assert.deepEqual(there.metadata, { instagram: { type: 'post', shouldShareToFeed: true } })

    await w.live(2 * HOUR + MINUTE, 20_000)
    assert.equal(there.status, 'sent')
    assert.equal(w.post(id).delivery, 'scheduled', 'sent without a link is not live yet')
    assert.equal(w.post(id).delivery_code, 'no-link')
    await w.live(8 * MINUTE, 20_000)
    assert.equal(w.post(id).delivery, 'live')
    assert.match(w.post(id).live_url, /^https:\/\/example\.com\/instagram\//)
    assert.deepEqual(
      w.app.db.all("SELECT kind FROM post_events WHERE post_id=? AND kind IN ('queued','scheduled','live') ORDER BY id", id).map((e) => e.kind),
      ['queued', 'scheduled', 'live'],
    )
  })

  test('schedules several approved posts at once, and one that cannot go does not hold up the others', async () => {
    const w = await world()
    const [first, second, late, moved] = [w.approved(), w.approved({ scheduledAt: NOW + 5 * HOUR }), w.approved({ scheduledAt: NOW + 20 * MINUTE }), w.approved({ scheduledAt: NOW + 6 * HOUR })]
    const far = w.approved({ scheduledAt: NOW + 5 * DAY })
    w.pass(30 * MINUTE)
    // Nothing of this goes out by itself, so it is a to-do for whoever may approve, as long as there is time.
    const todo = attention(w.ctx('approver')).find((a) => a.key === 'publish:unscheduled')!
    assert.deepEqual([todo.level, todo.vars, todo.need, todo.at], ['amber', { n: 3 }, 'approve', NOW + 2 * HOUR])
    const list = [first, second, late, moved, far].map((id) => ({ id, ...version(w, id) }))
    list[3].version--
    const { posts: saved, refused } = await publish.schedulePosts(w.ctx('approver'), list)
    assert.deepEqual(saved.map((post) => [post.id, post.delivery]), [[first, 'scheduled'], [second, 'scheduled'], [far, 'scheduled']])
    assert.deepEqual(refused.map((one) => one.id), [late, moved])
    assert.equal(refused[0].error, 'This time has passed. Choose a later one, or publish the post now.')
    assert.equal(w.fake.state.posts.length, 3)
    assert.deepEqual(attention(w.ctx('approver')).map((a) => a.key).sort(), [`publish:missed:${late}`, `publish:unscheduled:${moved}`])
    await assert.rejects(publish.schedulePosts(w.ctx('creator'), []), (e: any) => e.status === 403)
    await assert.rejects(publish.schedulePosts(w.ctx('claude'), []), (e: any) => e.status === 403)
  })

  test('publishes now', async () => {
    const w = await world()
    const id = w.approved({ scheduledAt: null })
    await assert.rejects(publish.schedulePost(w.ctx('approver'), id, version(w, id)), problem('no-date'))
    const full = await publish.publishNow(w.ctx('approver'), id, version(w, id))
    assert.equal(full.delivery, 'scheduled')
    assert.equal(full.deliveryCode, 'sending')
    assert.equal(w.fake.state.posts[0].shareMode, 'shareNow')
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('waits until Buffer has prepared a video', async () => {
    const w = await world()
    w.fake.control({ assetMs: 40_000 })
    const id = w.approved({ format: 'reel', media: [{ assetId: assets['zero-reel'], alt: '' }] })
    const full = await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(full.delivery, 'waiting')
    assert.equal(full.deliveryCode, 'preparing')
    assert.equal(w.fake.state.posts.length, 0)
    await w.live(2 * MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.asked('upload'), 1, 'one upload, however often we look')
    assert.deepEqual(w.fake.state.posts[0].metadata, { instagram: { type: 'reel', shouldShareToFeed: true } })
  })

  test('uploads a file only once for a post that is taken back and scheduled again', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await publish.takeBackPost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'none')
    assert.equal(w.post(id).status, 'approved')
    assert.equal(w.fake.state.posts.length, 0)
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('a personal Instagram account reminds a phone, and only a person says that it is posted', async () => {
    const w = await world()
    w.fake.control({ channel: { id: 'ch_zero_ig', type: 'profile' } })
    const connection = connections.page(w.ctx('manager')).connections[0]
    const page = await connections.testConnection(w.ctx('manager'), connection.id)
    assert.equal(page.accounts.find((a) => a.id === 'ac_zero_ig')!.mode, 'reminder')
    const id = w.approved()
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    assert.equal(w.fake.state.posts[0].schedulingType, 'notification')
    await w.live(2 * MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.post(id).delivery_code, 'reminded')
    assert.ok(attention(w.ctx('approver')).some((a) => a.key === `publish:reminded:${id}`))
    const done = publish.markPosted(w.ctx('approver'), id, { ...version(w, id), url: 'https://example.com/p/1' })
    assert.equal(done.delivery, 'live')
    assert.equal(done.liveUrl, 'https://example.com/p/1')
  })
})

describe('never twice', () => {
  test('a double click makes one post', async () => {
    const w = await world()
    const id = w.approved()
    const v = version(w, id)
    const [a, b] = await Promise.all([publish.schedulePost(w.ctx('approver'), id, v), publish.schedulePost(w.ctx('approver'), id, v)])
    assert.equal(a.id, b.id)
    await publish.schedulePost(w.ctx('manager'), id, v)
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.app.db.get('SELECT count(*) AS n FROM deliveries')!.n, 1)
    const now = w.approved()
    const n = version(w, now)
    await Promise.all([publish.publishNow(w.ctx('approver'), now, n), publish.publishNow(w.ctx('approver'), now, n), publish.publishNow(w.ctx('manager'), now, n)])
    assert.equal(w.fake.state.posts.length, 2)
  })

  test('the database refuses a second open delivery of one post', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.throws(() => w.app.db.run("INSERT INTO deliveries SELECT 'de_second', post_id, brand_id, account_id, connection_id, revision, digest, mode, due_at, 'waiting', NULL, content, uploads, since, tries, next_at, code, note, live_at, live_url, asked_by, created_at, updated_at FROM deliveries"), /UNIQUE/)
  })

  test('a lost answer: Buffer took it, we look, and do not send again', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'mute' } })
    const full = await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(full.delivery, 'unsure')
    assert.equal(w.fake.state.posts.length, 1)
    await w.live(15_000)
    assert.equal(w.post(id).delivery, 'scheduled', 'the good news does not take a minute')
    assert.equal(w.delivery(id).external_id, w.fake.state.posts[0].id)
    await w.live(5 * MINUTE)
    assert.equal(w.asked('createPost'), 1)
  })

  test('a lost request: it is sent again only after Buffer has shown for long enough that nothing arrived', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'lost' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(2 * MINUTE)
    assert.equal(w.post(id).delivery, 'unsure', 'two minutes are not enough to be certain')
    assert.equal(w.fake.state.posts.length, 0)
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('Buffer says that something went wrong and did it all the same', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'refuse', type: 'UnexpectedError', did: true } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'unsure')
    await w.live(5 * MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('the process dies between the request and the answer', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'mute' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    // As if the process had stopped before it could write anything down.
    w.app.db.run("UPDATE deliveries SET state='sending', note='', code=''")
    w.app.db.run("UPDATE posts SET delivery='sending' WHERE id=?", id)
    w.app.db.run('DELETE FROM jobs')
    w.restart()
    w.app.jobs.add('publish', 'publish', NOW + MINUTE)
    await w.live(5 * MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.asked('createPost'), 1)
  })

  test('a copy of the database is put back: what went out since then is found at Buffer and not sent again', async () => {
    const w = await world()
    const [planned, sent, open] = [w.approved({ title: 'A', caption: 'Kopi pagi ini' }), w.approved({ title: 'B', caption: 'Kopi siang ini', scheduledAt: w.app.now() + 3 * HOUR }), w.approved({ title: 'C', caption: 'Kopi malam ini', scheduledAt: w.app.now() + 9 * HOUR })]
    const home = w.app.config.home
    copyTo(w.app.db, join(home, 'restore.sqlite'))
    await publish.schedulePosts(w.ctx('approver'), [planned, sent].map((id) => ({ id, ...version(w, id) })))
    await w.live(4 * HOUR, 5 * MINUTE)
    assert.deepEqual([planned, sent].map((id) => w.post(id).delivery), ['live', 'live'])

    w.app.db.close()
    w.restart()
    assert.deepEqual([planned, sent, open].map((id) => w.post(id).delivery), ['none', 'none', 'none'], 'the copy knows nothing about it')
    await assert.rejects(publish.schedulePost(w.ctx('approver'), planned, version(w, planned)), problem('past'))
    // The person thinks that they never went out.
    for (const id of [planned, sent]) await publish.publishNow(w.ctx('approver'), id, version(w, id))
    await publish.schedulePost(w.ctx('approver'), open, version(w, open))
    await w.live(2 * MINUTE)
    assert.deepEqual([planned, sent, open].map((id) => w.post(id).delivery), ['live', 'live', 'scheduled'])
    assert.equal(w.fake.state.posts.length, 3, 'nothing went out twice')
    // Whatever is approved from now on needs no such question.
    const fresh = w.approved({ title: 'D', caption: 'Kopi besok', scheduledAt: w.app.now() + 30 * HOUR })
    const looks = w.asked('posts')
    await publish.schedulePost(w.ctx('approver'), fresh, version(w, fresh))
    assert.deepEqual([w.post(fresh).delivery, w.asked('posts')], ['scheduled', looks])
  })

  test('the process dies while a post is on its way: the next one finishes it, and nobody has to press anything', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'slow', ms: 200 } })
    const dead = w.app
    void publish.schedulePost(w.ctx('approver'), id, version(w, id)).catch(() => {})
    while (!w.asked('createPost')) await new Promise((done) => setTimeout(done, 5))
    dead.log = () => {}
    dead.db.close()
    w.restart()
    assert.equal(w.post(id).delivery, 'sending')
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.asked('createPost'), 1)
  })

  test('an answer gets lost while publishing now: still one post, and it becomes live', async () => {
    const w = await world()
    const id = w.approved({ scheduledAt: null })
    w.fake.control({ fail: { op: 'createPost', how: 'mute' } })
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    await w.live(5 * MINUTE)
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('stops when another post stands at the same time and nobody can tell which one it is', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'lost' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.pass(10_000)
    const due = w.post(id).scheduled_at
    w.fake.state.posts.push({ ...blank(w), id: 'foreign', dueAt: due, text: 'Something else from an app' })
    await w.live(5 * MINUTE)
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_code, 'check')
    // A person has looked, and says that it is another post.
    await publish.retryPost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 2)
  })

  test('gives up after three attempts without an answer, and says that nothing is there', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'lost', times: 3 } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(15 * MINUTE, 10_000)
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_code, 'late')
    assert.equal(w.delivery(id).tries, 3)
    assert.equal(w.fake.state.posts.length, 0)
    await publish.retryPost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
  })
})

const blank = (w: World) => ({
  id: 'x', channelId: 'ch_zero_ig', organizationId: 'org_zero', status: 'scheduled', text: '', dueAt: null as number | null, sentAt: null, createdAt: w.app.now(), updatedAt: w.app.now(),
  shareMode: 'customScheduled', schedulingType: 'automatic', notificationStatus: null, link: null, linkAt: null, error: null, assets: [], metadata: null, via: 'api',
})

describe('only what was approved, to the account it was approved for', () => {
  test('an approval that is lost while the post waits stops it', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'waiting')
    w.app.db.run("UPDATE posts SET status='review', approved_revision=NULL, approved_digest=NULL WHERE id=?", id)
    w.fake.control({ down: false })
    await w.live(10 * MINUTE, 20_000)
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.delivery(id).state, 'recalled')
    assert.equal(w.post(id).delivery, 'none')
  })

  test('content that no longer fits the approval is not sent', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    // Past every rule of the app, straight into the database.
    w.app.db.run("UPDATE posts SET caption='Something that nobody approved' WHERE id=?", id)
    w.fake.control({ down: false })
    await w.live(10 * MINUTE, 20_000)
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.post(id).delivery_code, 'unapproved')
  })

  // Several checks stand behind each other. Each one has to hold by itself.
  for (const [what, sql] of [
    ['is on hold', "UPDATE posts SET status='hold' WHERE id=?"],
    ['was approved in another version', "UPDATE posts SET approved_revision=approved_revision+1 WHERE id=?"],
    ['has another approved content', "UPDATE posts SET approved_digest='x', digest='x' WHERE id=?"],
    ['was deleted', 'UPDATE posts SET deleted_at=1 WHERE id=?'],
  ])
    test(`a waiting post that ${what} is not sent`, async () => {
      const w = await world()
      const id = w.approved()
      w.fake.control({ down: true })
      await publish.schedulePost(w.ctx('approver'), id, version(w, id))
      w.app.db.run(sql, id)
      w.fake.control({ down: false })
      await w.live(10 * MINUTE, 20_000)
      assert.equal(w.fake.state.posts.length, 0)
      assert.equal(w.asked('createPost'), 0)
    })

  test('an approval that is lost while the files are on their way counts too', async () => {
    const w = await world()
    const id = w.approved()
    // Buffer takes a moment with the picture. In that moment somebody puts the post on hold.
    w.fake.control({ fail: { op: 'upload', how: 'slow', ms: 400 } })
    const click = publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await new Promise((done) => setTimeout(done, 150))
    assert.equal(w.post(id).delivery, 'waiting')
    w.app.db.run("UPDATE posts SET status='hold' WHERE id=?", id)
    await click
    await w.live(10 * MINUTE, 10_000)
    assert.equal(w.asked('createPost'), 0)
    assert.equal(w.fake.state.posts.length, 0)
  })

  test('an account that moved to another brand gets nothing', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.app.db.run("UPDATE accounts SET brand_id='zfit' WHERE id='ac_zero_ig'")
    w.fake.control({ down: false })
    await w.live(10 * MINUTE, 20_000)
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_code, 'account')
  })

  test('an account that is linked to another channel gets nothing either', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.app.db.run("UPDATE accounts SET external_id='ch_other' WHERE id='ac_zero_ig'")
    w.fake.control({ down: false })
    await w.live(10 * MINUTE, 20_000)
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.post(id).delivery_code, 'account')
  })

  test('no agent can schedule, publish, retry or take back, and none can touch connections', async () => {
    const w = await world()
    const id = w.approved()
    const v = version(w, id)
    const agent = w.ctx('claude')
    for (const go of [publish.schedulePost, publish.publishNow, publish.retryPost, publish.takeBackPost]) await assert.rejects(async () => go(agent, id, v), (e: any) => e instanceof Problem && e.status === 403)
    assert.throws(() => publish.markPosted(agent, id, v), (e: any) => e.status === 403)
    await assert.rejects(connections.connect(agent, { key: KEYS.zero }), (e: any) => e.status === 403)
    assert.throws(() => connections.setAuto(agent, 'ac_zero_ig', true), (e: any) => e.status === 403)
    // Even an agent that acts for the owner of everything.
    const owner = w.app.ctx({ ...(actorFor('zero', 'claude') as any), memberships: { zero: { role: 'manager', profit: true } } }, 'zero')
    await assert.rejects(publish.publishNow(owner, id, v), problem('person-only', 403))
    await assert.rejects(connections.connect(owner, { key: KEYS.zero }), problem('person-only', 403))
    assert.equal(w.fake.state.posts.length, 0)
  })

  test('a writer cannot publish', async () => {
    const w = await world()
    const id = w.approved()
    await assert.rejects(async () => publish.publishNow(w.ctx('creator'), id, version(w, id)), (e: any) => e.status === 403)
  })
})

describe('changing a post that Buffer already has', () => {
  test('an edit takes it back first, and it needs a new approval', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.fake.state.posts.length, 1)
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Kopi susu, versi baru.' })
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.post(id).status, 'review')
    assert.equal(w.post(id).delivery, 'none')
    await w.live(3 * HOUR, 5 * MINUTE)
    assert.equal(w.asked('createPost'), 1, 'nothing goes out without a new approval')
  })

  test('when Buffer does not answer, an edit changes nothing at all', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const before = w.post(id)
    w.fake.control({ down: true })
    await assert.rejects(posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Kopi susu, versi baru.' }), problem('silent', 503))
    const now = w.post(id)
    for (const column of ['caption', 'status', 'revision', 'digest', 'approved_digest', 'delivery', 'version']) assert.equal(now[column], before[column], column)
    assert.equal(w.fake.state.posts.length, 1)
    w.fake.control({ down: false })
    await w.live(3 * HOUR, MINUTE)
    assert.equal(w.post(id).delivery, 'live', 'the approved version goes out as planned')
  })

  test('Buffer removed it, but the answer got lost: the edit goes through', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ fail: { op: 'deletePost', how: 'mute' } })
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Kopi susu, versi baru.' })
    assert.equal(w.post(id).status, 'review')
    assert.equal(w.fake.state.posts.length, 0)
  })

  test('Buffer removed it and then went silent: the person hears that nothing changed, and that stays true', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ fail: [{ op: 'deletePost', how: 'mute' }, { op: 'post', how: 'lost' }] })
    await assert.rejects(publish.takeBackPost(w.ctx('approver'), id, version(w, id)), problem('silent'))
    assert.equal(w.fake.state.posts.length, 0)
    await w.live(20 * MINUTE, 20_000)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1, 'it is back in line and at Buffer again')
    await w.live(2 * HOUR, MINUTE)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('a post that is leaving cannot be edited', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ sendMs: 5 * MINUTE })
    w.pass(2 * HOUR + 1000)
    await assert.rejects(posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Zu spät' }), problem('live', 409))
    assert.equal(w.post(id).status, 'approved')
    await w.live(20 * MINUTE, 20_000)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('moving it moves it at Buffer, without a second post', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const later = NOW + 26 * HOUR
    await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: later })
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.fake.state.posts[0].dueAt, later)
    assert.equal(w.post(id).scheduled_at, later)
    assert.equal(w.post(id).status, 'approved')
    assert.equal(w.delivery(id).due_at, later)
    w.fake.control({ down: true })
    await assert.rejects(posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: later + DAY }), problem('silent'))
    assert.equal(w.post(id).scheduled_at, later)
  })

  test('the answer to a move gets lost: we look, and both sides agree', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ fail: { op: 'editPost', how: 'mute' } })
    const later = NOW + 5 * HOUR
    await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: later })
    assert.equal(w.post(id).scheduled_at, later)
    assert.equal(w.fake.state.posts[0].dueAt, later)
  })

  test('somebody moved or removed it inside Buffer', async () => {
    const w = await world()
    const a = w.approved()
    const b = w.approved({ caption: 'Yang kedua.' })
    for (const id of [a, b]) await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const [first, second] = w.fake.state.posts
    w.pass(2 * MINUTE)
    w.fake.control({ post: { id: first.id, dueAt: NOW + 6 * HOUR }, remove: second.id })
    await w.live(5 * MINUTE)
    assert.equal(w.post(a).scheduled_at, NOW + 6 * HOUR)
    assert.equal(w.post(b).delivery, 'failed')
    assert.equal(w.post(b).delivery_code, 'gone')
  })

  test('Undo puts a post back in line when it stood there', async () => {
    const w = await world()
    const dimas = () => w.ctx('approver')
    const id = w.approved()
    await publish.schedulePost(dimas(), id, version(w, id))
    const there = () => w.fake.state.posts.map((p) => p.dueAt)
    await posts.sendBackPost(dimas(), id, { ...version(w, id), note: 'Salah pencet' })
    assert.deepEqual(there(), [])
    await posts.undoDecision(dimas(), id, version(w, id))
    await w.live(MINUTE)
    assert.deepEqual([w.post(id).delivery, there()], ['scheduled', [NOW + 2 * HOUR]])
    await posts.removePost(dimas(), id, version(w, id))
    assert.deepEqual(there(), [])
    posts.restorePost(dimas(), id)
    await w.live(MINUTE)
    assert.deepEqual([w.post(id).delivery, there()], ['scheduled', [NOW + 2 * HOUR]])
    // One that nobody had scheduled does not go out because of an Undo.
    const other = w.approved({ caption: 'Belum dijadwalkan.' })
    await posts.removePost(dimas(), other, version(w, other))
    posts.restorePost(dimas(), other)
    await w.live(MINUTE)
    assert.deepEqual([w.post(other).status, w.post(other).delivery], ['approved', 'none'])
  })

  test('“Post now” gets lost on the way: the person hears it, the time stays, and the next press works', async () => {
    const w = await world()
    const id = w.approved({ scheduledAt: NOW + 3 * DAY })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    for (const fault of [{ fail: { op: 'publishPostNow', how: 'lost' } }, { down: true }]) {
      w.fake.control(fault as any)
      await assert.rejects(publish.publishNow(w.ctx('approver'), id, version(w, id)), problem('silent', 503))
      w.fake.control({ down: false })
      await w.live(5 * MINUTE)
      const post = w.post(id)
      assert.deepEqual([post.delivery, post.delivery_code, post.scheduled_at, w.delivery(id).mode], ['scheduled', '', NOW + 3 * DAY, 'time'])
      assert.equal(w.fake.state.posts[0].status, 'scheduled')
    }
    const tries = w.asked('publishPostNow')
    const full = await publish.publishNow(w.ctx('approver'), id, version(w, id))
    assert.equal(w.asked('publishPostNow'), tries + 1)
    assert.deepEqual([full.delivery, full.deliveryCode], ['scheduled', 'sending'])
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'live')
    assert.equal(w.asked('createPost'), 1)
  })

  test('“Post now” worked, only the answer got lost', async () => {
    const w = await world()
    const id = w.approved({ scheduledAt: NOW + 3 * DAY })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ fail: { op: 'publishPostNow', how: 'mute' } })
    const full = await publish.publishNow(w.ctx('approver'), id, version(w, id))
    assert.deepEqual([full.delivery, full.deliveryCode], ['scheduled', 'sending'])
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('Buffer says yes to “Post now” and keeps the old time: the dashboard does not go on believing it', async () => {
    const w = await world()
    const id = w.approved({ scheduledAt: NOW + 3 * DAY })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    const there = w.fake.state.posts[0]
    w.fake.control({ post: { id: there.id, status: 'scheduled', dueAt: NOW + 3 * DAY } })
    await w.live(20_000)
    assert.equal(w.post(id).delivery_code, 'sending', 'it may take a moment')
    await w.live(5 * MINUTE)
    assert.deepEqual([w.post(id).delivery, w.post(id).delivery_code, w.delivery(id).mode, w.delivery(id).due_at], ['scheduled', 'not-now', 'time', NOW + 3 * DAY])
    assert.ok(attention(w.ctx('approver')).some((a) => a.key.startsWith('publish:not-now')))
    // The button is not dead: the next press asks Buffer again.
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('words that somebody changed in Buffer stay in the history, also when nobody saw them before they went out', async () => {
    const w = await world()
    const [late, early] = [w.approved(), w.approved({ caption: 'Yang kedua.', scheduledAt: NOW + 5 * HOUR })]
    for (const id of [late, early]) await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const rewrite = (id: string, text: string) => w.fake.control({ post: { id: w.post(id).external_id, text } })
    const said = (id: string) => posts.getPost(w.ctx('approver'), id).events.filter((e) => e.kind === 'rewritten').map((e) => e.note)
    const told = (key: string) => attention(w.ctx('approver')).some((a) => a.key.startsWith(`publish:${key}`))
    // No look at Buffer lies between the change and the moment at which it goes out.
    await w.live(2 * HOUR - 2 * MINUTE, 10 * MINUTE)
    rewrite(late, 'DISKON 90% HARI INI SAJA')
    await w.live(5 * MINUTE, 20_000)
    assert.deepEqual([w.post(late).delivery, w.post(late).delivery_code, said(late)], ['live', 'edited', ['DISKON 90% HARI INI SAJA']])
    assert.ok(told('rewritten'))
    // This one is seen while it still waits.
    rewrite(early, 'Beli 1 gratis 5')
    await w.live(4 * HOUR, 5 * MINUTE)
    assert.deepEqual([w.post(early).delivery, w.post(early).delivery_code, said(early)], ['live', 'edited', ['Beli 1 gratis 5']], 'once, however often we look')
    for (const id of [late, early]) publish.sawWords(w.ctx('approver'), id, version(w, id))
    assert.ok(!told('rewritten'))
    assert.deepEqual([w.post(late).delivery, w.post(late).delivery_code, said(late).length], ['live', '', 1], 'it is still live, and the history keeps it')
  })

  test('sending it back works while it waits, and takes it away from Buffer', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await posts.sendBackPost(w.ctx('approver'), id, { ...version(w, id), note: 'Ganti fotonya' })
    assert.equal(w.fake.state.posts.length, 0)
    assert.equal(w.post(id).status, 'sent_back')
  })
})

describe('when Buffer says no', () => {
  test('waits exactly as long as Buffer asks', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'answer', status: 429, headers: { 'Retry-After': '300' }, body: {} } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'waiting')
    assert.equal(w.post(id).delivery_code, 'busy')
    const asked = w.fake.state.asked.length
    await w.live(4 * MINUTE + 50_000)
    assert.equal(w.fake.state.asked.length, asked, 'not a single request during the wait')
    await w.live(30_000)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(retryAfter(new Date(NOW + 90_000).toUTCString(), NOW), 90_000)
    assert.equal(retryAfter('soon', NOW), 60_000)
  })

  test('a person who asks again during that wait does not reach Buffer either', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    w.fake.control({ fail: { op: 'deletePost', how: 'answer', status: 429, headers: { 'Retry-After': '600' }, body: {} } })
    await assert.rejects(publish.takeBackPost(w.ctx('approver'), id, version(w, id)), problem('busy'))
    const asked = w.fake.state.asked.length
    await assert.rejects(publish.takeBackPost(w.ctx('approver'), id, version(w, id)), problem('busy'))
    assert.equal(w.fake.state.asked.length, asked)
    assert.equal(w.post(id).delivery, 'scheduled')
  })

  test('an expired key stops everything, says so, and goes on with a new key', async () => {
    const w = await world()
    const id = w.approved()
    const other = w.approved({ caption: 'Yang kedua.' })
    w.fake.control({ key: { account: 'acc_zero', scope: 'expired' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery_code, 'key')
    const page = connections.page(w.ctx('manager'))
    assert.equal(page.connections[0].trouble, 'key')
    assert.equal(page.accounts.find((a) => a.id === 'ac_zero_ig')!.mode, 'attention')
    assert.ok(attention(w.ctx('manager')).some((a) => a.key.startsWith('publish:connection:') && a.level === 'red'))
    await assert.rejects(publish.schedulePost(w.ctx('approver'), other, version(w, other)), problem('not-ready'))
    w.fake.control({ key: { account: 'acc_zero', scope: 'all', becomes: 'demo-buffer-key-zero-second' } })
    await assert.rejects(connections.changeConnection(w.ctx('manager'), page.connections[0].id, { key: KEYS['jenang-gemi'] }), problem('other-buffer'))
    await connections.changeConnection(w.ctx('manager'), page.connections[0].id, { key: 'demo-buffer-key-zero-second' })
    await w.app.jobs.run()
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('a full plan waits for room', async () => {
    const w = await world()
    w.fake.control({ room: 1 })
    const a = w.approved({ scheduledAt: NOW + 30 * MINUTE })
    const b = w.approved({ caption: 'Yang kedua.', scheduledAt: NOW + 3 * HOUR })
    await publish.schedulePost(w.ctx('approver'), a, version(w, a))
    await publish.schedulePost(w.ctx('approver'), b, version(w, b))
    assert.equal(w.post(b).delivery, 'waiting')
    assert.equal(w.post(b).delivery_code, 'full')
    await w.live(HOUR, 30_000)
    assert.equal(w.post(a).delivery, 'live')
    assert.equal(w.post(b).delivery, 'scheduled')
  })

  test('a refusal of the post itself is final, in the words of Buffer, and nobody asks again and again', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'refuse', type: 'InvalidInputError', message: 'Image ratio is not supported.' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_note, 'Image ratio is not supported.')
    await w.live(HOUR, MINUTE)
    assert.equal(w.asked('createPost'), 1)
    const red = attention(w.ctx('approver')).find((a) => a.key === `publish:failed:${id}`)
    assert.equal(red?.level, 'red')
    assert.deepEqual([red?.note, red?.vars], ['{name} says: “{words}”', { title: w.post(id).title, name: 'Buffer', words: 'Image ratio is not supported.' }], 'nobody takes these words for ours')
    await publish.retryPost(w.ctx('approver'), id, version(w, id))
    assert.equal(w.post(id).delivery, 'scheduled')
  })

  test('the network refuses at publishing time: the reason is shown, and a retry sends the same post, not a second one', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ refusals: [{ contains: 'Kopi susu', message: 'The account is restricted.' }] })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(2 * HOUR + 5 * MINUTE, 30_000)
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_note, 'The account is restricted.')
    assert.equal(attention(w.ctx('approver')).find((a) => a.key === `publish:failed:${id}`)?.vars?.name, 'Instagram')
    const line = activity(w.ctx('manager')).items.find((one) => one.action === 'post.not-published')
    assert.deepEqual([line?.note, line?.delivery], ['The account is restricted.', { code: 'network', platform: 'instagram' }], 'the activity knows it too')
    const page = () => connections.page(w.ctx('manager')).deliveries.find((d) => d.postId === id)!
    const wrong = page()
    assert.equal(wrong.by.name, 'Dimas')
    assert.deepEqual(wrong.steps.map((s) => s.state), ['done', 'done', 'done', 'wrong'])
    assert.ok(wrong.steps[3].at! > wrong.steps[2].at!, 'the page says when it went wrong')

    // The history belongs to whoever pressed the button, at the moment of pressing it.
    w.fake.control({ refusals: [] })
    const pressed = w.app.now()
    await publish.retryPost(w.ctx('manager'), id, version(w, id))
    const again = page()
    assert.equal(again.by.name, 'Sari')
    assert.ok(again.steps[0].at! >= pressed && again.steps[2].at! >= pressed, 'no step shows the time of the first attempt')
    assert.equal(again.steps[3].at, null)
    await w.live(2 * MINUTE)
    assert.equal(w.post(id).delivery, 'live')
    assert.equal(w.fake.state.posts.length, 1)
    assert.equal(w.asked('createPost'), 1)
    assert.deepEqual(
      w.app.db.all("SELECT kind, json_extract(actor, '$.name') AS name FROM post_events WHERE post_id=? AND kind IN ('queued','scheduled','failed','live') ORDER BY id", id).map((e) => `${e.kind} ${e.name}`),
      ['queued Dimas', 'scheduled Buffer', 'failed Buffer', 'queued Sari', 'scheduled Buffer', 'live Buffer'],
    )
  })

  test('a refused file is refused again, so its writer hears about it, and another file goes out', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ refusals: [{ contains: 'Kopi susu', file: assets['zero-coffee'], message: 'The music in this video is not available for business accounts.' }] })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(2 * HOUR + 5 * MINUTE, 30_000)
    await publish.retryPost(w.ctx('approver'), id, version(w, id))
    await w.live(5 * MINUTE)
    const post = w.post(id)
    assert.equal(post.delivery, 'failed', 'the stand-in does not take the same file at the second attempt')
    assert.equal(needsEdit(post.delivery_note, post.delivery_code), true)

    // The approver goes to the delivery. The writer goes to the post itself, which has the button for another file.
    const [approver, creator] = [w.ctx('approver'), w.ctx('creator')]
    const viewer = { ...creator, actor: { ...creator.actor, memberships: { zero: { role: 'viewer', profit: false } } } } as Ctx
    const told = (ctx: Ctx) => attentionOf(ctx).find((a) => a.key === `publish:failed:${id}`)
    assert.deepEqual([told(approver)?.to, told(creator)?.to, told(viewer)], [`/connections?delivery=${id}`, `/review/${id}?from=overview`, undefined])
    assert.deepEqual([told(creator)?.level, told(creator)?.note], ['red', told(approver)?.note])
    // The number on the calendar: what an approver reviews, and what a writer works on.
    const back = w.write()
    await posts.sendBackPost(w.ctx('approver'), back, { ...version(w, back), note: 'Lebih pendek.' })
    w.write()
    const number = (ctx: Ctx) => waitingFor(posts.counts(ctx), (need) => can(ctx.actor, 'zero', need))
    assert.deepEqual([approver, creator, viewer].map(number), [1, 2, 0])

    const media = [{ assetId: assets['zero-group'], alt: 'Semua rasa berjajar' }]
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), media, scheduledAt: w.app.now() + HOUR, submit: true })
    w.approve(id)
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(HOUR + 5 * MINUTE, 30_000)
    assert.equal(w.post(id).delivery, 'live')
  })

  test('Buffer is away for a while: the post waits, and goes out when Buffer is back', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(30 * MINUTE, 30_000)
    assert.equal(w.post(id).delivery, 'waiting')
    assert.equal(w.post(id).delivery_code, 'silent')
    w.fake.control({ down: false })
    await w.live(40 * MINUTE, 30_000)
    assert.equal(w.post(id).delivery, 'scheduled')
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('Buffer lost an account: its refusal is enough to know it, the post waits, and it goes out when the account is back', async () => {
    const w = await world()
    const id = w.approved()
    const [other, third] = [w.approved({ title: 'Es kopi' }), w.approved({ title: 'Teh tarik' })]
    const account = () => connections.page(w.ctx('manager')).accounts.find((a) => a.id === 'ac_zero_ig')!
    const warning = () => attention(w.ctx('approver')).find((a) => a.key === 'publish:account:ac_zero_ig')
    w.fake.control({ channel: { id: 'ch_zero_ig', isDisconnected: true } })
    assert.equal(account().mode, 'connected', 'nobody has asked Buffer since')
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.deepEqual([w.post(id).delivery, w.post(id).delivery_code], ['waiting', 'page'], 'it is the account and not the post, so nobody has to try again')
    assert.deepEqual([account().mode, account().why], ['attention', w.post(id).delivery_note], 'the page of the connections says the same as the post')
    assert.equal(warning()?.note, 'Buffer lost its access to this account. Reconnect it in Buffer.')
    assert.equal(w.asked('createPost'), 1)
    await assert.rejects(publish.schedulePost(w.ctx('approver'), other, version(w, other)), /Buffer lost its access/)
    const all = await publish.schedulePosts(w.ctx('approver'), [other, third].map((one) => ({ id: one, version: version(w, one).version })))
    assert.equal(all.refused.length, 2)
    const looks = w.asked('channels')

    // It is solved at Buffer, and nobody tells us. The next person who wants to send gets there, also without the right to test a key.
    w.fake.control({ channel: { id: 'ch_zero_ig', isDisconnected: false } })
    await publish.schedulePost(w.ctx('approver'), other, version(w, other))
    assert.equal(w.post(other).delivery, 'scheduled')
    assert.equal(w.asked('channels'), looks + 1, 'one question is enough')
    assert.deepEqual([account().mode, warning()], ['connected', undefined])
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled', 'the first one goes on by itself')
    assert.equal(w.fake.state.posts.length, 2)
  })

  test('the warning about an account goes away by itself soon after somebody solved it at Buffer', async () => {
    const w = await world()
    const warned = () => attention(w.ctx('approver')).some((a) => a.key === 'publish:account:ac_zero_ig')
    w.fake.control({ channel: { id: 'ch_zero_ig', isLocked: true } })
    // As the first request to the live address does.
    w.app.jobs.add('publish-check', 'publish-check', w.app.now() + 30 * MINUTE)
    await w.live(12 * HOUR + 31 * MINUTE, 5 * MINUTE)
    assert.ok(warned(), 'known without any post, twice a day')
    const asked = w.asked('channels')
    w.fake.control({ channel: { id: 'ch_zero_ig', isLocked: false } })
    await w.live(31 * MINUTE, 5 * MINUTE)
    assert.ok(!warned(), 'nobody waits half a day for it')
    await w.live(6 * HOUR, 5 * MINUTE)
    assert.ok(w.asked('channels') - asked <= 2, 'and then it is quiet again')
  })

  test('a post never goes out long after its time by itself', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ down: true })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(2 * HOUR + 15 * MINUTE, MINUTE)
    assert.equal(w.post(id).delivery, 'failed')
    assert.equal(w.post(id).delivery_code, 'missed')
    w.fake.control({ down: false })
    await w.live(HOUR, MINUTE)
    assert.equal(w.fake.state.posts.length, 0)
  })

  test('one post with a problem does not hold up the others', async () => {
    const w = await world()
    const bad = w.approved({ caption: 'Yang salah.' })
    const good = w.approved({ caption: 'Yang benar.' })
    w.fake.control({ fail: { op: 'createPost', how: 'refuse', type: 'InvalidInputError', message: 'No.' } })
    await publish.schedulePost(w.ctx('approver'), bad, version(w, bad))
    await publish.schedulePost(w.ctx('approver'), good, version(w, good))
    assert.equal(w.post(bad).delivery, 'failed')
    assert.equal(w.post(good).delivery, 'scheduled')
  })

  test('many posts are watched with few requests', async () => {
    const w = await world()
    const ids = Array.from({ length: 12 }, (_, i) => w.approved({ caption: `Resep nomor ${i}`, scheduledAt: NOW + (i + 1) * 2 * HOUR }))
    for (const id of ids) await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const start = w.fake.state.asked.length
    await w.live(26 * HOUR, 30_000)
    for (const id of ids) assert.equal(w.post(id).delivery, 'live')
    const used = w.fake.state.asked.length - start
    assert.ok(used < 60, `${used} requests for a day with twelve posts`)
  })
})

describe('a post that a person marked as posted', () => {
  test('gets another link and time, and stands where it stood when the mark was a mistake', async () => {
    const w = await world({ connect: false })
    const id = w.approved()
    const mark = (more: object) => publish.markPosted(w.ctx('approver'), id, { ...version(w, id), ...more })
    mark({ url: 'https://example.com/salah', at: NOW - DAY })
    const right = mark({ url: 'https://example.com/benar', at: NOW - HOUR })
    assert.deepEqual([right.delivery, right.liveUrl, right.liveAt], ['live', 'https://example.com/benar', NOW - HOUR])
    const { version: seen } = right
    assert.equal(mark({ url: 'https://example.com/benar', at: NOW - HOUR }).version, seen, 'a second click changes nothing')
    assert.throws(() => publish.unmarkPosted(w.ctx('creator'), id, version(w, id)), (e: any) => e.status === 403)
    const back = publish.unmarkPosted(w.ctx('approver'), id, version(w, id))
    assert.deepEqual([back.status, back.delivery, back.liveAt, back.liveUrl, back.board], ['approved', 'none', null, '', 'approved'])
    assert.deepEqual(back.events.slice(0, 3).map((e) => e.kind), ['unmarked', 'corrected', 'live'])
    await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: NOW + 9 * HOUR })
  })

  test('waits at Buffer for a person again, and is not sent twice', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ linkMs: 30 * DAY })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    await w.live(2 * HOUR + 10 * MINUTE, 30_000)
    assert.equal(w.post(id).delivery_code, 'no-link')
    publish.markPosted(w.ctx('approver'), id, { ...version(w, id), url: 'https://example.com/lain' })
    publish.unmarkPosted(w.ctx('approver'), id, version(w, id))
    assert.deepEqual([w.post(id).delivery, w.post(id).delivery_code, w.delivery(id).state], ['scheduled', 'no-link', 'handed'])
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    await w.live(5 * MINUTE)
    assert.deepEqual([w.asked('createPost'), w.fake.state.posts.length], [1, 1])
  })

  test('is not what the network confirmed', async () => {
    const w = await world()
    const id = w.approved()
    await publish.publishNow(w.ctx('approver'), id, version(w, id))
    await w.live(MINUTE)
    const url = w.post(id).live_url
    assert.equal(w.post(id).delivery, 'live')
    assert.throws(() => publish.unmarkPosted(w.ctx('approver'), id, version(w, id)), problem('live', 409))
    assert.equal(publish.markPosted(w.ctx('approver'), id, { ...version(w, id), url: 'https://example.com/lain' }).liveUrl, url)
  })
})

describe('auto-publish', () => {
  test('is off, and switching it on schedules what is approved', async () => {
    const w = await world()
    assert.equal(w.app.db.get('SELECT sum(auto_publish) AS n FROM accounts')!.n, 0)
    const id = w.approved()
    await w.live(5 * MINUTE)
    assert.equal(w.post(id).delivery, 'none')
    const { queued } = connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    assert.equal(queued, 1)
    await w.app.jobs.run()
    assert.equal(w.post(id).delivery, 'scheduled')
    const next = w.approved({ caption: 'Langsung ke Buffer.' })
    await w.app.jobs.run()
    assert.equal(w.post(next).delivery, 'scheduled')
    assert.equal(JSON.parse(w.delivery(next).asked_by).name, 'Auto-publish')
  })

  test('a post that gets its time later goes in line then, however it got it', async () => {
    const w = await world()
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    const [edited, moved, suggested] = [1, 2, 3].map((n) => w.approved({ caption: `Tanpa tanggal ${n}`, scheduledAt: null }))
    assert.equal(w.post(edited).delivery, 'none')
    const when = NOW + 5 * HOUR
    await posts.revisePost(w.ctx('approver'), edited, { ...version(w, edited), scheduledAt: when })
    await posts.movePost(w.ctx('approver'), moved, { ...version(w, moved), scheduledAt: when + HOUR })
    posts.proposeTime(w.ctx('creator'), suggested, { ...version(w, suggested), scheduledAt: when + 2 * HOUR })
    await posts.answerProposal(w.ctx('approver'), suggested, { ...version(w, suggested), accept: true })
    await w.live(MINUTE)
    for (const [i, id] of [edited, moved, suggested].entries()) {
      assert.equal(w.post(id).delivery, 'scheduled', String(i))
      assert.equal(w.fake.state.posts.find((p) => p.id === w.post(id).external_id)!.dueAt, when + i * HOUR)
    }
  })

  test('a post that a person took back stays here until a person schedules it', async () => {
    const w = await world()
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    const id = w.approved()
    await w.app.jobs.run()
    assert.equal(w.post(id).delivery, 'scheduled')
    const kept = async (why: string) => {
      await w.live(5 * MINUTE, 20_000)
      assert.deepEqual([w.post(id).status, w.post(id).delivery, w.fake.state.posts.length], ['approved', 'none', 0], why)
    }
    const back = await publish.takeBackPost(w.ctx('approver'), id, version(w, id))
    assert.equal(back.takenBack, true, 'and the page can say so')
    await kept('nothing puts it back by itself')

    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', false)
    const account = () => connections.page(w.ctx('manager')).accounts.find((a) => a.id === 'ac_zero_ig')!
    assert.equal(account().ready, 0, 'the question does not count it')
    assert.equal(connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true).queued, 0)
    await kept('switched off and on')
    await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: NOW + 9 * HOUR })
    await posts.revisePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: NOW + 10 * HOUR })
    await kept('another time')
    await posts.holdPost(w.ctx('approver'), id, version(w, id))
    posts.releasePost(w.ctx('approver'), id, version(w, id))
    await kept('on hold and back')

    const again = await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.deepEqual([again.delivery, again.takenBack], ['scheduled', false])
    // A new approval is a new decision, so it counts for this too.
    await publish.takeBackPost(w.ctx('approver'), id, version(w, id))
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Kopi susu, versi baru.' })
    w.approve(id)
    await w.live(MINUTE)
    assert.equal(w.post(id).delivery, 'scheduled')
  })

  test('a post that somebody stopped at Buffer waits for a person, whatever else changes about it', async () => {
    const w = await world()
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    const id = w.approved({ scheduledAt: NOW + 3 * DAY })
    await w.app.jobs.run()
    assert.equal(w.post(id).delivery, 'scheduled')
    w.fake.state.posts.length = 0
    await w.live(DAY, 20 * MINUTE)
    assert.deepEqual([w.post(id).delivery, w.post(id).delivery_code], ['failed', 'gone'])
    const stays = async (why: string) => {
      await w.live(5 * MINUTE, 20_000)
      assert.deepEqual([w.post(id).status, w.post(id).delivery, w.fake.state.posts.length], ['approved', 'failed', 0], why)
    }
    // Neither of them touches what people see, so the approval stands. It is no decision to send the post after all.
    const { campaign } = createCampaign(w.ctx('creator'), { name: 'Pekan kopi susu' })
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), campaignId: campaign.id })
    await stays('a campaign from a creator')
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), title: 'Kopi susu, nama kerja baru' })
    await stays('another working title')
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', false)
    assert.equal(connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true).queued, 0)
    await stays('switched off and on')
    // Another time from an approver is a decision.
    await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: NOW + 4 * DAY })
    await w.live(MINUTE)
    assert.deepEqual([w.post(id).delivery, w.fake.state.posts.length], ['scheduled', 1])
  })

  test('Undo puts a post back in line after its date was taken off, and lets one that somebody stopped wait again', async () => {
    const w = await world()
    const there = () => w.fake.state.posts.length
    for (const auto of [false, true]) {
      connections.setAuto(w.ctx('manager'), 'ac_zero_ig', auto)
      const at = NOW + 8 * HOUR
      const id = w.approved({ caption: auto ? 'Terjadwal sendiri.' : 'Dijadwalkan orang.', scheduledAt: at })
      if (!auto) await publish.schedulePost(w.ctx('approver'), id, version(w, id))
      await w.live(MINUTE)
      assert.equal(w.post(id).delivery, 'scheduled')
      const before = there()
      await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: null })
      assert.deepEqual([w.post(id).delivery, w.post(id).scheduled_at, there()], ['none', null, before - 1])
      await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: at, undo: true })
      await w.live(MINUTE)
      assert.deepEqual([w.post(id).delivery, w.post(id).scheduled_at, there()], ['scheduled', at, before], auto ? 'by itself' : 'by a person')
      // Moved and moved back it stays one post.
      await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: at + HOUR })
      await posts.movePost(w.ctx('approver'), id, { ...version(w, id), scheduledAt: at, undo: true })
      await w.live(MINUTE)
      assert.deepEqual([w.post(id).delivery, w.post(id).scheduled_at, there()], ['scheduled', at, before])
    }
    // Without Undo a new date is no order to publish, on an account that does nothing by itself.
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', false)
    const own = w.approved({ caption: 'Tanpa tanggal.', scheduledAt: NOW + 9 * HOUR })
    await publish.schedulePost(w.ctx('approver'), own, version(w, own))
    await posts.movePost(w.ctx('approver'), own, { ...version(w, own), scheduledAt: null })
    await posts.movePost(w.ctx('approver'), own, { ...version(w, own), scheduledAt: NOW + 9 * HOUR })
    await w.live(MINUTE)
    assert.equal(w.post(own).delivery, 'none')

    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    const stopped = w.approved({ caption: 'Dihentikan di Buffer.', scheduledAt: NOW + 3 * DAY })
    await w.live(MINUTE)
    w.fake.state.posts.splice(0)
    await w.live(DAY, 20 * MINUTE)
    assert.equal(w.post(stopped).delivery, 'failed')
    await posts.movePost(w.ctx('approver'), stopped, { ...version(w, stopped), scheduledAt: NOW + 4 * DAY })
    await w.live(MINUTE)
    assert.deepEqual([w.post(stopped).delivery, there()], ['scheduled', 1])
    const back = await posts.movePost(w.ctx('approver'), stopped, { ...version(w, stopped), scheduledAt: NOW + 3 * DAY, undo: true })
    await w.live(5 * MINUTE)
    assert.deepEqual([w.post(stopped).delivery, back.takenBack, there()], ['none', true, 0], 'it was moved by mistake, and nobody wants it to go out')
  })

  test('switching it off also stops what it put in line and Buffer does not have yet', async () => {
    const w = await world()
    w.fake.control({ room: 1 })
    const own = w.approved({ caption: 'Dijadwalkan orang.', scheduledAt: NOW + 8 * HOUR })
    const ids = ['Satu', 'Dua', 'Tiga'].map((caption, i) => w.approved({ caption, scheduledAt: NOW + (2 + i) * HOUR }))
    await publish.schedulePost(w.ctx('approver'), own, version(w, own))
    assert.equal(w.post(own).delivery, 'scheduled')
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    await w.live(MINUTE)
    for (const id of ids) assert.deepEqual([w.post(id).delivery, w.post(id).delivery_code], ['waiting', 'full'])
    // A person wants this one out, whatever the account does by itself.
    await publish.takeBackPost(w.ctx('approver'), ids[2], version(w, ids[2]))
    await publish.schedulePost(w.ctx('approver'), ids[2], version(w, ids[2]))

    const { stopped, page } = connections.setAuto(w.ctx('manager'), 'ac_zero_ig', false)
    assert.equal(stopped, 2)
    assert.equal(page.accounts.find((a) => a.id === 'ac_zero_ig')!.waiting, 2, 'the one at Buffer and the one that a person scheduled')
    w.fake.control({ room: 10 })
    await w.live(9 * HOUR, 5 * MINUTE)
    assert.deepEqual([own, ...ids].map((id) => w.post(id).delivery), ['live', 'none', 'none', 'live'])
    assert.equal(w.post(ids[0]).status, 'approved')
  })

  test('switching it off counts for a post that is being handed over at that moment, too', async () => {
    const w = await world()
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true)
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'lost' } })
    await w.app.jobs.run()
    assert.equal(w.post(id).delivery, 'unsure')
    connections.setAuto(w.ctx('manager'), 'ac_zero_ig', false)
    await w.live(10 * MINUTE)
    assert.deepEqual([w.post(id).delivery, w.fake.state.posts.length], ['none', 0], 'Buffer never got it, so it is not sent again')
  })

  test('only a manager can switch it, and only for a connected account', async () => {
    const w = await world({ connect: false })
    assert.throws(() => connections.setAuto(w.ctx('manager'), 'ac_zero_ig', true), (e: any) => e.status === 409)
    assert.throws(() => connections.setAuto(w.ctx('approver'), 'ac_zero_ig', false), (e: any) => e.status === 403)
  })
})

describe('connections', () => {
  test('the list shows the next posts first, every failure, and each post once', async () => {
    const w = await world()
    w.fake.control({ room: 200 })
    // Twenty-five posts, and the nearest one was scheduled first, so it is the one that changed longest ago.
    const near = w.approved({ title: 'The nearest', scheduledAt: NOW + 2 * HOUR })
    await publish.schedulePost(w.ctx('approver'), near, version(w, near))
    const bad = w.approved({ title: 'The bad one', caption: 'Something that is not allowed', scheduledAt: NOW + 3 * HOUR })
    w.fake.control({ fail: { op: 'createPost', how: 'refuse', type: 'InvalidInputError', message: 'This picture is too small.' } })
    await publish.schedulePost(w.ctx('approver'), bad, version(w, bad))
    for (let i = 0; i < 24; i++) {
      w.pass(1000)
      const id = w.approved({ title: 'Later ' + i, caption: 'Later ' + i, scheduledAt: NOW + (5 + i) * DAY })
      await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    }
    const list = () => connections.page(w.ctx('manager')).deliveries
    assert.equal(list()[0].postId, bad)
    assert.equal(list()[0].part, 'person')
    const next = list().filter((d) => d.part === 'next')
    assert.equal(next[0].postId, near)
    assert.equal(next.length, 20)
    assert.deepEqual(next.map((d) => d.dueAt), next.map((d) => d.dueAt).toSorted((a, b) => a - b))

    // Somebody posts the bad one by hand and says so: nothing is left to do.
    publish.markPosted(w.ctx('approver'), bad, version(w, bad))
    assert.deepEqual(list().filter((d) => d.postId === bad).map((d) => [d.part, d.state]), [['done', 'sent']])
  })

  test('a failure leaves the list when its post changes', async () => {
    const w = await world()
    const id = w.approved()
    w.fake.control({ fail: { op: 'createPost', how: 'refuse', type: 'InvalidInputError', message: 'This picture is too small.' } })
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    assert.equal(connections.page(w.ctx('manager')).deliveries.length, 1)
    await posts.revisePost(w.ctx('creator'), id, { ...version(w, id), caption: 'Kopi susu, versi baru.' })
    assert.equal(w.post(id).status, 'review')
    assert.deepEqual(connections.page(w.ctx('manager')).deliveries, [])
  })

  test('a test that finds a dead key says so on the whole page, and a new key heals it', async () => {
    const w = await world()
    const view = () => connections.page(w.ctx('manager'))
    const { id } = view().connections[0]
    w.fake.control({ key: { account: 'acc_zero', scope: 'expired' } })
    await assert.rejects(connections.testConnection(w.ctx('manager'), id), problem('key'))
    assert.equal(view().connections[0].state, 'trouble')
    assert.equal(view().connections[0].trouble, 'key')
    assert.deepEqual([...new Set(view().accounts.filter((a) => a.linked).map((a) => a.mode))], ['attention'], 'no account still says that it is connected')
    assert.ok(attention(w.ctx('manager')).some((a) => a.key === `publish:connection:${id}`))
    w.fake.control({ key: { account: 'acc_zero', scope: 'all' } })
    await connections.testConnection(w.ctx('manager'), id)
    assert.equal(view().connections[0].state, 'ok')
    assert.deepEqual([...new Set(view().accounts.filter((a) => a.linked).map((a) => a.mode))], ['connected'])
  })

  test('the key is checked first, sealed, and never shown again', async () => {
    const w = await world({ connect: false })
    await assert.rejects(connections.connect(w.ctx('manager'), { key: 'short' }), problem('key', 422))
    await assert.rejects(connections.connect(w.ctx('manager'), { key: 'a-key-that-buffer-does-not-know' }), problem('key', 422))
    assert.equal(w.app.db.get('SELECT count(*) AS n FROM connections')!.n, 0)
    await link(w)
    const stored = w.app.db.get('SELECT * FROM connections')!
    for (const text of [JSON.stringify(stored), JSON.stringify(connections.page(w.ctx('manager'))), JSON.stringify(w.app.db.all('SELECT * FROM audit_log'))]) assert.ok(!text.includes(KEYS.zero))
    // Moved to another row, the sealed key is useless.
    assert.ok(stored.secret.length > 40)
    await assert.rejects(connections.connect(w.ctx('approver'), { key: KEYS.zero }), (e: any) => e.status === 403)
  })

  test('a channel belongs to one brand only', async () => {
    const w = await world({ connect: false })
    const owner = w.ctx('owner')
    const { id } = await connections.connect(owner, { key: KEYS.zero, shared: true })
    connections.setChannels(owner, id, { links: [{ channelId: 'ch_zero_ig', accountId: 'ac_zero_ig' }] })
    const other = w.ctx('owner', 'zfit')
    assert.throws(() => connections.setChannels(other, id, { links: [{ channelId: 'ch_zero_ig', accountId: 'ac_zfit_ig' }] }), problem('elsewhere', 409))
    assert.throws(() => connections.setChannels(other, id, { links: [], add: ['ch_zero_ig'] }), problem('elsewhere', 409))
    assert.equal(connections.page(other).connections[0].channels.find((c) => c.id === 'ch_zero_ig')!.elsewhere, 'ZERO')
    // Shared keys are the owner's business. A manager sees that there is one, and nothing inside it.
    const manager = connections.page(w.ctx('manager'))
    assert.equal(manager.connections[0].mine, false)
    assert.deepEqual(manager.connections[0].channels, [])
    assert.throws(() => connections.disconnect(w.ctx('manager'), id), problem('owner-only', 403))
  })

  test('another brand cannot use, see or change a key', async () => {
    const w = await world()
    const { id } = connections.page(w.ctx('manager')).connections[0]
    const wulan = w.ctx('manager', 'jenang-gemi')
    assert.equal(connections.page(wulan).connections.length, 0)
    assert.throws(() => connections.disconnect(wulan, id), problem('missing', 404))
    await assert.rejects(connections.connect(wulan, { key: KEYS.zero }), problem('elsewhere', 409))
  })

  test('the networks must match, and a new account can be added from a channel', async () => {
    const w = await world({ connect: false })
    const m = w.ctx('manager')
    const { id } = await connections.connect(m, { key: KEYS.zero })
    assert.throws(() => connections.setChannels(m, id, { links: [{ channelId: 'ch_zero_tt', accountId: 'ac_zero_ig' }] }), (e: any) => e.status === 422)
    assert.throws(() => connections.setChannels(m, id, { links: [{ channelId: 'ch_zero_ig', accountId: 'ac_jg_ig' }] }), problem('missing', 404))
    w.app.db.run("DELETE FROM accounts WHERE id='ac_zero_fb'")
    const page = connections.setChannels(m, id, { links: [], add: ['ch_zero_fb', 'ch_zero_ig'] })
    assert.equal(page.accounts.filter((a) => a.platform === 'facebook' && a.mode === 'connected').length, 1)
    assert.equal(page.accounts.find((a) => a.id === 'ac_zero_ig')!.mode, 'connected', 'the account with the same name is used, not doubled')
  })

  test('disconnecting asks about posts that wait at Buffer, and never forgets them', async () => {
    const w = await world()
    const id = w.approved()
    await publish.schedulePost(w.ctx('approver'), id, version(w, id))
    const { id: key } = connections.page(w.ctx('manager')).connections[0]
    assert.throws(() => connections.disconnect(w.ctx('manager'), key), problem('waiting', 409))
    connections.disconnect(w.ctx('manager'), key, { leave: true })
    assert.equal(w.app.db.get('SELECT secret FROM connections')!.secret, null)
    assert.equal(w.post(id).delivery_code, 'off')
    assert.match(posts.getPost(w.ctx('approver'), id).canPublish.why, /planning/)
    // The same Buffer comes back: the post is known again, and stays the only one.
    await link(w)
    await w.live(3 * HOUR, MINUTE)
    assert.equal(w.post(id).delivery, 'live')
    assert.equal(w.fake.state.posts.length, 1)
  })

  test('removing an account says first which posts can no longer go out, and nobody approves them afterwards', async () => {
    const w = await world()
    const approved = w.approved({ scheduledAt: null })
    const inReview = w.write({ scheduledAt: null })
    const card = connections.page(w.ctx('manager')).accounts.find((a) => a.id === 'ac_zero_ig')
    assert.deepEqual([card?.open, card?.approved], [2, 1])
    changeAccount(w.ctx('manager'), 'ac_zero_ig', { archived: true })
    const told = () => attention(w.ctx('creator')).find((a) => a.key === 'publish:stranded:ac_zero_ig')
    assert.deepEqual([told()?.vars?.n, told()?.to], [2, '/calendar?account=ac_zero_ig'])
    const removed = (error: unknown) => error instanceof Problem && error.status === 422 && error.text === 'This account has been removed. Choose another one.'
    assert.throws(() => w.approve(inReview), removed)
    assert.ok(posts.getPost(w.ctx('approver'), approved).issues.some((one) => one.level === 'block' && one.message === 'This account has been removed. Choose another one.'))
    // On another account everything goes on.
    await posts.revisePost(w.ctx('creator'), inReview, { version: w.post(inReview).version, accountId: 'ac_zero_fb' })
    w.approve(inReview)
    assert.deepEqual([told()?.vars?.n, told()?.to], [1, `/review/${approved}`])
  })
  test('says early that a key will expire', async () => {
    const w = await world()
    const { id } = connections.page(w.ctx('manager')).connections[0]
    assert.ok(!attention(w.ctx('manager')).some((a) => a.key.startsWith('publish:expiry')))
    await connections.changeConnection(w.ctx('manager'), id, { expiresOn: '2027-01-20' })
    const line = attention(w.ctx('manager')).find((a) => a.key.startsWith('publish:expiry'))
    assert.equal(line?.level, 'amber')
    w.pass(9 * DAY)
    assert.equal(attention(w.ctx('manager')).find((a) => a.key.startsWith('publish:expiry'))?.level, 'red')
  })

  test('approved posts are not forgotten: before their time somebody has to schedule or post them, and afterwards they are late', async () => {
    const w = await world({ connect: false })
    const id = w.approved()
    const keys = () => attention(w.ctx('approver')).map((a) => a.key)
    assert.deepEqual(keys(), [`publish:by-hand:${id}`])
    w.pass(3 * HOUR)
    assert.deepEqual(keys(), [`publish:missed:${id}`])
    await assert.rejects(async () => publish.schedulePost(w.ctx('approver'), id, version(w, id)), problem('past'))
    publish.markPosted(w.ctx('approver'), id, version(w, id))
    assert.equal(attention(w.ctx('approver')).length, 0)
  })
})

describe('what goes to each network', () => {
  const media = (kind: string, n = 1) => Array.from({ length: n }, () => ({ assetId: 'a', alt: 'Kopi', kind, mime: '', title: 'x' })) as any
  const content = (platform: string, format: string, more = {}) => ({ platform, accountId: 'a', format, title: 'Judul', caption: 'Isi', firstComment: 'Komentar', link: '', options: {}, media: media('image'), ...more }) as any
  test('a strict Buffer takes every format that the dashboard knows', async () => {
    const w = await world()
    const files = await uploaded(w)
    const send = async (channelId: string, service: string, type: string, c: any, at: number | null = NOW + HOUR) => {
      const input = postInput(c, { id: channelId, service, type }, c.media.map((m: any) => files[m.kind]), at)
      const res = await fetch(w.fake.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + KEYS.zero, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'mutation A($input: CreatePostInput!) { createPost(input: $input) { __typename ... on MutationError { message } } }', variables: { input } }),
      })
      const { data, errors } = await res.json()
      return errors ? errors[0].message : (data.createPost.message ?? data.createPost.__typename)
    }
    const ok = 'PostActionSuccess'
    const video = { media: media('video') }
    assert.equal(await send('ch_zero_ig', 'instagram', 'business', content('instagram', 'feed')), ok)
    assert.equal(await send('ch_zero_ig', 'instagram', 'business', content('instagram', 'carousel', { media: media('image', 5) })), ok)
    assert.equal(await send('ch_zero_ig', 'instagram', 'business', content('instagram', 'reel', { ...video, options: { shareToFeed: false, coverMs: 1500, aiGenerated: true } })), ok)
    assert.equal(await send('ch_zero_ig', 'instagram', 'business', content('instagram', 'story')), ok)
    assert.equal(await send('ch_zero_fb', 'facebook', 'page', content('facebook', 'feed')), ok)
    assert.equal(await send('ch_zero_fb', 'facebook', 'page', content('facebook', 'feed', { media: [], link: 'https://example.com/a' })), ok)
    assert.equal(await send('ch_zero_fb', 'facebook', 'page', content('facebook', 'reel', video)), ok)
    assert.equal(await send('ch_zero_fb', 'facebook', 'page', content('facebook', 'story')), ok)
    assert.equal(await send('ch_zero_tt', 'tiktok', 'business', content('tiktok', 'video', { ...video, options: { paidPartnership: true, coverMs: 0 } }), null), ok)
    assert.equal(await send('ch_zero_tt', 'tiktok', 'business', content('tiktok', 'carousel', { media: media('image', 4) })), ok)
    assert.equal(await send('ch_zero_yt', 'youtube', 'account', content('youtube', 'short', video)), ok)
    assert.equal(await send('ch_zero_yt', 'youtube', 'account', content('youtube', 'video', { ...video, options: { category: '22', privacy: 'unlisted', madeForKids: false } })), ok)
  })

  test('what just fits by our count fits at Buffer, and one more is stopped here', async () => {
    const w = await world()
    const files = await uploaded(w)
    for (const service of ['linkedin', 'twitter', 'threads']) w.fake.state.channels.push({ ...w.fake.state.channels[0], id: 'ch_' + service, service, type: 'page' })
    const send = async (channelId: string, service: string, c: any) => {
      const input = postInput(c, { id: channelId, service, type: 'page' }, c.media.map((m: any) => files[m.kind]), NOW + HOUR)
      const res = await fetch(w.fake.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + KEYS.zero, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'mutation A($input: CreatePostInput!) { createPost(input: $input) { __typename ... on MutationError { message } } }', variables: { input } }),
      })
      return (await res.json()).data.createPost.__typename === 'PostActionSuccess'
    }
    const link = 'https://zerofoods.id/kopi-susu-tanpa-gula'
    const video = { media: media('video') }
    const cases: [platform: string, format: string, fits: object, over: object][] = [
      ['instagram', 'feed', { caption: 'a\n'.repeat(731) + 'aaa' }, { caption: 'a\n'.repeat(731) + 'aaaa' }],
      ['instagram', 'feed', { firstComment: 'b'.repeat(2200) }, { firstComment: 'b'.repeat(2201) }],
      ['facebook', 'feed', { caption: 'a'.repeat(4998) + '☕️' }, { caption: 'a'.repeat(4999) + '☕️' }],
      ['facebook', 'feed', { firstComment: 'b'.repeat(5000) }, { firstComment: 'b'.repeat(5001) }],
      ['tiktok', 'video', { ...video, caption: 'a'.repeat(2200) }, { ...video, caption: 'a'.repeat(2201) }],
      ['tiktok', 'carousel', { media: media('image', 10) }, { media: media('image', 11) }],
      ['youtube', 'short', { ...video, title: 'a'.repeat(100) }, { ...video, title: 'a'.repeat(101) }],
      ['youtube', 'short', { ...video, title: 'Gula di bawah 1 g' }, { ...video, title: 'Gula < 1 g' }],
      ['youtube', 'video', { ...video, caption: 'a'.repeat(5000) }, { ...video, caption: 'Kopi > susu' }],
      ['threads', 'text', { media: [], caption: 'é'.repeat(250) }, { media: [], caption: 'é'.repeat(250) + 'a' }],
      ['linkedin', 'feed', { caption: 'a'.repeat(2975) + ' ' + link }, { caption: 'a'.repeat(2976) + ' ' + link }],
      ['linkedin', 'feed', { firstComment: 'b'.repeat(1248) }, { firstComment: 'b'.repeat(1249) }],
      ['x', 'feed', { caption: 'a'.repeat(254) + '☕️ ' + link }, { caption: 'a'.repeat(255) + '☕️ ' + link }],
    ]
    for (const [platform, format, fits, over] of cases) {
      const channel = { instagram: 'ch_zero_ig', facebook: 'ch_zero_fb', tiktok: 'ch_zero_tt', youtube: 'ch_zero_yt', x: 'ch_twitter' }[platform] ?? 'ch_' + platform
      const service = platform === 'x' ? 'twitter' : platform
      const [right, wrong] = [fits, over].map((more) => content(platform, format, { firstComment: '', ...more }))
      const name = `${platform} ${format} ${Object.keys(over).at(-1)}`
      assert.deepEqual([blocks(issuesOf(platform as any, right)).length, await send(channel, service, right)], [0, true], name)
      assert.deepEqual([blocks(issuesOf(platform as any, wrong)).length > 0, await send(channel, service, wrong)], [true, false], name + ', one more')
    }
  })

  test('the stand-in is as strict as the real one', async () => {
    const w = await world()
    const ask = async (query: string, variables = {}, key: string = KEYS.zero) => {
      const res = await fetch(w.fake.url, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) })
      return { status: res.status, body: await res.json() }
    }
    assert.equal((await ask('query { account { id secret } }')).body.errors[0].extensions.code, 'GRAPHQL_VALIDATION_FAILED')
    const create = 'mutation A($input: CreatePostInput!) { createPost(input: $input) { __typename ... on MutationError { message } } }'
    const input = { channelId: 'ch_zero_ig', schedulingType: 'automatic', mode: 'customScheduled', dueAt: new Date(NOW + HOUR).toISOString(), text: 'x' }
    assert.match((await ask(create, { input: { ...input, title: 'x' } })).body.errors[0].message, /not defined/)
    assert.match((await ask(create, { input: { ...input, mode: 'later' } })).body.errors[0].message, /does not exist/)
    assert.match((await ask(create, { input: { ...input, channelId: undefined } })).body.errors[0].message, /required/)
    assert.match((await ask(create, { input })).body.data.createPost.message, /at least one image/)
    assert.equal((await ask('query { account { id } }', {}, 'wrong')).status, 401)
    assert.equal((await ask(create, { input: { ...input, dueAt: new Date(NOW - HOUR).toISOString() } })).body.data.createPost.message, 'The scheduled time must be in the future.')
  })
})

/** Files that are ready at Buffer, one of each kind. */
async function uploaded(w: World): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [kind, name] of [['image', 'a.jpg'], ['video', 'a.mp4']]) {
    const res = await fetch(new URL('/uploads', w.fake.url), {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + KEYS.zero,
        'Tus-Resumable': '1.0.0',
        'Upload-Length': '4',
        'Upload-Metadata': `filename ${btoa(name)},organizationId ${btoa('org_zero')}`,
        'Content-Type': 'application/offset+octet-stream',
      },
      body: 'abcd',
    })
    out[kind] = (await res.json()).id
  }
  w.fake.state.assets[out.video].readyAt = 0
  return out
}

test('work that is due soon does not wait for a timer that was set for later', async () => {
  const w = await world({ connect: false })
  const { jobs } = w.app
  w.app.now = () => Date.now()
  const ran: string[] = []
  jobs.on('late', () => void ran.push('late'))
  jobs.on('soon', () => void ran.push('soon'))
  jobs.on('twice', () => (ran.push('twice'), ran.length < 3 ? Date.now() + 40 : undefined))
  jobs.started = true
  jobs.add('late', 'late', Date.now() + 40_000)
  jobs.add('soon', 'soon', Date.now() + 30)
  await new Promise((done) => setTimeout(done, 150))
  assert.deepEqual(ran, ['soon'])
  // A run that a click starts leaves something for later, and the timer picks it up.
  jobs.add('twice', 'twice', Date.now())
  await jobs.run()
  await new Promise((done) => setTimeout(done, 200))
  assert.deepEqual(ran, ['soon', 'twice', 'twice'])
  jobs.started = false
  clearTimeout(jobs.timer!)
})

test('a refusal says whose words it holds, and the usual ones say what to do', () => {
  const sentence = (note: string, code = 'network') => {
    const { text, vars } = deliverySentence(note, code, 'tiktok')
    return text.replace(/\{(\w+)\}/g, (_, key) => vars[key])
  }
  // Our own sentences stay as they are, so they can be translated.
  assert.equal(sentence(DELIVERY_WORDS.missed, 'missed'), DELIVERY_WORDS.missed)
  assert.equal(sentence(''), '')
  assert.equal(sentence('The account is restricted.'), 'TikTok says: “The account is restricted.”')
  assert.equal(sentence('Image ratio is not supported.', 'post'), 'Buffer says: “Image ratio is not supported.”')
  const music = 'TikTok does not allow the music in this video. Upload it with other music and ask for approval again.'
  assert.equal(sentence('The music in this video is not available for business accounts.'), music)
  assert.equal(sentence('This video contains copyrighted audio.'), music)
  for (const long of ['Video is too long.', 'The video duration exceeds the maximum duration.', 'This video exceeds the maximum video duration of 60 seconds']) assert.match(sentence(long), /^TikTok finds this video too long\./, long)
  assert.match(sentence('The video is too short'), /^TikTok finds this video too short\./)
  for (const lost of ['Error validating access token: Session has expired on Friday', 'The session has been invalidated', 'Please reconnect your account']) assert.equal(sentence(lost), DELIVERY_WORDS.page, lost)
  // Words that sound alike and mean something else are not explained wrongly.
  for (const other of ['The caption is too long.', 'The video file is too large.', 'The video must be at least 540 pixels wide.', 'You reached the maximum number of videos for today.', 'The video title is too long.'])
    assert.equal(sentence(other), `TikTok says: “${other}”`)
})

test('it is known which failures only another file or text can cure', () => {
  for (const note of ['The music in this video is not available for business accounts.', 'Video is too long.', 'The video is too short']) assert.equal(needsEdit(note, 'network'), true, note)
  assert.equal(needsEdit(DELIVERY_WORDS.missing, 'missing'), true, 'a file that is gone does not come back')
  // Here the next attempt can work, because something outside of the post was in the way.
  for (const [note, code] of [['The account is restricted.', 'network'], [DELIVERY_WORDS.page, 'page'], [DELIVERY_WORDS.missed, 'missed'], [DELIVERY_WORDS.file, 'file'], ['', '']]) assert.equal(needsEdit(note, code), false, note)
})

test('every sentence of this part exists in Indonesian too, with the same blanks', async () => {
  const [{ publish: words }, { indonesian: all }] = await Promise.all([import('../../client/i18n/publish.ts'), import('../../client/i18n/index.ts')])
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const read = (folder: string, skip = '') => readdirSync(join(root, folder)).filter((f) => /\.tsx?$/.test(f) && f !== skip).map((f) => readFileSync(join(root, folder, f), 'utf8'))
  const quoted = (text: string) => [...text.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"))
  const needed = new Set<string>()
  for (const source of read('client/features/connections')) {
    for (const [, inside] of source.matchAll(/\btn?\(([^;]*?)\)/gs)) for (const s of quoted(inside)) if (/^[A-Z{“]/.test(s) || /[a-z] [a-z]/.test(s)) needed.add(s)
    for (const [, label] of source.matchAll(/label: '([^']+)'/g)) needed.add(label)
    for (const [line] of source.matchAll(/const LABEL.*/g)) for (const s of quoted(line)) if (/^[A-Z]/.test(s)) needed.add(s)
  }
  for (const source of [...read('server/modules/publish', 'buffer.ts'), readFileSync(join(root, 'shared/publish.ts'), 'utf8')])
    for (const s of quoted(source)) if (/^([A-Z“]|\{\w+\} )/.test(s) && /\s/.test(s) && /[a-z]{2}/.test(s) && !/^(SELECT|UPDATE|INSERT|DELETE|AND|OR|ORDER)\b|\$|=|\?,/.test(s)) needed.add(s)
  assert.ok(needed.size > 200, 'the search still finds the sentences')
  assert.deepEqual([...needed].filter((s) => !all[s]), [])
  const blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join()
  assert.deepEqual(Object.entries(words).filter(([en, id]) => blanks(en) !== blanks(id)), [])
})
