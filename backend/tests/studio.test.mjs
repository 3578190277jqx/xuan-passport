import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
process.env.MAITIAN_CONFIG=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
process.env.MAITIAN_DB=':memory:';
const monitor=await import('../src/xuan-monitor.mjs');
const dir=mkdtempSync(path.join(tmpdir(),'xuan-studio-'));
const file=path.join(dir,'hub.db');
const db=new DatabaseSync(file);
db.exec("CREATE TABLE episodes(id TEXT PRIMARY KEY,schedule TEXT); CREATE TABLE tasks(episode_id TEXT,platform TEXT,state TEXT,updated_at TEXT,PRIMARY KEY(episode_id,platform));");
db.prepare('INSERT INTO episodes VALUES (?,?)').run('sample','2027-01-01T00:00:00Z');
const put=db.prepare('INSERT INTO tasks VALUES (?,?,?,?)');
for(const [p,s] of [['douyin','awaiting_user'],['xhs','planned'],['bilibili','published'],['channels','failed'],['x','skipped'],['youtube','scheduled']])put.run('sample',p,s,'2026-12-22T00:00:00Z');
put.run('orphan','xhs','planned','2026-12-22T00:00:00Z');
db.close();
test.after(()=>rmSync(dir,{recursive:true,force:true}));
test('studio is opt-in; nonexistent db never created',()=>{
 assert.equal(typeof monitor.readStudioSummary,'function');
 const missing=path.join(dir,'no.db');
 assert.equal(monitor.readStudioSummary(missing,'demo'),null);
 assert.equal(existsSync(missing),false);
 assert.equal(monitor.readStudioSummary(file,undefined),null);
});
test('read-only studio aggregation excludes skipped/orphan and counts per platform',()=>{
 const result=monitor.readStudioSummary(file,'demo');
 assert.equal(result.source,'demo');
 assert.equal(result.planned,1);
 assert.equal(result.awaiting,1);
 assert.equal(result.published,1);
 assert.equal(result.errors,1);
 assert.equal(result.scheduled,1);
 assert.equal(result.total,5);
 assert.equal(result.unknown,0);
 assert.deepEqual(Object.keys(result).sort(),['awaiting','errors','planned','published','scheduled','source','total','unknown'].sort());
});
test('unknown state is not counted as published and real mode is explicit',()=>{
 const d=new DatabaseSync(file);d.prepare('UPDATE tasks SET state=? WHERE platform=?').run('future-state','xhs');d.close();
 const r=monitor.readStudioSummary(file,'live');assert.equal(r.source,'live');assert.equal(r.unknown,1);assert.equal(r.planned,0);
});
test('authenticated widget carries only aggregate studio state when configured',async()=>{
 const {db}=await import('../src/db.mjs');
 const {config}=await import('../src/config.mjs');
 const http=await import('node:http');
 const now=new Date().toISOString(),day=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
 const put=db.prepare('INSERT INTO followers VALUES (?,?,?,?,?,?,?)');
 for(const p of ['douyin','xhs'])put.run(day,p,1,null,null,'test',now);
 process.env.XUAN_STUDIO_DB=file;process.env.XUAN_STUDIO_MODE='demo';
 const srv=http.createServer(monitor.handler);
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 try{
  const url='http://127.0.0.1:'+srv.address().port+'/api/widget';
  assert.equal((await fetch(url)).status,401);
  const r=await fetch(url,{headers:{'x-widget-token':config.web.widgetToken}});
  assert.equal(r.status,200);
  const j=await r.json();assert.equal(j.studio.source,'demo');assert.equal(j.studio.total,5);
  delete process.env.XUAN_STUDIO_DB;delete process.env.XUAN_STUDIO_MODE;
  const r2=await fetch(url,{headers:{'x-widget-token':config.web.widgetToken}});
  assert.equal((await r2.json()).studio,null);
 }finally{await new Promise(r=>srv.close(r));}
});
