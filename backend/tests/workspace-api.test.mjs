import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {workspaceRequest} from '../../studio/lab/workspace.mjs';
import {createLabHandler} from '../../studio/lab/server.mjs';
import {readOpsSummary} from '../src/ops-summary.mjs';
const token='local-test';
const brief={id:'synthetic-draft',topic:'Test topic',audience:'Students',goal:'Learn',facts:['Test fact one','Test fact two'],schedule:'2027-01-01T18:00:00+08:00'};
const choices={douyin:0,xhs:1,bilibili:0};
const assets={video:'video.mp4',covers:{'3x4':'three.png','4x3':'four.png','16x9':'wide.jpg'}};
async function fixture(demoOnly,fn){
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-workspace-'));
 const opts={token,demoOnly,projectRoot:path.join(dir,'projects'),dbfile:path.join(dir,'hub.db'),workspaceFile:path.join(dir,'drafts.db')};
 let server,url;
 async function start(){server=http.createServer(createLabHandler(opts));await new Promise(r=>server.listen(0,'127.0.0.1',r));url='http://127.0.0.1:'+server.address().port;}
 async function stop(){await new Promise(r=>server.close(r));server=null;}
 async function post(route,data,status=200){const r=await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:url,'x-lab-token':token},body:JSON.stringify(data)});assert.equal(r.status,status);return r.json();}
 try{await start();await fn({post,restart:async()=>{await stop();await start()},dir});}
 finally{if(server)await stop();fs.rmSync(dir,{recursive:true,force:true});}
}
test('draft revisions survive restart, history can be read, duplicate save is idempotent and stale edits cannot overwrite',async()=>{
 await fixture(false,async({post,restart,dir})=>{
 const {draft}=await post('/api/draft',{brief,mode:'template'});
 const data={brief,draft,choices,assets};
 const v1=await post('/api/workspace/save',{...data,expectedRevision:0},201);
 assert.equal(v1.revision,1);
 const same=await post('/api/workspace/save',{...data,expectedRevision:1});assert.equal(same.revision,1);
 draft.platforms.douyin.title='Changed title';
 const v2=await post('/api/workspace/save',{...data,expectedRevision:1},201);assert.equal(v2.revision,2);
 await restart();
 const list=await post('/api/workspace/list',{});assert.equal(list.projects.length,1);assert.equal(list.projects[0].revision,2);
 const latest=await post('/api/workspace/load',{id:brief.id});assert.equal(latest.draft.platforms.douyin.title,'Changed title');assert.equal(latest.history.length,2);
 const old=await post('/api/workspace/load',{id:brief.id,revision:1});assert.notEqual(old.draft.platforms.douyin.title,'Changed title');
 await post('/api/workspace/save',{...old,expectedRevision:1},409);
 const restored=await post('/api/workspace/save',{...old,expectedRevision:2},201);assert.equal(restored.revision,3);
 assert.equal(fs.existsSync(path.join(dir,'hub.db')),false);assert.equal(fs.existsSync(path.join(dir,'projects')),false);
 });
});
test('demo mode cannot persist or read local drafts; invalid inputs never create a revision',async()=>{
 await fixture(true,async({post,dir})=>{
 await post('/api/workspace/list',{},403);await post('/api/workspace/load',{id:brief.id},403);
 await post('/api/workspace/save',{brief,expectedRevision:0},403);
 assert.equal(fs.existsSync(path.join(dir,'drafts.db')),false);
 });
 await fixture(false,async({post})=>{
 await post('/api/workspace/save',{brief,expectedRevision:0},400);
 assert.deepEqual((await post('/api/workspace/list',{})).projects,[]);
 await post('/api/workspace/load',{id:'../secret'},400);
 await post('/api/workspace/load',{id:brief.id},404);
 });
});

