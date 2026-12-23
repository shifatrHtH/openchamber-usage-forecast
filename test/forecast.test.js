import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalize, forecast, observe, schedule, HOUR} from '../service/forecast.js';
import {createReader} from '../service/reader.js';

const hour = 3600000, now = Date.UTC(2026,11,23,14,30);
const five = {usedPercent:60,resetAt:now+2.5*hour,windowSeconds:18000};
const week = {usedPercent:39,resetAt:now+84*hour,windowSeconds:604800};
const result = (windows,providerId='codex') => ({providerId,configured:true,ok:true,fetchedAt:now,usage:{windows}});
const readings = windows => normalize('codex',result(windows)).meters;

test('reported windows only, stable 5h limit, no speculative weekly cutoff',()=>{
  assert.equal(HOUR,hour);
  const [weekly]=readings({weekly:week,credits:{usedPercent:92}});
  assert.equal(weekly.duration,168*hour);
  assert.equal(forecast(weekly,now).left,22);
  const both=readings({'5h':five,weekly:week});
  assert.equal(both.length,2);
  assert.equal(forecast(both[0],now+60000).hit, now+100*60000);
  assert.equal(forecast(both[0],now+7*60000).state,'stale');
  assert.equal(forecast({...both[0],used:100},now).state,'spent');
  assert.equal(forecast({...both[0],used:0},now).state,'learning');
});

test('Go duration fallback, scoped Claude, no unrelated budgets or arbitrary payload',()=>{
  const go=result({'5h':{...five,windowSeconds:null},weekly:{...week,windowSeconds:null},monthly:{...week,windowSeconds:null}},'opencode-go');
  assert.equal(normalize('opencode-go',go).meters.length,2);
  const claude=result({'5h':five},'claude');
  claude.usage.models={'Example model':{windows:{'7d':week}}};
  claude.extra='not-for-the-panel';
  assert.equal(normalize('claude',claude).meters[1].model,'Example model');
  assert.ok(!JSON.stringify(normalize('claude',claude)).includes(claude.extra));
  assert.equal(readings({'5h':{...five,usedPercent:NaN}}).length,0);
});

test('history rejects backwards observations, decreases, changed scope, reset and cached data',()=>{
  const [m]=readings({'5h':five});
  const a=observe(m);
  const b=observe({...m,at:now+180000,used:64},a);
  assert.equal(b.points.length,2);
  assert.equal(observe(m,b).points.length,2);
  for(const change of [{used:8},{scope:'different'},{reset:m.reset+hour}]){
    assert.equal(observe({...m,at:now+360000,...change},b).points.length,1);
  }
  assert.equal(normalize('codex',{...result({'5h':five}),cached:true}).meters.length,0);
});

test('one failing source cannot erase two good providers; concurrent views share reads',async()=>{
  let calls=0;
  const reader=createReader(async path=>{
    if(path.startsWith('/api/experimental/')) return {activity:[],models:[]};
    calls++;
    const id=path.split('/').at(-1);
    if(id==='opencode-go')throw Error('nothing to disclose');
    return result({weekly:week},id);
  },()=>now);
  const [a,b]=await Promise.all([reader(),reader()]);
  assert.deepEqual(a,b);assert.equal(calls,3);
  assert.equal(a.meters.length,2);assert.equal(a.errors.length,1);
  assert.ok(!JSON.stringify(a).includes('nothing to disclose'));
});

test('sparse activity cannot calibrate a forecast',()=>{
  assert.equal(schedule([{date:'2026-12-21',steps:3}]),null);
});
