import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createLabHandler} from '../../studio/lab/server.mjs';
const token='test-token-not-a-secret';
const server=http.createServer(createLabHandler({token,demoOnly:true}));
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const root='http://127.0.0.1:'+server.address().port;
test.after(()=>new Promise(r=>server.close(r)));
const brief={id:'sample-content',topic:'测试主题',audience:'初学者',goal:'分享经验',facts:['仅模拟素材'],schedule:'2027-01-01T18:00:00+08:00'};
const post=(route,body,headers={})=>fetch(root+route,{method:'POST',headers:{'Content-Type':'application/json','Origin':root,'x-lab-token':token,...headers},body:JSON.stringify(body)});
test('Lab icon is served locally with the same no-store policy as the UI',async()=>{
 const r=await fetch(root+'/icon.svg');
 assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/svg+xml');
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.match(await r.text(),/^<svg /);
});
test('loopback workspace serves UI and no-store; cross-origin and no-token requests rejected',async()=>{
 const r=await fetch(root);assert.equal(r.status,200);assert.match(await r.text(),/XUAN/);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal((await post('/api/draft',{brief,mode:'template'},{Origin:'http://evil.example'})).status,403);
 assert.equal((await post('/api/draft',{brief,mode:'template'},{'x-lab-token':''})).status,403);
});
test('demo mode produces template draft, blocks export and local model, displays synthetic comparison',async()=>{
 const r=await post('/api/draft',{brief,mode:'template'});assert.equal(r.status,200);assert.equal((await r.json()).draft.provider,'template');
 assert.equal((await post('/api/draft',{brief,mode:'ollama',model:'qwen:7b'})).status,403);
 assert.equal((await post('/api/export',{confirm:true})).status,403);
 assert.equal((await post('/api/workspace/distribution',{id:brief.id,hash:'0'.repeat(64)})).status,403);
 assert.equal((await post('/api/workspace/receipt',{id:brief.id,hash:'0'.repeat(64),platform:'douyin',url:'https://www.douyin.com/video/123456789',confirm:true})).status,403);
 assert.equal((await post('/api/workspace/receipt-history',{id:brief.id,hash:'0'.repeat(64),platform:'douyin'})).status,403);
 assert.equal((await post('/api/workspace/receipt-history',{id:brief.id,hash:'0'.repeat(64),platform:'douyin'},{'x-lab-token':''})).status,403);
 assert.equal((await post('/api/workspace/metrics',{confirm:true})).status,403);
 assert.equal((await post('/api/workspace/metrics-list',{})).status,403);
 const c=await post('/api/compare',{mode:'demo'});assert.equal(c.status,200);const j=await c.json();assert.equal(j.source,'demo');assert.equal(j.platforms[0].status,'comparable');
});
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {makeConfig} from '../../studio/policy.mjs';
import {makeMedia} from './media-fixture.mjs';
test('HTTP template → reviewed export → real upstream calendar registration, no external activity',async()=>{
 const runtime=fs.mkdtempSync(path.join(tmpdir(),'xuan-lab-http-')),config=makeConfig(runtime,'a'.repeat(48)),dir=path.join(config.rootPath,brief.id);
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify(config));
 const assets={video:'video.mp4',covers:{'3x4':'cover3.png','4x3':'cover4.png','16x9':'cover16.jpg'}};
 makeMedia(dir,assets);
 const srv=http.createServer(createLabHandler({token,runtimeRoot:runtime}));
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+srv.address().port;
 const call=(route,body)=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json','Origin':url,'x-lab-token':token},body:JSON.stringify(body)});
 try{
  const d=await (await call('/api/draft',{brief,mode:'template'})).json();
  const data={...d,choices:{douyin:0,xhs:1,bilibili:0},assets};
  const invalid={...data,brief:{...d.brief,schedule:'2027-02-30T00:00:00Z'}};
  assert.equal((await call('/api/draft',{brief:invalid.brief,mode:'template'})).status,400);
  assert.equal((await call('/api/preview',invalid)).status,400);
  assert.equal((await call('/api/workspace/save',{...invalid,expectedRevision:0})).status,400);
  assert.equal(fs.existsSync(path.join(runtime,'lab-drafts.db')),false);
  const pv=await resJson(await call('/api/preview',data),200);
  assert.equal((await call('/api/export',{...data,hash:pv.hash,confirm:false})).status,400);
  assert.equal((await call('/api/export',{...data,hash:pv.hash,mediaHash:pv.media.hash,confirm:true})).status,201);
  // Simulate interruption immediately after the receipt was written, before publish.json.
  const receiptPath=path.join(dir,'xuan-review.json'),planPath=path.join(dir,'publish.json');
  const originalReceipt=fs.readFileSync(receiptPath),originalPlan=fs.readFileSync(planPath);fs.unlinkSync(planPath);
  assert.equal((await call('/api/register',{id:brief.id,hash:pv.hash,confirm:true})).status,400);
  assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);
  const altered=structuredClone(data);altered.draft.platforms.douyin.title='Different content';
  const changed=await resJson(await call('/api/preview',altered),200);
  assert.equal((await call('/api/export',{...altered,hash:changed.hash,mediaHash:changed.media.hash,confirm:true})).status,400);
  assert.equal(fs.existsSync(planPath),false);assert.deepEqual(fs.readFileSync(receiptPath),originalReceipt);
  const invalidReceipt=JSON.parse(originalReceipt);invalidReceipt.media.hash='0'.repeat(64);fs.writeFileSync(receiptPath,JSON.stringify(invalidReceipt));
  const alteredReceipt=fs.readFileSync(receiptPath);assert.equal((await call('/api/export',{...data,hash:pv.hash,mediaHash:pv.media.hash,confirm:true})).status,400);
  assert.equal(fs.existsSync(planPath),false);assert.deepEqual(fs.readFileSync(receiptPath),alteredReceipt);fs.writeFileSync(receiptPath,originalReceipt);
  const cover=path.join(dir,assets.covers['16x9']),coverBytes=fs.readFileSync(cover);fs.appendFileSync(cover,Buffer.from('synthetic changed media'));
  const newMedia=await resJson(await call('/api/preview',data),200);assert.equal(newMedia.media.ok,true);assert.notEqual(newMedia.media.hash,pv.media.hash);
  assert.equal((await call('/api/export',{...data,hash:newMedia.hash,mediaHash:newMedia.media.hash,confirm:true})).status,400);
  assert.equal(fs.existsSync(planPath),false);assert.deepEqual(fs.readFileSync(receiptPath),originalReceipt);fs.writeFileSync(cover,coverBytes);
  assert.equal((await call('/api/export',{...data,hash:pv.hash,mediaHash:pv.media.hash,confirm:false})).status,400);
  assert.equal((await call('/api/export',{...data,hash:pv.hash,mediaHash:pv.media.hash,confirm:true})).status,201);
  assert.deepEqual(fs.readFileSync(receiptPath),originalReceipt);assert.deepEqual(fs.readFileSync(planPath),originalPlan);
  assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);
  const missing=await resJson(await call('/api/workspace/distribution',{id:'nonexistent',hash:pv.hash}),200);
  assert.equal(missing.status,'not_exported');
  const pending=await resJson(await call('/api/workspace/distribution',{id:brief.id,hash:pv.hash}),200);
  assert.equal(pending.status,'exported');
  assert.equal((await resJson(await call('/api/workspace/distribution',{id:brief.id,hash:'0'.repeat(64)}),200)).status,'different_version');
  assert.equal((await call('/api/register',{id:brief.id,confirm:true,hash:'0'.repeat(64)})).status,400);
  for(const hash of [undefined,null,'','not-a-hash',42]){
   assert.equal((await call('/api/register',{id:brief.id,confirm:true,hash})).status,400,'registration must require exact reviewed hash');
   assert.equal((await resJson(await call('/api/workspace/distribution',{id:brief.id,hash:pv.hash}),200)).status,'exported');
  }
  // Inject a second-platform write failure into the exact upstream SQLite schema.
  const dbfile=path.join(runtime,'hub.db'),dbUrl=new URL('../../studio/maitian/src/db.mjs',import.meta.url).href;
  const initialize=spawnSync(process.execPath,['--input-type=module','-e',`import {db} from ${JSON.stringify(dbUrl)};db.close();`],{env:{...process.env,MAITIAN_DB:dbfile},encoding:'utf8',windowsHide:true});assert.equal(initialize.status,0,initialize.stderr);
  const fail=new DatabaseSync(dbfile);try{fail.exec("CREATE TRIGGER synthetic_register_failure BEFORE INSERT ON tasks WHEN NEW.platform='xhs' BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END;")}finally{fail.close();}
  assert.equal((await call('/api/register',{id:brief.id,confirm:true,hash:pv.hash})).status,400);
  const rollback=new DatabaseSync(dbfile);try{
   for(const table of ['episodes','snapshots','tasks','logs'])assert.equal(rollback.prepare('SELECT COUNT(*) n FROM '+table).get().n,0,'failed registration must roll back '+table);
   rollback.exec('DROP TRIGGER synthetic_register_failure');
  }finally{rollback.close();}
  assert.equal((await resJson(await call('/api/workspace/distribution',{id:brief.id,hash:pv.hash}),200)).status,'exported');
  // A pre-existing orphan task is not ours to repair or overwrite.
  const orphan=new DatabaseSync(dbfile);try{orphan.prepare('INSERT INTO tasks(episode_id,platform,state) VALUES (?,?,?)').run(brief.id,'xhs','awaiting_user')}finally{orphan.close();}
  assert.equal((await call('/api/register',{id:brief.id,confirm:true,hash:pv.hash})).status,400);
  const retained=new DatabaseSync(dbfile);try{assert.equal(retained.prepare('SELECT state FROM tasks WHERE episode_id=?').get(brief.id).state,'awaiting_user');assert.equal(retained.prepare('SELECT COUNT(*) n FROM episodes').get().n,0);retained.prepare('DELETE FROM tasks WHERE episode_id=?').run(brief.id)}finally{retained.close();}
  const one=await resJson(await call('/api/register',{id:brief.id,confirm:true,hash:pv.hash}),200);
  const two=await resJson(await call('/api/register',{id:brief.id,confirm:true,hash:pv.hash}),200);
  assert.equal(one.duplicate,false);assert.equal(two.duplicate,true);
  assert.equal((await resJson(await call('/api/workspace/distribution',{id:brief.id,hash:pv.hash}),200)).status,'registered');
  assert.deepEqual(await resJson(await call('/api/workspace/receipt-history',{id:brief.id,hash:pv.hash,platform:'douyin'}),200),{currentRevision:null,entries:[],nextBeforeRevision:null});
  assert.equal(fs.existsSync(path.join(runtime,'lab-manual-receipts.db')),false);
  assert.equal((await call('/api/export',{...data,hash:pv.hash,mediaHash:pv.media.hash,confirm:true})).status,400);
  const planFile=path.join(dir,'publish.json'),plan=JSON.parse(fs.readFileSync(planFile,'utf8'));plan.name='tampered';fs.writeFileSync(planFile,JSON.stringify(plan));
  assert.equal((await call('/api/workspace/distribution',{id:brief.id,hash:pv.hash})).status,400);
 }finally{await new Promise(r=>srv.close(r));if(path.dirname(path.resolve(runtime))===path.resolve(tmpdir())&&path.basename(runtime).startsWith('xuan-lab-http-'))fs.rmSync(runtime,{recursive:true,force:true});}
});
async function resJson(r,expected){assert.equal(r.status,expected);return r.json()}
