import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createLabHandler} from '../../studio/lab/server.mjs';
const token='experiment-test';
const brief={id:'next-content',topic:'Synthetic knowledge base',audience:'Students',goal:'Explain retrieval',facts:['Retrieve source passages','Review results manually'],schedule:'2027-01-01T12:00:00+08:00'};
const choices={douyin:0,xhs:0,bilibili:0};
const assets={video:'video.mp4',covers:{'3x4':'three.png','4x3':'four.png','16x9':'wide.jpg'}};
test('verified comparison becomes one persistent experiment, attached to a next draft without mixing performance into source facts',async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-exp-loop-')),dbfile=path.join(dir,'hub.db'),workspaceFile=path.join(dir,'drafts.db'),experimentFile=path.join(dir,'experiments.db');
 const db=new DatabaseSync(dbfile);
 db.exec("CREATE TABLE tasks(episode_id TEXT,platform TEXT,state TEXT,published_at TEXT);CREATE TABLE samples(ts TEXT,episode_id TEXT,platform TEXT,views INTEGER,likes INTEGER,comments INTEGER,favorites INTEGER,shares INTEGER);");
 const task=db.prepare('INSERT INTO tasks VALUES (?,?,?,?)'),sample=db.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?,?,?)');
 task.run('old','douyin','published','2026-01-01T00:00:00Z');task.run('recent','douyin','published','2026-01-05T00:00:00Z');
 sample.run('2026-01-02T00:00','old','douyin',1200,35,10,15,0);sample.run('2026-01-06T00:00','recent','douyin',1300,60,10,20,14);db.close();
 let server,root,now=Date.parse('2026-01-06T00:00:00Z');
 async function start(demoOnly=false){server=http.createServer(createLabHandler({token,demoOnly,projectRoot:path.join(dir,'projects'),dbfile,workspaceFile,experimentFile,clock:()=>now}));await new Promise(r=>server.listen(0,'127.0.0.1',r));root='http://127.0.0.1:'+server.address().port;}
 async function stop(){await new Promise(r=>server.close(r));server=null;}
 async function call(route,body,code=200){const res=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(res.status,code);return res.json();}
 try{
  await start();
  const r=await call('/api/compare',{mode:'live',before:'old',after:'recent',days:1});
  const observed=r.platforms.find(p=>p.platform==='douyin');
  assert.ok(/^[a-f0-9]{64}$/.test(observed.experimentKey));
  const payload={before:'old',after:'recent',days:1,platform:'douyin',key:observed.experimentKey};
  await call('/api/experiments/capture',{...payload,key:'0'.repeat(64)},409);
  await call('/api/experiments/capture',{...payload,platform:'xhs'},400);
  now=Date.parse('2026-01-05T23:59:59Z');
  const early=await call('/api/compare',{mode:'live',before:'old',after:'recent',days:1});
  assert.equal(early.platforms.find(p=>p.platform==='douyin').status,'insufficient');
  await call('/api/experiments/capture',payload,400);
  assert.equal(fs.existsSync(experimentFile),false);
  now=Date.parse('2026-01-06T00:00:00Z');
  const one=await call('/api/experiments/capture',payload,201);
  const two=await call('/api/experiments/capture',payload);assert.equal(one.card.id,two.card.id);assert.equal(one.card.baseline.views,1300);
  await stop();await start();
  const list=await call('/api/experiments/list',{});assert.equal(list.cards.length,1);
  const linked={...brief,experiment:{id:one.card.id,style:'question'}};
  await call('/api/draft',{brief:{...linked,experiment:{id:'0'.repeat(64),style:'question'}},mode:'template'},404);
  await call('/api/draft',{brief:{...linked,id:'recent'},mode:'template'},400);
  const generated=await call('/api/draft',{brief:linked,mode:'template'});
  assert.deepEqual(generated.brief.facts,brief.facts);assert.deepEqual(generated.brief.experiment,linked.experiment);
  assert.equal(generated.experiment.platform,'douyin');
  assert.match(generated.draft.platforms.douyin.hooks[0],/[?？]/);
  assert.ok(!JSON.stringify(generated.draft).includes('1300'));
  const data={brief:generated.brief,draft:generated.draft,choices,assets};
  await call('/api/workspace/save',{...data,expectedRevision:0},201);
  const saved=await call('/api/workspace/load',{id:brief.id});assert.deepEqual(saved.brief.experiment,linked.experiment);
  await call('/api/preview',{...data,expectedRevision:1,choices:{...choices,douyin:1}},400);
  const altered=structuredClone(data);altered.draft.platforms.douyin.hooks[0]='A statement instead of a question.';
  await call('/api/preview',{...altered,expectedRevision:1},400);
  await stop();await start(true);
  await call('/api/experiments/list',{},403);await call('/api/experiments/capture',payload,403);
  await call('/api/draft',{brief:linked,mode:'template'},403);
 }finally{if(server)await stop();fs.rmSync(dir,{recursive:true,force:true});}
});

