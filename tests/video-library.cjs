// Run against npm run preview after building. The YouTube frame is intercepted.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const catalog = require('../data/zero-videos.json');
const base = process.env.ZERO_TEST_URL || 'http://127.0.0.1:4188';
(async () => {
 const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined,args:['--no-sandbox']});
 try {
  const noJs = await browser.newContext({javaScriptEnabled:false});
  await noJs.route(url=>url.origin!==base,r=>r.abort());
  const fallback = await noJs.newPage();
  await fallback.goto(base+'/zero-social/');
  assert.equal(await fallback.locator('.zero-video-directory a').count(),catalog.sourceCount);
  const fallbackLink=await fallback.locator('#zero-video-results .zero-video-trigger').first().getAttribute('href');
  assert.equal(fallbackLink,`/videos/${catalog.videos[0].id}/`);
  await fallback.goto(base+fallbackLink);
  assert.equal(await fallback.locator('main iframe').count(),1);
  assert.equal(await fallback.locator('h1').count(),1);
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
   const page=await context.newPage(), errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto(base+'/zero-social/');
   await page.getByRole('heading',{name:'Jelajahi video',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(embeds,0);
   const cards=page.locator('#zero-video-results article');
   assert.equal(await cards.count(),12);
   await page.locator('#zero-video-more').click();
   assert.equal(await cards.count(),24);
   const max=[...catalog.videos].sort((a,b)=>(b.views??-1)-(a.views??-1))[0];
   await page.locator('select[name=sort]').selectOption('popular');
   assert.equal(await cards.first().locator('a').first().getAttribute('href'),`/videos/${max.id}/`);
   await page.locator('select[name=topic]').selectOption('recipes');
   await page.locator('input[name=q]').fill('strawberry tea');
   assert.equal(await cards.count(),1);
   await page.locator('input[name=q]').fill('nonexistent terms');
   await page.getByText('Tidak ada video yang cocok.',{exact:true}).waitFor();
   assert.equal(await cards.count(),0);
   await page.locator('#zero-video-reset').click();
   assert.equal(await cards.count(),12);
   assert.equal(await page.locator('select[name=sort]').inputValue(),'newest');
   await page.locator('input[name=q]').fill('5 rambutan');
   const trigger=page.locator('#zero-video-results a.zero-video-trigger[href="/videos/bfbs8nuAeLM/"]');
   await trigger.click();
   assert.equal(new URL(page.url()).pathname,'/videos/bfbs8nuAeLM/');
   assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://zerofoods.id/videos/bfbs8nuAeLM/');
   await page.frameLocator('main iframe').getByText('Video player fixture').waitFor();
   assert.equal(embeds,1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(errors,[]);
   await context.close();
  }
  console.log('Video library: search, topic + popularity, pagination, empty/reset, accessible watch pages and no-JS fallbacks passed on mobile and desktop.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
