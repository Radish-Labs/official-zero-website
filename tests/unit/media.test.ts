import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { connect as dial } from 'node:net'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as media from '../../server/modules/media/service.ts'
import { Browser, agentFor, openWorld, type Agent } from './agents.kit.ts'

/** Files that people and their apps bring: what they really are, who may bring them, and that nobody stands in somebody else's way. */
const world = await openWorld()
after(() => world.close())
const { app } = world.kit
const sample = (name: string) => readFileSync(fileURLToPath(new URL(`../../dev/media/${name}`, import.meta.url)))
const photo = sample('jg-bowl.jpg')
/** The same picture with some bytes behind it is another file. */
const another = (n: number) => Buffer.concat([photo, Buffer.from(`copy ${n}`)])
const inLibrary = (bytes: Buffer) => !!app.db.get('SELECT 1 FROM assets WHERE sha256=?', createHash('sha256').update(bytes).digest('hex'))

const raw = (person: Browser, path: string, bytes: Buffer) =>
  fetch(world.origin + path, { method: 'PUT', headers: { Cookie: person.cookie, Origin: world.origin, 'X-ZFM': '1', 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes) })
/** As the library does it: announce a file, send it, finish it. */
async function bring(person: Browser, bytes: Buffer, name = 'foto.jpg') {
  const { id } = await person.json('POST', '/api/b/zero/uploads', { name, bytes: bytes.length })
  const part = await raw(person, `/api/b/zero/uploads/${id}?from=0`, bytes)
  if (!part.ok) return { status: part.status, error: (await part.json()).error as string, id }
  const done = await person.send('POST', `/api/b/zero/uploads/${id}/done`, {})
  const asset = await done.json()
  return { status: done.status, error: asset.error as string | undefined, id, asset }
}
const linkFor = async (agent: Agent, bytes: Buffer, name = 'foto.jpg') => (await agent.call('assets_upload_link', { name, bytes: bytes.length })).address as string
const send = async (link: string, bytes: Buffer) => (await fetch(link, { method: 'PUT', body: new Uint8Array(bytes) })).status
/** A transfer that stops in the middle until the test goes on with it. */
async function slowly(link: string, bytes: Buffer) {
  const { port, host, pathname } = new URL(link)
  const socket = dial(Number(port), 'localhost')
  let answer = ''
  const over = new Promise<void>((done) => socket.on('data', (d) => (answer += d)).on('close', () => done()).on('error', () => done()))
  await new Promise((done) => socket.once('connect', done))
  socket.write(`PUT ${pathname} HTTP/1.1\r\nHost: ${host}\r\nContent-Length: ${bytes.length}\r\nConnection: close\r\n\r\n`)
  socket.write(bytes.subarray(0, 1000))
  while (!readdirSync(app.config.uploadDir).some((file) => statSync(join(app.config.uploadDir, file)).size === 1000)) await new Promise((done) => setTimeout(done, 5))
  return async () => {
    socket.write(bytes.subarray(1000))
    await over
    return Number(answer.split(' ')[1])
  }
}

test('a file that was cut off is called damaged, and its upload is over', async () => {
  const putri = await Browser.as(world, 'putri')
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(4)])
  const webp = Buffer.concat([Buffer.from('RIFF\x08\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(4)])
  const box = (type: string, inside: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(8 + inside.length)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, inside])
  }
  // A long header, version 1, that ends before its length.
  const film = Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov', box('mvhd', Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.alloc(16)])))])
  // The photos of an iPhone lie in the boxes of a film. Saving them again as they are would not help anybody.
  const photo = (brand: string) => Buffer.concat([box('ftyp', Buffer.from(`${brand}\0\0\0\0mif1${brand}`, 'latin1')), box('meta', Buffer.alloc(40)), box('mdat', Buffer.alloc(400))])
  const cut: [string, Buffer, RegExp][] = [
    ...['heic', 'heix', 'mif1', 'msf1', 'avif'].map((brand): [string, Buffer, RegExp] => [`IMG_2041.${brand}`, photo(brand), /^This kind of photo does not work here\. .*JPG.*Most Compatible\.$/]),
    ...[12, 16, 20].map((n): [string, Buffer, RegExp] => [`${n}.png`, png.subarray(0, n), /This picture is damaged/]),
    ...[16, 20].map((n): [string, Buffer, RegExp] => [`${n}.webp`, webp.subarray(0, n), /This picture is damaged/]),
    ['head.mp4', film, /no video in this file, or it is damaged/],
    ['half.mp4', sample('jg-reel.mp4').subarray(0, 900), /no video in this file, or it is damaged/],
    // Here the index of the film is whole, and says that it has all its seconds.
    ['third.mp4', sample('jg-reel.mp4').subarray(0, 40_000), /no video in this file, or it is damaged/],
    ['letter.jpg', Buffer.from('This is not a picture at all.'), /This kind of file does not work here/],
  ]
  for (const [name, bytes, sentence] of cut) {
    const { status, error, id } = await bring(putri, bytes, name)
    assert.equal(status, 415, `${name}: ${error}`)
    assert.match(error!, sentence, name)
    assert.equal(app.db.get('SELECT 1 FROM uploads WHERE id=?', id), undefined, `${name} takes no room any more`)
  }
  assert.equal((await bring(putri, sample('jg-reel.mp4'), 'reel.mp4')).status, 200)
})

test('a film that was recorded in pieces has no length, which is not the same as too short', async () => {
  const putri = await Browser.as(world, 'putri')
  const film = Buffer.from(sample('jg-reel.mp4'))
  const { asset } = await bring(putri, film, 'utuh.mp4')
  assert.ok(asset.durationMs > 3_000)
  film.writeUInt32BE(0, film.indexOf('mvhd') + 4 + 16)
  const { status, asset: pieces } = await bring(putri, film, 'rekaman.mp4')
  assert.deepEqual([status, pieces.durationMs, pieces.codec], [200, null, asset.codec])
})