test('revision comparison is read-only, explicit, and covers source, platform copy, hook selection and media',async()=>{
 await fixture(false,async({post})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  const v1=await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:0},201);
  const next=structuredClone({brief,draft,choices,assets});
  next.brief.goal='Different goal';next.draft.platforms.douyin.title='New title';next.choices.xhs=0;next.assets.covers['3x4']='other.png';
  const v2=await post('/api/workspace/save',{...next,expectedRevision:1},201);
  const result=await post('/api/workspace/diff',{id:brief.id,revision:1});
  assert.equal(result.fromRevision,1);assert.equal(result.toRevision,2);assert.equal(result.fromHash,v1.hash);assert.equal(result.toHash,v2.hash);
  assert.deepEqual(result.changes.map(c=>c.field),['brief.goal','draft.platforms.douyin.title','choices.xhs','assets.covers.3x4']);
  assert.deepEqual(result.changes[0],{field:'brief.goal',before:brief.goal,after:'Different goal'});
  assert.deepEqual((await post('/api/workspace/diff',{id:brief.id,revision:2})).changes,[]);
  await post('/api/workspace/diff',{id:brief.id,revision:99},404);
  await post('/api/workspace/diff',{id:'../escape',revision:1},400);
  await post('/api/workspace/diff',{id:brief.id,revision:0},400);
  assert.equal((await post('/api/workspace/load',{id:brief.id})).latestRevision,2);
 });
 await fixture(true,async({post,dir})=>{await post('/api/workspace/diff',{id:brief.id,revision:1},403);assert.equal(fs.existsSync(path.join(dir,'drafts.db')),false)});
});

test('fork saved revision into a new draft without carrying assets or distribution state',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  const v1=await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:0},201);
  const next=structuredClone(draft);next.platforms.douyin.title='Later title';
  await post('/api/workspace/save',{brief,draft:next,choices,assets,expectedRevision:1},201);
  const request={id:brief.id,revision:1,newId:'new-story',schedule:'2027-01-02T18:00:00+08:00',confirm:true};
  const fork=await post('/api/workspace/fork',request,201);
  assert.equal(fork.id,'new-story');assert.equal(fork.revision,1);assert.notEqual(fork.hash,v1.hash);
  const copy=await post('/api/workspace/load',{id:fork.id});
  assert.deepEqual(copy.draft,draft);assert.deepEqual(copy.choices,choices);
  assert.equal(copy.brief.schedule,'2027-01-02T10:00:00.000Z');
  assert.equal(copy.assets.video,'video.mp4');assert.equal(copy.assets.covers['3x4'],'cover-3x4.png');
  assert.equal(copy.history.length,1);assert.equal((await post('/api/workspace/load',{id:brief.id})).latestRevision,2);
  assert.equal((await post('/api/workspace/distribution',{id:fork.id,hash:fork.hash})).status,'not_exported');
  await post('/api/workspace/fork',request,409);
  await post('/api/workspace/fork',{...request,newId:brief.id},409);
  await post('/api/workspace/fork',{...request,newId:'../bad'},400);
  await post('/api/workspace/fork',{...request,newId:'missing-source',revision:99},404);
  await post('/api/workspace/fork',{...request,newId:'no-confirm',confirm:false},400);
  await post('/api/workspace/fork',{...request,newId:'no-date',schedule:''},400);
  fs.mkdirSync(path.join(dir,'projects','existing-media'),{recursive:true});
  await post('/api/workspace/fork',{...request,newId:'existing-media'},409);
  assert.equal((await post('/api/workspace/list',{})).projects.length,2);
  assert.equal(fs.existsSync(path.join(dir,'projects','new-story')),false);
  assert.equal(fs.existsSync(path.join(dir,'hub.db')),false);
  const hub=new DatabaseSync(path.join(dir,'hub.db'));hub.exec("CREATE TABLE episodes(id TEXT PRIMARY KEY); INSERT INTO episodes VALUES ('old-registered')");hub.close();
  await post('/api/workspace/fork',{...request,newId:'old-registered'},409);
  assert.equal((await post('/api/workspace/list',{})).projects.length,2);
 });
 await fixture(true,async({post,dir})=>{await post('/api/workspace/fork',{},403);assert.equal(fs.existsSync(path.join(dir,'drafts.db')),false)});
});

