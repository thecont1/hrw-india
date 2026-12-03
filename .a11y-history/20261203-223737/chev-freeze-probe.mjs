import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
await ctx.addInitScript(()=>localStorage.setItem('hrw-opening-seen','1'));
const p=await ctx.newPage();
await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
await p.waitForSelector('.axis-chev-strip');await p.waitForTimeout(300);
const read=()=>p.evaluate(()=>{
 const sc=document.querySelector('.scroller');
 return {sl:Math.round(sc.scrollLeft),pt:document.querySelector('#axis-chev-pat').getAttribute('patternTransform')};
});
const a=await read();
await p.evaluate(()=>{document.querySelector('.scroller').scrollLeft+=1500});
await p.waitForTimeout(200);
const b=await read();
console.log('before',JSON.stringify(a),'after',JSON.stringify(b));
console.log(Math.abs((b.sl-a.sl)-1500)<2 && b.pt==='translate('+b.sl+',0)' ? 'PASS freeze-sync' : 'CHECK phase manually');
await browser.close();
