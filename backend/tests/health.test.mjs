import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
process.env.MAITIAN_CONFIG=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
process.env.MAITIAN_DB=':memory:';
delete process.env.XUAN_SYNC;
delete process.env.XUAN_BADGES;
const {handler,messageBadges}=await import('../src/xuan-monitor.mjs');
const {db}=await import('../src/db.mjs');
const {config}=await import('../src/config.mjs');
const srv=http.createServer(handler);
await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const root='http://127.0.0.1:'+srv.address().port;
const headers={'x-widget-token':config.web.widgetToken};
const get=()=>fetch(root+'/api/health',{headers});
const date=()=>new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
const put=db.prepare('INSERT INTO followers VALUES (?,?,?,?,?,?,?)');
test.after(()=>srv.close());
test('health is authenticated, read-only, and diagnoses missing platform even when widget fails',async()=>{
 assert.equal((await fetch(root+'/api/health')).status,401);
 assert.equal((await fetch(root+'/api/health',{headers,method:'POST'})).status,404);
 put.run(date(),'douyin',0,null,null,'live',new Date().toISOString());
 const r=await get();assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 const j=await r.json();
 assert.equal(j.collection,'paused');
 assert.equal(j.widget,'unavailable');
 assert.equal(j.followers.douyin.state,'fresh');
 assert.equal(j.followers.xhs.state,'missing');
 assert.equal(j.followers.xhs.checkedAt,null);
 assert.equal(j.messages.douyin.state,'missing');
 assert.equal((await fetch(root+'/api/widget',{headers})).status,503);
 assert.equal(JSON.stringify(j).includes(config.web.widgetToken),false);
});
test('health separates stale, expired, invalid, and unavailable message badges without exposing counts',async()=>{
 db.exec('DELETE FROM followers');
 put.run(date(),'douyin',81234,null,null,'live',new Date(Date.now()-13*3600e3).toISOString());
 put.run(date(),'xhs',94567,null,null,'live',new Date(Date.now()-37*3600e3).toISOString());
 messageBadges.set('douyin','99+',Date.now()-31*60000);
 messageBadges.set('xhs',null);
 let j=await(await get()).json();
 assert.equal(j.followers.douyin.state,'stale');
 assert.equal(j.followers.xhs.state,'expired');
 assert.equal(j.messages.douyin.state,'expired');
 assert.equal(j.messages.xhs.state,'unavailable');
 assert.equal(j.widget,'unavailable');
 assert.equal(JSON.stringify(j).includes('81234'),false);
 assert.equal(JSON.stringify(j).includes('94567'),false);
 assert.equal(JSON.stringify(j).includes('99+'),false);
 db.exec('DELETE FROM followers');
 put.run(date(),'douyin',0,null,null,'live','invalid');
 put.run(date(),'xhs',0,null,null,'live',new Date().toISOString());
 j=await(await get()).json();
 assert.equal(j.followers.douyin.state,'invalid');
 assert.equal(j.followers.douyin.checkedAt,null);
 assert.equal(j.followers.xhs.state,'fresh');
 db.exec('DELETE FROM followers');
 put.run(date(),'douyin',0,null,null,'live',new Date().toISOString());
 put.run(date(),'xhs',0,null,null,'live',new Date().toISOString());
 messageBadges.set('douyin','0');
 j=await(await get()).json();
 assert.equal(j.widget,'ready');assert.equal(j.messages.douyin.state,'fresh');
});
test('badge-only mode reports separate collection and can serve badges even with no follower snapshots',async()=>{
 db.exec('DELETE FROM followers');
 process.env.XUAN_BADGES='1';
 try{
  messageBadges.set('douyin','99+');messageBadges.set('xhs',null);
  const j=await(await get()).json();assert.equal(j.collection,'paused');assert.equal(j.badgeCollection,'enabled');assert.equal(j.widget,'unavailable');
  assert.equal((await fetch(root+'/api/messages')).status,401);
  assert.equal((await fetch(root+'/api/messages',{headers,method:'POST'})).status,404);
  const r=await fetch(root+'/api/messages',{headers});assert.equal(r.status,200);
  const m=await r.json();assert.equal(m.douyin.badge,'99+');assert.equal(m.xhs.badge,null);assert.deepEqual(Object.keys(m).sort(),['douyin','xhs']);
  assert.ok(m.douyin.validForSeconds>=1798&&m.douyin.validForSeconds<=1800);
  assert.equal(m.xhs.validForSeconds,0);
  messageBadges.set('douyin','0',Date.now()-29*60000);
  let aged=await(await fetch(root+'/api/messages',{headers})).json();
  assert.equal(aged.douyin.badge,'0');assert.ok(aged.douyin.validForSeconds>=58&&aged.douyin.validForSeconds<=60);
  messageBadges.set('douyin','7',Date.now()-30*60000+500);
  aged=await(await fetch(root+'/api/messages',{headers})).json();
  assert.equal(aged.douyin.validForSeconds,0);
  assert.equal(aged.douyin.badge,null);
  messageBadges.set('douyin','99+',Date.now()-31*60000);
  aged=await(await fetch(root+'/api/messages',{headers})).json();
  assert.equal(aged.douyin.badge,null);assert.equal(aged.douyin.validForSeconds,0);
 }finally{delete process.env.XUAN_BADGES;put.run(date(),'douyin',0,null,null,'live',new Date().toISOString());put.run(date(),'xhs',0,null,null,'live',new Date().toISOString());}
});
test('doctor reports authenticated diagnostic from a synthetic running monitor',async()=>{
 const {stdout}=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url))],{
  env:{...process.env,XUAN_WIDGET_HOST:'127.0.0.1',XUAN_WIDGET_PORT:String(srv.address().port)},timeout:6000
 });
 assert.match(stdout,/Collection: paused/);
 assert.match(stdout,/Widget: ready/);
 assert.match(stdout,/followers \/ douyin: fresh/);
 assert.match(stdout,/messages \/ xhs: unavailable/);
 assert.equal(stdout.includes(config.web.widgetToken),false);
 await assert.rejects(promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url))],{
  env:{...process.env,XUAN_WIDGET_HOST:'example.com'},timeout:6000
 }),e=>e.code===1&&e.stderr.includes('local monitor LAN IP'));
});

