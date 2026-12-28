import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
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
