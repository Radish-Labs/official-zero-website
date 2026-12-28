/** The look of the blocks on jenanggemi.com. The rules for mk-… are the ones in marketing.css of that website, without the product cards. Made by scripts/site-looks.mjs. */
export const jenangGemiLook = String.raw`:root { --green: #63bf47; --green-dark: #4da436; --green-light: rgba(99,191,71,.12); --text-dark: #1D1D1F; --text-main: #333336; --border: rgba(0,0,0,.08); --trans: all .3s ease; }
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
.mk-page img { display: block; max-width: 100%; height: auto; }
.mk-page p, .mk-page li, .mk-page td, .mk-page dd { line-height: 1.75; }
.mk-page h1, .mk-page h2, .mk-page h3 { color: var(--mk-heading); text-wrap: balance; }
.mk-page h2 { font-size: clamp(2rem, 3.6vw, 3rem); margin-bottom: 20px; }
.mk-page h3 { font-size: 1.4rem; line-height: 1.2; margin-bottom: 10px; }
.mk-page p { text-wrap: pretty; }
.mk-page p + p { margin-top: 1em; }
.mk-page ul, .mk-page ol { display: grid; gap: 10px; margin: 16px 0; padding-left: 1.3em; }
.mk-page ul li::marker { color: var(--green); }
.mk-page ol li::marker { color: var(--mk-strong); font-weight: 800; }
.mk-page :is(p, li, figcaption) a:not(.mk-button) {
  color: var(--mk-strong);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.mk-page figcaption {
  font-size: 0.94rem;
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
.mk-page :is(.mk-button, .btn, .opt-chip, .pack-row):focus-visible { outline: 3px solid rgba(47, 111, 54, 0.5); outline-offset: 3px; }
.mk-page .mk-button[data-mk-handoff] {
  background: #fff;
  color: var(--text-dark);
  box-shadow: inset 0 0 0 1.5px rgba(47, 111, 54, 0.2);
}
.mk-page .mk-button[data-mk-handoff]:hover { box-shadow: inset 0 0 0 1.5px var(--mk-strong); }
/* Buttons that belong together stand in one paragraph. */
.mk-page p:has(> .mk-button) { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 28px; }
.mk-page > p:has(> .mk-button) { justify-content: center; margin-top: 0; }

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
.mk-hero small {
  display: inline-block;
  margin-bottom: 18px;
  padding: 8px 16px;
  border-radius: 100px;
  background: var(--mk-strong);
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.mk-hero p { max-width: 34rem; font-size: 1.16rem; }
.mk-hero img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 34px; box-shadow: 0 28px 80px rgba(14, 35, 17, 0.14); }
.mk-hero:not(:has(img)) { justify-items: center; text-align: center; }
.mk-hero:not(:has(img)) p { max-width: 42rem; margin-inline: auto; justify-content: center; }
.mk-hero:not(:has(img)) h1 { max-width: 900px; margin-inline: auto; }

/* 4. Text and pictures */
.mk-text { width: 100%; max-width: var(--mk-reading); justify-self: center; font-size: 1.08rem; }
.mk-text h2:not(:first-child), .mk-text h3:not(:first-child) { margin-top: 1.5em; }
/* The words that Marketing puts above the products are a text block of their own. */
.mk-text:has(> h2:first-child):has(+ .mk-products):not(:has(> :nth-child(3))) { margin-bottom: calc(30px - var(--mk-gap)); text-align: center; }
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
.mk-split > div { padding-inline: 12px; }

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
.mk-page .mk-points :is(p, li) a { color: #fff; }
.mk-page .mk-points > ul {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
  gap: 18px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mk-points > ul > li {
  position: relative;
  padding: 24px 24px 24px 66px;
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.18);
}
.mk-points > ul > li::before {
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
.mk-page .mk-points li li::marker { color: inherit; }

/* 6. Steps: the numbered cards of the product pages */
.mk-steps > h2 { max-width: 760px; margin: 0 auto 36px; text-align: center; }
.mk-page .mk-steps > ol {
  counter-reset: mk-step;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 24px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mk-steps > ol > li {
  counter-increment: mk-step;
  padding: 26px 26px 30px;
  border-radius: 32px;
  background: #fff;
  box-shadow: 0 24px 80px rgba(16, 48, 21, 0.08);
}
.mk-steps > ol > li::before {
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
.mk-page .mk-quote blockquote p {
  font-family: 'Manrope', sans-serif;
  font-size: clamp(1.5rem, 2.8vw, 2.2rem);
  font-weight: 800;
  line-height: 1.28;
  letter-spacing: -0.03em;
  color: var(--mk-heading);
  text-wrap: balance;
}
.mk-quote figcaption { margin-top: 18px; }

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
.mk-faq details > :not(summary) { margin-inline: 26px; }
.mk-faq details > :last-child:not(summary) { padding-bottom: 24px; }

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
.mk-page .mk-note a { color: inherit; }
.mk-note > :first-child { margin-top: 0; }
.mk-note > :last-child { margin-bottom: 0; }

/* 10. Video and gallery */
.mk-video { width: 100%; max-width: 980px; justify-self: center; }
.mk-gallery h2, .mk-compare h2 { text-align: center; margin-bottom: 30px; }
.mk-video iframe {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
  border: 0;
  border-radius: 34px;
  background: #0f2613;
  box-shadow: 0 24px 70px rgba(14, 35, 17, 0.14);
}
.mk-video figcaption { margin-top: 14px; text-align: center; }
.mk-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 18px; }
.mk-gallery > h2 { grid-column: 1 / -1; }
.mk-gallery img { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 28px; }

/* 11. Comparison */
.mk-compare { width: 100%; max-width: 980px; justify-self: center; }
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
  .mk-hero:has(img) { grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr); column-gap: clamp(40px, 5vw, 72px); }
  .mk-split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@media (max-width: 980px) {
  .mk-hero img { margin-top: 28px; }
}
@media (max-width: 720px) {
  .mk-page { grid-template-columns: 20px minmax(0, 1fr) 20px; }
  .mk-page .mk-button { padding: 16px 28px; }
  .mk-hero { padding-top: 28px; row-gap: 8px; }
  .mk-hero img { margin-top: 20px; aspect-ratio: 4 / 3.6; border-radius: 28px; }
  .mk-hero .mk-button, .mk-page > p > .mk-button { width: 100%; }
  .mk-page > .mk-points { padding-inline: 20px; }
  .mk-page .mk-points > ul { gap: 12px; }
  .mk-points > ul > li { padding: 20px 20px 20px 60px; }
  .mk-points > ul > li::before { left: 18px; top: 20px; }
  .mk-split > div { padding: 4px 8px 12px; }
  .mk-gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .mk-gallery img { border-radius: 20px; }
  .mk-image img, .mk-video iframe { border-radius: 24px; }
  .mk-compare { overflow-x: auto; }
  .mk-compare table { box-shadow: none; }
  .mk-compare th, .mk-compare td { padding: 14px 12px; font-size: 0.95rem; }
}
/* 13. Landing pages: the brochure look of the platform pages */
.mk-landing .mk-page { --mk-heading: #2f6f36; --mk-text: #35523a; padding-bottom: clamp(64px, 8vw, 112px); }
/* 14. Articles: the look of the main website */
.mk-article { padding: 132px 0 clamp(72px, 9vw, 120px); }
.mk-article .mk-page { --mk-gap: clamp(36px, 4.4vw, 56px); display: grid; grid-template-columns: minmax(0, 1fr); }
.mk-article .mk-page > * { grid-column: 1; }
.mk-article .mk-page h2 { font-size: clamp(1.6rem, 2.6vw, 2.1rem); margin-bottom: 14px; }
.mk-article .mk-page > :not(.mk-text, .mk-split, .mk-hero, .mk-note) > h2 { margin-bottom: 26px; }
.mk-article .mk-page > .mk-points { padding: clamp(28px, 4vw, 44px); border-radius: 34px; }
.mk-article .mk-page > .mk-image { width: 100%; max-width: 900px; justify-self: center; }
.mk-article .mk-page > .mk-image img { max-height: 620px; object-fit: cover; }
.mk-article .mk-page .mk-steps > ol { gap: 16px; }
.mk-article .mk-steps > ol > li { border-radius: 26px; box-shadow: 0 16px 48px rgba(16, 48, 21, 0.07); }
.mk-article-container { max-width: 1048px; }
.mk-disclaimer { max-width: 760px; margin: 56px auto 0; padding-top: 22px; border-top: 1px solid var(--border); color: #6d6d73; font-size: 0.95rem; text-align: center; text-wrap: balance; }
@media (max-width: 720px) {
  .mk-article { padding-top: 112px; }
  .mk-article #head img { margin-bottom: 36px; border-radius: 24px; }
}
`
