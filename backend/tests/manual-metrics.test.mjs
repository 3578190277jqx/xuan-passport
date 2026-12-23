import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createLabHandler} from '../../studio/lab/server.mjs';
import {makeConfig} from '../../studio/policy.mjs';
import {templateDraft} from '../../studio/lab/content.mjs';
import {makeMedia} from './media-fixture.mjs';

test('manual observations are immutable, receipt-version scoped and never change platform data',async()=>{
 const runtime=fs.mkdtempSync(path.join(tmpdir(),'xuan-metrics-')),cfg=makeConfig(runtime,'a'.repeat(48)),id='metric-test',dir=path.join(cfg.rootPath,id);
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify(cfg));
 const assets={video:'video.mp4',covers:{'3x4':'three.png','4x3':'four.png','16x9':'wide.jpg'}};
 makeMedia(dir,assets);
 const brief={id,topic:'Synthetic content',audience:'Students',goal:'Learn',facts:['Synthetic source'],schedule:'2026-12-01T12:00:00+08:00'};
 const data={brief,draft:templateDraft(brief),choices:{douyin:0,xhs:0,bilibili:0},assets};
 const token='synthetic-metrics';let now=Date.parse('2026-12-23T12:00:00Z');
 const server=http.createServer(createLabHandler({token,runtimeRoot:runtime,clock:()=>now}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 const call=async(route,body,status=200,headers={})=>{const r=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token,...headers},body:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j};
 try{
  const p=await call('/api/preview',data);
  await call('/api/export',{...data,hash:p.hash,mediaHash:p.media.hash,confirm:true},201);
  await call('/api/register',{id,hash:p.hash,confirm:true});
  const ref={id,hash:p.hash,platform:'douyin'},base={...ref,expectedRevision:1,publishedAt:'2026-12-01T04:00:00Z',sampledAt:'2026-12-02T04:00:00Z',metrics:{views:1200,likes:35,comments:10,favorites:null,shares:0},confirm:true};
  await call('/api/workspace/metrics',base,409);
  await call('/api/workspace/publication-time',{...ref,expectedRevision:1,publishedAt:base.publishedAt,confirm:true},409);
  const receipt=await call('/api/workspace/receipt',{...ref,url:'https://www.douyin.com/video/123456789',confirm:true},201);
  await call('/api/workspace/metrics',{...base,confirm:false},400);
  await call('/api/workspace/metrics',{...base,metrics:{...base.metrics,likes:-1}},400);
  await call('/api/workspace/metrics',{...base,sampledAt:'2026-12-01T03:59:00Z'},400);
  await call('/api/workspace/metrics',{...base,sampledAt:'2026-12-24T04:00:00Z'},400);
  await call('/api/workspace/metrics',{...base,publishedAt:'2026-12-01T04:00:00'},400);
  await call('/api/workspace/metrics',base,403,{'x-lab-token':''});
  const board=()=>call('/api/operations/board',{days:7});
  let b=await board();let row=b.rows.find(r=>r.id===id);assert.deepEqual(row.manualReviews,[{platform:'douyin',source:'user_reported',publishedAt:null,windows:[]}]);assert.equal(b.summary.manualReviewUninitialized,1);assert.equal(b.summary.manualReviewOpen,0);
  // Publication can establish review windows before any metrics have been collected.
  const publication={...ref,expectedRevision:1,publishedAt:base.publishedAt,confirm:true};
  await call('/api/workspace/publication-time',{...publication,confirm:false},400);
  await call('/api/workspace/publication-time',{...publication,publishedAt:'2026-12-24T04:00:00Z'},400);
  now=Date.parse('2026-12-02T04:00:00Z');
  assert.equal((await call('/api/workspace/publication-time',publication,201)).created,true);
  assert.equal((await call('/api/workspace/publication-time',publication)).created,false);
  await call('/api/workspace/publication-time',{...publication,publishedAt:'2026-12-01T05:00:00Z'},409);
  const setup=await call('/api/workspace/metrics-list',ref);
  assert.equal(setup.total,0);assert.equal(setup.milestones.publishedAt,'2026-12-01T04:00:00.000Z');
  assert.deepEqual(setup.milestones.windows.map(w=>w.state),['open','waiting','waiting']);
  b=await board();assert.equal(b.summary.manualReviewOpen,1);assert.equal(b.summary.manualReviewUninitialized,0);
  now=Date.parse('2026-12-23T12:00:00Z');
  await call('/api/workspace/metrics',{...base,publishedAt:'2026-12-01T05:00:00Z'},409);
  const saved=await call('/api/workspace/metrics',base,201);
  assert.equal(saved.observation.source,'user_reported');
  assert.equal(saved.observation.metrics.favorites,null);
  assert.equal(saved.observation.ageHours,24);
  assert.equal(saved.observation.interactionRate,null);
  assert.equal((await call('/api/workspace/metrics',base)).created,false);
  await call('/api/workspace/metrics',{...base,metrics:{...base.metrics,views:999}},409);
  const nextSample={...base,sampledAt:'2026-12-04T04:00:00Z',metrics:{views:2000,likes:60,comments:10,favorites:20,shares:10}};
  await call('/api/workspace/metrics',{...nextSample,publishedAt:'2026-12-01T05:00:00Z'},409);
  const next=await call('/api/workspace/metrics',nextSample,201);
  assert.equal(next.observation.interactionRate,5);
  const list=await call('/api/workspace/metrics-list',ref);
  assert.equal(list.currentRevision,1);assert.equal(list.entries.length,2);assert.equal(list.entries[0].sampledAt,next.observation.sampledAt);
  assert.equal(list.milestones.source,'user_reported');
  assert.equal(list.milestones.publishedAt,base.publishedAt.replace('Z','.000Z'));
  assert.deepEqual(list.milestones.windows.map(w=>[w.days,w.state,w.observation?.metrics.views??null]),[[1,'recorded',1200],[3,'recorded',2000],[7,'missed',null]]);
  assert.equal(list.milestones.windows[0].observation.interactionRate,null);
  b=await board();row=b.rows.find(r=>r.id===id);assert.deepEqual(row.manualReviews[0].windows.map(w=>[w.days,w.state]),[[1,'recorded'],[3,'recorded'],[7,'missed']]);assert.equal(b.summary.manualReviewMissed,1);assert.equal(b.summary.manualReviewUninitialized,0);assert.equal(b.summary.reviewDue,0);assert.ok(!JSON.stringify(b).includes('123456789'));assert.ok(!JSON.stringify(row.manualReviews).includes('metrics'));
  now=Date.parse('2026-12-06T04:00:00Z');
  assert.equal((await call('/api/workspace/metrics-list',ref)).milestones.windows[2].state,'waiting');
  now=Date.parse('2026-12-08T00:00:00Z');
  assert.equal((await call('/api/workspace/metrics-list',ref)).milestones.windows[2].state,'open');
  b=await board();assert.equal(b.summary.manualReviewOpen,1);assert.equal(b.summary.manualReviewMissed,0);
  now=Date.parse('2026-12-23T12:00:00Z');
  // New observations outside a review window never stand in for missing data.
  await call('/api/workspace/metrics',{...base,sampledAt:'2026-12-09T04:00:00Z',metrics:{...base.metrics,views:4300}},201);
  const late=await call('/api/workspace/metrics-list',ref);
  assert.equal(late.milestones.windows[2].state,'missed');
  assert.equal(late.milestones.windows[2].observation,null);
  // Nearest sample wins, with deterministic earlier sample as a tie break.
  await call('/api/workspace/metrics',{...base,sampledAt:'2026-12-08T03:00:00Z',metrics:{...base.metrics,views:3900}},201);
  await call('/api/workspace/metrics',{...base,sampledAt:'2026-12-08T05:00:00Z',metrics:{...base.metrics,views:4100}},201);
  const complete=await call('/api/workspace/metrics-list',ref);
  assert.equal(complete.milestones.windows[2].observation.metrics.views,3900);
  assert.equal(complete.milestones.windows[2].observation.ageHours,167);

  await call('/api/workspace/receipt',{...ref,url:'https://www.douyin.com/video/987654321',confirm:true,correction:{expectedUrl:receipt.receipt.url,expectedRevision:1,reason:'replaced_post'}});
  await call('/api/workspace/metrics',nextSample,409);
  await call('/api/workspace/publication-time',publication,409);
  const after=await call('/api/workspace/metrics-list',ref);
  assert.equal(after.currentRevision,2);assert.deepEqual(after.entries,[]);assert.equal(after.priorCount,5);assert.equal(after.milestones,null);
  b=await board();assert.equal(b.summary.manualReviewUninitialized,1);assert.equal(b.summary.manualReviewMissed,0);assert.deepEqual(b.rows.find(r=>r.id===id).manualReviews[0].windows,[]);
  // Compatibility: an observation entered without the new setup still establishes the time.
  const v2={...base,expectedRevision:2};
  await call('/api/workspace/metrics',v2,201);
  const legacy=await call('/api/workspace/metrics-list',ref);
  assert.equal(legacy.total,1);assert.equal(legacy.milestones.windows[0].state,'recorded');
  assert.equal((await call('/api/workspace/publication-time',{...publication,expectedRevision:2})).created,false);
  await call('/api/workspace/publication-time',{...publication,expectedRevision:2,publishedAt:'2026-12-01T05:00:00Z'},409);
  const state=await call('/api/workspace/distribution',{id,hash:p.hash});assert.ok(state.tasks.every(t=>t.state==='planned'));
  const db=new DatabaseSync(path.join(runtime,'hub.db'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM samples').get().n,0)}finally{db.close()}
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));if(path.dirname(path.resolve(runtime))===path.resolve(tmpdir())&&path.basename(runtime).startsWith('xuan-metrics-'))fs.rmSync(runtime,{recursive:true,force:true});}
});
