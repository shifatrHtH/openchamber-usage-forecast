import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('isolated local service requires host approval and only returns allowed meter data', async t => {
  const folder = await mkdtemp(join(tmpdir(),'forecast-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const api = http.createServer();
  const listen = async server => {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return server.address().port;
  };
  let granted=false;
  const requests=[];
  api.on('request',(req,res)=>{
    requests.push(req.url);
    assert.equal(req.headers.authorization,undefined);
    res.writeHead(200,{'Content-Type':'application/json'});
    const at=Date.now();
    if (req.url==='/api/guests') res.end(JSON.stringify({guests:[{id:'usage-forecast',enabled:true,service:{granted}}]}));
    else if (req.url.startsWith('/api/experimental/')) res.end(JSON.stringify({models:[],activity:[]}));
    else res.end(JSON.stringify({providerId:req.url.split('/').at(-1),configured:true,ok:true,extra:'private-field',fetchedAt:at,
      usage:{windows:{'5h':{usedPercent:60,resetAt:at+7200000,windowSeconds:18000}}}}));
  });
  const desktopLocalPort=await listen(api);
  t.after(()=>api.close());
  await mkdir(join(folder,'openchamber'));
  await writeFile(join(folder,'openchamber','settings.json'), JSON.stringify({desktopLocalPort}));
  const reservation = http.createServer();
  const port=await listen(reservation);
  reservation.close();
  await once(reservation,'close');
  const token=randomUUID();
  const previous={...process.env};
  Object.assign(process.env,{XDG_CONFIG_HOME:folder,OPENCHAMBER_SERVICE_PORT:String(port),OPENCHAMBER_SERVICE_TOKEN:token});
  t.after(()=>{process.env=previous;});
  const { server } = await import('../service/main.js');
  t.after(()=>server.close());
  if (!server.listening) await once(server,'listening');
  const url=`http://127.0.0.1:${port}`;
  const read=path=>fetch(url+path,{headers:{authorization:`Bearer ${token}`}});
  assert.equal((await fetch(url+'/snapshot')).status,401);
  assert.equal((await read('/health')).status,200);
  assert.equal((await read('/snapshot')).status,503);
  assert.deepEqual(requests,['/api/guests']);
  granted=true;
  const result=await (await read('/snapshot')).json();
  assert.equal(result.meters.length,3);
  assert.ok(!JSON.stringify(result).includes('private-field'));
  assert.equal(requests.filter(p=>p.includes('tools=none')).length,1);
});