test('a file that is here already is not added again, and the answer says so', async () => {
  const putri = await Browser.as(world, 'putri')
  const all = async () => (await putri.json('GET', '/api/b/zero/assets?limit=100')).items as { id: string }[]
  const { asset } = await bring(putri, another(20), 'dapur.jpg')
  assert.equal(asset.already, undefined)
  const before = await all()

  const again = (await bring(putri, another(20), 'IMG_2044.jpg')).asset
  assert.deepEqual([again.id, again.title, again.already], [asset.id, 'dapur', true])
  assert.deepEqual((await all()).map((one) => one.id), before.map((one) => one.id))

  // Somebody put it away. Whoever sends it again wants to use it, and the history says who brought it back.
  await putri.json('PATCH', `/api/b/zero/assets/${asset.id}`, { archived: true })
  assert.equal((await all()).some((one) => one.id === asset.id), false)
  const back = (await bring(putri, another(20))).asset
  assert.deepEqual([back.id, back.already, back.archived], [asset.id, true, false])
  assert.equal((await all()).some((one) => one.id === asset.id), true)
  const lines = app.db.all('SELECT action FROM audit_log WHERE target_id=? ORDER BY id', asset.id).map((line) => line.action)
  assert.deepEqual(lines, ['asset.added', 'asset.archived', 'asset.changed'])
})

test('a link for a file is worth as much as the app at that moment', async () => {
  const [rani, sari] = [await Browser.as(world, 'rani'), await Browser.as(world, 'sari')]
  const connected = async () => {
    const agent = await agentFor(world, 'rani', { brands: ['zfit'] })
    return { agent, id: (await rani.json('GET', '/api/agents')).connections.find((c: { state: string }) => c.state === 'on').id as string }
  }
  const one = await connected()
  const link = await linkFor(one.agent, another(1))
  const running = await slowly(await linkFor(one.agent, another(2)), another(2))
  await rani.json('DELETE', `/api/agents/${one.id}`)
  assert.equal(await send(link, another(1)), 404, 'after the app was disconnected')
  assert.equal(await running(), 404, 'also for a file that was on its way')

  const two = await connected()
  const [first, second, third] = [await linkFor(two.agent, another(1)), await linkFor(two.agent, another(1)), await linkFor(two.agent, another(1))]
  await sari.json('PATCH', '/api/b/zfit/team/us_rani', { role: 'viewer' })
  assert.equal(await send(first, another(1)), 404, 'after the person may only look')
  await sari.json('PATCH', '/api/b/zfit/team/us_rani', { role: 'creator' })
  assert.equal(await send(first, another(3)), 200, 'and again when the person may add files')
  await rani.json('PATCH', `/api/agents/${two.id}`, { scopes: ['read'] })
  assert.equal(await send(second, another(1)), 404, 'after the app may only read')

  const { agent } = await connected()
  const last = await linkFor(agent, another(1))
  await sari.json('DELETE', '/api/b/zfit/team/us_rani')
  assert.equal(await send(last, another(1)), 404, 'after the person left the team')
  assert.equal(await send(third, another(1)), 404)
  assert.equal(inLibrary(another(1)), false)
  assert.equal(inLibrary(another(2)), false)
})

test('one link brings one file, also when two come at the same time', async () => {
  const agent = await agentFor(world, 'putri')
  const link = await linkFor(agent, photo)
  // The first transfer is still running when the second one comes. Otherwise it could change the file after somebody approved it.
  const finish = await slowly(link, photo)
  assert.equal(await send(link, Buffer.alloc(photo.length, 0x42)), 409)
  assert.equal(await finish(), 200)
  assert.ok(inLibrary(photo))
  assert.equal(await send(link, photo), 409)

  // A transfer that breaks off gives the link back.
  const other = await linkFor(agent, another(4))
  assert.equal(await send(other, another(4).subarray(0, 500)), 400)
  assert.equal(await send(other, another(4)), 200)
})

test('files that nobody sends are in nobody’s way', async () => {
  const [agent, dimas] = [await agentFor(world, 'putri'), await Browser.as(world, 'dimas')]
  const link = await linkFor(agent, another(5))
  // The app as the server knows it, because it may only write so often in a minute.
  const { id, name, userId, userName } = JSON.parse(app.db.get('SELECT actor FROM uploads ORDER BY rowid DESC LIMIT 1')!.actor)
  const itself = app.ctx({ type: 'agent', id, name, userId, userName, memberships: { zero: { role: 'creator', profit: false } }, scopes: ['assets.write'] }, 'zero')
  const ask = (times: number) => {
    for (let i = 0; i < times; i++) media.openUpload(itself, { name: 'a.jpg', bytes: 1000 }, true)
  }
  ask(60)
  assert.equal((await bring(dimas, another(6))).status, 200, 'the team goes on')
  assert.equal(await send(link, another(5)), 200, 'and so does the app')

  // Even with a hundred of them the next one works. The one that waited longest is gone.
  const old = await linkFor(agent, another(7))
  ask(100)
  assert.equal(await send(old, another(7)), 404)
  assert.equal(await send(await linkFor(agent, another(9)), another(9)), 200)

  // What has begun does take room, but only that of whoever sends it.
  const stuck = await linkFor(agent, another(10))
  app.db.run("UPDATE uploads SET begun_at=1 WHERE asset_id IS NULL AND name='a.jpg' AND json_extract(actor,'$.id')=?", id)
  assert.equal(await send(stuck, another(10)), 429)
  assert.equal((await bring(dimas, another(11))).status, 200)
})
