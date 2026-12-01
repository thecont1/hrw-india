import{chromium}from'playwright';import assert from'node:assert/strict';
const b=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const c=await b.newContext({viewport:{width:1440,height:1000}});await c.addInitScript(()=>localStorage.setItem('hrw-view','overview'));const p=await c.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));await p.goto('http://127.0.0.1:8765/',{waitUntil:'networkidle'});await p.waitForSelector('.ov-stage');
const st=await p.locator('.ov-stage').boundingBox();await p.mouse.move(st.x+st.width*.45,st.y+st.height*.35);await p.waitForTimeout(250);
assert.equal(await p.locator('.ov-scrub').count(),0,'pointer hover must not raise V-Dem card');
const before=await p.locator('.ov-preview').count();
if(!before){await p.mouse.move(st.x+st.width*.2,st.y+st.height*.2);await p.waitForTimeout(150)}
const tipTrigger=p.locator('.ov-cat-idx').first();await tipTrigger.hover();await p.waitForSelector('.ov-tip');
const m=await p.evaluate(()=>({tip:document.querySelector('.ov-tip')?.textContent,delta:document.querySelector('.ovt-change-delta')?.textContent,values:document.querySelector('.ovt-change-values')?.textContent,size:getComputedStyle(document.querySelector('.ovt-change-delta')).fontSize,preview:document.querySelectorAll('.ov-preview').length}));
assert.ok(m.delta&&/^[−+±]/.test(m.delta),'delta visible');assert.ok(m.values.includes('→'));assert.ok(parseFloat(m.size)>=24,'delta is prominent');assert.equal(errs.length,0);console.log(JSON.stringify(m));await b.close();
