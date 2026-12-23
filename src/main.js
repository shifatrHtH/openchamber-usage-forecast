import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { meterKey, observe, SAMPLE } from '../service/forecast.js';
import { render } from './chart.js';

const host = connectHost();
const root = document.querySelector('#root');
const device = {scope:'device'};
let started = false, busy = false, canSave = false, locale, current, lastFetch = 0;

// One installation-scoped slot per bound meter. No account scope means no disk writes.
async function append(meter) {
  let previous = current?.meters.find(m=>meterKey(m)===meterKey(meter));
  if (!canSave || !meter.scope) return observe(meter,previous);
  try {
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(meterKey(meter)));
    const slot = 'quota.'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    if (!previous) {
      const saved = await host.storage.get(slot,device);
      if (saved?.scope === meter.scope && saved.reset === meter.reset && Array.isArray(saved.points) && saved.points.length <= 3361) {
        let at = meter.reset - meter.duration - 1, used = 0;
        const points = [];
        for (const [seconds, percent] of saved.points) {
          const time = meter.reset + seconds * 1000;
          if (!Number.isInteger(seconds) || time <= at || time > meter.at || !Number.isFinite(percent) || percent < used || percent > 100) throw Error('Invalid history');
          points.push([time,percent]);
          at = time;
          used = percent;
        }
        if (points.length) previous = {...meter,at,used,points};
      }
    }
    const next = observe(meter,previous);
    const points = next.points.map(([t,p])=>[Math.trunc((t-next.reset)/1000),Math.round(p*100)/100]);
    await host.storage.set(slot,{scope:next.scope,reset:next.reset,points},device);
    return next;
  } catch { return observe(meter,previous); }
}

function paint() {
  if (!current) return;
  render(root,current,locale);
}

async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  root.setAttribute('aria-busy','true');
  try {
    const response = await host.serviceRequest({method:'GET',path:'/snapshot'});
    if (response.status !== 200) throw Error('desktop');
    const {meters,errors} = JSON.parse(response.body);
    if (!Array.isArray(meters) || !Array.isArray(errors)) throw Error('format');
    const next = await Promise.all(meters.map(append));
    for (const old of current?.meters ?? []) if (errors.includes(old.id)) next.push({...old,stale:true});
    current = {meters:next, errors};
  } catch (error) {
    const notice = error.code === 'NO_SERVICE' ? 'Allow the local service in Settings → Extensions.'
      : 'Desktop usage unavailable. Check Settings → Usage, then refresh.';
    current = {meters:(current?.meters ?? []).map(m=>({...m,stale:true})),errors:[],notice};
  } finally {
    lastFetch = Date.now();
    busy = false;
    root.removeAttribute('aria-busy');
    paint();
  }
}

host.onReady(ctx=>{
  applyHostReady(ctx,document.documentElement);
  locale = ctx.locale;
  canSave = Boolean(ctx.features?.deviceStorage);
  if (started) return paint();
  started = true;
  host.onStatusControl(event=>{ if(event.id==='refresh') void refresh(); });
  void host.setStatusControls([{kind:'button',id:'refresh',label:'Refresh'}]).catch(()=>{
    const button=document.createElement('button');
    button.textContent='Refresh';
    button.onclick=refresh;
    document.body.prepend(button);
  });
  const observer = new ResizeObserver(()=>{
    void host.setHeight(Math.min(320,Math.ceil(document.body.getBoundingClientRect().height))).catch(()=>{});
  });
  observer.observe(document.body);
  const tick=()=>{
    if (document.hidden) return;
    if (Date.now()-lastFetch >= SAMPLE-10000) void refresh();
    else paint();
  };
  const timer=setInterval(tick,60000);
  document.addEventListener('visibilitychange',tick);
  window.addEventListener('pagehide',()=>{
    clearInterval(timer);
    document.removeEventListener('visibilitychange',tick);
    observer.disconnect();
    host.dispose();
  },{once:true});
  void refresh();
});
