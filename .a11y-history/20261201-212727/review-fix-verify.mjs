import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const results=[];
async function test(name,fn){try{await fn();results.push(['PASS',name]);console.log('PASS',name)}catch(e){results.push(['FAIL',name,e.message]);console.log('FAIL',name,e.message)}}
async function pageFor(view){
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
 await ctx.addInitScript(v=>{localStorage.setItem('hrw-view',v);localStorage.setItem('hrw-time','fwd')},view);
 const page=await ctx.newPage(); page.errors=[]; page.on('pageerror',e=>page.errors.push(String(e)));
 await page.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});
 return {ctx,page};
}
async function search(page,q){
 await page.locator('.topbar .search').fill(q);
 await page.waitForSelector('.topbar .search-drop [role="option"]');
 await page.waitForTimeout(100);
}
await test('register-citation-search-pick-opens-citation-surface',async()=>{
 const {ctx,page}=await pageFor('register'); await page.waitForSelector('.event-item');
 await search(page,'the');
 const idx=await page.evaluate(()=>[...document.querySelectorAll('.topbar .sr-item')].findIndex(b=>/^\[\d+\]/.test((b.querySelector('.sr-score')||{}).textContent?.trim()||'')));
 assert.ok(idx>=0,'a citation result is present');
 const citeId=await page.locator('.topbar .sr-item').nth(idx).evaluate(b=>'c'+b.querySelector('.sr-score').textContent.trim().replace(/[^\d]/g,''));
 await page.locator('.topbar .sr-item').nth(idx).click();
 await page.waitForSelector('.lane.cover .card.flow.flash');
 await page.waitForTimeout(250);
 const m=await page.evaluate(()=>({view:document.documentElement.getAttribute('data-view'),cover:document.querySelectorAll('.lane.cover').length,flash:document.querySelector('.lane.cover .card.flash')?.getAttribute('data-evid'),drop:document.querySelectorAll('.search-drop').length}));
 assert.equal(m.view,'timeline'); assert.equal(m.cover,1); assert.equal(m.flash,citeId); assert.equal(m.drop,0); assert.equal(page.errors.length,0);
 await ctx.close();
});
await test('ordinary-register-search-pick-stays-in-register',async()=>{
 const {ctx,page}=await pageFor('register'); await page.waitForSelector('.event-item');
 await search(page,'Modi');
 const idx=await page.evaluate(()=>[...document.querySelectorAll('.topbar .sr-item')].findIndex(b=>!/^\[\d+\]/.test((b.querySelector('.sr-score')||{}).textContent?.trim()||'')));
 assert.ok(idx>=0,'an ordinary event result is present');
 await page.locator('.topbar .sr-item').nth(idx).click(); await page.waitForTimeout(350);
 assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('data-view')),'register');
 assert.equal(await page.locator('.drawer.open').count(),1); assert.equal(page.errors.length,0); await ctx.close();
});
await test('register-event-return-keeps-citations-collapsed',async()=>{
 const {ctx,page}=await pageFor('register'); await page.waitForSelector('.event-item');
 await page.locator('.event-item button').first().click(); await page.waitForSelector('.drawer.open');
 await page.getByRole('radio',{name:'Timeline'}).click(); await page.waitForSelector('.scroller .card'); await page.waitForTimeout(500);
 assert.equal(await page.locator('.lane.cover').count(),0); assert.equal(await page.locator('.drawer.open').count(),1); assert.equal(page.errors.length,0); await ctx.close();
});
await test('singular-search-announcement',async()=>{
 const {ctx,page}=await pageFor('register'); await page.waitForSelector('.event-item');
 await search(page,'locked courtrooms');
 await page.waitForTimeout(500);
 const m=await page.evaluate(()=>({n:document.querySelectorAll('.topbar .sr-item').length,ann:[...document.querySelectorAll('.sr-only[aria-live]')].map(e=>e.textContent).join('|')}));
 assert.equal(m.n,1,'fixture query should produce one result'); assert.ok(m.ann.includes('1 search result'),m.ann); assert.ok(!m.ann.includes('1 search results'),m.ann); await ctx.close();
});
const fails=results.filter(r=>r[0]==='FAIL');console.log('SUMMARY',results.length-fails.length+'/'+results.length+' passed');await browser.close();if(fails.length)process.exit(1);
