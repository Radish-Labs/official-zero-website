// Builds the server into dist/server.mjs and the page into dist/web. Runs after every install, so a git deploy needs no extra step.
import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { brotliCompress } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

export async function buildServer(outfile = join(root, 'dist/server.mjs')) {
  await build({
    absWorkingDir: root,
    entryPoints: ['server/main.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    legalComments: 'none',
    logLevel: 'warning',
    define: { 'process.env.APP_BUILD': JSON.stringify(version) },
  })
}

/** `packed` also writes a small copy of every script and style, for the real dashboard. The demo does without it and starts faster. */
export async function buildWeb(outdir = join(root, 'dist/web'), { minify = true, packed = false } = {}) {
  rmSync(outdir, { recursive: true, force: true })
  mkdirSync(outdir, { recursive: true })
  const result = await build({
    absWorkingDir: root,
    entryPoints: { app: 'client/main.tsx' },
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome109', 'safari16.4', 'firefox115'],
    jsx: 'automatic',
    minify,
    metafile: true,
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'warning',
    entryNames: '[name]-[hash]',
    chunkNames: 'part-[hash]',
    assetNames: 'asset-[hash]',
    loader: { '.woff2': 'file', '.svg': 'file', '.png': 'file' },
    define: { 'process.env.NODE_ENV': minify ? '"production"' : '"development"', __BUILD__: JSON.stringify(version) },
  })
  const outputs = Object.keys(result.metafile.outputs)
  const js = outputs.find((f) => /\/app-[A-Z0-9]+\.js$/.test(f))
  const css = outputs.find((f) => /\/app-[A-Z0-9]+\.css$/.test(f))
  const name = (file) => '/' + file.split('/').at(-1)
  const html = readFileSync(join(root, 'client/index.html'), 'utf8')
    .replace('<!-- styles -->', `<link rel="stylesheet" href="${name(css)}">`)
    .replace('<!-- script -->', `<script type="module" src="${name(js)}"></script>`)
  cpSync(join(root, 'client/public'), outdir, { recursive: true })
  writeFileSync(join(outdir, 'index.html'), html)
  if (packed) {
    const pack = promisify(brotliCompress)
    const files = readdirSync(outdir).filter((file) => /\.(js|css|svg|webmanifest)$/.test(file))
    await Promise.all(files.map(async (file) => writeFileSync(join(outdir, file + '.br'), await pack(readFileSync(join(outdir, file))))))
  }
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const started = Date.now()
  await Promise.all([buildServer(), buildWeb(undefined, { packed: true })])
  console.log(`Built version ${version} in ${Date.now() - started} ms`)
}
