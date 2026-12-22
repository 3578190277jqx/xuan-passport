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
  p=await call('/api/preview',data);assert.equal(p.media.ok,false);assert.equal(p.media.rows.find(r=>r.role==='3x4').code,'wrong_ratio');
  fs.writeFileSync(cover,valid);
  p=await call('/api/preview',data);assert.equal(p.media.ok,true);assert.equal(p.media.rows.length,4);assert.ok(p.media.rows[0].durationSec>0);
  const approved=p.media.hash;
  fs.appendFileSync(cover,Buffer.from('changed'));
  await call('/api/export',{...data,hash:p.hash,mediaHash:approved,confirm:true},400);
  fs.writeFileSync(cover,valid);
  await call('/api/export',{...data,hash:p.hash,mediaHash:approved,confirm:true},201);
  fs.appendFileSync(cover,Buffer.from('changed after export'));
  await call('/api/register',{id:brief.id,hash:p.hash,confirm:true},400);
  fs.writeFileSync(cover,valid);
  await call('/api/register',{id:brief.id,hash:p.hash,confirm:true});
  const status=await call('/api/workspace/distribution',{id:brief.id,hash:p.hash});
  assert.equal(status.status,'registered');assert.equal(status.mediaVerified,true);
  assert.deepEqual(status.tasks.map(x=>x.state),['planned','planned','planned']);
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
