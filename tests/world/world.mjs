// Runs the real Executive, both real websites and Marketing together on this computer, with empty private databases and invented
// data. This is how the way from a campaign link to a paid order to campaign profit is tested with the real code on every side.
//
//   node tests/world/world.mjs            starts everything and prints the addresses
//
// It needs PHP 8 with pdo_mysql, MariaDB (server and client) and checkouts of the three other repositories on their feature branches:
// next to this folder, or named in EXECUTIVE_DIR, ZERO_SITE_DIR and JG_SITE_DIR. They are copied first, without any *.local.php or
// config.runtime.php, so no real password can be used. As root on Linux everything also runs without a network, apart from this
// computer itself.
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { buildWeb } from '../../scripts/build.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const NODE = ['--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON']
export const TOKENS = { read: 'world-read-token-0000000000000000', write: 'world-write-token-000000000000000' }

const find = (setting, name) => {
  const folder = [process.env[setting], join(root, '..', name)].find((f) => f && existsSync(join(f, '.git')))
  if (!folder) throw new Error(`Put a checkout of ${name} next to this folder, or set ${setting}`)
  return resolve(folder)
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
async function until(what, check, seconds = 40) {
  for (let i = 0; i < seconds * 5; i++) {
    try {
      const found = await check()
      if (found) return found
    } catch {}
    await wait(200)
  }
  throw new Error(`${what} did not start`)
}

/** The build tools of the two websites, installed once from their lock files. Needs the internet the first time. */
const SITES = { zero: ['ZERO_SITE_DIR', 'official-zero-website'], jg: ['JG_SITE_DIR', 'official-Jenang-Gemi-Website'] }
const packages = (name) => {
  const repo = find(...SITES[name])
  const lock = readFileSync(join(repo, 'package-lock.json'))
  return join(process.env.WORLD_PACKAGES || join(tmpdir(), 'zfm-world-packages'), `${name}-${createHash('sha256').update(lock).digest('hex').slice(0, 12)}`)
}
export async function prepare() {
  await Promise.all(Object.keys(SITES).map(async (name) => {
    const folder = packages(name)
    if (existsSync(join(folder, 'node_modules/vite/bin/vite.js'))) return
    mkdirSync(folder, { recursive: true })
    for (const file of ['package.json', 'package-lock.json']) cpSync(join(find(...SITES[name]), file), join(folder, file))
    await new Promise((done, failed) => spawn('npm', ['ci', '--ignore-scripts=false', '--no-audit', '--no-fund', '--silent'], { cwd: folder, stdio: 'inherit' }).once('exit', (code) => (code ? failed(new Error(`npm ci failed for ${name}`)) : done())))
  }))
}

/** A copy without version history, packages and anything that holds a real setting. */
function copyRepo(from, to) {
  const closed = /(^|\/)(\.git|node_modules|dist|config\.runtime\.php|[^/]*\.local\.php|\.env[^/]*)$/
  cpSync(from, to, { recursive: true, filter: (path) => !closed.test(path.slice(from.length)) })
  const left = execFileSync('find', [to, '-name', '*.local.php', '-o', '-name', 'config.runtime.php'], { encoding: 'utf8' }).trim()
  if (left) throw new Error(`Real settings were copied: ${left}`)
}

export async function startWorld({ home = process.env.WORLD_HOME || join(tmpdir(), 'zfm-world'), port = 4300, marketing = true, env = {} } = {}) {
  const at = { marketing: port, executive: port + 50, zero: port + 51, jg: port + 52, database: port + 53, payments: port + 54 }
  const url = Object.fromEntries(Object.entries(at).map(([name, p]) => [name, `http://localhost:${p}`]))
  rmSync(home, { recursive: true, force: true })
  for (const folder of ['tmp', 'sessions', 'log']) mkdirSync(join(home, folder), { recursive: true })
  const running = []
  const run = (name, command, args, options = {}) => {
    const log = openSync(join(home, 'log', `${name}.log`), 'a')
    const child = spawn(command, args, { stdio: ['ignore', log, log], ...options })
    running.push(child)
    return child
  }
  const stop = async () => {
    for (const child of running.reverse()) if (child.exitCode === null) child.kill('SIGTERM')
    await Promise.race([Promise.all(running.map((c) => c.exitCode !== null || c.signalCode ? 0 : new Promise((done) => c.once('exit', done)))), wait(4000)])
    for (const child of running) if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  }

  try {
    // 1. An empty database server of its own.
    const socket = join(home, 'm.sock')
    const sql = (text, database = 'world_exec') => execFileSync('mariadb', ['--no-defaults', '-uroot', '-S', socket, '-N', '-B', ...(database ? [database] : []), '-e', text], { encoding: 'utf8' }).trim()
    execFileSync('mariadb-install-db', ['--no-defaults', '--auth-root-authentication-method=normal', ...(process.getuid?.() === 0 ? ['--user=root'] : []), `--datadir=${join(home, 'db')}`, '--skip-test-db'], { stdio: 'ignore' })
    run('database', 'mariadbd', ['--no-defaults', ...(process.getuid?.() === 0 ? ['--user=root'] : []), `--datadir=${join(home, 'db')}`, `--socket=${socket}`, `--port=${at.database}`, '--bind-address=127.0.0.1', '--sql-mode=STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION', '--innodb-flush-log-at-trx-commit=0'])
    await until('The database', () => sql('SELECT 1', ''))
    for (const name of ['world_exec', 'world_sku', 'world_partner']) sql(`CREATE DATABASE ${name} CHARACTER SET utf8mb4`, '')
    sql("CREATE USER 'world'@'127.0.0.1' IDENTIFIED BY 'world'; GRANT ALL ON `world\\_%`.* TO 'world'@'127.0.0.1'", '')

    // 2. Settings of the PHP side. Every value is set, because an empty one would fall back to a real address.
    const closedPort = 'http://127.0.0.1:1'
    const php = {
      PATH: process.env.PATH, HOME: home, TMPDIR: join(home, 'tmp'), PHP_CLI_SERVER_WORKERS: '6', WORLD_ZERO: url.zero, WORLD_JG: url.jg,
      http_proxy: closedPort, https_proxy: closedPort, HTTP_PROXY: closedPort, HTTPS_PROXY: closedPort, no_proxy: 'localhost,127.0.0.1', NO_PROXY: 'localhost,127.0.0.1',
      JG_MARKETPLACE_API_BASE_URL: closedPort, JG_API_INGEST_BASE_URL: closedPort, JG_API_INGEST_SETUP_TOKEN: 'world', JG_PARTNER_PORTAL_URL: closedPort, JG_ANALYTICS_BASE_URL: url.jg,
      JG_PRIMARY_SITE_URL: url.jg, JG_STORE_OPS_BASE_URL: closedPort, JG_STORE_OPS_WEBSITE_TOKEN: 'world', JG_MARKETING_READ_TOKEN: TOKENS.read, JG_MARKETING_WRITE_TOKEN: TOKENS.write,
    }
    for (const [prefix, database] of [['JG_DB', 'world_exec'], ['JG_SKU_DB', 'world_sku'], ['JG_PARTNER_DB', 'world_partner']]) {
      Object.assign(php, { [`${prefix}_HOST`]: '127.0.0.1', [`${prefix}_PORT`]: String(at.database), [`${prefix}_NAME`]: database, [`${prefix}_USER`]: 'world', [`${prefix}_PASSWORD`]: 'world', [`${prefix}_CHARSET`]: 'utf8mb4' })
    }
    const ini = ['-d', 'variables_order=EGPCS', '-d', `session.save_path=${join(home, 'sessions')}`, '-d', `sys_temp_dir=${join(home, 'tmp')}`, '-d', 'display_errors=0', '-d', 'log_errors=1']
    const site = (name, folder, more = {}) => run(name, 'php', [...ini, '-d', `error_log=${join(home, 'log', `${name}-errors.log`)}`, '-S', `localhost:${at[name]}`, '-t', folder, join(here, 'router.php')], { cwd: folder, env: { ...php, WORLD_KIND: name, ...more } })

    // 3. Executive, with invented products. Its own stand-in plays DOKU and the couriers: no money, no parcel, no internet.
    const executive = join(home, 'executive')
    copyRepo(find('EXECUTIVE_DIR', 'jenang-gemi-executive-dashboard'), executive)
    const payments = join(executive, 'tests/fixtures/fake-payment-company.php')
    const online = existsSync(payments)
    if (online) {
      mkdirSync(join(home, 'payments'))
      run('payments', 'php', ['-S', `localhost:${at.payments}`, payments], { cwd: home, env: { PATH: php.PATH, PHP_CLI_SERVER_WORKERS: '8', FAKE_PAYMENT_HOME: join(home, 'payments'), FAKE_DOKU_CLIENT_ID: 'WORLD-SHOP', FAKE_DOKU_SECRET: 'world-doku-secret' } })
      Object.assign(php, {
        JG_ZERO_COMMERCE_ENABLED: 'true', JG_ZERO_COMMERCE_MODE: 'sandbox', JG_ZERO_COMMERCE_SIGNING_SECRET: 'world-signing-secret-000000000000000', JG_ZERO_PUBLIC_SITE_URL: url.zero, JG_ZERO_COMMERCE_API_URL: `${url.executive}/api/zero-commerce/`,
        // Test payments behave like real ones here, because this Executive has databases of its own.
        JG_ZERO_TEST_PAYMENTS_COUNT: 'true', JG_ZERO_PAYMENT_PROVIDER: 'doku', JG_ZERO_PAYMENT_HELD_BY: 'EZkart', JG_DOKU_CLIENT_ID: 'WORLD-SHOP', JG_DOKU_SECRET_KEY: 'world-doku-secret', JG_DOKU_TEST_URL: url.payments,
        JG_BITESHIP_API_TOKEN: 'biteship_test.world', JG_BITESHIP_TEST_URL: url.payments, JG_BITESHIP_WEBHOOK_SECRET: 'world', JG_BITESHIP_ORIGIN_AREA_ID: 'TESTAREA1', JG_BITESHIP_ORIGIN_CONTACT_NAME: 'Test', JG_BITESHIP_ORIGIN_CONTACT_PHONE: '081200000000', JG_BITESHIP_ORIGIN_ADDRESS: 'Test address 1',
      })
    }
    const seed = execFileSync('php', [...ini, join(here, 'executive-seed.php'), executive], { env: php, encoding: 'utf8' })
    if (!/products/.test(seed)) throw new Error(`The products were not created: ${seed.slice(0, 400)}`)
    site('executive', executive)

    // 4. The websites, built from their own source. Their pages know the real address of Executive, so the copies get the local one.
    const build = async (name) => {
      const to = join(home, `${name}-source`)
      copyRepo(find(...SITES[name]), to)
      symlinkSync(join(packages(name), 'node_modules'), join(to, 'node_modules'))
      await new Promise((done, failed) => {
        const pay = name === 'zero' && online ? { VITE_ZERO_COMMERCE_ENABLED: 'true', VITE_ZERO_COMMERCE_API_URL: `${url.executive}/api/zero-commerce/` } : {}
        const child = run(`${name}-build`, 'npm', ['run', 'build', '--silent'], { cwd: to, env: { ...process.env, ...pay } })
        child.once('exit', (code) => (code ? failed(new Error(`${name} could not be built, see ${join(home, 'log', `${name}-build.log`)}`)) : done()))
      })
      const dist = join(to, 'dist')
      for (const file of execFileSync('grep', ['-rlE', 'https://(admin\\.)?jenanggemi\\.com', dist, '--include=*.js', '--include=*.php'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)) {
        writeFileSync(file, readFileSync(file, 'utf8').replaceAll('https://admin.jenanggemi.com', url.executive).replaceAll('https://jenanggemi.com/analytics.php', `${url.jg}/analytics.php`))
      }
      return dist
    }
    const [zero, jg] = await Promise.all([build('zero'), build('jg')])
    const zeroSettings = { ZERO_INVENTORY_API_BASE_URL: url.executive, ZERO_ORDER_API_URL: `${url.executive}/api/zero-website-orders/`, ZERO_VOUCHER_API_URL: `${url.executive}/api/zero-store/?action=validate_voucher`, ZERO_ANALYTICS_ENDPOINT: `${url.jg}/analytics.php` }
    site('zero', zero, { MARKETING_URL: `http://localhost:${at.marketing}`, WORLD_PAGE_SETTINGS: `Object.assign(window,${JSON.stringify(zeroSettings)})` })
    site('jg', jg, { MARKETING_URL: `http://localhost:${at.marketing}` })
    await until('Executive', async () => (await fetch(`${url.executive}/fixture-session`, { redirect: 'manual' })).status === 302)
    await until('The ZERO website', async () => (await fetch(url.zero)).ok)
    await until('The Jenang Gemi website', async () => (await fetch(url.jg)).ok)

    // 5. Prices for the shops. The first request creates the tables of the catalogue.
    for (const path of ['/api/zero-store/?action=catalog', '/api/jenang-gemi-store/?action=catalog']) {
      const answer = await fetch(url.executive + path)
      if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
    }
    openShops(sql)
    // Executive makes the tables of a part when somebody opens that part. What Marketing reads never makes any.
    const { ask } = await adminOf(url.executive)
    for (const path of ['/api/accounting/?action=accounts', '/api/whatsapp-orders/', '/api/website-orders/', '/api/orders/?start=2026-12-01&end=2026-12-01']) await ask(path)

    const world = { home, url, sql, stop, online, tokens: TOKENS, admin: () => adminOf(url.executive) }
    if (marketing) {
      await buildWeb(join(home, 'web'))
      run('marketing', process.execPath, [...NODE, 'dev/demo.ts'], {
        cwd: root,
        env: { ...process.env, PORT: String(at.marketing), APP_ORIGIN: url.marketing, APP_HOME: join(home, 'marketing'), APP_WEB: join(home, 'web'), SITE_ZERO: url.zero, SITE_JENANG_GEMI: url.jg, SITE_ZFIT: url.zero,
          ENDPOINT_EXECUTIVE: url.executive, EXECUTIVE_URL: url.executive, EXECUTIVE_READ_TOKEN: TOKENS.read, EXECUTIVE_WRITE_TOKEN: TOKENS.write, ...env },
      })
      await until('Marketing', async () => (await fetch(`${url.marketing}/health`)).ok, 60)
    }
    return world
  } catch (error) {
    await stop()
    for (const name of existsSync(join(home, 'log')) ? readdirSync(join(home, 'log')) : []) {
      const text = readFileSync(join(home, 'log', name), 'utf8').trim()
      if (text && !name.startsWith('database')) console.error(`--- ${name}\n${text.split('\n').slice(-12).join('\n')}`)
    }
    throw error
  }
}

/** The same handles for a world that somebody else started. */
export function joinWorld({ home = process.env.WORLD_HOME || join(tmpdir(), 'zfm-world'), port }) {
  const url = Object.fromEntries(Object.entries({ marketing: 0, executive: 50, zero: 51, jg: 52, payments: 54 }).map(([name, more]) => [name, `http://localhost:${port + more}`]))
  const sql = (text, database = 'world_exec') => execFileSync('mariadb', ['--no-defaults', '-uroot', '-S', join(home, 'm.sock'), '-N', '-B', database, '-e', text], { encoding: 'utf8' }).trim()
  return { home, url, sql, online: existsSync(join(home, 'payments')), tokens: TOKENS, admin: () => adminOf(url.executive), stop: async () => {} }
}

/** Every size is for sale at an invented price. */
function openShops(sql) {
  sql("UPDATE zero_store_items SET is_active=1, price_source='website', site_price=CASE product_slug WHEN 'syrup' THEN 45000 WHEN 'drops' THEN 39000 WHEN 'maple-topping' THEN 189000 WHEN 'fiber-syrup' THEN 129000 ELSE 65000 END", 'world_sku')
  sql('UPDATE jenang_gemi_store_items SET is_active=1, site_price=CASE WHEN site_price > 0 THEN site_price ELSE 90000 END WHERE sku IS NOT NULL', 'world_sku')
}

/** A signed-in admin of the local Executive, for steps that are not the subject of a test. */
async function adminOf(base) {
  const login = await fetch(`${base}/fixture-session`, { redirect: 'manual' })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const ask = async (path, body, method = body ? 'POST' : 'GET') => {
    const answer = await fetch(base + path, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const text = await answer.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error(`${method} ${path} answered ${answer.status}: ${text.slice(0, 300)}`)
    }
    return { status: answer.status, ...data }
  }
  return { cookie, ask }
}

/** As root on Linux, start again where only this computer exists. */
export function withoutNetwork(script, args = process.argv.slice(2)) {
  if (process.env.WORLD_ALONE || process.platform !== 'linux' || process.getuid?.() !== 0) return false
  spawn('unshare', ['-n', '--', 'sh', '-c', 'ip link set lo up && exec "$@"', 'sh', process.execPath, ...NODE, script, ...args], { stdio: 'inherit', env: { ...process.env, WORLD_ALONE: '1', no_proxy: '*', NO_PROXY: '*' } })
    .on('exit', (code) => process.exit(code ?? 1))
  return true
}

const direct = process.argv[1] === fileURLToPath(import.meta.url)
if (direct && !process.env.WORLD_ALONE) await prepare()
if (direct && !withoutNetwork(process.argv[1])) {
  const world = await startWorld({ port: Number(process.env.PORT || 4300) })
  console.log(`\n  Marketing        ${world.url.marketing}\n  Executive        ${world.url.executive}/fixture-session?to=/profit-loss/\n  ZERO and ZFIT    ${world.url.zero}\n  Jenang Gemi      ${world.url.jg}\n\n  Everything is in ${world.home}. Ctrl+C stops it.\n`)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void world.stop().then(() => process.exit(0)))
}
