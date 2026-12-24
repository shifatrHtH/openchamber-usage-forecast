import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseManifest} from '@openchamber/sdk/schemas';

test('the SDK accepts the shipped Work Status section with only its local service',async()=>{
  const pkg=JSON.parse(await readFile('package.json','utf8'));
  const manifest=parseManifest(pkg);
  assert.equal(manifest.ok,true);
  assert.equal(manifest.version,pkg.version);
  const {panel,statusSection,service}=manifest.manifest.contributes;
  assert.equal(panel.id,'usage-forecast');
  assert.deepEqual(Object.keys(pkg.openchamber.contributes).sort(),['panel','service','statusSection']);
  assert.deepEqual(service,{entry:'service/main.js',runtime:'host'});
  const html=await readFile(statusSection.entry,'utf8');
  assert.match(html,/src="\.\/main\.js"/);
  for(const path of [service.entry,'status/main.js','status/style.css']) assert.ok((await readFile(path)).length>0);
});
