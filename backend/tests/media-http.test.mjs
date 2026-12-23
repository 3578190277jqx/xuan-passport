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
const token='media-test';
const brief={id:'video-test',topic:'Synthetic content',audience:'Students',goal:'Learn',facts:['Synthetic source'],schedule:'2027-01-01T12:00:00+08:00'};
const assets={video:'video.mp4',covers:{'3x4':'three.png','4x3':'four.png','16x9':'wide.jpg'}};
const data={brief,draft:templateDraft(brief),choices:{douyin:0,xhs:0,bilibili:0},assets};
test('media preflight rejects fake and wrong-ratio assets, then detects changed bytes before export and register',async()=>{
 const runtime=fs.mkdtempSync(path.join(tmpdir(),'xuan-media-http-')),cfg=makeConfig(runtime,'a'.repeat(48)),dir=path.join(cfg.rootPath,brief.id);
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify(cfg));
 const server=http.createServer(createLabHandler({token,projectRoot:cfg.rootPath,dbfile:path.join(runtime,'hub.db')}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 const call=async(route,body,status=200)=>{const r=await fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});assert.equal(r.status,status);return r.json()};
 try{
  for(const f of [assets.video,...Object.values(assets.covers)])fs.writeFileSync(path.join(dir,f),'not media');
  let p=await call('/api/preview',data);assert.equal(p.media.ok,false);
  await call('/api/export',{...data,hash:p.hash,confirm:true},400);
  makeMedia(dir,assets);
  const cover=path.join(dir,assets.covers['3x4']),valid=fs.readFileSync(cover);
  fs.copyFileSync(path.join(dir,assets.covers['4x3']),cover);
  p=await call('/api/preview',data);assert.equal(p.media.ok,false);
  const invalid=p.media.rows.find(r=>r.role==='3x4');
  assert.equal(invalid.code,'wrong_ratio');
  assert.equal(invalid.width,320);assert.equal(invalid.height,240);
  assert.equal(invalid.expectedRatio,'3:4');
  assert.deepEqual(invalid.crop,{width:180,height:240});
  assert.equal(p.media.hash,null);assert.equal(p.media.manifest,undefined);
  assert.equal(p.media.rows.find(r=>r.role==='4x3').ok,true);
  fs.writeFileSync(cover,valid);
  p=await call('/api/preview',data);assert.equal(p.media.ok,true);assert.equal(p.media.rows.length,4);assert.ok(p.media.rows[0].durationSec>0);
  const approved=p.media.hash;
  const missing=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.equal(missing.status,'not_exported');assert.equal(missing.copyPackage,undefined);
  fs.appendFileSync(cover,Buffer.from('changed'));
  await call('/api/export',{...data,hash:p.hash,mediaHash:approved,confirm:true},400);
  fs.writeFileSync(cover,valid);
  await call('/api/export',{...data,hash:p.hash,mediaHash:approved,confirm:true},201);
  const exported=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  const copy=exported.copyPackage;
  assert.equal(copy.reviewHash,p.hash);
  assert.equal(copy.schedule,new Date(brief.schedule).toISOString());
  assert.deepEqual(copy.platforms.map(v=>v.platform),['douyin','xhs','bilibili']);
  const plan=JSON.parse(fs.readFileSync(path.join(dir,'publish.json'),'utf8'));
  for(const v of copy.platforms){const original=plan.platforms[v.platform];assert.deepEqual(v,{platform:v.platform,title:original.title,body:original.body??original.desc,tags:original.topics??original.tags,video:plan.video,covers:original.covers.map(ratio=>({ratio,file:plan.covers[ratio]}))});}
  const other=await call('/api/workspace/distribution',{id:brief.id,hash:'0'.repeat(64)});
  assert.equal(other.status,'different_version');assert.equal(other.copyPackage,undefined);
  fs.appendFileSync(cover,Buffer.from('changed after export'));
  const changed=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.equal(changed.mediaVerified,false);assert.equal(changed.copyPackage,undefined);
  await call('/api/register',{id:brief.id,hash:p.hash,confirm:true},400);
  fs.writeFileSync(cover,valid);
  await call('/api/register',{id:brief.id,hash:p.hash,confirm:true});
  const status=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.equal(status.status,'registered');assert.equal(status.mediaVerified,true);assert.deepEqual(status.copyPackage,copy);
  assert.deepEqual(status.tasks.map(x=>x.state),['planned','planned','planned']);
  // Creator-reported links are independent of the upstream task state and never fetched.
  const receipt={id:brief.id,hash:p.hash,platform:'douyin',url:'https://www.douyin.com/video/1234567890123456789?tracking=private',confirm:true};
  await call('/api/workspace/receipt',{...receipt,confirm:false},400);
  await call('/api/workspace/receipt',{...receipt,platform:'xhs'},400);
  await call('/api/workspace/receipt',{...receipt,url:'https://www.douyin.com.evil.example/video/1234567890123456789'},400);
  await call('/api/workspace/receipt',{...receipt,url:'https://example.com@www.douyin.com/video/1234567890123456789'},400);
  await call('/api/workspace/receipt',{...receipt,hash:'0'.repeat(64)},409);
  assert.equal(fs.existsSync(path.join(runtime,'lab-manual-receipts.db')),false);
  const saved=await call('/api/workspace/receipt',receipt,201);
  assert.equal(saved.receipt.url,'https://www.douyin.com/video/1234567890123456789');assert.equal(saved.receipt.source,'user_reported');
  const duplicate=await call('/api/workspace/receipt',receipt);assert.equal(duplicate.created,false);
  await call('/api/workspace/receipt',{...receipt,url:'https://www.douyin.com/video/2222222222222222222'},409);
  const withReceipt=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.deepEqual(withReceipt.manualReceipts,[saved.receipt]);assert.ok(withReceipt.tasks.every(t=>t.state==='planned'));
  // A v1 database from the previous release has no correction history table.
  const oldDb=new DatabaseSync(path.join(runtime,'lab-manual-receipts.db'));try{oldDb.exec('DROP TABLE manual_receipt_corrections')}finally{oldDb.close()}
  assert.equal((await call('/api/workspace/distribution',{id:brief.id,hash:p.hash})).manualReceipts[0].revision,1);
  assert.equal(saved.receipt.revision,1);
  const historyReq={id:brief.id,hash:p.hash,platform:'douyin'};
  const emptyHistory=await call('/api/workspace/receipt-history',historyReq);assert.deepEqual(emptyHistory,{currentRevision:1,entries:[],nextBeforeRevision:null});
  const newUrl='https://www.douyin.com/video/2222222222222222222';
  const change={...receipt,url:newUrl,correction:{expectedUrl:saved.receipt.url,expectedRevision:1,reason:'incorrect_link'}};
  await call('/api/workspace/receipt',{...change,confirm:false},400);
  await call('/api/workspace/receipt',{...change,correction:{...change.correction,reason:'unknown'}},400);
  await call('/api/workspace/receipt',{...change,correction:{...change.correction,expectedRevision:2}},409);
  const corrected=await call('/api/workspace/receipt',change);
  assert.equal(corrected.receipt.url,newUrl);assert.equal(corrected.receipt.revision,2);assert.equal(corrected.corrected,true);
  await call('/api/workspace/receipt',change,409);
  const revert=await call('/api/workspace/receipt',{...receipt,correction:{expectedUrl:newUrl,expectedRevision:2,reason:'incorrect_link'}});
  assert.equal(revert.receipt.revision,3);
  await call('/api/workspace/receipt',change,409); // ABA must not allow a stale correction
  const correctedState=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.deepEqual(correctedState.manualReceipts,[revert.receipt]);assert.ok(correctedState.tasks.every(t=>t.state==='planned'));
  const first=await call('/api/workspace/receipt-history',{...historyReq,limit:1});
  assert.equal(first.currentRevision,3);assert.equal(first.entries.length,1);assert.deepEqual(first.entries[0],{revision:3,oldUrl:newUrl,newUrl:saved.receipt.url,reason:'incorrect_link',correctedAt:revert.receipt.recordedAt});assert.equal(first.nextBeforeRevision,3);
  const prior=await call('/api/workspace/receipt-history',{...historyReq,limit:1,beforeRevision:first.nextBeforeRevision});
  assert.equal(prior.entries[0].revision,2);assert.equal(prior.nextBeforeRevision,null);assert.equal(prior.entries[0].oldUrl,saved.receipt.url);
  assert.equal((await call('/api/workspace/receipt-history',{...historyReq,platform:'xhs'})).currentRevision,null);
  await call('/api/workspace/receipt-history',{...historyReq,hash:'0'.repeat(64)},409);
  await call('/api/workspace/receipt-history',{...historyReq,platform:'invalid'},400);
  await call('/api/workspace/receipt-history',{...historyReq,limit:101},400);
  await call('/api/workspace/receipt-history',{...historyReq,beforeRevision:0},400);
  const auditDb=new DatabaseSync(path.join(runtime,'lab-manual-receipts.db'),{readOnly:true});try{
   const history=auditDb.prepare('SELECT revision,old_url,new_url,reason FROM manual_receipt_corrections ORDER BY revision').all();
   assert.deepEqual(history.map(r=>({...r})),[{revision:2,old_url:saved.receipt.url,new_url:newUrl,reason:'incorrect_link'},{revision:3,old_url:newUrl,new_url:saved.receipt.url,reason:'incorrect_link'}]);
  }finally{auditDb.close()}
  fs.appendFileSync(cover,'changed');
  await call('/api/workspace/receipt',{...receipt,platform:'xhs',url:'https://www.xiaohongshu.com/explore/0123456789abcdef01234567'},409);
  fs.writeFileSync(cover,valid);
  const wrongVersion=await call('/api/workspace/distribution',{id:brief.id,hash:'0'.repeat(64)});assert.equal(wrongVersion.manualReceipts,undefined);
  const db=new DatabaseSync(path.join(runtime,'hub.db'));
  try{
   db.prepare('UPDATE tasks SET state=?,published_at=? WHERE episode_id=? AND platform=?').run('published','2027-01-01T04:00:00Z',brief.id,'douyin');
   db.prepare('UPDATE tasks SET state=? WHERE episode_id=? AND platform=?').run('unrecognized_state',brief.id,'xhs');
  }finally{db.close();}
  const next=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.deepEqual(next.tasks.map(x=>x.state),['planned','published','unknown']);
  assert.equal(next.tasks[1].publishedAt,'2027-01-01T04:00:00Z');
  assert.equal(next.tasks[2].publishedAt,null);
 }finally{await new Promise(r=>server.close(r));fs.rmSync(runtime,{recursive:true,force:true});}
});
