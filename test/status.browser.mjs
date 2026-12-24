// Optional browser check: install Playwright and its Chromium, build, then run
// node --test test/status.browser.mjs. All host data and storage are isolated.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guestFramePolicy} from '@openchamber/sdk';
import {chromium} from 'playwright';

const origin = 'https://work-status.invalid';
const minute = 60_000, hour = 60*minute;
const start = Date.UTC(2026,11,24,17,33);
const weekly = {id:'claude',model:'',scope:null,at:start,used:60,duration:168*hour,reset:start+84*hour};

async function panel(t,meters,now=start) {
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({locale:'en-US',timezoneId:'UTC',hasTouch:true});
  page.setDefaultTimeout(5000);
  await page.clock.install({time:now});
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
    const type = {'/status/index.html':'text/html','/status/main.js':'application/javascript','/status/style.css':'text/css'}[url.pathname];
    if (!type) return route.abort();
    await route.fulfill({contentType:type,body:await readFile(url.pathname.slice(1)),
      headers:{'Content-Security-Policy':guestFramePolicy(origin+'/status/')}});
  });
  await page.goto(origin);
  await page.evaluate(meters=>{
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox','allow-scripts');
    frame.style.cssText = 'width:272px;height:320px;border:0;margin-top:30px';
    frame.src = '/status/index.html';
    window.reads = 0;
    addEventListener('message',event=>{
      if (event.source!==frame.contentWindow || event.data.channel!=='openchamber.sdk') return;
      const {type,id,payload} = event.data;
      const send = data=>frame.contentWindow.postMessage({channel:'openchamber.sdk',v:1,...data},'*');
      if (type==='hello') return send({type:'ready',payload:{surface:'status',locale:'en-US',
        features:{deviceStorage:true,statusControls:true},theme:{mode:'light',tokens:{}}}});
      if (!id) return;
      const reply = {type:'result',id,ok:true};
      if (type==='service-request') {
        window.reads++;
        reply.payload = {status:200,body:JSON.stringify({meters,errors:[]})};
        if (window.delay) {
          window.complete = ()=>send(reply);
          return;
        }
      }
      if (type==='storage') {
        if (payload.op!=='get') return send({type:'result',id,ok:false,code:'HOST_REJECTED',error:'Write failed'});
        reply.payload = {storage:true,op:'get',found:false};
      }
      send(reply);
    });
    document.body.append(frame);
  },meters);
  const frame = page.frameLocator('iframe');
  await frame.getByRole('img').nth(meters.length-1).waitFor();
  return {page,frame};
}

test('weekly updates retain plots and keyboard focus and distinguish the two balances',async t=>{
  const {page,frame} = await panel(t,[weekly,{...weekly,model:'Fable',used:12}]);
  const row = frame.getByRole('img').first();
  assert.match(await frame.locator('body').ariaSnapshot(),/Current balance: 88% left.*Projected balance at reset: 76% left/);
  await row.focus();
  await row.evaluate(node=>{
    window.graphs = [...document.querySelectorAll('svg')];
    window.blurs = 0;
    node.onblur = ()=>window.blurs++;
  });
  await page.clock.fastForward(minute);
  assert.match(await row.innerText(),/55h 59m left/);
  assert.match(await row.getAttribute('aria-label'),/55 hours 59 minutes until cutoff/);
  assert.equal(await page.evaluate(()=>window.reads),1);
  assert.ok(await row.evaluate(()=>graphs.length>0 && graphs.every(g=>g.isConnected)));
  await page.clock.fastForward(2*minute);
  await page.waitForFunction(()=>window.reads===2);
  await frame.locator('[aria-busy]').waitFor({state:'detached'});
  assert.ok(await row.evaluate(node=>node===document.activeElement && window.blurs===0));
});

test('five-hour reset label changes at midnight and expires between readings',async t=>{
  const at = Date.UTC(2026,11,24,23,59);
  const {page,frame} = await panel(t,[{...weekly,at,duration:5*hour,reset:at+2*minute,used:100}],at);
  const row = frame.getByRole('img');
  assert.match(await row.innerText(),/Resets 25th, 12:01 AM/);
  await page.clock.fastForward(minute);
  assert.match(await row.innerText(),/Resets 12:01 AM/);
  await page.clock.fastForward(minute);
  assert.match(await row.innerText(),/Refresh needed/);
  assert.doesNotMatch(await row.getAttribute('aria-label'),/Resets|until cutoff/);
  assert.equal(await page.evaluate(()=>window.reads),1);
});

test('storage errors focus Cancel, Escape restores the action, and sampling keeps focus',async t=>{
  const {page,frame} = await panel(t,[weekly]);
  const button = name=>frame.getByRole('button',{name,exact:true});
  const focused = name=>button(name).evaluate(node=>node===document.activeElement);
  for (const [action,confirm] of [['Save on device','Save locally'],['Clear history','Clear all']]) {
    await button(action).tap();
    await button(confirm).press('Enter');
    await frame.getByText(/Could not/).waitFor();
    assert.ok(await focused('Cancel'));
    await page.keyboard.press('Escape');
    assert.ok(await focused(action));
  }
  await page.evaluate(()=>window.delay=true);
  await page.clock.fastForward(3*minute);
  await page.waitForFunction(()=>!!window.complete);
  assert.ok(await focused('Clear history'),'while waiting for the next reading');
  await page.keyboard.press('Enter');
  assert.equal(await button('Cancel').isVisible(),false);
  await page.evaluate(()=>window.complete());
  await frame.locator('[aria-busy]').waitFor({state:'detached'});
  assert.ok(await focused('Clear history'));
});
