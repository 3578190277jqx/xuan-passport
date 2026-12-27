import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {createLabHandler} from '../../studio/lab/server.mjs';
import {makeConfig} from '../../studio/policy.mjs';
import {makeMedia} from './media-fixture.mjs';
import {checkMaitianOverview} from './maitian-overview-fixture.mjs';

// Cross-process release acceptance: actual monitor CLI + Lab HTTP handler share
// only a temporary synthetic workspace, with no browser or collection enabled.
test('isolated release agrees across Lab, Maitian web and both widget schemas after duplicate registration', {timeout:30000},async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-release-smoke-')),runtime=path.join(dir,'studio'),monitorDir=path.join(dir,'monitor');
 const env={...process.env,MAITIAN_CONFIG:path.join(monitorDir,'config.json'),MAITIAN_DB:path.join(monitorDir,'hub.db'),XUAN_WIDGET_PORT:'0',XUAN_WIDGET_HOST:'127.0.0.1',XUAN_STUDIO_DB:path.join(runtime,'hub.db'),XUAN_STUDIO_MODE:'live',XUAN_OPS_RUNTIME:runtime,XUAN_OPS_MODE:'live'};
 delete env.XUAN_SYNC;delete env.XUAN_BADGES;
 const setup=spawnSync(process.execPath,[fileURLToPath(new URL('../setup.mjs',import.meta.url))],{env,encoding:'utf8',windowsHide:true});
 const cfg=makeConfig(runtime,'a'.repeat(48)),token='synthetic-lab-smoke',brief={id:'synthetic-release',topic:'PRIVATE_SYNTHETIC_TITLE',audience:'Students',goal:'Explain',facts:['Synthetic source only'],schedule:new Date(Date.now()+86400000).toISOString()};
 const assets={video:'media/video.mp4',covers:{'3x4':'media/3x4.png','4x3':'media/4x3.png','16x9':'media/16x9.jpg'}},choices={douyin:0,xhs:1,bilibili:0};
 let lab,monitor,closed,root;
 try{
  assert.equal(setup.status,0,setup.stderr);const monitorCfg=JSON.parse(fs.readFileSync(env.MAITIAN_CONFIG,'utf8'));
  assert.equal(monitorCfg.chromeProfile,path.join(monitorDir,'chrome-profile'));
  const followers=new DatabaseSync(env.MAITIAN_DB);try{
   followers.exec('CREATE TABLE followers (day TEXT, platform TEXT, total INTEGER, gain INTEGER, loss INTEGER, source TEXT, collected_at TEXT, PRIMARY KEY(day,platform))');
   const now=new Date().toISOString(),day=new Date(Date.now()+8*3600e3).toISOString().slice(0,10),put=followers.prepare('INSERT INTO followers VALUES (?,?,?,?,?,?,?)');
   put.run(day,'douyin',2,null,null,'synthetic',now);put.run(day,'xhs',3,null,null,'synthetic',now);
  }finally{followers.close();}
  const project=path.join(cfg.rootPath,brief.id);fs.mkdirSync(cfg.rootPath,{recursive:true});fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify(cfg));
  lab=http.createServer(createLabHandler({token,runtimeRoot:runtime}));await new Promise(r=>lab.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+lab.address().port;
  const call=async(route,body,code=200)=>{const res=await fetch(url+route,{method:'POST',headers:{Origin:url,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(res.status,code,route);return res.json();};
  // Guard the actual child bind even if a later code regression ignores the env.
  const guard="import http from 'node:http';const listen=http.Server.prototype.listen;http.Server.prototype.listen=function(port,host,...args){if(port!==0||host!=='127.0.0.1')throw Error('Unsafe synthetic bind');return listen.call(this,port,host,...args)}";
  monitor=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(guard),fileURLToPath(new URL('../src/xuan-monitor.mjs',import.meta.url)),'--serve'],{env,stdio:['ignore','pipe','pipe'],windowsHide:true});closed=once(monitor,'close');
  let stderr='';monitor.stderr.on('data',b=>stderr+=b);
  const port=await new Promise((resolve,reject)=>{let stdout='';monitor.stdout.on('data',b=>{stdout+=b;const m=stdout.match(/Widget-only server ready 127\.0\.0\.1 (\d+)/);if(m)resolve(Number(m[1]));});monitor.once('error',reject);monitor.once('exit',code=>reject(new Error('Isolated monitor exited '+code+': '+stderr)));});assert.ok(port>0&&port!==8787);root='http://127.0.0.1:'+port;
  const headers={'x-widget-token':monitorCfg.web.widgetToken};
  const get=async(route,modern=false)=>{const r=await fetch(root+route,{headers:modern?{...headers,'x-widget-schema':'2'}:headers});assert.equal(r.status,200,route);const j=await r.json(),text=JSON.stringify(j);assert.ok(!text.includes(brief.topic)&&!text.includes(brief.id)&&!text.includes(monitorCfg.web.widgetToken)&&!text.includes('https://'));return j;};
  const board=()=>call('/api/operations/board',{days:7});
  const compareOps=async()=>{const b=await board(),o=await get('/api/operations');for(const k of ['total','drafts','exported','attention','platformAttention','overdue','reviewDue'])assert.equal(o[k],b.summary[k],k);return b;};
  const empty=await compareOps();assert.equal(empty.summary.total,0);assert.equal((await get('/api/widget')).studio,null);
  assert.equal(fs.existsSync(project),false);await call('/api/assets/prepare',{id:brief.id,confirm:true},201);fs.mkdirSync(path.join(project,'media'));makeMedia(project,assets);
  const catalog=await call('/api/assets/list',{id:brief.id,folder:'media'});assert.equal(catalog.state,'ready');assert.deepEqual(catalog.files.map(x=>x.name).sort(),[assets.video,...Object.values(assets.covers)].sort());
  const d=await call('/api/draft',{brief,mode:'template'}),data={brief:d.brief,draft:d.draft,assets,choices};
  const saved=await call('/api/workspace/save',{...data,expectedRevision:0},201);assert.equal(saved.revision,1);assert.equal((await compareOps()).summary.drafts,1);
  const preview=await call('/api/preview',{...data,expectedRevision:1});assert.equal(preview.media.ok,true);
  await call('/api/export',{...data,expectedRevision:1,hash:preview.hash,mediaHash:preview.media.hash,confirm:false},400);
  await call('/api/export',{...data,expectedRevision:1,hash:preview.hash,mediaHash:preview.media.hash,confirm:true},201);
  assert.equal((await compareOps()).summary.exported,1);assert.equal((await get('/api/widget',true)).studio,null);
  await call('/api/register',{id:brief.id,hash:preview.hash,confirm:false},400);
  assert.equal((await compareOps()).summary.registered,0);
  assert.equal((await get('/api/widget')).studio,null);
  const registered=await call('/api/register',{id:brief.id,hash:preview.hash,confirm:true});assert.equal(registered.duplicate,false);
  assert.equal((await call('/api/register',{id:brief.id,hash:preview.hash,confirm:true})).duplicate,true);
  const b=await compareOps();assert.equal(b.summary.registered,1);assert.equal(b.rows[0].tasks.length,3);assert.ok(b.rows[0].tasks.every(t=>t.state==='planned'));
  assert.deepEqual(b.rows[0].tasks.map(t=>t.platform).sort(),['bilibili','douyin','xhs']);
  await checkMaitianOverview(runtime,brief.id,env);
  await call('/api/workspace/receipt',{id:brief.id,hash:preview.hash,platform:'bilibili',url:'https://www.bilibili.com/video/BV1xx411c7mD',confirm:true},201);
  const afterReceipt=await compareOps();assert.deepEqual(afterReceipt.rows[0].manualReceiptProgress,{recorded:['bilibili'],missing:['douyin','xhs']});assert.ok(afterReceipt.rows[0].tasks.every(t=>t.state==='planned'));
  for(const modern of [false,true]){const w=await get('/api/widget',modern);assert.equal(w.fans.total,5);assert.equal(w.studio.source,'live');assert.equal(w.studio.total,3);assert.equal(w.studio.planned,3);assert.equal(w.studio.published,0);assert.equal(w.widgetSchema,modern?2:undefined);}
  const doctor=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url)),'--check-widget'],{env:{...env,XUAN_WIDGET_PORT:String(port)},timeout:6000,windowsHide:true});assert.match(doctor.stdout,/Widget contract legacy: pass/);assert.match(doctor.stdout,/Widget contract schema 2: pass/);assert.match(doctor.stdout,/Collection: paused/);
  assert.equal(fs.existsSync(monitorCfg.chromeProfile),false);assert.equal(fs.existsSync(cfg.chromeProfile),false);
  monitor.kill();await closed;monitor=null;await assert.rejects(fetch(root+'/api/health',{signal:AbortSignal.timeout(1000)}));
 }finally{if(monitor){monitor.kill();await closed;}if(lab)await new Promise(r=>lab.close(r));if(path.dirname(path.resolve(dir))===path.resolve(tmpdir())&&path.basename(dir).startsWith('xuan-release-smoke-'))fs.rmSync(dir,{recursive:true,force:true});}
});