test('fork detaches a source experiment without editing the source',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  const experiment={id:'a'.repeat(64),style:'direct'};
  workspaceRequest(path.join(dir,'drafts.db'),'save',{brief:{...brief,experiment},draft,choices,assets,expectedRevision:0});
  await post('/api/workspace/fork',{id:brief.id,revision:1,newId:'next-story',schedule:'2027-01-02T18:00:00+08:00',confirm:true},201);
  assert.equal((await post('/api/workspace/load',{id:'next-story'})).brief.experiment,undefined);
  assert.deepEqual((await post('/api/workspace/load',{id:brief.id})).brief.experiment,experiment);
 });
});

test('portable draft backup restores only selected saved content into a fresh project',async()=>{
 await fixture(false,async({post,dir,restart})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:0},201);
  const next=structuredClone(draft);next.platforms.xhs.title='Later title';
  await post('/api/workspace/save',{brief,draft:next,choices,assets,expectedRevision:1},201);
  const backup=await post('/api/workspace/backup',{id:brief.id,revision:1});
  assert.equal(backup.version,1);assert.equal(backup.revision,1);assert.match(backup.digest,/^[a-f0-9]{64}$/);
  assert.deepEqual(backup.content.draft,draft);assert.deepEqual(backup.content.choices,choices);assert.equal(backup.content.assets,undefined);
  assert.equal(JSON.stringify(backup).includes('three.png'),false);
  const request={backup,newId:'recovered-story',schedule:'2027-01-04T18:00:00+08:00',confirm:true};
  const restored=await post('/api/workspace/import-backup',request,201);assert.equal(restored.revision,1);
  await restart();
  const recovered=await post('/api/workspace/load',{id:restored.id});assert.deepEqual(recovered.draft,draft);assert.equal(recovered.brief.schedule,'2027-01-04T10:00:00.000Z');
  assert.equal(recovered.assets.covers['3x4'],'cover-3x4.png');assert.equal(recovered.history.length,1);
  assert.equal((await post('/api/workspace/load',{id:brief.id})).latestRevision,2);
  assert.equal((await post('/api/workspace/distribution',{id:restored.id,hash:restored.hash})).status,'not_exported');
  await post('/api/workspace/import-backup',request,409);
  await post('/api/workspace/import-backup',{...request,newId:'tampered',backup:{...backup,digest:'0'.repeat(64)}},400);
  await post('/api/workspace/import-backup',{...request,newId:'unknown-version',backup:{...backup,version:2}},400);
  await post('/api/workspace/import-backup',{...request,newId:'unconfirmed',confirm:false},400);
  await post('/api/workspace/import-backup',{...request,newId:'../bad'},400);
  fs.mkdirSync(path.join(dir,'projects','existing-media'),{recursive:true});
  await post('/api/workspace/import-backup',{...request,newId:'existing-media'},409);
  assert.equal((await post('/api/workspace/list',{})).projects.length,2);
  assert.equal(fs.existsSync(path.join(dir,'projects','recovered-story')),false);
  const hub=new DatabaseSync(path.join(dir,'hub.db'));hub.exec("CREATE TABLE episodes(id TEXT PRIMARY KEY); INSERT INTO episodes VALUES ('registered-old')");hub.close();
  await post('/api/workspace/import-backup',{...request,newId:'registered-old'},409);
  await post('/api/workspace/import-backup',{...request,newId:'invalid-extra',backup:{...backup,content:{...backup.content,token:'synthetic-secret'}}},400);
  const fresh=path.join(dir,'fresh.db');
  assert.throws(()=>workspaceRequest(fresh,'import-backup',{...request,newId:brief.id}),/new project ID/i);
  assert.equal(fs.existsSync(fresh),false);
 });
 await fixture(true,async({post,dir})=>{await post('/api/workspace/backup',{},403);await post('/api/workspace/import-backup',{},403);assert.equal(fs.existsSync(path.join(dir,'drafts.db')),false)});
});

