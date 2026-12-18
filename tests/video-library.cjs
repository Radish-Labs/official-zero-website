// Run against npm run preview after building. The YouTube frame is intercepted.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.ZERO_TEST_URL || 'http://127.0.0.1:4188';
(async () => {
 const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined,args:['--no-sandbox']});
 try {
  const noJs = await browser.newContext({javaScriptEnabled:false});
  const fallback = await noJs.newPage();
  await fallback.goto(base+'/zero-social/');
  assert.equal(await fallback.locator('a[data-zero-video]').count(),6);
  assert.match(await fallback.locator('a[data-zero-video]').first().getAttribute('href'), /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/);
  assert.equal(await fallback.locator('iframe').count(),0);
  await noJs.close();
  for (const [width,height] of [[390,844],[1440,1000]]) {
   const context = await browser.newContext({viewport:{width,height}});
   await context.addInitScript(()=>{localStorage.setItem('zero_language_v1','id'); localStorage.setItem('zero_language_manual_v1','true');});
   let embeds=0;
   await context.route(url=>url.origin!==base, route=>{
    if(route.request().url().startsWith('https://www.youtube-nocookie.com/embed/')) {
     embeds++; return route.fulfill({body:'<p>Video player fixture</p>',contentType:'text/html'});
    }
    return route.abort();
   });
   const page=await context.newPage();
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto(base+'/zero-social/');
   await page.getByRole('heading',{name:'Resep minuman',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(embeds,0);
   assert.equal(await page.locator('img[src*="/video-thumbnails/"]').count(),6);
   const trigger=page.locator('[data-zero-video="bfbs8nuAeLM"]');
   await trigger.scrollIntoViewIfNeeded();
   await page.locator('[data-zero-video="nFG5mGrHT6c"]').scrollIntoViewIfNeeded();
   assert(await page.locator('img[src*="/video-thumbnails/"]').evaluateAll(imgs=>imgs.every(img=>img.complete&&img.naturalWidth>0)));
   await trigger.click();
   await page.locator('dialog[open] iframe').waitFor();
   assert.match(await page.locator('dialog iframe').getAttribute('src'), /youtube-nocookie\.com\/embed\/bfbs8nuAeLM\?/);
   await page.frameLocator('dialog iframe').getByText('Video player fixture').waitFor();
   assert.equal(embeds,1);
   await page.keyboard.press('Escape');
   await page.waitForFunction(()=>!document.querySelector('#zero-video-player iframe'));
   assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
   assert.deepEqual(errors,[]);
   await context.close();
  }
  console.log('Video library: six verified links, local thumbnails, no early iframe, Indonesian navigation, playback/focus on mobile and desktop.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
