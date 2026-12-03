import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});

// 1. english rendering unchanged: link + subtitle contiguous
{
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
 await ctx.addInitScript(()=>{localStorage.setItem('hrw-lang','en');localStorage.setItem('hrw-opening-seen','1');});
 const p=await ctx.newPage();
 await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
 await p.locator('.menu-btn').first().click();await p.waitForSelector('.mmenu-views');
 const out=await p.evaluate(()=>{
   const copy=document.querySelector('.mmenu-view-copy');
   const span=copy.querySelector('.mmenu-inline-name[dir=ltr] ~ .mmenu-inline-name, .mmenu-view .mmenu-inline-name:nth-of-type(2)');
   const storySpan=[...copy.querySelectorAll('.mmenu-inline-name')].find(x=>x.textContent.includes('Democracy'));
   const link=storySpan?.querySelector('a');
   return {text:copy.textContent.replace(/\s+/g,' '),
     storyText:storySpan?.textContent.replace(/\s+/g,' '),
     linkText:link?.textContent,
     subtitleInLink:link?.textContent.includes('Playbook'),
     subtitleInSpan:storySpan?.textContent.includes("Modi's Authoritarian Playbook in India")};
 });
 assert.ok(out.subtitleInSpan,'subtitle inside citation span');
 assert.ok(!out.subtitleInLink,'subtitle must not be inside the anchor');
 const stripped=out.text.replace(/opens in a new tab/g,'').replace(/\s+/g,' ');
 assert.ok(/report\s+“So What’s This Democracy We’re Talking About\?”\s+Modi's Authoritarian Playbook in India/.test(stripped),'english order preserved: '+stripped.slice(-160));
 console.log('PASS english-copy-preserved');
 await p.close();await ctx.close();
}

// 2. language rows <=2 for every active language at desktop widths
for(const lang of ['en','as','bn','gu','hi','kn','ml','mr','or','pa','ta','te','ur']){
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
 await ctx.addInitScript(l=>{localStorage.setItem('hrw-lang',l);localStorage.setItem('hrw-opening-seen','1');},lang);
 const p=await ctx.newPage();
 await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
 await p.locator('.menu-btn').first().click();await p.waitForSelector('.mmenu-list');await p.waitForTimeout(200);
 const rows=await p.evaluate(()=>{
   const items=[...document.querySelectorAll('[aria-labelledby="mmenu-lang-title"] li')];
   return new Set(items.map(li=>Math.round(li.getBoundingClientRect().top))).size;
 });
 const panelW=await p.evaluate(()=>Math.round(document.querySelector('.mmenu').getBoundingClientRect().width));
 assert.ok(rows<=2,lang+' lang rows '+rows+' panel '+panelW);
 console.log('PASS rows-'+lang,rows,'panel',panelW);
 await p.close();await ctx.close();
}
await browser.close();