import {makeConfig} from '../../studio/policy.mjs';
import {makeMedia} from './media-fixture.mjs';
import {templateDraft,reviewHash,exportPlan} from '../../studio/lab/content.mjs';
import {registerPlan} from '../../studio/lab/registration.mjs';
test('linked next work only records evaluation after actual same-age publication evidence and freezes baseline',async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-exp-result-')),cfg=makeConfig(dir,'a'.repeat(48)),dbfile=path.join(dir,'hub.db'),experimentFile=path.join(dir,'exp.db');
 fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(cfg));
 const seed={...brief,id:'seed'},seedAssets=assets,seedDir=path.join(cfg.rootPath,seed.id);
 fs.mkdirSync(seedDir,{recursive:true});makeMedia(seedDir,seedAssets);
 exportPlan(cfg.rootPath,seed,templateDraft(seed),choices,assets,reviewHash(seed,templateDraft(seed),choices,assets));
 registerPlan(dir,seed.id);
 const db=new DatabaseSync(dbfile);
 try{
  const t=db.prepare("INSERT INTO tasks(episode_id,platform,state,published_at) VALUES (?,?,?,?)"),s=db.prepare("INSERT INTO samples(ts,episode_id,platform,views,likes,comments,favorites,shares) VALUES (?,?,?,?,?,?,?,?)");
  t.run('old','douyin','published','2026-01-01T00:00:00Z');t.run('recent','douyin','published','2026-01-05T00:00:00Z');
  s.run('2026-01-02T00:00','old','douyin',1200,35,10,15,0);s.run('2026-01-06T00:00','recent','douyin',1300,60,10,20,14);
 }finally{db.close();}
 let now=Date.parse('2026-01-10T01:00:00Z');
 const server=http.createServer(createLabHandler({token,projectRoot:cfg.rootPath,dbfile,experimentFile,clock:()=>now}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 const call=async(route,body,code=200)=>{const res=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(res.status,code);return res.json()};
 try{
  const p=(await call('/api/compare',{mode:'live',before:'old',after:'recent',days:1})).platforms[0];
  const {card}=await call('/api/experiments/capture',{before:'old',after:'recent',days:1,platform:'douyin',key:p.experimentKey},201);
  await call('/api/experiments/evaluate',{id:card.id,candidateId:'seed'},400);
  const linked={...brief,id:'next-content',experiment:{id:card.id,style:'direct'}};
  const candidateDir=path.join(cfg.rootPath,linked.id);fs.mkdirSync(candidateDir,{recursive:true});makeMedia(candidateDir,assets);
  const {draft}=await call('/api/draft',{brief:linked,mode:'template'});
  const data={brief:linked,draft,choices,assets};
  const v=await call('/api/preview',data);
  await call('/api/export',{...data,hash:v.hash,mediaHash:v.media.hash,confirm:true},201);
  await call('/api/register',{id:linked.id,hash:v.hash,confirm:true});
  let r=await call('/api/experiments/evaluate',{id:card.id,candidateId:linked.id});assert.equal(r.status,'waiting');
  let board=await call('/api/operations/board',{days:7});assert.equal(board.rows.find(r=>r.id===linked.id).review.state,'waiting_publication');assert.equal(board.rows.find(r=>r.id==='seed').stage,'registered');assert.equal(board.rows.find(r=>r.id==='seed').revision,null);
  const live=new DatabaseSync(dbfile);
  try{
   live.prepare("UPDATE tasks SET state='published',published_at=? WHERE episode_id=? AND platform=?").run('2026-01-09T00:00:00Z',linked.id,'douyin');
   live.prepare("INSERT INTO samples(ts,episode_id,platform,views,likes,comments,favorites,shares) VALUES (?,?,?,?,?,?,?,?)").run('2026-01-10T00:00',linked.id,'douyin',1400,90,10,20,20);
  }finally{live.close()}
  board=await call('/api/operations/board',{days:7});assert.equal(board.rows.find(r=>r.id===linked.id).review.state,'due');assert.equal(board.rows.find(r=>r.id===linked.id).review.dueAt,'2026-01-10T00:00:00.000Z');
  now=Date.parse('2026-01-09T23:59:59Z');
  r=await call('/api/experiments/evaluate',{id:card.id,candidateId:linked.id});assert.equal(r.status,'waiting');
  assert.equal((await call('/api/experiments/list',{})).cards[0].results.length,0);
  now=Date.parse('2026-01-10T00:00:00Z');
  r=await call('/api/experiments/evaluate',{id:card.id,candidateId:linked.id},201);
  board=await call('/api/operations/board',{days:7});assert.equal(board.rows.find(r=>r.id===linked.id).review.state,'saved');
  assert.equal(r.result.deltaRatePoints,2);assert.equal(r.result.style,'direct');assert.equal(r.result.status,'observed');
  const again=await call('/api/experiments/evaluate',{id:card.id,candidateId:linked.id});assert.equal(again.result.id,r.result.id);
  const list=await call('/api/experiments/list',{});assert.equal(list.cards[0].results.length,1);
  const changed=new DatabaseSync(dbfile);try{changed.prepare("UPDATE samples SET likes=61 WHERE episode_id='recent' AND platform='douyin'").run();}finally{changed.close();}
  const mismatch=await call('/api/experiments/evaluate',{id:card.id,candidateId:linked.id});assert.equal(mismatch.status,'baseline_changed');
  assert.equal((await call('/api/experiments/list',{})).cards[0].results.length,1);
 }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});

test('local model receives only the experimental platform and style, not experiment identifier or historical result numbers',async()=>{
 const {generateDraft}=await import('../../studio/lab/content.mjs');
 const exp={id:'a'.repeat(64),style:'question'},linked={...brief,experiment:exp},ctx={id:exp.id,platform:'douyin',style:'question',baselineId:'recent',baselineViews:1300,days:1};
 const fixture=templateDraft(linked,ctx);let prompt;
 const client=async(url,opts)=>{
  if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:'qwen:7b',size:100}]})};
  prompt=JSON.parse(opts.body).prompt;
  return {ok:true,json:async()=>({done:true,response:JSON.stringify({platforms:fixture.platforms})})};
 };
 await generateDraft(linked,'qwen:7b',client,ctx);
 assert.ok(prompt.includes('douyin'));
 assert.ok(prompt.includes('问题式'));
 assert.ok(!prompt.includes(exp.id));
 assert.ok(!prompt.includes('1300'));
});
