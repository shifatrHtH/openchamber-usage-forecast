import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { meterKey, SAMPLE } from '../service/forecast.js';
import { appendReading, clearHistory } from './history.js';
import { render } from './chart.js';

const host = connectHost();
const root = document.querySelector('#root');
let started = false, busy = false, canSave = false, locale, current, lastFetch = 0;
let paused = false;
const footer = document.createElement('footer');
const message = document.createElement('small');
const clear = document.createElement('button');
const cancel = document.createElement('button');
const confirm = document.createElement('button');
footer.hidden = true;
footer.append(message,clear,cancel,confirm);
root.after(footer);
clear.textContent = 'Clear history';
cancel.textContent = 'Cancel';
confirm.textContent = 'Clear all';
confirm.hidden = cancel.hidden = true;
clear.onclick = () => {
  message.textContent = 'Clear all providers’ readings on this device?';
  clear.hidden = true;
  confirm.hidden = cancel.hidden = false;
  cancel.focus();
};
cancel.onclick = () => {
  confirm.hidden = cancel.hidden = true;
  clear.hidden = false;
  paint();
  clear.focus();
};
footer.onkeydown = event => {
  if (event.key === 'Escape' && !cancel.hidden && !busy) cancel.click();
};
confirm.onclick = async () => {
  if (busy) return;
  busy = confirm.disabled = cancel.disabled = true;
  try {
    await clearHistory(canSave ? host.storage : null);
    paused = true;
    current = {meters:[],errors:[],notice:'History cleared. Refresh to resume recording.'};
    cancel.hidden = confirm.hidden = true;
    clear.hidden = false;
    paint();
  } catch {
    message.textContent = 'Could not clear all history. Try again.';
  } finally {
    busy = confirm.disabled = cancel.disabled = false;
  }
};

function append(meter) {
  const prior = current?.meters.find(m=>meterKey(m)===meterKey(meter));
  return appendReading(meter,prior,canSave ? host.storage : null);
}

function paint() {
  if (!current) return;
  render(root,current,locale);
  footer.hidden = paused;
  if (confirm.hidden) {
    const memoryOnly = !canSave || current.meters.some(m=>!m.stored);
    message.textContent = memoryOnly ? 'Some history is only in this view.' : current.meters.some(m=>m.past.length)
      ? 'Saved on this device' : 'History appears after a reset.';
  }
}

async function refresh() {
  if (busy || document.hidden || !confirm.hidden) return;
  paused = false;
  busy = clear.disabled = true;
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
    busy = clear.disabled = false;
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
    if (document.hidden || paused || !confirm.hidden) return;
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
