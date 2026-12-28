/**
 * Brings the look of the page preview up to date with the two websites:
 *
 *   node scripts/site-looks.mjs <folder of zerofoods.id> <folder of jenanggemi.com> [--check]
 *
 * It copies the rules for mk-… out of landing.css and marketing.css into server/modules/pages/look/. Run it after somebody changes
 * these rules on a website. With --check it writes nothing and only says whether the copies are still current.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const check = process.argv.includes('--check')
const [zeroFolder, jgFolder] = process.argv.slice(2).filter((one) => !one.startsWith('--'))
if (!zeroFolder || !jgFolder) {
  console.error('Usage: node scripts/site-looks.mjs <folder of zerofoods.id> <folder of jenanggemi.com> [--check]')
  process.exit(2)
}
const OUT = join(import.meta.dirname, '../server/modules/pages/look')
const zero = readFileSync(join(zeroFolder, 'landing.css'), 'utf8')
const jg = readFileSync(join(jgFolder, 'marketing.css'), 'utf8')

/** The part of a style sheet from one place up to another. A place that is gone means: look at the website again. */
const between = (css, from, to) => {
  const a = css.indexOf(from), b = to ? css.indexOf(to, a + 1) : css.length
  if (a < 0 || b < 0) throw new Error(`Not found in the styles of the website: ${from} … ${to}`)
  return css.slice(a, b).trimEnd()
}
const zeroBase = String.raw`:root { --bg: #f6f8f7; --border: rgba(17,24,39,.1); --border-strong: rgba(17,24,39,.16); --text: #111827; --text-mid: #5f6b7a; --accent: #1dbfd3; --shadow: 0 24px 80px rgba(15,23,42,.08); --shadow-soft: 0 12px 32px rgba(15,23,42,.06); --radius-xl: 32px; --radius-lg: 24px; --radius-md: 18px; --transition: 220ms ease; }
* { margin: 0; padding: 0; box-sizing: border-box; font-family: 'Manrope', sans-serif; -webkit-font-smoothing: antialiased; }
html { font-size: 16px; }
body { background: var(--bg); color: var(--text); line-height: 1.6; }
h1, h2, h3 { font-family: 'Manrope', sans-serif; font-weight: 700; letter-spacing: -.025em; }

/* The page of an article */
.article-view { width: min(1120px, 100% - 2rem); margin: 0 auto; padding-top: clamp(8rem, 13vw, 11rem); padding-bottom: 5rem; }
.article-view header { max-width: 900px; }
.article-view header small { display: inline-flex; padding: .48rem .75rem; border: 1px solid rgba(17,24,39,.08); border-radius: 999px; background: #fff; color: #117e8f; font-size: .67rem; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; }
.article-view h1 { margin: 1.6rem 0; color: #111827; font-size: clamp(3rem, 8vw, 7rem); letter-spacing: -.055em; line-height: .9; text-wrap: balance; }
.article-view header p { max-width: 760px; color: #667180; font-size: clamp(1.08rem, 2vw, 1.45rem); line-height: 1.6; }
.article-view header p + p { display: flex; flex-wrap: wrap; gap: .7rem 1.5rem; margin-top: 1.8rem; font-size: .73rem; font-weight: 700; }
.article-view #head img { display: block; width: 100%; max-height: 680px; margin: 3.5rem 0 0; border-radius: 28px; object-fit: cover; box-shadow: var(--shadow); }
.article-body { max-width: 760px; margin: 3.5rem auto 0; color: #26313e; font-size: clamp(1.04rem, 1.4vw, 1.2rem); line-height: 1.82; }

/* What stands around a page on zerofoods.id */
.site-nav { position: absolute; top: 16px; right: 1rem; left: 1rem; z-index: 5; display: flex; align-items: center; gap: 1.6rem; width: fit-content; margin: 0 auto; padding: .85rem 1.6rem; border: 1px solid rgba(255,255,255,.7); border-radius: 999px; background: rgba(255,255,255,.78); box-shadow: 0 12px 34px rgba(15,23,42,.08); font-size: .78rem; font-weight: 700; color: #111827; white-space: nowrap; }
.site-nav b { font-size: 1.05rem; font-weight: 800; letter-spacing: -.02em; }
.site-foot { padding: 2.2rem 1rem; background: #111827; color: rgba(255,255,255,.62); font-size: .8rem; text-align: center; }
@media (max-width: 640px) { .site-nav span:nth-of-type(n+3) { display: none; } }
`
const vars = between(zero, '.landing-page,\n.mk-page { --mk-deep', '.landing-page .floating-nav').replaceAll('.landing-page,\n', '').replaceAll('.landing-zfit,\n', '')
const zeroLook = [zeroBase, vars + '\n', between(zero, '/* The page: one column', '/* Products: the shop'), '', between(zero, '/* Note */', '/* No page to show')].join('\n')

