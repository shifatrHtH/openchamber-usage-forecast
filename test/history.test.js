import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, SAMPLE, forecast } from '../service/forecast.js';
import { appendReading, clearHistory, historyPolicy, allowSharedHistory } from '../src/history.js';

const start = Date.UTC(2026,10,1);
const reading = (index, duration = 5*HOUR) => ({
  id:'claude', model:'', scope:null, duration, used:58,
  at:start + (index+0.5)*duration, reset:start + (index+1)*duration,
});

function device() {
  const data = new Map();
  return {
    data,
    get: async key => structuredClone(data.get(key)),
    set: async (key, value) => {
      if (JSON.stringify(value).length > 65536) throw Error('SDK value limit');
      data.set(key,structuredClone(value));
    },
    delete: async key => data.delete(key),
    keys: async () => [...data.keys()],
  };
}

test('unidentified readings stay in the frame until the device owner opts in; clearing revokes consent', async()=>{
  const store=device();
  const meter=reading(0);
  const initial=await historyPolicy(store);
  const ephemeral=await appendReading(meter,null,initial.storageFor(meter));
  assert.equal(ephemeral.stored,false);
  assert.equal(store.data.size,0);
  assert.equal(initial.storageFor({...meter,scope:'a'.repeat(64)}),store);
  await allowSharedHistory(store);
  const local=await historyPolicy(store);
  assert.equal((await appendReading(meter,null,local.storageFor(meter))).stored,true);
  const reopened=await historyPolicy(store);
  assert.equal((await appendReading(reading(1),null,reopened.storageFor(meter))).past.length,1);
  await clearHistory(store);
  assert.equal((await historyPolicy(store)).storageFor(meter),null);
  assert.equal(store.data.size,0);
});

test('unavailable device preferences do not prevent local in-memory readings',async()=>{
  const store=device();
  store.get=async()=>{throw Error('device unavailable')};
  const policy=await historyPolicy(store);
  assert.equal(policy.storageFor(reading(0)),null);
  assert.equal((await historyPolicy(null)).storageFor(reading(0)),null);
});

test('device history survives reopening, retains three actual resets and never changes the active forecast', async()=>{
  const store=device();
  for (const duration of [5*HOUR,168*HOUR]) {
    for (const i of [0,1,2,3,4]) {
      const m=reading(i,duration);
      await appendReading(m,null,store);
      await appendReading({...m,at:m.at+SAMPLE,used:74},null,store);
    }
    const current=reading(5,duration);
    const result=await appendReading(current,null,store);
    assert.deepEqual(result.past.map(c=>c.reset),[2,3,4].map(i=>reading(i,duration).reset));
    assert.deepEqual(result.past.map(c=>c.points.map(p=>p[1])),[[58,74],[58,74],[58,74]]);
    assert.deepEqual(result.points,[[current.at,58]]);
    assert.deepEqual(forecast(result,current.at),forecast(current,current.at));
  }
  assert.ok(store.data.size<=8);
});

test('a corrected reset, changing scope, or an unrelated meter cannot supply previous cycles', async()=>{
  const store=device();
  const first=reading(0);
  const old=await appendReading(first,null,store);
  const corrected=await appendReading({...first,at:first.at+SAMPLE,reset:first.reset+HOUR},old,store);
  assert.deepEqual(corrected.past,[]);
  for(const changed of [{id:'codex'},{model:'Fable'},{scope:'a'.repeat(64)}]) {
    const next=await appendReading({...reading(2),...changed},null,store);
    assert.deepEqual(next.past,[]);
  }
});

test('missing storage keeps real cycles in memory and does not invent skipped windows', async()=>{
  const first=await appendReading(reading(0));
  const next=await appendReading(reading(3),first);
  assert.deepEqual(next.past.map(c=>c.reset),[first.reset]);
});

test('clearing deletes only quota samples and they stay cleared on the next reading', async()=>{
  const store=device();
  store.data.set('preferences',true);
  await appendReading(reading(0),null,store);
  const last=await appendReading(reading(1),null,store);
  await clearHistory(store);
  assert.deepEqual([...store.data.keys()],['preferences']);
  assert.deepEqual((await appendReading(reading(2),last,store)).past,[]);
});

test('loads a full week from the original format and archives it without exceeding 64 KiB', async()=>{
  const store=device();
  const m=reading(0,168*HOUR);
  await appendReading(m,null,store);
  const [key]=store.data.keys();
  const points=Array.from({length:3360},(_,i)=>[(i-3360)*180,Number((i/34).toFixed(2))]);
  store.data.set(key,{scope:null,reset:m.reset,points});
  const latest=reading(1,m.duration);
  const result=await appendReading(latest,null,store);
  assert.equal(result.stored,true);
  assert.equal((await appendReading(latest,null,store)).past[0].points.length,3360);
});

test('a storage failure still returns the current reading with earlier observations', async()=>{
  const store=device();
  const first=await appendReading(reading(0),null,store);
  store.set=async()=>{throw Error('device full')};
  const second=await appendReading(reading(1),first,store);
  assert.equal(second.stored,false);
  assert.equal(second.past.length,1);
  assert.equal(second.at,reading(1).at);
});
