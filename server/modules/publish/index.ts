import type { App } from '../../core/app.ts'
import { HOUR, MINUTE } from '../../../shared/time.ts'
import { attention } from './attention.ts'
import { readAgain } from './connections.ts'
import { Refusal, Silence } from './buffer.ts'
import { infoOf, restOf, stumble } from './line.ts'
import { run } from './outbox.ts'
import { publishRoutes } from './routes.ts'

export function install(app: App) {
  publishRoutes(app)
  app.attention.push(attention)
  app.jobs.on('publish', run)
  // Twice a day, so a dead key or a disconnected account is known before the next post needs it. Twice an hour while an account is in
  // trouble, so the warning goes away by itself soon after somebody solved it at Buffer.
  app.jobs.every(30 * MINUTE, 'publish-check', async () => {
    for (const row of app.db.all("SELECT * FROM connections WHERE provider='buffer' AND removed_at IS NULL")) {
      if (restOf(row).until > app.now()) continue
      const trouble = app.db.get("SELECT 1 FROM accounts WHERE connection_id=? AND archived_at IS NULL AND (json_extract(external,'$.disconnected') OR json_extract(external,'$.locked'))", row.id)
      if (!trouble && app.now() - (infoOf(row).wholeAt ?? row.created_at) < 12 * HOUR) continue
      try {
        await readAgain(app, row.id)
      } catch (error) {
        if (error instanceof Refusal || error instanceof Silence) stumble(app, row.id, error)
        else throw error
      }
    }
  })
}
