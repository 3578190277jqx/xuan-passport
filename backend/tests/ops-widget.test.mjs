import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
process.env.MAITIAN_CONFIG=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
process.env.MAITIAN_DB=':memory:';
const {handler}=await import('../src/xuan-monitor.mjs');
const {config}=await import('../src/config.mjs');
test('operations independent of social data; aggregate only and explicit opt-in',async()=>{
 const srv=http.createServer(handler);await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const root='http://127.0.0.1:'+srv.address().port,headers={'x-widget-token':config.web.widgetToken};
 const get=()=>fetch(root+'/api/operations',{headers});
 try{
  assert.equal((await fetch(root+'/api/operations')).status,401);
  assert.equal((await fetch(root+'/api/operations',{method:'POST',headers})).status,404);
  assert.equal((await get()).status,503);
  process.env.XUAN_OPS_MODE='demo';
  const r=await get();assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{source:'demo',total:4,drafts:1,exported:1,attention:3,platformAttention:2,overdue:1,reviewDue:1});
  assert.equal((await fetch(root+'/api/widget',{headers})).status,503);
  process.env.XUAN_OPS_MODE='live';
  process.env.XUAN_OPS_RUNTIME=path.join(tmpdir(),'nonexistent-xuan-ops-'+process.pid);
  assert.equal((await get()).status,503);
  assert.equal(fs.existsSync(process.env.XUAN_OPS_RUNTIME),false);
 }finally{delete process.env.XUAN_OPS_MODE;delete process.env.XUAN_OPS_RUNTIME;await new Promise(r=>srv.close(r));}
});
