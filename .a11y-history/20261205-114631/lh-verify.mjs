import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
await ctx.addInitScript(()=>localStorage.setItem('hrw-opening-seen','1'));
const p=await ctx.newPage();
await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
await p.waitForSelector('button.card');await p.waitForTimeout(400);
const out=await p.evaluate(()=>{
 const card=document.querySelector('button.card');
 const visible=card.innerText.replace(/\s+/g,' ').trim().toLowerCase();
 const aria=(card.getAttribute('aria-label')||'').toLowerCase();
 const catVisible=card.querySelector('.card-cat').textContent.trim().toLowerCase();
 const chip=document.querySelector('.month-chip');
 const chipOk=chip&&+chip.getAttribute('width')>20;
 return {catVisible,catInAria:aria.includes(catVisible),aria:aria.slice(0,80),chipW:chip?chip.getAttribute('width'):'missing',chipOk};
});
console.log(JSON.stringify(out,null,1));
console.log(out.catInAria&&out.chipOk?'PASS both fixes live':'FAIL');
await browser.close();
