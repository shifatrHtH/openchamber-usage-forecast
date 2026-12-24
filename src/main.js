import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { meterKey, SAMPLE } from '../service/forecast.js';
import { appendReading, clearHistory, historyPolicy, allowSharedHistory } from './history.js';
import { render } from './chart.js';

const host = connectHost();
const root = document.querySelector('#root');
let started = false, busy = false, canSave = false, locale, current, updateClock, lastFetch = 0;
let paused = false, shared = false, saving = false;
const footer = document.createElement('footer');
const message = document.createElement('small');
const clear = document.createElement('button');
const keep = document.createElement('button');
const cancel = document.createElement('button');
const confirm = document.createElement('button');
footer.hidden = true;
footer.append(message,keep,clear,cancel,confirm);
root.after(footer);
message.setAttribute('role','status');
message.id = 'history-status';
cancel.setAttribute('aria-describedby',message.id);
confirm.setAttribute('aria-describedby',message.id);
clear.textContent = 'Clear history';
keep.textContent = 'Save on device';
cancel.textContent = 'Cancel';
confirm.hidden = cancel.hidden = true;
function ask(save) {
  if (busy) return;
  saving = save;
  message.textContent = save
    ? 'No account ID. Saved history can combine accounts on this device. Clear history before switching accounts.'
    : 'Clear all providers’ readings and reset your history preference?';
  confirm.textContent = save ? 'Save locally' : 'Clear all';
  confirm.className = save ? '' : 'spent';
  keep.hidden = clear.hidden = true;
  confirm.hidden = cancel.hidden = false;
  cancel.focus();
}
clear.onclick = () => ask(false);
keep.onclick = () => ask(true);
cancel.onclick = () => {
  confirm.hidden = cancel.hidden = true;
  clear.hidden = false;
  paint();
  (saving ? keep : clear).focus();
};
footer.onkeydown = event => {
  if (event.key === 'Escape' && !cancel.hidden && !busy) cancel.click();
};
confirm.onclick = async () => {
  if (busy) return;
  busy = confirm.disabled = cancel.disabled = true;
  try {
    if (saving) {
      await allowSharedHistory(host.storage);
      shared = true;
      current.meters = await Promise.all(current.meters.map(m=>m.stale ? m : append(m,host.storage)));
    } else {
      await clearHistory(canSave ? host.storage : null);
      shared = false;
      paused = true;
      current = {meters:[],errors:[],notice:'History cleared. Refresh to resume recording.'};
    }
    cancel.hidden = confirm.hidden = true;
    clear.hidden = false;
    paint();
    (paused ? root.querySelector('.notice') : clear)?.focus();
  } catch {
    message.textContent = saving ? 'Could not save on this device.' : 'Could not clear all history. Try again.';
  } finally {
    busy = confirm.disabled = cancel.disabled = false;
    if (!cancel.hidden && (document.activeElement === document.body || document.activeElement === confirm)) cancel.focus();
  }
};

function append(meter,storage) {
  const prior = current?.meters.find(m=>meterKey(m)===meterKey(meter));
  return appendReading(meter,prior,storage);
}

function paint() {
  if (!current) return;
  updateClock = render(root,current,locale);
  footer.hidden = paused || (!current.meters.length && !canSave);
  if (confirm.hidden) {
    keep.hidden = !canSave || shared || !current.meters.some(m=>!m.scope && !m.stale);
    const memoryOnly = !canSave || current.meters.some(m=>!m.stored);
    const status = !current.meters.length ? '' : memoryOnly ? 'Session history only' : current.meters.some(m=>m.past.length)
      ? 'Saved on this device' : 'History appears after a reset.';
    if (message.textContent !== status) message.textContent = status;
  }
}

async function refresh() {
  if (busy || document.hidden || !confirm.hidden) return;
  paused = false;
  busy = true;
  // Native disabled would remove keyboard focus on every scheduled refresh.
  clear.ariaDisabled = keep.ariaDisabled = 'true';
  root.setAttribute('aria-busy','true');
  try {
    const response = await host.serviceRequest({method:'GET',path:'/snapshot'});
    if (response.status !== 200) throw Error('desktop');
    const {meters,errors} = JSON.parse(response.body);
    if (!Array.isArray(meters) || !Array.isArray(errors)) throw Error('format');
    const policy = await historyPolicy(canSave ? host.storage : null);
    shared = policy.shared;
    const next = await Promise.all(meters.map(m=>append(m,policy.storageFor(m))));
    for (const old of current?.meters ?? []) if (errors.includes(old.id)) next.push({...old,stale:true});
    current = {meters:next, errors};
  } catch (error) {
    const notice = error.code === 'NO_SERVICE' ? 'Allow the local service in Settings → Extensions.'
      : 'Desktop usage unavailable. Check Settings → Usage, then refresh.';
    current = {meters:[],errors:[],notice};
  } finally {
    lastFetch = Date.now();
    busy = false;
    clear.ariaDisabled = keep.ariaDisabled = null;
    root.removeAttribute('aria-busy');
    paint();
  }
}

host.onReady(ctx=>{
  applyHostReady(ctx,document.documentElement);
  const localeChanged = locale !== ctx.locale;
  locale = ctx.locale;
  canSave = Boolean(ctx.features?.deviceStorage);
  if (started) {
    if (localeChanged) paint();
    return;
  }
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
    const now = Date.now();
    if (now-lastFetch >= SAMPLE-10000) void refresh();
    else if (!updateClock?.(now)) paint();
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