test('archive is reversible and excludes only unreviewed drafts from active work, including overdue actions',async()=>{
 await fixture(false,async({post,restart,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'}),data={brief,draft,choices,assets};
  const v=await post('/api/workspace/save',{...data,expectedRevision:0},201);
  const req={id:brief.id,expectedRevision:1,confirm:true};
  await post('/api/workspace/archive',{...req,expectedRevision:2},409);
  await post('/api/workspace/archive',{...req,confirm:false},400);
  const a=await post('/api/workspace/archive',req,201);assert.equal(a.archived,true);
  await restart();
  assert.deepEqual((await post('/api/workspace/list',{})).projects,[]);
  const archived=(await post('/api/workspace/list',{archived:true})).projects;
  assert.equal(archived.length,1);assert.equal(archived[0].id,brief.id);assert.equal(archived[0].archivedAt,a.archivedAt);
  assert.equal((await post('/api/operations/board',{days:7})).summary.total,0);
  assert.equal((await post('/api/operations/export',{days:7,scope:'actions'})).count,0);
  fs.copyFileSync(path.join(dir,'drafts.db'),path.join(dir,'lab-drafts.db'));
  assert.equal(readOpsSummary('live',dir).total,0);
  await post('/api/workspace/save',{...data,expectedRevision:1},409);
  await post('/api/preview',data,409);await post('/api/export',{...data,hash:v.hash,confirm:true},409);
  await post('/api/register',{id:brief.id,hash:v.hash,confirm:true},409);
  await post('/api/workspace/restore-archive',{...req,archivedAt:'wrong'},409);
  await post('/api/workspace/restore-archive',{...req,archivedAt:a.archivedAt});
  const recovered=await post('/api/workspace/load',{id:brief.id});assert.equal(recovered.hash,v.hash);assert.equal(recovered.history.length,1);
  assert.equal((await post('/api/operations/board',{days:7})).summary.total,1);
  fs.copyFileSync(path.join(dir,'drafts.db'),path.join(dir,'lab-drafts.db'));
  assert.equal(readOpsSummary('live',dir).total,1);
  assert.deepEqual((await post('/api/workspace/list',{archived:true})).projects,[]);
  const project=path.join(dir,'projects',brief.id);fs.mkdirSync(project,{recursive:true});fs.writeFileSync(path.join(project,'publish.json'),'{}');
  await post('/api/workspace/archive',req,409);assert.equal(fs.existsSync(path.join(project,'publish.json')),true);
  fs.unlinkSync(path.join(project,'publish.json'));const hub=new DatabaseSync(path.join(dir,'hub.db'));hub.exec("CREATE TABLE episodes(id TEXT PRIMARY KEY); INSERT INTO episodes VALUES ('synthetic-draft')");hub.close();
  await post('/api/workspace/archive',req,409);
  assert.equal((await post('/api/workspace/list',{})).projects.length,1);
 });
 await fixture(true,async({post,dir})=>{await post('/api/workspace/archive',{},403);await post('/api/workspace/restore-archive',{},403);assert.equal(fs.existsSync(path.join(dir,'drafts.db')),false)});
});

import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {makeMedia} from './media-fixture.mjs';

test('export waits for an in-flight archive transaction on a separate SQLite connection and cannot export an archived draft',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'}),data={brief,draft,choices,assets};
  await post('/api/workspace/save',{...data,expectedRevision:0},201);
  const project=path.join(dir,'projects',brief.id);
  fs.mkdirSync(project,{recursive:true});makeMedia(project,assets);
  const pv=await post('/api/preview',{...data,expectedRevision:1});assert.equal(pv.media.ok,true);
  const worker=new Worker(`
   const {parentPort,workerData}=require('node:worker_threads');
   const {DatabaseSync}=require('node:sqlite');
   const db=new DatabaseSync(workerData.file);
   db.exec('BEGIN IMMEDIATE');
   db.prepare('INSERT INTO archived_drafts VALUES (?,?,?)').run(workerData.id,1,new Date().toISOString());
   parentPort.postMessage('locked');
   setTimeout(()=>{db.exec('COMMIT');db.close();parentPort.postMessage('committed')},800);
  `,{eval:true,workerData:{file:path.join(dir,'drafts.db'),id:brief.id}});
  const exited=once(worker,'exit');
  try{
   const [ready]=await once(worker,'message');assert.equal(ready,'locked');
   await post('/api/export',{...data,expectedRevision:1,hash:pv.hash,mediaHash:pv.media.hash,confirm:true},409);
   assert.equal(fs.existsSync(path.join(project,'publish.json')),false);
   assert.equal(fs.existsSync(path.join(project,'xuan-review.json')),false);
   assert.equal((await post('/api/workspace/list',{archived:true})).projects.length,1);
  }finally{await exited;}
 });
});

