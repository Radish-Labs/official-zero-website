// Makes one HTML file that holds the whole dashboard with the demo data. It opens in any browser, without a server and without the
// internet: npm run preview. See start.mjs for how it works.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../..')
const target = resolve(process.argv[2] ?? join(root, 'dist/preview.html'))
if (!existsSync(join(here, 'node_modules'))) execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: here, stdio: 'inherit' })

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const node = (name) => join(here, 'node', name)
const parts = { fs: 'fs', 'fs/promises': 'fs-promises', path: 'path', url: 'url', crypto: 'crypto', http: 'http', https: 'https', net: 'net', dns: 'dns', zlib: 'zlib', stream: 'stream', 'stream/promises': 'stream-promises', sqlite: 'sqlite', async_hooks: 'async-hooks' }

const result = await build({
  absWorkingDir: root,
  entryPoints: [join(here, 'start.mjs')],
  outfile: 'start.js',
  write: false,
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome109', 'safari16.4', 'firefox115'],
  jsx: 'automatic',
  legalComments: 'none',
  logLevel: 'warning',
  nodePaths: [join(here, 'node_modules')],
  loader: { '.woff2': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl', '.wasm': 'empty' },
  alias: Object.fromEntries(Object.entries(parts).map(([name, file]) => ['node:' + name, node(file + '.mjs')])),
  inject: [node('globals.mjs')],
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.APP_BUILD': JSON.stringify(version), __BUILD__: JSON.stringify(version), global: 'globalThis' },
  plugins: [
    {
      // The code asks for its own address to find files, and the client asks the browser where it is. Both get an answer that fits.
      name: 'own places',
      setup(pack) {
        pack.onLoad({ filter: /\.(ts|tsx)$/ }, ({ path }) => {
          if (path.includes('node_modules')) return
          const from = relative(root, path)
          let contents = readFileSync(path, 'utf8').replaceAll('import.meta.url', JSON.stringify('file:///app/' + from))
          const lent = ['location', 'history'].filter((name) => from.startsWith('client/') && new RegExp(`(?<![.\\w'"$])${name}(?=[.\\[])`).test(contents))
          const real = { location: 'place', history: 'past' }
          if (lent.length) contents = `import { ${lent.map((name) => `${real[name]} as ${name}`).join(', ')} } from ${JSON.stringify(join(here, 'place.mjs'))}\n` + contents
          return { contents, loader: path.endsWith('x') ? 'tsx' : 'ts' }
        })
      },
    },
  ],
})
const code = result.outputFiles.find((file) => file.path.endsWith('.js')).text
const style = result.outputFiles.find((file) => file.path.endsWith('.css')).text
const files = ['media', 'thumbs'].flatMap((folder) => readdirSync(join(root, 'dev', folder)).map((file) => `${folder}/${file}`))
const base64 = (bytes) => Buffer.from(bytes).toString('base64')
// The code is packed as well. A browser too old to unpack it would not run it either.
const unpack = `(async () => {
  const holder = document.getElementById('in-page-code')
  try {
    const bytes = Uint8Array.from(atob(holder.textContent), (letter) => letter.charCodeAt(0))
    const script = document.createElement('script')
    script.type = 'module'
    script.textContent = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    holder.replaceWith(script)
  } catch (error) {
    document.querySelector('#in-page p').textContent = 'This browser is too old for the preview. Please update it. ' + error.message
  }
})()`
const boot = readFileSync(join(root, 'client/public/boot.js'), 'utf8')

const html = `<!doctype html>
<html lang="en" data-admin-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="robots" content="noindex, nofollow">
<title>Zero Foods Marketing</title>
<script>${boot}</script>
<style>${style.replace(/<\/style/gi, '<\\/style')}
${readFileSync(join(here, 'look.css'), 'utf8')}</style>
</head>
<body>
<div id="app"></div>
<div id="in-page"><h1>Zero Foods Marketing</h1><p lang="en">Making the invented data. This takes a few seconds.</p><u><i></i></u></div>
<script type="text/plain" id="in-page-sqlite">${base64(gzipSync(readFileSync(join(here, 'node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm')), { level: 9 }))}</script>
${files.map((file) => `<script type="text/plain" data-file="${file}">${base64(readFileSync(join(root, 'dev', file)))}</script>`).join('\n')}
<script type="text/plain" id="in-page-code">${base64(gzipSync(code, { level: 9 }))}</script>
<script>${unpack}</script>
</body>
</html>
`
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, html)
console.log(`${relative(process.cwd(), target)}: ${(statSync(target).size / 1e6).toFixed(1)} MB`)
