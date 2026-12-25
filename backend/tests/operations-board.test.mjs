import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createLabHandler} from '../../studio/lab/server.mjs';
import {makeConfig} from '../../studio/policy.mjs';
import {templateDraft} from '../../studio/lab/content.mjs';
import {makeMedia} from './media-fixture.mjs';
import {readOpsSummary} from '../src/ops-summary.mjs';
const token='ops-test';
const brief={id:'scheduled-post',topic:'=1+1, "Synthetic"',audience:'Students',goal:'Explain',facts:['Verified synthetic fact'],schedule:'2027-01-02T00:30:00+08:00'};
const choices={douyin:0,xhs:0,bilibili:0},assets={video:'video.mp4',covers:{'3x4':'three.png','4x3':'four.png','16x9':'wide.jpg'}};
test('board aggregates latest drafts and reviewed exports without creating databases; detects missing media, overdue work, platform issues and changed version',async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-ops-')),config=makeConfig(dir,'a'.repeat(48)),dbfile=path.join(dir,'hub.db'),workspaceFile=path.join(dir,'drafts.db'),experimentFile=path.join(dir,'experiments.db'),receiptFile=path.join(dir,'receipts.db');
 const server=http.createServer(createLabHandler({token,projectRoot:config.rootPath,dbfile,workspaceFile,experimentFile,receiptFile,clock:()=>Date.parse('2027-01-01T16:00:00Z')}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 const call=async(route,body,code=200)=>{const res=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(res.status,code);return res.json()};
 const board=()=>call('/api/operations/board',{days:7});
 try{
  let b=await board();assert.equal(b.today,'2027-01-02');assert.equal(b.rows.length,0);
  for(const f of [dbfile,workspaceFile,experimentFile,receiptFile])assert.equal(fs.existsSync(f),false);
  const old={...brief,id:'overdue-post',schedule:'2027-01-01T20:00:00+08:00'};
  await call('/api/workspace/save',{brief:old,draft:templateDraft(old),choices,assets,expectedRevision:0},201);
  const draft=templateDraft(brief),data={brief,draft,choices,assets};
  await call('/api/workspace/save',{...data,expectedRevision:0},201);
  b=await board();assert.equal(b.rows.length,2);
  const exported=await call('/api/operations/export',{days:7});
  assert.equal(exported.count,1);assert.equal(exported.source,'live');
  assert.equal(exported.filename,'xuan-calendar-live-2027-01-02-7d.csv');
  assert.ok(exported.csv.startsWith('\uFEFF'));assert.ok(exported.csv.includes('scheduled-post'));assert.ok(!exported.csv.includes('overdue-post'));assert.ok(!exported.csv.includes(dir));assert.ok(exported.csv.includes("\"'=1+1, \"\"Synthetic\"\"\""));
  const actionExport=await call('/api/operations/export',{days:7,scope:'actions'});
  assert.equal(actionExport.scope,'actions');assert.equal(actionExport.source,'live');
  assert.ok(actionExport.filename.includes('actions'));assert.ok(actionExport.csv.includes('overdue-post'));assert.ok(actionExport.csv.includes('scheduled-post'));
  assert.ok(actionExport.csv.includes('overdue'));assert.ok(actionExport.csv.includes('draft'));assert.ok(actionExport.csv.includes("\"'=1+1, \"\"Synthetic\"\"\""));assert.ok(!actionExport.csv.includes(dir));
  await call('/api/operations/export',{days:7,scope:'bad'},400);
  const denied=await fetch(root+'/api/operations/export',{method:'POST',headers:{Origin:root,'Content-Type':'application/json'},body:JSON.stringify({days:7})});assert.equal(denied.status,403);assert.equal(b.rows.find(r=>r.id===old.id).overdue,true);
  assert.equal(b.rows.find(r=>r.id===old.id).media.state,'missing');assert.equal(b.rows.find(r=>r.id===brief.id).day,'2027-01-02');
  const project=path.join(config.rootPath,brief.id);fs.mkdirSync(project,{recursive:true});makeMedia(project,assets);fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(config));
  const p=await call('/api/preview',{...data,expectedRevision:1});
  await call('/api/export',{...data,expectedRevision:1,hash:p.hash,mediaHash:p.media.hash,confirm:true},201);
  b=await board();assert.equal(b.rows.find(r=>r.id===brief.id).stage,'exported');
  await call('/api/register',{id:brief.id,hash:p.hash,confirm:true});
  b=await board();assert.deepEqual(b.rows.find(r=>r.id===brief.id).manualReceiptProgress,{recorded:[],missing:['bilibili','douyin','xhs']});
  await call('/api/workspace/receipt',{id:brief.id,hash:p.hash,platform:'bilibili',url:'https://www.bilibili.com/video/BV1xx411c7mD?synthetic=1',confirm:true},201);
  b=await board();assert.deepEqual(b.rows.find(r=>r.id===brief.id).manualReceiptProgress,{recorded:['bilibili'],missing:['douyin','xhs']});assert.equal(b.summary.manualReceiptMissing,2);assert.equal(b.summary.manualReceiptRecorded,1);assert.ok(!JSON.stringify(b).includes('BV1xx411c7mD'));assert.ok(b.rows.find(r=>r.id===brief.id).tasks.every(t=>t.state!=='published'));
  const actions=await call('/api/operations/export',{days:7,scope:'actions'});
  assert.ok(actions.csv.includes('manual-setup'));assert.ok(actions.csv.includes('receipt-missing'));
  assert.ok(!actions.csv.includes('BV1xx411c7mD'));assert.ok(!actions.csv.includes('https://'));
  await call('/api/workspace/publication-time',{id:brief.id,hash:p.hash,platform:'bilibili',expectedRevision:1,publishedAt:'2026-12-31T16:00:00Z',confirm:true},201);
  const windowActions=await call('/api/operations/export',{days:7,scope:'actions'});
  assert.ok(windowActions.csv.includes('manual-open'));assert.ok(windowActions.csv.includes('2027-01-01T19:00:00.000Z'));assert.ok(!windowActions.csv.includes('https://'));

  const receipts=new DatabaseSync(receiptFile);try{receipts.prepare('INSERT INTO manual_receipts VALUES (?,?,?,?,?)').run(brief.id,'f'.repeat(64),'douyin','https://www.douyin.com/video/12345678','2027-01-01');}finally{receipts.close()}
  const db=new DatabaseSync(dbfile);try{
   db.prepare("UPDATE tasks SET state='failed' WHERE episode_id=? AND platform='douyin'").run(brief.id);
   db.prepare("UPDATE tasks SET state='awaiting_user' WHERE episode_id=? AND platform='xhs'").run(brief.id);
  }finally{db.close()}
  draft.platforms.douyin.title='Edited after review';
  await call('/api/workspace/save',{...data,expectedRevision:1},201);
  b=await board();const r=b.rows.find(r=>r.id===brief.id);
  assert.equal(r.stage,'registered');assert.deepEqual(r.manualReceiptProgress,{recorded:['bilibili'],missing:['douyin','xhs']});assert.equal(r.versionConflict,true);assert.equal(r.revision,2);
  assert.ok(r.tasks.some(t=>t.state==='failed'));assert.ok(r.tasks.some(t=>t.state==='awaiting_user'));
  assert.equal(r.media.state,'needs_digest_check');
  const f=path.join(project,assets.video),original=fs.readFileSync(f),sameSize=Buffer.from(original);sameSize[0]^=1;fs.writeFileSync(f,sameSize);
  b=await board();assert.equal(b.rows.find(r=>r.id===brief.id).media.state,'needs_digest_check');
  fs.writeFileSync(f,original);
  fs.appendFileSync(path.join(project,assets.video),Buffer.from('change'));
  b=await board();assert.equal(b.rows.find(r=>r.id===brief.id).media.state,'changed');
  assert.equal(b.summary.total,2);assert.equal(b.summary.platformAttention,2);
  // Runtime filename contract matches the public widget adapter.
  fs.copyFileSync(workspaceFile,path.join(dir,'lab-drafts.db'));
  const summary=readOpsSummary('live',dir,Date.parse('2027-01-01T16:00:00Z'));
  assert.deepEqual(summary,{source:'live',total:2,drafts:1,exported:0,attention:2,platformAttention:2,overdue:1,reviewDue:0});
  assert.ok(!JSON.stringify(summary).includes('Synthetic'));
  assert.ok(!JSON.stringify(b).includes(dir));
  fs.writeFileSync(receiptFile,'corrupt');b=await board();assert.ok(b.unavailableSources.includes('manual_receipts'));assert.equal(b.summary.manualReceiptMissing,null);assert.equal(b.summary.manualReviewOpen,null);assert.equal(b.summary.manualReviewMissed,null);assert.equal(b.summary.manualReviewUninitialized,null);assert.equal(b.rows.find(r=>r.id===brief.id).manualReviews,null);assert.equal(b.rows.find(r=>r.id===brief.id).manualReceiptProgress,null);assert.equal(b.rows.find(r=>r.id===brief.id).stage,'registered');
  await call('/api/operations/export',{days:7},409);await call('/api/operations/export',{days:7,scope:'actions'},409);
 }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
test('demo board is synthetic and never exposes or creates local records',async()=>{
 const server=http.createServer(createLabHandler({token,demoOnly:true,clock:()=>Date.parse('2027-01-01T16:00:00Z')}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 try{const res=await fetch(root+'/api/operations/board',{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify({days:7})});assert.equal(res.status,200);const b=await res.json();assert.equal(b.source,'demo');assert.ok(b.rows.length>=3);assert.ok(b.rows.every(r=>r.id.startsWith('demo-')));
 const ex=await fetch(root+'/api/operations/export',{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify({days:7})});assert.equal(ex.status,200);const csv=await ex.json();assert.equal(csv.source,'demo');assert.equal(csv.count,2);assert.ok(csv.filename.includes('demo'));assert.ok(!csv.csv.includes('demo-release'));}
 finally{await new Promise(r=>server.close(r));}
});

test('manually reported publication resolves overdue reminders without asserting platform verification',async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-ops-receipt-')),config=makeConfig(dir,'a'.repeat(48)),dbfile=path.join(dir,'hub.db');
 const now=Date.parse('2027-01-03T16:00:00Z');
 const server=http.createServer(createLabHandler({token,runtimeRoot:dir,projectRoot:config.rootPath,dbfile,clock:()=>now}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 const call=async(route,body,code=200)=>{const res=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(res.status,code);return res.json()};
 const board=()=>call('/api/operations/board',{days:7});
 try{
  const data={brief,draft:templateDraft(brief),choices,assets,expectedRevision:1};
  await call('/api/workspace/save',{...data,expectedRevision:0},201);
  const project=path.join(config.rootPath,brief.id);fs.mkdirSync(project,{recursive:true});makeMedia(project,assets);fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(config));
  const p=await call('/api/preview',data);await call('/api/export',{...data,hash:p.hash,mediaHash:p.media.hash,confirm:true},201);await call('/api/register',{id:brief.id,hash:p.hash,confirm:true});
  const urls={douyin:'https://www.douyin.com/video/123456789',xhs:'https://www.xiaohongshu.com/explore/1234567890abcdef12345678',bilibili:'https://www.bilibili.com/video/BV1xx411c7mD'};
  const receipt=platform=>call('/api/workspace/receipt',{id:brief.id,hash:p.hash,platform,url:urls[platform],confirm:true},201);
  assert.equal((await board()).summary.overdue,1);
  const setXhs=state=>{const db=new DatabaseSync(dbfile);try{db.prepare("UPDATE tasks SET state=? WHERE episode_id=? AND platform='xhs'").run(state,brief.id)}finally{db.close()}};
  setXhs('skipped');
  const skipped=await board();assert.deepEqual(skipped.rows[0].manualReceiptProgress,{recorded:[],missing:['bilibili','douyin']});
  assert.equal(skipped.summary.manualReceiptMissing,2);
  const skippedActions=await call('/api/operations/export',{days:7,scope:'actions'});
  assert.ok(!skippedActions.csv.includes('"receipt-missing","xhs"'));
  setXhs('planned');assert.equal((await board()).summary.manualReceiptMissing,3);
  await receipt('douyin');await receipt('xhs');
  setXhs('skipped');assert.deepEqual((await board()).rows[0].manualReceiptProgress,{recorded:['douyin','xhs'],missing:['bilibili']});
  setXhs('planned');
  assert.equal((await board()).summary.overdue,1);
  await receipt('bilibili');
  const b=await board(),r=b.rows[0];
  assert.equal(r.manualReceiptProgress.recorded.length,3);
  assert.equal(r.overdue,false,'all three manual links recorded, no outstanding publication deadline');
  assert.equal(b.summary.overdue,0);
  assert.ok(r.tasks.every(t=>t.state==='planned'),'upstream state stays unverified');
  const actions=await call('/api/operations/export',{days:7,scope:'actions'});
  assert.ok(!actions.csv.includes('"overdue"'));
  assert.ok(actions.csv.includes('manual-setup'),'manual publication time still needed');
  const widget=readOpsSummary('live',dir,now);
  assert.equal(widget.overdue,0,'widget and workbench agree on overdue count');
  const simulatedHub=new DatabaseSync(dbfile);try{simulatedHub.prepare("UPDATE tasks SET state='failed' WHERE episode_id=? AND platform='douyin'").run(brief.id)}finally{simulatedHub.close()}
  const failed=await board();assert.equal(failed.summary.overdue,0);assert.equal(failed.summary.platformAttention,1);assert.ok(failed.rows[0].flags.includes('platform'));
  const failedActions=await call('/api/operations/export',{days:7,scope:'actions'});assert.ok(failedActions.csv.includes('"failed"'));assert.ok(!failedActions.csv.includes('"overdue"'));
  fs.writeFileSync(path.join(dir,'lab-manual-receipts.db'),'corrupt');
  const unavailable=await board();assert.ok(unavailable.unavailableSources.includes('manual_receipts'));assert.equal(readOpsSummary('live',dir,now),null);
  await call('/api/operations/export',{days:7,scope:'actions'},409);
 }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
