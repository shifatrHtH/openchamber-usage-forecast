import { meterKey, observe, SAMPLE } from '../service/forecast.js';

const device = {scope:'device'};
const limit = 3;
const sharedKey = 'history.keepUnidentified';

// A provider label alone can't distinguish two people using the same device.
export async function historyPolicy(storage) {
  let shared = false;
  if (storage) {
    try { shared = await storage.get(sharedKey,device) === true; }
    catch { /* Keep unidentified readings in memory if preferences are unavailable. */ }
  }
  return {shared, storageFor: meter => meter.scope || shared ? storage : null};
}

export function allowSharedHistory(storage) {
  return storage.set(sharedKey,true,device);
}

// A closed cycle is a separate trace, never an input to today's pace.
function record(meter, prior) {
  if (prior && (prior.scope !== meter.scope || meterKey(prior) !== meterKey(meter))) prior = null;
  const past = [...(prior?.past ?? [])];
  const start = meter.reset - meter.duration;
  // A provider may correct the reset while the same period is still active.
  if (prior && prior.reset <= start) past.push({reset:prior.reset, points:prior.points});
  return {...observe(meter,prior), past:past.filter(c=>c.reset <= start).slice(-limit)};
}

// Reuse the original device key and encoding. One fully sampled week fits
// within the SDK's 64 KiB value limit; keep each earlier week in its own slot.
async function slotFor(meter) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(meterKey(meter)));
  return 'quota.'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}

function encode(cycle, scope) {
  const points = cycle.points.map(([t,p])=>[Math.floor((t-cycle.reset)/1000),Math.round(p*100)/100]);
  return {scope,reset:cycle.reset,points};
}

function decode(saved, meter) {
  if (!saved || saved.scope !== meter.scope || !Number.isSafeInteger(saved.reset) ||
      !Array.isArray(saved.points) || !saved.points.length || saved.points.length > meter.duration/SAMPLE+1) return null;
  let at = saved.reset - meter.duration - 1, used = 0;
  const points = [];
  for (const pair of saved.points) {
    if (!Array.isArray(pair)) return null;
    const [seconds,percent] = pair;
    const time = saved.reset + seconds*1000;
    if (!Number.isInteger(seconds) || seconds > 0 || time <= at || time > meter.at ||
        !Number.isFinite(percent) || percent < used || percent > 100) return null;
    points.push([time,percent]);
    at = time;
    used = percent;
  }
  return {reset:saved.reset,points};
}

export async function appendReading(meter, prior, storage) {
  if (!storage && prior?.stored) prior = null;
  let next = record(meter,prior);
  if (!storage) return {...next,stored:false};
  try {
    const slot = await slotFor(meter);
    const saved = await storage.get(slot,device);
    const resets = Array.isArray(saved?.past) ? saved.past.filter(Number.isSafeInteger).slice(-limit) : [];
    const current = decode(saved,meter);
    if (current) {
      const [at,used] = current.points.at(-1);
      const past = [];
      let end = current.reset - meter.duration;
      for (const reset of [...resets].reverse()) {
        if (reset > end) continue;
        const cached = prior?.scope === meter.scope && prior.past?.find(c=>c.reset===reset);
        const cycle = cached || decode(await storage.get(`${slot}.${reset}`,device),meter);
        if (cycle?.reset !== reset) continue;
        past.unshift(cycle);
        end = reset - meter.duration;
      }
      next = record(meter,{...meter,...current,at,used,past});
    } else if (prior?.stored) {
      // A clear from another view also invalidates that view's cached samples.
      next = record(meter,null);
    }
    const past = next.past.map(c=>c.reset);
    for (const cycle of next.past) {
      if (!resets.includes(cycle.reset) || saved?.scope !== meter.scope) {
        await storage.set(`${slot}.${cycle.reset}`,encode(cycle,meter.scope),device);
      }
    }
    await storage.set(slot,{...encode(next,meter.scope),past},device);
    for (const reset of resets) if (!past.includes(reset)) await storage.delete(`${slot}.${reset}`,device);
    return {...next,stored:true};
  } catch {
    return {...next,stored:false};
  }
}

export async function clearHistory(storage) {
  if (!storage) return;
  await storage.delete(sharedKey,device);
  for (const key of await storage.keys(device)) {
    if (/^quota\.[a-f0-9]{64}(?:\.\d+)?$/.test(key)) await storage.delete(key,device);
  }
}
