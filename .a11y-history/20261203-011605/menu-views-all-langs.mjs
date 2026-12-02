import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const langs=['as','bn','gu','hi','kn','ml','mr','or','pa','ta','te','ur'];
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const rows=[];
for(const lang of langs){
 const ctx=await browser.newContext({viewport:{width:390,height:844}});
 await ctx.addInitScript(l=>localStorage.setItem('hrw-lang',l),lang);
 const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});
 await p.locator('.menu-btn').first().click();await p.waitForSelector('.mmenu-views');
 const out=await p.evaluate(()=>{
  const root=document.querySelector('.mmenu-views');
  const text=root.textContent;
  const link=root.querySelector('.mmenu-inline-link');
  const isolate=root.querySelector('.mmenu-vdem-name');
  const body=document.querySelector('.mmenu-body');
  return {text,dts:[...root.querySelectorAll('dt')].map(x=>x.textContent.trim()),
   link:!!link,href:link?.href,isolate:!!isolate,dir:isolate?.getAttribute('dir'),
    noOverflow:body.scrollWidth<=body.clientWidth+1,
    unresolved:[...text.matchAll(/\{\w+\}/g)].map(x=>x[0])};
 });
 assert.equal(out.link,true,lang+' link');assert.equal(out.href,'https://v-dem.net/');
 assert.equal(out.isolate,true,lang+' isolate');assert.equal(out.dir,'ltr');
 assert.deepEqual(out.unresolved,[],lang+' unresolved');
 assert.equal(out.noOverflow,true,lang+' overflow');
 assert.equal(out.dts.length,3,lang+' three views');
 assert.deepEqual(errors,[],lang+' errors');
 rows.push({lang,dts:out.dts,ok:true});
 await p.close();await ctx.close();
}
console.log(JSON.stringify(rows,null,2));
await browser.close();
