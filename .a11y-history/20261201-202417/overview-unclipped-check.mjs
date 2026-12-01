import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const out={};
for (const dir of ['fwd','back']) {
  const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
  await ctx.addInitScript(d=>{localStorage.setItem('hrw-view','overview');localStorage.setItem('hrw-time',d)},dir);
  const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
  await p.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});
  await p.waitForSelector('.ov-frame');
  await p.waitForTimeout(300);
  const m=await p.evaluate(()=>{
    const years=[...document.querySelectorAll('.ov-year-choice')].map(b=>{const r=b.getBoundingClientRect();return{year:+b.textContent.trim().replace(/[^\d]/g,''),w:r.width,x:r.left}});
    const byYear=Object.fromEntries(years.map(y=>[y.year,y]));
    const canvas=document.querySelector('.ov-canvas');
    return {
      errors:0,
      clips:document.querySelectorAll('.ov-clip').length,
      cards:document.querySelectorAll('.ov-canvas .card').length,
      canvasWidth:canvas?canvas.getBoundingClientRect().width:0,
      years,
      widths:Object.fromEntries(Object.entries(byYear).map(([y,v])=>[y,+v.w.toFixed(3)])),
      firstX:byYear[2014]&&byYear[2014].x,
      lastX:byYear[2026]&&byYear[2026].x,
      vdemPaths:document.querySelectorAll('.vdem-line').length,
      table:!!document.querySelector('.sr-only table')
    };
  });
  assert.equal(m.clips,0,'overview renders no clipping bands');
  assert.equal(m.cards,186,'overview keeps all event marks');
  assert.ok(m.vdemPaths>=7,'V-Dem ribbons render');
  assert.ok(Math.abs(m.widths[2015]-m.widths[2016])<0.02,'full years have equal widths');
  assert.ok(Math.abs(m.widths[2024]-m.widths[2025])<0.02,'later full years have equal widths');
  assert.ok(Math.abs(m.widths[2014]-m.widths[2015])<0.02,'edge years have the same width as full years');
  assert.ok(Math.abs(m.widths[2026]-m.widths[2025])<0.02,'latest year has the same width as full years');
  assert.equal(errs.length,0,errs.join('\n'));
  out[dir]=m;
  await ctx.close();
}
assert.ok(Math.abs(out.fwd.widths[2015]-out.back.widths[2015])<0.02,'year widths survive direction mirroring');
console.log(JSON.stringify({fwd:{clips:out.fwd.clips,cards:out.fwd.cards,widths:out.fwd.widths,vdemPaths:out.fwd.vdemPaths,table:out.fwd.table},back:{clips:out.back.clips,cards:out.back.cards,widths:out.back.widths,vdemPaths:out.back.vdemPaths,table:out.back.table}},null,2));
await browser.close();
