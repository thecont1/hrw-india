import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({headless:true, executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const out = {timeline:{}, overview:{}};

for (const dir of ['fwd','back']) {
  const ctx = await browser.newContext({viewport:{width:1440,height:1000}});
  await ctx.addInitScript(d => { localStorage.setItem('hrw-time', d); localStorage.setItem('hrw-view','timeline'); }, dir);
  const page = await ctx.newPage();
  const errs=[]; page.on('pageerror', e=>errs.push(e.message));
  await page.goto('http://127.0.0.1:8765/', {waitUntil:'networkidle'});
  await page.waitForSelector('.scroller .clip-band');
  await page.waitForTimeout(250);
  const m = await page.evaluate(() => {
    const wrap = document.querySelector('.scroller .clip-bands');
    const lanes = [...document.querySelectorAll('.scroller .canvas > .lane')];
    const wr = wrap.getBoundingClientRect();
    const minTop = Math.min(...lanes.map(l=>l.getBoundingClientRect().top));
    const maxBottom = Math.max(...lanes.map(l=>l.getBoundingClientRect().bottom));
    const first = document.querySelector('.scroller .clip-band').getBoundingClientRect();
    return {
      clipBreaks: document.querySelectorAll('.clip-break').length,
      wraps: document.querySelectorAll('.scroller .clip-bands').length,
      bands: document.querySelectorAll('.scroller .clip-band').length,
      wrapTop: wr.top, wrapBottom: wr.bottom, lanesTop: minTop, lanesBottom: maxBottom,
      bandTop: first.top, bandBottom: first.bottom,
      laneCount: lanes.length,
      background: getComputedStyle(document.querySelector('.scroller .clip-band')).backgroundImage
    };
  });
  assert.equal(m.clipBreaks, 0, 'chevron break paths removed');
  assert.equal(m.wraps, 1, 'one continuous clipping layer');
  assert.equal(m.bands, 30, 'all clipping seams render');
  assert.ok(Math.abs(m.wrapTop-m.lanesTop)<1, 'clipping layer starts at first lane');
  assert.ok(Math.abs(m.wrapBottom-m.lanesBottom)<1, 'clipping layer ends at last lane');
  assert.ok(Math.abs(m.bandTop-m.wrapTop)<1 && Math.abs(m.bandBottom-m.wrapBottom)<1, 'stripes fill the whole lane stack');
  assert.ok(m.background.includes('repeating-linear-gradient'), 'stripes use continuous hatch background');
  assert.equal(errs.length, 0, errs.join('\n'));
  out.timeline[dir]=m;
  if (dir==='fwd') {
    await page.evaluate(() => {
      const sc=document.querySelector('.scroller');
      const r=document.querySelector('.clip-band').getBoundingClientRect();
      sc.scrollLeft=Math.max(0, sc.scrollLeft+r.left-520);
    });
    await page.waitForTimeout(120);
    await page.screenshot({path:'/tmp/hrw-a11y/continuous-clip.png'});
  }
  await ctx.close();
}

async function measureOverview(page) {
  return page.evaluate(() => [...document.querySelectorAll('.ov-year-choice')]
    .map(b=>{const r=b.getBoundingClientRect(); return {year:+b.textContent.trim().replace(/[^\d]/g,''), x:+r.left.toFixed(3), w:+r.width.toFixed(3)}})
    .sort((a,b)=>a.year-b.year));
}
function assertChronological(rows, label) {
  for (let i=1;i<rows.length;i++) {
    assert.ok(rows[i].x > rows[i-1].x, `${label}: ${rows[i].year} must be right of ${rows[i-1].year}`);
  }
}
function samePositions(a, b, label) {
  assert.equal(a.length, b.length, label+' length');
  for (let i=0;i<a.length;i++) {
    assert.equal(a[i].year, b[i].year, label+' year sequence');
    assert.ok(Math.abs(a[i].x-b[i].x)<0.02, `${label}: x differs for ${a[i].year}`);
    assert.ok(Math.abs(a[i].w-b[i].w)<0.02, `${label}: width differs for ${a[i].year}`);
  }
}

const initial = {};
for (const dir of ['fwd','back']) {
  const ctx = await browser.newContext({viewport:{width:1440,height:1000}});
  await ctx.addInitScript(d => { localStorage.setItem('hrw-time', d); localStorage.setItem('hrw-view','overview'); }, dir);
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/', {waitUntil:'networkidle'});
  await page.waitForSelector('.ov-year-choice');
  await page.waitForTimeout(250);
  initial[dir] = await measureOverview(page);
  assertChronological(initial[dir], 'initial '+dir);
  out.overview['initial-'+dir]=initial[dir].map(r=>({year:r.year,x:r.x,w:r.w}));
  await ctx.close();
}
samePositions(initial.fwd, initial.back, 'initial direction comparison');

const ctx = await browser.newContext({viewport:{width:1440,height:1000}});
await ctx.addInitScript(() => { localStorage.setItem('hrw-time','back'); localStorage.setItem('hrw-view','overview'); });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:8765/', {waitUntil:'networkidle'});
await page.waitForSelector('.ov-year-choice');
await page.waitForTimeout(250);
const before = await measureOverview(page);
await page.getByRole('button', {name:'Menu'}).click();
await page.getByRole('radio', {name:/Forward/}).click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('data-time')), 'fwd');
const afterForward = await measureOverview(page);
assertChronological(afterForward, 'after switching forward');
samePositions(before, afterForward, 'dynamic backward-to-forward');
await page.getByRole('button', {name:'Menu'}).click();
await page.getByRole('radio', {name:/Backward/}).click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('data-time')), 'back');
const afterBackward = await measureOverview(page);
assertChronological(afterBackward, 'after switching back');
samePositions(before, afterBackward, 'dynamic forward-to-backward');
out.overview.dynamic = {before:before.map(r=>r.x), afterForward:afterForward.map(r=>r.x), afterBackward:afterBackward.map(r=>r.x)};
await page.screenshot({path:'/tmp/hrw-a11y/overview-direction.png'});
await ctx.close();

console.log(JSON.stringify(out,null,2));
await browser.close();
