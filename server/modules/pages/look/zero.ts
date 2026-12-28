/** The look of the blocks on zerofoods.id. The rules for mk-… are the ones in landing.css of that website, without the product cards. Made by scripts/site-looks.mjs. */
export const zeroLook = String.raw`:root { --bg: #f6f8f7; --border: rgba(17,24,39,.1); --border-strong: rgba(17,24,39,.16); --text: #111827; --text-mid: #5f6b7a; --accent: #1dbfd3; --shadow: 0 24px 80px rgba(15,23,42,.08); --shadow-soft: 0 12px 32px rgba(15,23,42,.06); --radius-xl: 32px; --radius-lg: 24px; --radius-md: 18px; --transition: 220ms ease; }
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

.mk-page { --mk-deep: #117e8f; --mk-tint: rgba(29,191,211,.1); --mk-line: rgba(29,191,211,.72); --mk-button: var(--accent); --mk-button-hover: #17a9bc; }
.mk-page[data-mk-brand="zfit"] { --mk-deep: #0b5f57; --mk-tint: rgba(170,205,40,.16); --mk-line: #b5d92c; --mk-button: #0f7d6c; --mk-button-hover: #0b5f57; }

/* The page: one column of blocks. An article is narrower, so blocks look at the page and not at the screen. */
.mk-page { container: mk-page / inline-size; color: #26313e; overflow-wrap: break-word; }
.article-view-header + .article-body { margin-top: 3.5rem; }
main.mk-page { padding-bottom: clamp(5rem, 9vw, 8rem); background: #f6f8f7; overflow: clip; }
.mk-page > :is(*, figure):where(:not(.mk-button)) { width: min(1200px, 100% - 2rem); padding: 0; }
.mk-page > :is(*, figure) { margin: 0 auto; }
.article-body .mk-page > :where(:not(.mk-button)) { width: 100%; }
.mk-page > * + :is(*, figure) { margin-top: clamp(4.5rem, 9vw, 7.5rem); }
.article-body .mk-page > * + * { margin-top: 3.2rem; }
main.mk-page > :first-child:not(.mk-hero) { margin-top: clamp(8.5rem, 13vw, 11rem); }
.mk-page > .mk-text + .mk-text,
.mk-page > .mk-text + .mk-image,
.mk-page > .mk-image + .mk-text,
.mk-page > .mk-text + .mk-note,
.mk-page > .mk-note + .mk-text { margin-top: clamp(2.6rem, 5vw, 4rem); }
.mk-page > .mk-button { display: flex; width: fit-content; }
.mk-page > .mk-button:not(:first-child) { margin-top: clamp(2.2rem, 4vw, 3.2rem); }
.mk-page > .mk-button + .mk-button:not(:first-child) { margin-top: .8rem; }

.mk-page :is(h1, h2, h3) { margin: 0; color: var(--text); text-wrap: balance; }
.mk-page h1 { font-size: clamp(2.9rem, 6.6vw, 5.8rem); letter-spacing: -.035em; line-height: .94; }
.mk-page h2 { font-size: clamp(2.1rem, 4.2vw, 3.5rem); letter-spacing: -.035em; line-height: 1.02; }
.mk-page h3 { font-size: 1.28rem; letter-spacing: -.02em; line-height: 1.2; }
.article-body .mk-page h2 { font-size: clamp(1.9rem, 3.6vw, 2.7rem); }
.mk-page p { font-size: 1.05rem; line-height: 1.68; text-wrap: pretty; }
.mk-page :is(ul, ol) { display: grid; gap: .5rem; padding-left: 1.3rem; font-size: 1.05rem; line-height: 1.6; }
.mk-page li::marker { color: var(--mk-deep); font-weight: 800; }
.mk-page * > :is(p, ul, ol) { margin: 0; }
.mk-page * > :is(p, ul, ol) + :is(p, ul, ol) { margin-top: 1rem; }
.mk-page h1 + p { margin-top: 1.7rem; }
.mk-page h2 + :is(p, ul, ol, div) { margin-top: 1.3rem; }
.mk-page h3 + p { margin-top: .6rem; }
.mk-page img,
.mk-page video { display: block; max-width: 100%; height: auto; }
.mk-page > * figure { width: auto; margin: 0; }
.mk-page figcaption { margin-top: .85rem; color: var(--text-mid); font-size: .84rem; line-height: 1.5; }
.mk-page a:not([class]) { color: var(--mk-deep); font-weight: 700; text-underline-offset: 3px; }
.mk-page :is(a, button, summary):focus-visible { outline: 3px solid var(--mk-deep); outline-offset: 3px; }

/* Buttons: the first choice is filled. That is the buy button, or else the first one of the row. The others are outlined,
   and so is a marketplace button right below the products, which have buy buttons of their own. */
.mk-button { display: inline-flex; align-items: center; justify-content: center; gap: .5rem; min-height: 3.1rem; padding: .9rem 1.5rem; border: 1px solid var(--mk-button); border-radius: 999px; background: var(--mk-button); color: #fff; font-size: .8rem; font-weight: 800; letter-spacing: .06rem; line-height: 1.25; text-align: center; text-decoration: none; text-transform: uppercase; cursor: pointer; box-shadow: 0 10px 24px rgba(15,23,42,.08); transition: background var(--transition), border-color var(--transition), transform var(--transition); }
.mk-button:hover { background: var(--mk-button-hover); transform: translateY(-1px); }
.mk-button ~ a.mk-button:not([data-mk-buy]),
a.mk-button:not([data-mk-buy]):has(~ :is(button, [data-mk-buy])),
.mk-products + a.mk-button[data-mk-handoff],
.mk-products + p > a.mk-button[data-mk-handoff] { border-color: rgba(17,24,39,.16); background: #fff; color: var(--text); box-shadow: none; }
.mk-button ~ a.mk-button:not([data-mk-buy]):hover,
a.mk-button:not([data-mk-buy]):has(~ :is(button, [data-mk-buy])):hover,
.mk-products + a.mk-button[data-mk-handoff]:hover,
.mk-products + p > a.mk-button[data-mk-handoff]:hover { border-color: rgba(17,24,39,.34); background: #fff; }
.mk-button:disabled { cursor: default; opacity: .5; transform: none; }
/* Buttons in one paragraph are a row. As a block of their own they stand in the middle of the page. */
.mk-page p:has(> .mk-button) { display: flex; flex-wrap: wrap; gap: .7rem .5rem; }
.mk-page * + p:has(> .mk-button) { margin-top: 1.8rem; }
.mk-page > p:has(> .mk-button) { justify-content: center; margin: clamp(2.2rem, 4vw, 3.2rem) auto 0; }
.mk-page :not(p) > .mk-button { margin: 1.6rem .45rem 0 0; }
.mk-page :not(p) > .mk-button + .mk-button { margin-top: .8rem; }
.mk-page .catalog-availability { margin-top: .7rem; color: var(--text-mid); font-size: .82rem; }

/* Hero and split: text on one side, the picture on the other. The empty first and last rows
   take the spare height, so loose lines of text stay together next to a tall picture. */
.mk-page > .mk-hero { width: 100%; padding: clamp(8rem, 13vw, 10.5rem) max(1rem, (100% - 1200px) / 2) clamp(3rem, 6vw, 5rem); background: radial-gradient(circle at 82% 42%, var(--mk-tint), transparent 34rem), linear-gradient(180deg, #fff 0%, #f6f8f7 100%); }
.article-body .mk-page > .mk-hero { padding: 0; background: none; }
.mk-hero > :is(small, span):first-child,
.mk-hero > div > :is(small, span):first-child { display: block; margin-bottom: 1.1rem; color: var(--mk-deep); font-size: .77rem; font-weight: 800; letter-spacing: .13rem; text-transform: uppercase; }
.mk-hero :is(p, ul, ol) { max-width: 38rem; color: #31455c; font-size: clamp(1.08rem, 1.5vw, 1.25rem); line-height: 1.55; }
.mk-hero h1 { max-width: 13ch; }
.mk-hero:not(:has(img, video)) :is(h1, p) { max-width: 18ch; }
.mk-hero:not(:has(img, video)) :is(p, ul, ol) { max-width: 42rem; }
.mk-page :is(.mk-hero, .mk-split) :is(img, video) { width: 100%; border-radius: var(--radius-xl); }
.mk-page .mk-hero :is(img, video) { max-height: 40rem; object-fit: cover; box-shadow: var(--shadow); }
.mk-page .mk-split :is(img, video) { max-height: 38rem; object-fit: cover; }
.mk-page :is(.mk-hero, .mk-split) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)) { margin-top: 2.4rem; }
.mk-page :is(.mk-hero, .mk-split) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)):first-child { margin: 0 0 1.8rem; }
.mk-split ul { padding-left: 1.2rem; }
@container mk-page (min-width: 860px) {
    .mk-page :is(.mk-hero, .mk-split):has(img, video) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: 1fr repeat(12, auto) 1fr; column-gap: clamp(2.5rem, 6vw, 5.5rem); justify-items: start; }
    .mk-page .mk-hero:has(img, video) { grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr); }
    .mk-page :is(.mk-hero, .mk-split):has(img, video)::before { content: ''; }
    .mk-page :is(.mk-hero, .mk-split):has(img, video) > *,
    .mk-page :is(.mk-hero, .mk-split):has(img, video)::before { grid-column: 1; }
    .mk-page :is(.mk-hero, .mk-split) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)) { grid-column: 2; grid-row: 1 / -1; align-self: center; width: 100%; }
    .mk-page :is(.mk-hero, .mk-split) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)),
    .mk-page :is(.mk-hero, .mk-split) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)):first-child { margin: 0; }
    /* A split that starts with its picture shows it on the left. */
    .mk-page .mk-split:has(> :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)):first-child) > *,
    .mk-page .mk-split:has(> :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)):first-child)::before { grid-column: 2; }
    .mk-page .mk-split > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)):first-child { grid-column: 1; }
    /* Two loose buttons in a hero stand next to each other, so there the text gets two columns. */
    .mk-page .mk-hero:has(img, video):has(> .mk-button + .mk-button) { grid-template-columns: max-content minmax(0, 1fr) clamp(2rem, 5.5vw, 5rem) 42%; column-gap: .25rem; }
    .mk-page .mk-hero:has(img, video):has(> .mk-button + .mk-button) > :not(.mk-button) { grid-column: 1 / 3; }
    .mk-page .mk-hero:has(img, video):has(> .mk-button + .mk-button) > .mk-button + .mk-button { grid-column: 2; margin-top: 1.6rem; }
    .mk-page .mk-hero:has(> .mk-button + .mk-button) > :is(img, figure, picture, video, .mk-image, .mk-video, :has(> :is(img, figure, picture, video):only-child)) { grid-column: 4; }
}

/* Text */
.mk-page > .mk-text { width: min(760px, 100% - 2rem); }
.article-body .mk-page > .mk-text { width: 100%; }
.mk-text :is(p, ul, ol) { font-size: clamp(1.06rem, 1.3vw, 1.16rem); line-height: 1.76; }
.mk-text > :is(h2, h3):not(:first-child) { margin-top: 2.6rem; }

/* A picture is always shown whole: campaign artwork has words in it. */
.mk-image img { width: auto; max-height: min(86vh, 780px); margin: 0 auto; border-radius: var(--radius-xl); }
.mk-image figcaption { text-align: center; }

/* Points and steps: cards like the ones on the home page. Lists and groups of divs both work.
   Only the points themselves are cards. A list inside a point is a normal list. */
.mk-page :is(.mk-points, .mk-steps) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; padding: 0; list-style: none; counter-reset: mk-step; }
.mk-page :is(.mk-points, .mk-steps) > :is(ul, ol),
.mk-page :is(.mk-points, .mk-steps) > div:has(> :is(div, article) + :is(div, article)) { display: contents; }
.mk-page :is(.mk-points, .mk-steps) > :is(h2, p) { grid-column: 1 / -1; max-width: 46rem; margin: 0; }
.mk-page :is(.mk-points, .mk-steps) > h2 { margin-bottom: 1.2rem; }
.mk-page :is(.mk-points, .mk-steps) > h2:has(+ p) { margin-bottom: 0; }
.mk-page :is(.mk-points, .mk-steps) > p { margin-bottom: 1.4rem; color: var(--text-mid); }
.mk-page :is(.mk-points, .mk-steps) > :is(li, article, div:not(:has(> :is(div, article) + :is(div, article)))),
.mk-page :is(.mk-points, .mk-steps) > :is(ul, ol, div) > :is(li, article, div) { position: relative; min-width: 0; margin: 0; padding: 2.4rem 1.4rem 1.6rem; border: 1px solid var(--border); border-radius: 20px; background: rgba(255,255,255,.78); color: var(--text); font-size: 1rem; font-weight: 600; line-height: 1.5; list-style: none; box-shadow: 0 16px 34px rgba(15,23,42,.05); }
.mk-page .mk-points > :is(li, article, div:not(:has(> :is(div, article) + :is(div, article))))::before,
.mk-page .mk-points > :is(ul, ol, div) > :is(li, article, div)::before { position: absolute; top: 1.3rem; left: 1.4rem; width: 2.4rem; height: .22rem; border-radius: 999px; background: var(--mk-line); content: ''; }
.mk-page :is(.mk-points, .mk-steps) :is(li, article, div) :is(p, ul, ol) { color: var(--text-mid); font-size: .98rem; font-weight: 400; line-height: 1.62; }
.mk-page :is(.mk-points, .mk-steps) :is(li, article, div) :is(ul, ol) { gap: .3rem; }
.mk-page :is(.mk-points, .mk-steps) :is(li, article, div) ul { list-style: disc; }
.mk-page :is(.mk-points, .mk-steps) img { width: 100%; margin-bottom: 1rem; border-radius: 12px; }
.mk-page .mk-steps > :is(li, article, div:not(:has(> :is(div, article) + :is(div, article)))),
.mk-page .mk-steps > :is(ul, ol, div) > :is(li, article, div) { padding-top: 1.5rem; counter-increment: mk-step; }
.mk-page .mk-steps > :is(li, article, div:not(:has(> :is(div, article) + :is(div, article))))::before,
.mk-page .mk-steps > :is(ul, ol, div) > :is(li, article, div)::before { display: grid; width: 2.7rem; height: 2.7rem; margin-bottom: 1.5rem; place-items: center; border-radius: 50%; background: var(--mk-tint); color: var(--mk-deep); font-size: 1.05rem; font-weight: 800; content: counter(mk-step); }

/* Two or four of them stay together in one row, any other number stands in rows of three. */
@container mk-page (min-width: 560px) {
    .mk-page :is(.mk-points, .mk-steps) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container mk-page (min-width: 740px) {
    .mk-page :is(.mk-points, .mk-steps):not(:has(> :is(li, article, div):nth-of-type(2):last-of-type, > :is(li, article, div):nth-of-type(4):last-of-type, > :is(ul, ol, div) > :is(li, article, div):nth-of-type(2):last-of-type, > :is(ul, ol, div) > :is(li, article, div):nth-of-type(4):last-of-type)) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container mk-page (min-width: 1000px) {
    .mk-page :is(.mk-points, .mk-steps):has(> :is(li, article, div):nth-of-type(4):last-of-type, > :is(ul, ol, div) > :is(li, article, div):nth-of-type(4):last-of-type) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

/* Quote */
.mk-page .mk-quote { padding: clamp(2.2rem, 6cqi, 5rem); border: 0; border-radius: var(--radius-xl); background: #fff; box-shadow: var(--shadow-soft); font-size: 1rem; }
.mk-page .mk-quote::before { display: block; height: 2.6rem; color: var(--mk-line); font: 800 5.5rem/1 'Causten', 'Manrope', sans-serif; content: '\201C'; }
.mk-page .mk-quote blockquote { margin: 0; padding: 0; border: 0; background: none; font-size: inherit; }
.mk-page .mk-quote :is(p, blockquote):not(:has(p)) { max-width: 24em; color: var(--text); font-family: 'Causten', 'Manrope', sans-serif; font-size: clamp(1.45rem, 3.6cqi, 2.6rem); font-weight: 600; letter-spacing: -.025em; line-height: 1.2; }
.mk-page .mk-quote :is(cite, figcaption, footer) { display: block; margin-top: 1.6rem; color: var(--text-mid); font-size: .92rem; font-style: normal; font-weight: 700; letter-spacing: 0; line-height: 1.5; }
.mk-page .mk-quote footer cite { margin: 0; }

/* Questions: native details, so they work without any script. */
.mk-faq > :is(h2, p) { margin-bottom: 1.6rem; }
.mk-faq details { border-top: 1px solid var(--border-strong); }
.mk-faq details:last-of-type { border-bottom: 1px solid var(--border-strong); }
.mk-faq summary { display: flex; align-items: center; justify-content: space-between; gap: 1.4rem; padding: 1.35rem 0; color: var(--text); font-size: 1.1rem; font-weight: 700; line-height: 1.4; list-style: none; cursor: pointer; }
.mk-faq summary::-webkit-details-marker { display: none; }
.mk-faq summary::after { flex: 0 0 auto; width: .6rem; height: .6rem; margin-right: .3rem; transform: rotate(45deg); border: solid var(--mk-deep); border-width: 0 2px 2px 0; content: ''; transition: transform var(--transition); }
.mk-faq details[open] summary::after { transform: rotate(-135deg); }
.mk-faq summary:is(h3, :has(h3)) h3 { font-size: 1.1rem; }
.mk-faq details > :not(summary) { max-width: 44rem; color: var(--text-mid); }
.mk-faq details > :last-child:not(summary) { padding-bottom: 1.5rem; }
.mk-faq > h3 { padding-top: 1.4rem; border-top: 1px solid var(--border-strong); font-size: 1.1rem; }
.mk-faq > h3 + p { margin: .6rem 0 1.5rem; }
@container mk-page (min-width: 860px) {
    .mk-faq:has(> h2) { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); column-gap: clamp(2.5rem, 6vw, 5.5rem); }
    .mk-faq:has(> h2) > * { grid-column: 2; }
    .mk-faq:has(> h2) > h2 { grid-column: 1; grid-row: 1 / span 40; }
}

/* Note */
.mk-page > .mk-note { width: min(760px, 100% - 2rem); padding: 1.35rem 1.6rem; border-left: 4px solid var(--mk-line); border-radius: 0 18px 18px 0; background: var(--mk-tint); color: #294554; }
.article-body .mk-page > .mk-note { width: 100%; }
.mk-note :is(p, ul, ol) { font-size: 1rem; line-height: 1.6; }

/* Video */
.mk-video > :is(h2, p) { margin-bottom: 1.4rem; }
.mk-page .mk-video :is(iframe, video) { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; border: 0; border-radius: var(--radius-lg); background: #111827; box-shadow: var(--shadow); }
.mk-page .mk-video video { max-height: 80vh; aspect-ratio: auto; object-fit: contain; }
.mk-video a { display: grid; width: 100%; min-height: 12rem; aspect-ratio: 16 / 9; padding: 2rem; place-content: center; justify-items: center; gap: 1.2rem; border-radius: var(--radius-lg); background: #17252c; color: #fff; font-size: 1.1rem; font-weight: 700; text-align: center; text-decoration: none; }
.mk-page .mk-video a:not([class]) { color: #fff; }
.mk-video a[style] { background-position: center; background-size: cover; background-blend-mode: multiply; }
.mk-video a::before { display: grid; width: 4.6rem; height: 4.6rem; padding-left: .3rem; place-items: center; border-radius: 50%; background: #fff; color: #17252c; font-size: 1.5rem; content: '\25B6\FE0E'; transition: transform var(--transition); }
.mk-video a:hover::before { transform: scale(1.06); }
.mk-video a:has(img) { position: relative; padding: 0; overflow: hidden; }
.mk-video a:has(img)::before { position: absolute; inset: 0; margin: auto; }
.mk-page .mk-video a img { width: 100%; height: 100%; object-fit: cover; }

/* Gallery: every row is full, whatever the number of pictures. On a phone an odd one out comes first and
   is large. On a wide screen there are three in a row, and the first two or four share a row when it does not fit. */
.mk-page .mk-gallery { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: .8rem; padding: 0; list-style: none; }
.mk-gallery > :is(h2, p) { grid-column: 1 / -1; margin-bottom: 1rem; }
.mk-gallery > :is(ul, div):has(img ~ img, figure ~ figure, li ~ li) { display: contents; }
.mk-page .mk-gallery li { list-style: none; }
.mk-page .mk-gallery img { width: 100%; aspect-ratio: 1; border-radius: var(--radius-md); object-fit: cover; }
.mk-page .mk-gallery > figure:only-of-type img { max-height: 40rem; aspect-ratio: auto; }
.mk-gallery :is(figure, li, img) { grid-column: span 6; }
.mk-gallery :is(figure, li, img):only-of-type { grid-column: 1 / -1; }
@container mk-page (max-width: 619.9px) {
    .mk-gallery :is(figure, li, img):first-of-type:has(~ :last-of-type:nth-of-type(odd)) { grid-column: 1 / -1; }
}
@container mk-page (min-width: 620px) {
    .mk-page .mk-gallery { gap: 1rem; }
    .mk-gallery :is(figure, li, img):not(:only-of-type) { grid-column: span 4; }
    .mk-gallery :is(figure, li, img):is(:first-of-type:nth-last-of-type(3n+2), :nth-of-type(2):nth-last-of-type(3n+1)) { grid-column: span 6; }
    .mk-gallery :is(figure, li, img):is(:first-of-type:nth-last-of-type(3n+4), :nth-of-type(2):nth-last-of-type(3n+3), :nth-of-type(3):nth-last-of-type(3n+2), :nth-of-type(4):nth-last-of-type(3n+1)) { grid-column: span 3; }
}

/* Comparison: a table, or two columns of text. A wide table scrolls inside its own frame. */
.mk-page .mk-compare { overflow-x: auto; }
.mk-compare > h2 { margin-bottom: 1.8rem; }
.mk-compare table { width: 100%; overflow: hidden; border: 1px solid var(--border); border-spacing: 0; border-radius: 20px; background: #fff; font-size: 1rem; line-height: 1.5; }
.mk-compare :is(th, td) { padding: 1.05rem 1.3rem; border-top: 1px solid var(--border); color: var(--text-mid); text-align: left; vertical-align: top; }
.mk-compare tr:first-child > *:where(:not(tbody:not(:first-child) *)) { border-top: 0; }
.mk-compare thead th { border-top: 0; background: var(--mk-tint); color: var(--text); font-size: 1.05rem; }
.mk-compare tbody th { color: var(--text); font-weight: 700; }
.mk-compare tbody tr:first-child > * { border-top: 0; }
.mk-page .mk-compare:has(> div + div) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; }
.mk-compare:has(> div + div) > div { padding: 1.8rem; border: 1px solid var(--border); border-radius: 20px; background: #fff; }
.mk-compare > div > ul { padding-left: 1.2rem; }
@container mk-page (min-width: 620px) {
    .mk-page .mk-compare:has(> div + div) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .mk-compare:has(> div + div) > h2 { grid-column: 1 / -1; }
}
@container mk-page (max-width: 520px) {
    .mk-compare :is(th, td) { padding: .85rem .8rem; font-size: .92rem; }
}
`
