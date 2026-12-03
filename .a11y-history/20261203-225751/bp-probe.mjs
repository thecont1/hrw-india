import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
for(const w of [767,768,1024]){
 const ctx=await browser.newContext({viewport:{width:w,height:800}});
 await ctx.addInitScript(()=>localStorage.setItem('hrw-opening-seen','1'));
 const p=await ctx.newPage();
 await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
 await p.waitForSelector('.menu-btn');await p.waitForTimeout(250);
 const out=await p.evaluate(()=>{
  const b=document.querySelector('.menu-btn'),l=document.querySelector('.menu-btn-label');
  const r=b.getBoundingClientRect();
  return {w:Math.round(r.width),text:b.innerText.trim(),labelDisplay:l?getComputedStyle(l).display:'none',media:matchMedia('(min-width:768px)').matches};
 });
 console.log(w,JSON.stringify(out));
 await p.close();await ctx.close();
}
await browser.close();
