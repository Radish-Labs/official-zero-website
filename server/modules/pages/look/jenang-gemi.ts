/** The look of the blocks on jenanggemi.com. The rules for mk-… are the ones in marketing.css of that website, without the product cards. */
export const jenangGemiLook = String.raw`:root { --green: #63bf47; --green-dark: #4da436; --green-light: rgba(99,191,71,.12); --text-dark: #1D1D1F; --text-main: #333336; --border: rgba(0,0,0,.08); --trans: all .3s ease; }
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-font-smoothing: antialiased; }
html { font-size: 16px; }
body { font-family: 'Inter', 'Manrope', sans-serif; color: var(--text-main); background: radial-gradient(circle at top left, rgba(99,191,71,.08), transparent 26%), linear-gradient(180deg, #fcfdf9 0%, #f6f8f2 100%); line-height: 1.6; }
a { color: inherit; text-decoration: none; }
h1, h2, h3 { color: var(--text-dark); line-height: 1.1; letter-spacing: -.04em; font-weight: 800; font-family: 'Manrope', sans-serif; }
.container { width: 100%; max-width: 1200px; margin: 0 auto; padding: 0 24px; }
.eyebrow { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .15em; color: var(--green); margin-bottom: 24px; display: block; }

/* The small line above the title of a landing page: the filled badge of the other landing pages */
.mk-hero small { display: inline-block; margin-bottom: 18px; padding: 8px 16px; border-radius: 100px; background: #2f6f36; color: #fff; font-size: 12px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; }

/* The head of an article */
.mk-article header { max-width: 860px; margin: 8px auto 40px; text-align: center; }
.mk-article header small { display: block; margin-bottom: 18px; color: #2f6f36; font-size: 13px; font-weight: 800; letter-spacing: .15em; text-transform: uppercase; }
.mk-article header h1 { font-size: clamp(2.3rem, 5vw, 3.9rem); text-wrap: balance; }
.mk-article header p { max-width: 42rem; margin: 20px auto 0; font-size: 1.16rem; line-height: 1.7; color: #55555b; text-wrap: pretty; }
.mk-article header p + p { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 18px; color: #6d6d73; font-size: .95rem; font-weight: 600; }
.mk-article header img { display: block; width: 100%; max-height: 560px; margin-top: 52px; border-radius: 34px; object-fit: cover; box-shadow: 0 24px 80px rgba(16,48,21,.1); }

/* What stands around a page on jenanggemi.com */
.site-nav { display: flex; align-items: center; justify-content: space-between; max-width: 1200px; margin: 0 auto; padding: 18px 24px; font-family: 'Manrope', sans-serif; color: #2f6f36; }
.site-nav b { font-size: 1.25rem; font-weight: 800; letter-spacing: -.04em; }
.site-nav span { padding: 12px 24px; border-radius: 100px; background: var(--green); color: #fff; font-size: 14px; font-weight: 700; }
.site-foot { padding: 34px 24px; background: linear-gradient(180deg, #16381a, #0f2613); color: rgba(255,255,255,.72); font-size: .92rem; text-align: center; }
.mk-landing .mk-page { --mk-heading: #2f6f36; --mk-text: #35523a; padding-bottom: clamp(64px, 8vw, 112px); }

/* 1. Page grid: blocks sit in the middle, bands may use the full width */
.mk-page {
  --mk-heading: var(--text-dark);
  --mk-text: var(--text-main);
  --mk-line: rgba(47, 111, 54, 0.12);
  --mk-strong: #2f6f36;
  --mk-deep: #184f2b;
  --mk-gap: clamp(56px, 7vw, 96px);
  --mk-reading: 760px;
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(24px, 1fr) minmax(0, 1152px) minmax(24px, 1fr);
  row-gap: var(--mk-gap);
  color: var(--mk-text);
}
.mk-page > * { grid-column: 2; min-width: 0; }
.mk-page img, .mk-page video { display: block; max-width: 100%; height: auto; }
.mk-page p, .mk-page li, .mk-page td, .mk-page dd { line-height: 1.75; }
.mk-page h1, .mk-page h2, .mk-page h3 { color: var(--mk-heading); text-wrap: balance; }
.mk-page h2 { font-size: clamp(2rem, 3.6vw, 3rem); margin-bottom: 20px; }
.mk-page h3 { font-size: 1.4rem; line-height: 1.2; margin-bottom: 10px; }
.mk-page p + p { margin-top: 1em; }
.mk-page p a:not(.mk-button), .mk-page li a:not(.mk-button), .mk-page td a:not(.mk-button) {
  color: var(--mk-strong);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.mk-page figcaption, .mk-page cite {
  font-size: 0.94rem;
  font-style: normal;
  line-height: 1.5;
  color: var(--mk-text);
  opacity: 0.78;
}

/* 2. Buttons */
.mk-page .mk-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 18px 40px;
  border-radius: 100px;
  background: var(--green);
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.6;
  text-align: center;
  text-decoration: none;
  box-shadow: 0 10px 30px rgba(99, 191, 71, 0.22);
  transition: var(--trans);
}
.mk-page .mk-button:hover { transform: translateY(-4px); box-shadow: 0 20px 40px rgba(99, 191, 71, 0.32); }
.mk-page .mk-button[data-mk-handoff] {
  background: #fff;
  color: var(--text-dark);
  box-shadow: inset 0 0 0 1.5px rgba(47, 111, 54, 0.2);
}
.mk-page .mk-button[data-mk-handoff]:hover { box-shadow: inset 0 0 0 1.5px var(--mk-strong); }
.mk-page > .mk-button { justify-self: center; }
.mk-page p:has(> .mk-button) { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 28px; }

/* 3. Hero */
.mk-hero {
  display: grid;
  align-items: center;
  justify-items: start;
  text-align: left;
  padding-top: clamp(40px, 6vw, 72px);
}
.mk-page .mk-hero h1, .mk-page .mk-hero h2 {
  font-size: clamp(2.7rem, 5.4vw, 4.7rem);
  line-height: 1.04;
  margin-bottom: 22px;
}
.mk-hero p { max-width: 34rem; font-size: 1.16rem; }
.mk-hero > .mk-button { margin-top: 28px; }
.mk-hero img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 34px; box-shadow: 0 28px 80px rgba(14, 35, 17, 0.14); }
.mk-hero:not(:has(img)) { justify-items: center; text-align: center; }
.mk-hero:not(:has(img)) p { max-width: 42rem; margin-inline: auto; justify-content: center; }
.mk-hero:not(:has(img)) h1 { max-width: 900px; }

/* 4. Text and pictures */
.mk-text { width: 100%; max-width: var(--mk-reading); justify-self: center; font-size: 1.08rem; }
.mk-text h2:not(:first-child), .mk-text h3:not(:first-child) { margin-top: 1.5em; }
.mk-text ul:not([class]), .mk-text ol:not([class]) { display: grid; gap: 10px; margin: 18px 0; padding-left: 1.3em; }
.mk-text ul:not([class]) li::marker { color: var(--green); }
.mk-text ol:not([class]) li::marker { color: var(--mk-strong); font-weight: 800; }
.mk-image img { width: 100%; max-height: 660px; object-fit: cover; border-radius: 34px; box-shadow: 0 24px 70px rgba(14, 35, 17, 0.1); }
.mk-image figcaption { margin-top: 14px; text-align: center; }

.mk-split {
  display: grid;
  gap: 24px clamp(28px, 4vw, 56px);
  align-items: center;
  padding: 16px;
  border-radius: 38px;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid var(--mk-line);
  box-shadow: 0 24px 70px rgba(32, 57, 35, 0.08);
}
.mk-split img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 26px; }
.mk-split > :not(img, figure, picture, video) { padding-inline: 12px; }
.mk-split figure figcaption { margin-top: 10px; }

/* 5. Points: the deep green band of the landing pages */
.mk-points {
  position: relative;
  color: #fff;
}
.mk-page > .mk-points {
  grid-column: 1 / -1;
  padding: clamp(56px, 7vw, 92px) max(24px, calc((100% - 1152px) / 2));
  background:
    radial-gradient(rgba(255, 255, 255, 0.07) 1.2px, transparent 1.2px) 0 0 / 18px 18px,
    radial-gradient(circle at 20% 14%, rgba(150, 220, 98, 0.16), transparent 22%),
    linear-gradient(180deg, #184f2b 0%, #2f6f36 100%);
}
.mk-page .mk-points h2, .mk-page .mk-points h3, .mk-page .mk-points p { color: #fff; }
.mk-page .mk-points h2 { max-width: 760px; margin: 0 auto 36px; text-align: center; }
.mk-page .mk-points h3 { margin-bottom: 6px; }
.mk-page .mk-points p a { color: #fff; }
.mk-points ul, .mk-points ol, ul.mk-points, ol.mk-points {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
  gap: 18px;
  list-style: none;
}
.mk-points li {
  position: relative;
  padding: 24px 24px 24px 66px;
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.18);
  font-weight: 600;
}
.mk-points li p { font-weight: 400; opacity: 0.9; }
.mk-points li::before {
  content: "✓";
  position: absolute;
  left: 22px;
  top: 24px;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: #fff;
  color: #2f6f36;
  font-size: 14px;
  font-weight: 800;
}
.mk-points li:has(> img)::before { content: none; }
.mk-points li:has(> img) { padding: 0 0 22px; overflow: hidden; }
.mk-points li > img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; margin-bottom: 18px; }
.mk-points li:has(> img) > :not(img) { padding-inline: 22px; }

/* 6. Steps: the numbered cards of the product pages */
.mk-steps > h2 { max-width: 760px; margin: 0 auto 36px; text-align: center; }
.mk-steps ol, ol.mk-steps {
  counter-reset: mk-step;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 24px;
  list-style: none;
}
.mk-steps li {
  counter-increment: mk-step;
  padding: 26px 26px 30px;
  border-radius: 32px;
  overflow: hidden;
  background: #fff;
  box-shadow: 0 24px 80px rgba(16, 48, 21, 0.08);
}
.mk-steps li::before {
  content: counter(mk-step);
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  margin-bottom: 16px;
  border-radius: 50%;
  background: var(--green);
  color: #fff;
  font-weight: 800;
}
.mk-steps li img { width: calc(100% + 52px); max-width: none; margin: 0 -26px 20px; aspect-ratio: 4 / 3; object-fit: cover; }
.mk-steps li:has(> img:first-child) { display: flex; flex-direction: column; align-items: flex-start; }
.mk-steps li:has(> img:first-child) > img { order: -1; margin-top: -26px; }

/* 7. Quote */
.mk-quote {
  width: 100%;
  max-width: 900px;
  justify-self: center;
  text-align: center;
}
.mk-quote::before {
  content: "“";
  display: block;
  height: 0.62em;
  font-family: 'Manrope', sans-serif;
  font-size: 6rem;
  font-weight: 800;
  line-height: 1;
  color: var(--green);
}
.mk-page .mk-quote p, .mk-page .mk-quote blockquote {
  font-family: 'Manrope', sans-serif;
  font-size: clamp(1.5rem, 2.8vw, 2.2rem);
  font-weight: 800;
  line-height: 1.28;
  letter-spacing: -0.03em;
  color: var(--mk-heading);
  text-wrap: balance;
}
.mk-quote figcaption, .mk-quote cite, .mk-quote footer { display: block; margin-top: 18px; }

/* 8. Questions */
.mk-faq { width: 100%; max-width: 860px; justify-self: center; }
.mk-faq > h2 { text-align: center; margin-bottom: 30px; }
.mk-faq details {
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid var(--mk-line);
  box-shadow: 0 16px 44px rgba(27, 56, 34, 0.06);
}
.mk-faq details + details { margin-top: 14px; }
.mk-faq summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 22px 26px;
  border-radius: 24px;
  cursor: pointer;
  list-style: none;
  color: var(--text-dark);
  font-size: 1.08rem;
  font-weight: 700;
  line-height: 1.4;
}
.mk-faq summary::-webkit-details-marker { display: none; }
.mk-faq summary h3 { font-size: inherit; margin: 0; line-height: inherit; letter-spacing: normal; color: inherit; }
.mk-faq summary:focus-visible { outline: 3px solid rgba(99, 191, 71, 0.34); outline-offset: 3px; }
.mk-faq summary::after {
  content: "+";
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--green-light);
  color: var(--mk-strong);
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
}
.mk-faq details[open] summary::after { content: "–"; }
.mk-faq details > :not(summary) { padding: 0 26px; }
.mk-faq details > :last-child:not(summary) { padding-bottom: 24px; }
.mk-faq dt { margin-top: 22px; font-size: 1.08rem; font-weight: 700; color: var(--text-dark); }

/* 9. Note */
.mk-note {
  width: 100%;
  max-width: 860px;
  justify-self: center;
  padding: 22px 26px;
  border-radius: 24px;
  background: #fff8e6;
  border: 1px solid rgba(243, 173, 40, 0.42);
  color: #5a4311;
}
.mk-page .mk-note h2, .mk-page .mk-note h3 { font-size: 1.2rem; margin-bottom: 6px; color: #5a4311; }

/* 10. Video and gallery */
.mk-video { width: 100%; max-width: 980px; justify-self: center; }
.mk-video h2, .mk-gallery h2, .mk-compare h2 { text-align: center; margin-bottom: 30px; }
.mk-video iframe, .mk-video video {
  display: block;
  width: 100%;
  border: 0;
  border-radius: 34px;
  background: #0f2613;
  box-shadow: 0 24px 70px rgba(14, 35, 17, 0.14);
}
.mk-video iframe { aspect-ratio: 16 / 9; height: auto; }
.mk-video video { max-height: 82vh; }
.mk-video figcaption { margin-top: 14px; text-align: center; }
.mk-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 18px; }
.mk-gallery > h2, .mk-gallery > p { grid-column: 1 / -1; }
.mk-gallery > ul { grid-column: 1 / -1; display: grid; grid-template-columns: inherit; gap: inherit; list-style: none; }
.mk-gallery img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 28px; }
.mk-gallery figcaption { margin-top: 10px; text-align: center; }

/* 11. Comparison */
.mk-compare { width: 100%; max-width: 980px; justify-self: center; overflow-x: auto; }
.mk-compare table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  overflow: hidden;
  border-radius: 28px;
  border: 1px solid var(--mk-line);
  background: #fff;
  box-shadow: 0 22px 60px rgba(27, 56, 34, 0.08);
}
.mk-compare th, .mk-compare td { padding: 18px 22px; text-align: left; vertical-align: top; }
.mk-compare thead th { background: var(--mk-strong); color: #fff; font-family: 'Manrope', sans-serif; font-weight: 800; }
.mk-compare tbody tr + tr > * { border-top: 1px solid var(--mk-line); }
.mk-compare tbody th { color: var(--text-dark); font-weight: 700; }


@media (min-width: 981px) {
  /* The picture stands beside the text, whether the text is one element or several. */
  .mk-hero:has(img) { grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr); grid-template-rows: 1fr repeat(10, auto) 1fr; column-gap: clamp(40px, 5vw, 72px); }
  .mk-hero:has(img)::before { content: ""; }
  .mk-hero:has(img) > *, .mk-hero:has(img)::before { grid-column: 1; }
  .mk-hero:has(img) > div { grid-row: 1 / span 12; }
  .mk-hero:has(img) > :is(img, figure, picture) { grid-column: 2; grid-row: 1 / span 12; }
  .mk-split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@media (max-width: 720px) {
  .mk-page { grid-template-columns: 20px minmax(0, 1fr) 20px; }
  .mk-page .mk-button { padding: 16px 28px; }
  .mk-hero { padding-top: 28px; row-gap: 8px; }
  .mk-hero img { margin-top: 20px; aspect-ratio: 4 / 3.6; border-radius: 28px; }
  .mk-hero p:has(> .mk-button) .mk-button, .mk-hero > .mk-button { width: 100%; }
  .mk-page > .mk-points { padding-inline: 20px; }
  .mk-points ul, .mk-points ol, ul.mk-points { gap: 12px; }
  .mk-points li { padding: 20px 20px 20px 60px; }
  .mk-points li::before { left: 18px; top: 20px; }
  .mk-split > :not(img, figure, picture, video) { padding: 4px 8px 12px; }
  .mk-gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .mk-gallery img { border-radius: 20px; }
  .mk-image img, .mk-video iframe, .mk-video video { border-radius: 24px; }
  .mk-compare th, .mk-compare td { padding: 14px 12px; font-size: 0.95rem; }
}


/* 14. Articles: the look of the main website */
.mk-article { padding: 132px 0 clamp(72px, 9vw, 120px); }
.mk-article .mk-page { --mk-gap: clamp(36px, 4.4vw, 56px); display: grid; grid-template-columns: minmax(0, 1fr); }
.mk-article .mk-page > * { grid-column: 1; }
.mk-article .mk-page h2 { font-size: clamp(1.6rem, 2.6vw, 2.1rem); margin-bottom: 14px; }
.mk-article .mk-page > .mk-points { padding: clamp(28px, 4vw, 44px); border-radius: 34px; }
.mk-article .mk-page > .mk-image { width: 100%; max-width: 900px; justify-self: center; }
.mk-article .mk-page > .mk-image img { max-height: 620px; object-fit: cover; }
.mk-article .mk-steps ol { gap: 16px; }
.mk-article .mk-steps li { border-radius: 26px; box-shadow: 0 16px 48px rgba(16, 48, 21, 0.07); }
.mk-article-container { max-width: 1048px; }
.mk-article-head { max-width: 860px; margin: 8px auto 40px; text-align: center; }
.mk-article-head .eyebrow, .mk-list-head .eyebrow { margin-bottom: 18px; color: #2f6f36; }
.mk-article-head h1, .mk-list-head h1, .mk-message h1 { font-size: clamp(2.3rem, 5vw, 3.9rem); text-wrap: balance; }
.mk-article-summary { max-width: 42rem; margin: 20px auto 0; font-size: 1.16rem; line-height: 1.7; color: #55555b; text-wrap: pretty; }
.mk-article-facts { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; margin-top: 20px; color: #6d6d73; font-size: 0.95rem; font-weight: 600; }
.mk-article-cover { display: block; width: 100%; max-height: 560px; margin-bottom: 52px; border-radius: 34px; object-fit: cover; box-shadow: 0 24px 80px rgba(16, 48, 21, 0.1); }
.mk-disclaimer { max-width: 760px; margin: 56px auto 0; padding-top: 22px; border-top: 1px solid var(--border); color: #6d6d73; font-size: 0.95rem; text-align: center; }
`
