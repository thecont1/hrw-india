import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const results=[];
for (const cfg of [
 {lang:null,name:'en',width:390,height:844},
 {lang:'hi',name:'hi',width:390,height:844},
 {lang:'ur',name:'ur',width:390,height:844},
 {lang:null,name:'en-desktop',width:1440,height:1000},
]) {
 const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height}});
 await ctx.addInitScript((lang)=>{
  if(lang) localStorage.setItem('hrw-lang',lang); else localStorage.removeItem('hrw-lang');
 },cfg.lang);
 const page=await ctx.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});
 await page.locator('.menu-btn').first().click();
 await page.waitForSelector('.mmenu-views');
 const out=await page.evaluate(()=>{
  const root=document.querySelector('.mmenu-views');
  const sec=root.closest('.mmenu-sec');
  const heading=sec.querySelector('.mmenu-title')?.textContent.trim();
  const dts=[...root.querySelectorAll('dt')].map(x=>x.textContent.trim());
  const dds=[...root.querySelectorAll('dd')].map(x=>x.textContent.replace(/\s+/g,' ').trim());
  const a=root.querySelector('a[href="https://v-dem.net"]');
  const ar=a?.getBoundingClientRect();
  const rr=root.getBoundingClientRect();
  const body=document.querySelector('.mmenu-body');
  return {heading,dts,dds,linkText:a?.textContent.trim(),href:a?.href,
    linkInRoot:!!ar && ar.left>=rr.left-1 && ar.right<=rr.right+1,
    noOverflow:body.scrollWidth<=body.clientWidth+1,
    bodyText:sec.textContent.replace(/\s+/g,' '),sr:a?.querySelector('.sr-only')?.textContent.trim()};
 });
 assert.equal(out.linkInRoot,true,cfg.name+' link clipped');
 assert.equal(out.noOverflow,true,cfg.name+' horizontal overflow');
 assert.equal(out.href,'https://v-dem.net/');
 assert.ok(out.linkText.includes('V-Dem'),cfg.name+' link label');
 assert.ok(out.sr,cfg.name+' external-link sr text');
 assert.ok(!out.bodyText.includes('{vdem}'),cfg.name+' unresolved placeholder');
 assert.ok(!out.bodyText.includes('About the background curves'),cfg.name+' old heading remains');
 assert.deepEqual(errors,[],cfg.name+' page errors');
 results.push({name:cfg.name,...out});
 await page.close(); await ctx.close();
}
const en=results.find(x=>x.name==='en');
assert.equal(en.heading,'Views');
assert.deepEqual(en.dts,['Timeline','Overview','Logbook']);
assert.ok(en.dds[1].includes('Varieties of Democracy (V-Dem'),'English institute/link order: '+en.dds[1]);
assert.ok(en.dds[0].includes('full visual record'));
assert.ok(en.dds[2].includes('chronological order'));
console.log(JSON.stringify(results,null,2));
await browser.close();