const jgBase = String.raw`:root { --green: #63bf47; --green-dark: #4da436; --green-light: rgba(99,191,71,.12); --text-dark: #1D1D1F; --text-main: #333336; --border: rgba(0,0,0,.08); --trans: all .3s ease; }
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-font-smoothing: antialiased; }
html { font-size: 16px; }
body { font-family: 'Inter', 'Manrope', sans-serif; color: var(--text-main); background: radial-gradient(circle at top left, rgba(99,191,71,.08), transparent 26%), linear-gradient(180deg, #fcfdf9 0%, #f6f8f2 100%); line-height: 1.6; }
a { color: inherit; text-decoration: none; }
h1, h2, h3 { color: var(--text-dark); line-height: 1.1; letter-spacing: -.04em; font-weight: 800; font-family: 'Manrope', sans-serif; }
.container { width: 100%; max-width: 1200px; margin: 0 auto; padding: 0 24px; }

/* The head of an article */
.mk-article header { max-width: 860px; margin: 8px auto 40px; text-align: center; }
.mk-article header small { display: block; margin-bottom: 18px; color: #2f6f36; font-size: 13px; font-weight: 800; letter-spacing: .15em; text-transform: uppercase; }
.mk-article header h1 { font-size: clamp(2.3rem, 5vw, 3.9rem); text-wrap: balance; }
.mk-article header p { max-width: 42rem; margin: 20px auto 0; font-size: 1.16rem; line-height: 1.7; color: #55555b; text-wrap: pretty; }
.mk-article header p + p { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 18px; color: #6d6d73; font-size: .95rem; font-weight: 600; }
.mk-article #head img { display: block; width: 100%; max-height: 560px; margin-bottom: 52px; border-radius: 34px; object-fit: cover; box-shadow: 0 24px 80px rgba(16,48,21,.1); }

/* What stands around a page on jenanggemi.com */
.site-nav { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; max-width: 1200px; margin: 0 auto; padding: 18px 24px; font-family: 'Manrope', sans-serif; color: #2f6f36; white-space: nowrap; }
.site-nav b { font-size: 1.25rem; font-weight: 800; letter-spacing: -.04em; }
.site-nav span { padding: 12px 24px; border-radius: 100px; background: var(--green); color: #fff; font-size: 14px; font-weight: 700; }
.site-foot { padding: 34px 24px; background: linear-gradient(180deg, #16381a, #0f2613); color: rgba(255,255,255,.72); font-size: .92rem; text-align: center; }
`
const cut = (css) => css.split('\n').filter((line) => !/^\s*\.mk-(?:page \.mk-)?products?\b|^\s*\.mk-product|^\s*\.mk-page \.mk-product/.test(line)).join('\n')
const media = between(jg, '@media (min-width: 981px) {\n  .mk-hero', '/* 13. Landing pages')
const jgLook = [
  jgBase,
  between(jg, '/* 1. Page grid', '/* 12. Products */'), '',
  cut(media),
  between(jg, '/* 13. Landing pages', '.mk-landing .landing-nav-inner'),
  between(jg, '/* 14. Articles', '.mk-article .breadcrumb-nav'),
  between(jg, '.mk-disclaimer {', '\n\n.mk-list-head'),
  '@media (max-width: 720px) {\n  .mk-article { padding-top: 112px; }\n  .mk-article #head img { margin-bottom: 36px; border-radius: 24px; }\n}',
].join('\n')
for (const [css, name] of [[zeroLook, 'zero'], [jgLook, 'jg']]) {
  if (css.includes('`') || css.includes('${')) throw new Error(name + ': has template characters')
  if ((css.match(/{/g) ?? []).length !== (css.match(/}/g) ?? []).length) throw new Error(name + ': braces do not match')
}
let old = 0
for (const [file, name, site, sheet, css] of [
  ['zero.ts', 'zeroLook', 'zerofoods.id', 'landing.css', zeroLook],
  ['jenang-gemi.ts', 'jenangGemiLook', 'jenanggemi.com', 'marketing.css', jgLook],
]) {
  const path = join(OUT, file)
  const text = `/** The look of the blocks on ${site}. The rules for mk-… are the ones in ${sheet} of that website, without the product cards. Made by scripts/site-looks.mjs. */\nexport const ${name} = String.raw\`${css.trim()}\n\`\n`
  const same = readFileSync(path, 'utf8') === text
  if (!same && !check) writeFileSync(path, text)
  if (!same) old++
  console.log(`${site}: ${same ? 'current' : check ? 'the website has changed' : 'updated'}`)
}
if (check && old) process.exitCode = 1