test('future badge cannot revive when wall clock catches up across health and message endpoints',async t=>{
 const wall=Date.now(),future=wall+60000;
 messageBadges.set('douyin','99+',future);
 const read=async()=>await(await fetch(root+'/api/messages',{headers})).json();
 assert.equal((await read()).douyin.badge,null);
 t.mock.method(Date,'now',()=>future+1000);
 try{
  const msg=(await read()).douyin,h=await(await get()).json();
  assert.equal(msg.badge,null);assert.equal(msg.validForSeconds,0);
  assert.equal(h.messages.douyin.state,'expired');assert.equal(h.messages.douyin.checkedAt,msg.checkedAt);
 }finally{t.mock.restoreAll();}
});

test('opt-in doctor checks both firmware contracts, redacts payloads and fails unavailable data',async()=>{
 const doctor=(port,args=['--check-widget'])=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url)),...args],{env:{...process.env,XUAN_WIDGET_HOST:'127.0.0.1',XUAN_WIDGET_PORT:String(port)},timeout:10000});
 db.exec('DELETE FROM followers');put.run(date(),'douyin',81234,null,null,'live',new Date().toISOString());put.run(date(),'xhs',94567,null,null,'live',new Date().toISOString());
 db.exec('DELETE FROM account_videos');
 db.prepare('INSERT INTO account_videos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)').run('douyin','synthetic','private-title-fixture','https://example.invalid/post',new Date(Date.now()-3600e3).toISOString(),null,4,0,null,0,'{}',new Date().toISOString());
 const {stdout}=await doctor(srv.address().port);assert.match(stdout,/Widget contract legacy: pass/);assert.match(stdout,/Widget contract schema 2: pass/);
 assert.ok(!stdout.includes('81234')&&!stdout.includes('94567')&&!stdout.includes('private-title-fixture')&&!stdout.includes(config.web.widgetToken));
 db.exec('DELETE FROM account_videos');
 db.exec("DELETE FROM followers WHERE platform='xhs'");
 await assert.rejects(doctor(srv.address().port),e=>e.code===2&&e.stdout.includes('Widget: unavailable')&&e.stderr.includes('HTTP 503'));
 const normal=await doctor(srv.address().port,[]);assert.match(normal.stdout,/Widget: unavailable/);assert.doesNotMatch(normal.stdout,/Widget contract/);
});

test('doctor rejects a previous monitor that advertises health ready but ignores schema 2',async()=>{
 db.exec('DELETE FROM followers');put.run(date(),'douyin',1,null,null,'live',new Date().toISOString());put.run(date(),'xhs',2,null,null,'live',new Date().toISOString());
 const legacy=await(await fetch(root+'/api/widget',{headers})).json(),health=await(await get()).json(),seen=[];
 const old=http.createServer((req,res)=>{seen.push({url:req.url,schema:req.headers['x-widget-schema'],token:req.headers['x-widget-token']});res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/api/health'?health:legacy))});
 await new Promise(r=>old.listen(0,'127.0.0.1',r));
 try{
  await assert.rejects(promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url)),'--check-widget'],{env:{...process.env,XUAN_WIDGET_HOST:'127.0.0.1',XUAN_WIDGET_PORT:String(old.address().port)},timeout:10000}),e=>e.code===2&&e.stdout.includes('Widget contract legacy: pass')&&e.stderr.includes('schema 2')&&!e.stderr.includes(config.web.widgetToken));
  assert.deepEqual(seen.map(r=>[r.url,r.schema]),[['/api/health',undefined],['/api/widget',undefined],['/api/widget','2']]);assert.ok(seen.every(r=>r.token===config.web.widgetToken));
 }finally{await new Promise(r=>old.close(r));}
});
