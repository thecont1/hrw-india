import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const rows=[];
for(const cfg of [{name:'en-mobile',lang:null,w:390,h:844},{name:'en-desktop',lang:null,w:1440,h:1000},{name:'hi-mobile',lang:'hi',w:390,h:844},{name:'ur-mobile',lang:'ur',w:390,h:844}]){
 const ctx=await browser.newContext({viewport:{width:cfg.w,height:cfg.h}});
 await ctx.addInitScript(lang=>{if(lang)localStorage.setItem('hrw-lang',lang);else localStorage.removeItem('hrw-lang')},cfg.lang);
 const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});
 await p.locator('.menu-btn').first().click();await p.waitForSelector('.mmenu-views');
 const out=await p.evaluate(()=>{
  const views=document.querySelector('.mmenu-views');
  const dts=[...views.querySelectorAll('dt')];
  const dds=[...views.querySelectorAll('dd')];
  const first=dds[0], foot=document.querySelector('.mmenu-foot');
  const source=first.querySelector('.mmenu-source');
  const logo=source?.querySelector('.hrw-mark');
  const report=source?.querySelector(`a[href*="hrw.org"]`);
  const lr=logo?.getBoundingClientRect(), sr=source?.getBoundingClientRect(), vr=views.getBoundingClientRect();
  const body=document.querySelector('.mmenu-body');
  return {dtCount:dts.length,ddCount:dds.length,firstDt:dts[0]?.textContent.trim(),
   firstText:first.textContent.replace(/\s+/g,' ').trim(),logbook:dds[2]?.textContent.replace(/\s+/g,' ').trim(),
   sourceInTimeline:!!source,logoLabel:logo?.getAttribute('aria-label'),logoWidth:lr?.width,
   reportHref:report?.href,reportInSource:!!report,insideViews:!!sr && sr.left>=vr.left-1 && sr.right<=vr.right+1,
   footHasSource:!!foot?.querySelector('.mmenu-source'),footHasLogo:!!foot?.querySelector('.hrw-mark'),
   footText:foot?.textContent.replace(/\s+/g,' ').trim(),noOverflow:body.scrollWidth<=body.clientWidth+1,
   unresolved:[...views.textContent.matchAll(/\{\w+\}/g)].map(x=>x[0])};
 });
 assert.equal(out.dtCount,3);assert.equal(out.ddCount,3);
 assert.equal(out.sourceInTimeline,true,cfg.name+' source not in timeline');
 assert.equal(out.logoLabel,'Human Rights Watch');
 assert.equal(out.logoWidth,64,cfg.name+' logo rendered width');
 assert.equal(out.reportInSource,true,cfg.name+' report link missing');
 assert.ok(out.reportHref.includes('hrw.org'),cfg.name+' report href');
 assert.equal(out.insideViews,true,cfg.name+' source outside views');
 assert.equal(out.footHasSource,false,cfg.name+' source remains in foot');
 assert.equal(out.footHasLogo,false,cfg.name+' logo remains in foot');
 assert.equal(out.noOverflow,true,cfg.name+' overflow');
 assert.deepEqual(out.unresolved,[],cfg.name+' unresolved placeholders');
 assert.deepEqual(errors,[],cfg.name+' page errors');
 rows.push({name:cfg.name,...out});
 await p.close();await ctx.close();
}
const en=rows.find(x=>x.name==='en-mobile');
assert.ok(en.logbook.includes('The accessible view'),'English accessible copy missing: '+en.logbook);
assert.ok(en.firstText.includes('The full visual record'),'timeline copy missing');
console.log(JSON.stringify(rows,null,2));
await browser.close();
