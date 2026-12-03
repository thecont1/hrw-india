import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const cases=[
 ['back-light',{w:1440,h:1000},{time:'back'}],
 ['fwd-light',{w:1440,h:1000},{time:'fwd'}],
 ['back-dark',{w:1440,h:1000},{time:'back',theme:'dark'}],
 ['back-bw',{w:1440,h:1000},{time:'back',theme:'bw'}],
 ['ur-back',{w:1440,h:1000},{time:'back',lang:'ur'}],
 ['back-mobile',{w:390,h:844},{time:'back'}],
];
for(const [tag,vp,opt] of cases){
 const ctx=await browser.newContext({viewport:{width:vp.w,height:vp.h},deviceScaleFactor:2});
 await ctx.addInitScript(o=>{
  localStorage.setItem('hrw-opening-seen','1');
  if(o.lang)localStorage.setItem('hrw-lang',o.lang);
  localStorage.setItem('hrw-time',o.time||'back');
  if(o.theme)localStorage.setItem('hrw-theme',o.theme);
 },opt);
 const p=await ctx.newPage();
 await p.goto('http://127.0.0.1:8000/',{waitUntil:'networkidle'});
 await p.waitForSelector('.axis .axis-chev-strip',{timeout:8000});await p.waitForTimeout(300);
 const band=await p.evaluate(()=>{
  const r=document.querySelector('.axis').getBoundingClientRect();
  return {x:Math.max(0,r.left+140),y:Math.max(0,r.top),w:Math.min(900,r.width),h:Math.min(36,innerHeight-r.top)};
 });
 await p.screenshot({path:'/tmp/hrw-a11y/chev-'+tag+'.png',clip:{x:band.x,y:band.y,width:band.w,height:band.h}});
 // confirm direction of rendered chevron path
 const d=await p.evaluate(()=>document.querySelector('.axis-chev').getAttribute('d'));
 console.log(tag,'chevron:',d.slice(0,14),'time:',await p.evaluate(()=>document.documentElement.getAttribute('data-time')||'back'));
 await p.close();await ctx.close();
}
await browser.close();
