// Builds the page and starts the offline demo. See dev/demo.ts.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { buildWeb } from './build.mjs'

const web = process.env.APP_WEB || join(process.cwd(), 'dist/web')
await buildWeb(web)
spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'dev/demo.ts', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, APP_WEB: web } }).on('exit', (code) => process.exit(code ?? 0))
