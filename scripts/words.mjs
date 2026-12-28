// Finds every text that people can see and says which ones have no Indonesian translation yet.
//   node scripts/words.mjs            a short report per file
//   node scripts/words.mjs --json     the missing texts as JSON
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const files = (dir) => readdirSync(join(root, dir)).flatMap((name) => (statSync(join(root, dir, name)).isDirectory() ? files(join(dir, name)) : /\.tsx?$/.test(name) ? [join(dir, name)] : []))

const STRING = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"` + '|`((?:[^`\\\\$]|\\\\.)*)`'
const text = (m, from = 1) => (m[from] ?? m[from + 1] ?? m[from + 2])?.replace(/\\(.)/g, '$1').replace(/^n$/, '\n')

/** Reads the arguments of a call, so that `t(a ? 'one' : 'two')` gives both. */
function calls(source, name) {
  const out = []
  const start = new RegExp(String.raw`(?<![\w.$])${name}\(`, 'g')
  for (let m = start.exec(source); m; m = start.exec(source)) {
    let depth = 1
    let i = start.lastIndex
    let quote = ''
    for (; i < source.length && depth; i++) {
      const c = source[i]
      if (quote) {
        if (c === '\\') i++
        else if (c === quote) quote = ''
      } else if (c === "'" || c === '"' || c === '`') quote = c
      else if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c)) depth--
    }
    out.push(source.slice(start.lastIndex, i - 1))
  }
  return out
}
/** Splits arguments on the commas of the outer level. */
function args(call) {
  const out = ['']
  let depth = 0
  let quote = ''
  for (let i = 0; i < call.length; i++) {
    const c = call[i]
    if (quote) {
      out[out.length - 1] += c
      if (c === '\\') out[out.length - 1] += call[++i] ?? ''
      else if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    if (c === ',' && !depth) out.push('')
    else out[out.length - 1] += c
  }
  return out
}
/** Texts of an expression: a literal, or both sides of a choice. Comparisons such as x === 'live' do not count. */
const literals = (expression) => [...expression.replace(/[=!]==?\s*(?:'[^']*'|"[^"]*")/g, '').matchAll(new RegExp(STRING, 'g'))].map((m) => text(m)).filter((x) => x && /[a-z]/i.test(x))

/** A table such as `const ABOUT = {…}`, and the place where somebody takes a text out of it: `t(ABOUT[role])`. */
const TABLE = /^(export )?const ([A-Z][A-Z0-9_]*)\b.*? = (\{[^]*?)\n(?=\S)/gm
const TAKEN = /(?<![\w.$])([A-Z][A-Z0-9_]*)\[(?:[^[\]]|\[[^\]]*\])*\](?!\s*[.[])/g

export async function words() {
  const found = new Map()
  const add = (value, file) => value && !found.has(value) && found.set(value, file)
  const sources = [...files('client'), ...files('server'), ...files('shared')]
    .filter((file) => !file.startsWith(join('client', 'i18n')))
    .map((file) => [file, readFileSync(join(root, file), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')])
  const tables = new Map()
  for (const [file, source] of sources)
    for (const [, shared, name, body] of source.matchAll(TABLE)) for (const key of [file + name, ...(shared ? [name] : [])]) tables.set(key, literals(body.replace(/'[^'\n]*'(?=:)/g, '')))
  for (const [file, source] of sources) {
    const texts = (expression) => [...literals(expression), ...[...expression.matchAll(TAKEN)].flatMap(([, name]) => tables.get(file + name) ?? tables.get(name) ?? [])]
    if (file.startsWith('client')) {
      // `say` and `rich` are the same as `t`, for a sentence with amounts and days or with bold words in it.
      for (const call of ['t', 'say', 'sayMoney', 'rich'].flatMap((name) => calls(source, name))) for (const x of texts(args(call)[0])) add(x, file)
      for (const call of calls(source, 'tn')) for (const x of args(call).slice(1, 3).flatMap(texts)) add(x, file)
    } else {
      for (const call of [...calls(source, 'fail'), ...calls(source, 'check'), ...calls(source, 'Problem')]) for (const x of args(call).slice(1, 2).flatMap(texts)) add(x, file)
      // What is wrong with a post, or with a file that somebody brings.
      for (const call of [...calls(source, 'issue'), ...calls(source, 'problem')]) for (const x of literals(args(call)[0])) add(x, file)
      for (const call of calls(source, 'missing')) for (const x of literals(args(call)[0])) add(`${x} is not here any more.`, file)
      // Things that the page translates when it shows them: labels, notes and sentences inside objects.
      for (const m of source.matchAll(/(?<![\w.$])(?:label|about|title|note|why|text|message|action|hint)\??:\s*/g)) {
        const rest = source.slice(m.index + m[0].length)
        if (!/^['"`(]|^[\w.!\s=<>&|]+\?/.test(rest)) continue
        const line = args(rest.slice(0, 1500))[0].split(/\n\s*[}\w]/)[0]
        for (const value of literals(line)) if (/[a-z]/.test(value) && !/^[a-z_.:-]+$/.test(value) && value.length < 600) add(value, file)
      }
    }
  }
  const { indonesian } = await import(pathToFileURL(join(root, 'client/i18n/index.ts')).href)
  const missing = [...found].filter(([key]) => !Object.hasOwn(indonesian, key))
  const unused = Object.keys(indonesian).filter((key) => !found.has(key))
  const broken = [...found.keys()].filter((key) => {
    const other = indonesian[key]
    if (!other) return false
    const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().filter((n, i, all) => all.indexOf(n) === i)
    const [a, b] = [names(key), names(other)]
    return b.some((n) => !a.includes(n) && n !== 'n') || a.some((n) => !b.includes(n) && n !== 'n')
  })
  return { found, missing, unused, broken }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { found, missing, unused, broken } = await words()
  if (process.argv.includes('--json')) console.log(JSON.stringify(missing.map(([key]) => key), null, 1))
  else {
    const by = new Map()
    for (const [key, file] of missing) by.set(relative('.', file), [...(by.get(relative('.', file)) ?? []), key])
    for (const [file, keys] of by) console.log(`\n${file}\n${keys.map((k) => '  ' + k).join('\n')}`)
    console.log(`\n${found.size} texts, ${missing.length} without Indonesian, ${broken.length} with other placeholders, ${unused.length} translations not found in the code`)
    for (const key of broken) console.log('  placeholders differ: ' + key)
  }
}