test('stale saved revision cannot preview or export an older tab after another tab saves',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'}),data={brief,draft,choices,assets};
  await post('/api/workspace/save',{...data,expectedRevision:0},201);
  const project=path.join(dir,'projects',brief.id);
  fs.mkdirSync(project,{recursive:true});makeMedia(project,assets);
  const review=await post('/api/preview',{...data,expectedRevision:1});
  assert.equal(review.media.ok,true);
  const newer=structuredClone(data);newer.draft.platforms.douyin.title='Newer saved title';
  await post('/api/workspace/save',{...newer,expectedRevision:1},201);
  await post('/api/export',{...data,expectedRevision:1,hash:review.hash,mediaHash:review.media.hash,confirm:true},409);
  assert.equal(fs.existsSync(path.join(project,'publish.json')),false);
  assert.equal(fs.existsSync(path.join(project,'xuan-review.json')),false);
  await post('/api/preview',{...data,expectedRevision:1},409);
  await post('/api/preview',data,409);
  await post('/api/preview',{...newer,expectedRevision:null},400);
  await post('/api/export',{...data,hash:review.hash,mediaHash:review.media.hash,confirm:true},409);
  const latest=await post('/api/preview',{...newer,expectedRevision:2});
  await post('/api/export',{...newer,expectedRevision:2,hash:latest.hash,mediaHash:latest.media.hash,confirm:true},201);
 });
});

test('draft list is a read-only view of legacy databases, without silently creating archive tables',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:0},201);
  const file=path.join(dir,'drafts.db'),db=new DatabaseSync(file);
  try{db.exec('DROP TABLE archived_drafts');}finally{db.close();}
  const before=fs.readFileSync(file);
  const list=await post('/api/workspace/list',{});assert.equal(list.projects[0].id,brief.id);
  assert.deepEqual((await post('/api/workspace/list',{archived:true})).projects,[]);
  assert.deepEqual(fs.readFileSync(file),before,'listing must not migrate the user database');
 });
});
test('draft history load never creates archive tables and returns a consistent read snapshot',async()=>{
 await fixture(false,async({post,dir})=>{
  const {draft}=await post('/api/draft',{brief,mode:'template'});
  await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:0},201);
  const file=path.join(dir,'drafts.db'),db=new DatabaseSync(file);
  try{db.exec('DROP TABLE archived_drafts');}finally{db.close();}
  const before=fs.readFileSync(file);
  const v=await post('/api/workspace/load',{id:brief.id});
  assert.equal(v.latestRevision,1);assert.equal(v.revision,1);assert.equal(v.history[0].revision,1);
  assert.deepEqual(fs.readFileSync(file),before,'loading must not migrate the user database');
  // An explicit subsequent save may create the table and advance revisions.
  draft.platforms.douyin.title='Revision two';
  await post('/api/workspace/save',{brief,draft,choices,assets,expectedRevision:1},201);
  assert.equal((await post('/api/workspace/load',{id:brief.id})).latestRevision,2);
 });
});
