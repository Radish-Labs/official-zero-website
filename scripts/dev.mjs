// Runs the dashboard from source and rebuilds the page when a file changes. No outside service is contacted.
import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildServer, buildWeb } from './build.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist')
let child = null

async function restart() {
  await buildServer(join(out, 'server.mjs'))
  child?.kill()
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: root, stdio: 'inherit', env: { APP_MODE: 'local', SETUP_CODE: 'local-setup-code', ...process.env } })
}

let queue = Promise.resolve()
let timer
const changed = (what) => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    queue = queue.then(what).catch((error) => console.error(error.message))
  }, 80)
}

await buildWeb(undefined, { minify: false })
await restart()
watch(join(root, 'client'), { recursive: true }, () => changed(() => buildWeb(undefined, { minify: false })))
for (const folder of ['server', 'shared']) watch(join(root, folder), { recursive: true }, () => changed(async () => (await buildWeb(undefined, { minify: false }), restart())))
process.on('SIGINT', () => (child?.kill(), process.exit(0)))
process.on('SIGTERM', () => (child?.kill(), process.exit(0)))
