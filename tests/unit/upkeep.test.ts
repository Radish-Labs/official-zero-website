import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
import { openDb, putBack } from '../../server/core/db.ts'
import { migrations } from '../../server/schema/index.ts'
import { backup } from '../../server/modules/upkeep/index.ts'
import { addDays } from '../../shared/time.ts'

const home = mkdtempSync(join(tmpdir(), 'zfm-upkeep-'))
const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:1' }, Date.UTC(2026, 11, 28, 3))
test.after(() => rmSync(home, { recursive: true, force: true }))

test('the daily copy can be opened and holds the same people', () => {
  const file = backup(kit.app)
  assert.match(file, /backups\/marketing-2026-12-28\.sqlite$/)
  const copy = new DatabaseSync(file, { readOnly: true })
  assert.equal((copy.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n, kit.app.db.get('SELECT count(*) AS n FROM users')!.n)
  copy.close()
  assert.equal(backup(kit.app), file, 'a second copy on the same day replaces the first')
})

test('two weeks and six months are kept, and nothing else is touched', () => {
  const folder = join(home, 'backups')
  for (let i = 1; i <= 300; i++) writeFileSync(join(folder, `marketing-${addDays('2026-12-28', -i)}.sqlite`), 'x')
  writeFileSync(join(folder, 'notes.txt'), 'mine')
  backup(kit.app)
  const left = readdirSync(folder).sort()
  assert.ok(left.includes('notes.txt'))
  const days = left.filter((f) => f.startsWith('marketing-'))
  assert.equal(days.length, 14 + 6, days.join(' '))
  assert.ok(left.includes('marketing-2026-12-15.sqlite') && left.includes('marketing-2026-12-01.sqlite') && left.includes('marketing-2026-07-01.sqlite'))
  assert.ok(!left.includes('marketing-2026-06-01.sqlite'))
})

test('before a new version changes the database, it keeps the database as it was', () => {
  const file = join(home, 'update', 'marketing.sqlite')
  const folder = join(home, 'update', 'backups')
  mkdirSync(join(home, 'update'))
  const first = openDb(file)
  assert.ok(!existsSync(folder), 'a new database has nothing to keep')
  first.run("INSERT INTO pulses (brand_id, area, version) VALUES ('zero', 'posts', 41)")
  first.close()
  openDb(file).close()
  assert.ok(!existsSync(folder), 'the same version changes nothing')

  const newer = [...migrations, { name: '901-more', sql: 'CREATE TABLE more (x INTEGER) STRICT; UPDATE pulses SET version=0' }, { name: '902-again', sql: 'CREATE TABLE again (x INTEGER) STRICT' }]
  openDb(file, newer).close()
  assert.deepEqual(readdirSync(folder), ['before-901-more.sqlite'], 'one copy for one update')
  const copy = new DatabaseSync(join(folder, 'before-901-more.sqlite'), { readOnly: true })
  assert.equal((copy.prepare("SELECT version FROM pulses WHERE area='posts'").get() as { version: number }).version, 41)
  assert.equal(copy.prepare("SELECT 1 FROM sqlite_master WHERE name='more'").get(), undefined)
  copy.close()
  openDb(file, newer).close()
  assert.equal(readdirSync(folder).length, 1)
})

test('a copy that somebody calls restore.sqlite is put back when the app starts, and the database before it is kept', () => {
  const folder = join(home, 'restore')
  const file = join(folder, 'marketing.sqlite')
  const wish = join(folder, 'restore.sqlite')
  mkdirSync(folder)
  const versionIn = (path: string) => {
    const db = new DatabaseSync(path)
    const { version } = db.prepare("SELECT version FROM pulses WHERE area='posts'").get() as { version: number }
    db.close()
    return version
  }
  const write = (version: number) => {
    const db = openDb(file)
    db.run("INSERT INTO pulses (brand_id, area, version) VALUES ('zero', 'posts', ?) ON CONFLICT DO UPDATE SET version=excluded.version", version)
    db.close()
  }
  const said: string[] = []
  const start = (minute: number) => putBack(file, Date.UTC(2026, 11, 28, 3, minute), (level, message) => void said.push(`${level}: ${message.split(' from ')[0]}`))
  write(1)
  start(0)
  assert.equal(said.length, 0, 'nothing to put back')
  copyFileSync(file, wish)
  write(2)
  // A process that was cut off leaves a journal. It belongs to the old file, and must not be played into the new one.
  writeFileSync(file + '-journal', 'half a change')
  start(1)
  assert.equal(versionIn(file), 1)
  assert.equal(versionIn(join(folder, 'backups/replaced-2026-12-28-1001-0.sqlite')), 2)
  assert.deepEqual(readdirSync(folder).sort(), ['backups', 'marketing.sqlite'])
  assert.deepEqual(said, ['info: The database was put back'])

  // Broken off after the old file was moved: the next start finishes it, and nobody meets an empty dashboard.
  renameSync(file, wish + '.taken')
  start(2)
  assert.equal(versionIn(file), 1)

  for (const wrong of ['only half of it came through', '']) {
    writeFileSync(wish, wrong)
    start(3)
    assert.equal(versionIn(file), 1, 'a file that is no copy changes nothing')
    assert.ok(existsSync(join(folder, 'restore-refused.sqlite')) && !existsSync(wish))
  }
  assert.equal(said.filter((line) => line.startsWith('error')).length, 2)
})
