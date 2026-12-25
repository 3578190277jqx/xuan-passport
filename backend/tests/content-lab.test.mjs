import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {normalizeBrief,templateDraft,validateDraft,reviewHash,exportPlan,generateDraft} from '../../studio/lab/content.mjs';
import {reviewExperiment,publicationTime} from '../../studio/lab/insights.mjs';
const brief={id:'demo-episode',topic:'本地知识库',audience:'AI开发入门学生',goal:'讲清楚步骤',facts:['使用 Ollama 和本地文档','检索后再调用模型'],schedule:'2027-01-05T18:00:00+08:00'};
test('draft has distinct platform variants with source references; invalid references and fields refused',()=>{
 const b=normalizeBrief(brief),d=templateDraft(b);
 assert.equal(d.provider,'template');
 assert.deepEqual(Object.keys(d.platforms),['douyin','xhs','bilibili']);
 assert.equal(new Set(Object.values(d.platforms).map(p=>p.title)).size,3);
 assert.ok(Object.values(d.platforms).every(p=>p.hooks.length===2&&p.factRefs.length>0));
 assert.throws(()=>normalizeBrief({...brief,id:'../oops'}));
 assert.throws(()=>validateDraft(b,{...d,platforms:{...d.platforms,douyin:{...d.platforms.douyin,factRefs:[99]}}}));
 assert.throws(()=>validateDraft(b,{...d,platforms:{...d.platforms,other:d.platforms.douyin}}));
});
test('draft schedules reject nonexistent calendar dates rather than silently moving publication',()=>{
 for(const schedule of ['2027-02-29T08:30+08:00','2027-02-30T00:00:00Z','2027-04-31T12:00:00+08:00','2027-01-01T24:00:00Z','2027-02-28T08:30','2027-02-28 08:30+08:00'])assert.throws(()=>normalizeBrief({...brief,schedule}),/schedule/i,schedule);
 assert.equal(normalizeBrief({...brief,schedule:'2028-02-29T08:30+08:00'}).schedule,'2028-02-29T00:30:00.000Z');
 assert.equal(normalizeBrief({...brief,schedule:'2027-01-01T00:30:00.123+08:00'}).schedule,'2026-12-31T16:30:00.123Z');
});
test('local model request structured response; bad output is rejected without silent template fallback',async()=>{
 const b=normalizeBrief(brief),d=templateDraft(b);
 const requests=[];
 const client=async (url,opts)=>{requests.push({url,opts});if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:'qwen:7b',size:100}]})};return {ok:true,json:async()=>({done:true,response:JSON.stringify({platforms:d.platforms})})};};
 const out=await generateDraft(b,'qwen:7b',client);
 assert.equal(out.provider,'ollama:qwen:7b');
 assert.ok(requests.every(r=>r.url.startsWith('http://127.0.0.1:11434/')));
 assert.equal(JSON.parse(requests[1].opts.body).stream,false);
 await assert.rejects(()=>generateDraft(b,'qwen:cloud',client));
 await assert.rejects(()=>generateDraft(b,'qwen:7b',async u=>u.endsWith('/api/tags')?{ok:true,json:async()=>({models:[{name:'qwen:7b',size:100}]})}:{ok:true,json:async()=>({done:true,response:'{}'})}));
});
test('export requires exact reviewed snapshot and never overwrites publish.json',()=>{
 const root=fs.mkdtempSync(path.join(tmpdir(),'xuan-lab-'));
 try{
  const b=normalizeBrief(brief),d=templateDraft(b),dir=path.join(root,b.id);fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'video.mp4'),'fixture only');
  for(const f of ['3x4.png','4x3.png','16x9.jpg'])fs.writeFileSync(path.join(dir,f),'fixture');
  const assets={video:'video.mp4',covers:{'3x4':'3x4.png','4x3':'4x3.png','16x9':'16x9.jpg'}};
  const choices={douyin:0,xhs:1,bilibili:0};
  const hash=reviewHash(b,d,choices,assets);
  assert.throws(()=>exportPlan(root,b,d,choices,assets,'wrong'));
  assert.throws(()=>exportPlan(root,b,{...d,platforms:{...d.platforms,douyin:{...d.platforms.douyin,body:'modified'}}},choices,assets,hash));
  const p=exportPlan(root,b,d,choices,assets,hash);
  assert.equal(p.version,1);assert.equal(p.platforms.xhs.body,d.platforms.xhs.hooks[1]+'\n'+d.platforms.xhs.body);
  assert.ok(p.platforms.bilibili.desc);assert.ok(p.platforms.bilibili.tags.length);
  assert.throws(()=>exportPlan(root,b,d,choices,assets,hash));
 }finally{if(path.dirname(path.resolve(root))===path.resolve(tmpdir())&&path.basename(root).startsWith('xuan-lab-'))fs.rmSync(root,{recursive:true,force:true});}
});
test('experiments compare actual same-platform age, not schedule or missing metrics',()=>{
 const d=fs.mkdtempSync(path.join(tmpdir(),'xuan-review-')),f=path.join(d,'test.db'),db=new DatabaseSync(f);
 try{
  db.exec("CREATE TABLE tasks(episode_id TEXT,platform TEXT,state TEXT,published_at TEXT);CREATE TABLE samples(ts TEXT,episode_id TEXT,platform TEXT,views INTEGER,likes INTEGER,comments INTEGER,favorites INTEGER,shares INTEGER);");
  const task=db.prepare('INSERT INTO tasks VALUES (?,?,?,?)'),sample=db.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?,?,?)');
  for(const [id,date] of [['a','2026-12-01T00:00:00Z'],['b','2026-12-05T00:00:00Z']])task.run(id,'douyin','published',date);
  sample.run('2026-12-02T00:00','a','douyin',1000,10,10,10,10);
  sample.run('2026-12-06T00:00','b','douyin',1000,30,20,20,10);
  sample.run('2026-12-07T00:00','b','douyin',90000,0,0,0,0);
  task.run('a','xhs','published',null);task.run('b','xhs','published','2026-12-05T00:00:00Z');
  sample.run('2026-12-06T00:00','b','xhs',1000,30,null,10,10);
  db.close();
  const r=reviewExperiment(f,'a','b',1,'demo');
  assert.equal(r.source,'demo');
  const dy=r.platforms.find(p=>p.platform==='douyin');
  assert.equal(dy.before.views,1000);assert.equal(dy.after.views,1000);
  assert.equal(dy.deltaRatePoints,4);assert.equal(dy.status,'comparable');
  assert.equal(r.platforms.find(p=>p.platform==='xhs').status,'insufficient');
  assert.equal(r.platforms.find(p=>p.platform==='bilibili').status,'insufficient');
 }finally{try{db.close()}catch{}if(path.dirname(path.resolve(d))===path.resolve(tmpdir())&&path.basename(d).startsWith('xuan-review-'))fs.rmSync(d,{recursive:true,force:true});}
});
import {makeConfig} from '../../studio/policy.mjs';
import {registerPlan} from '../../studio/lab/registration.mjs';
test('Xuan reviewed plan transfers to actual upstream scheduler, no duplicate platform task',()=>{
 const root=fs.mkdtempSync(path.join(tmpdir(),'xuan-integration-'));
 try{
  const config=makeConfig(root,'a'.repeat(48)),cfg=path.join(root,'config.json'),dbfile=path.join(root,'hub.db');
  const b=normalizeBrief(brief),d=templateDraft(b),dir=path.join(config.rootPath,b.id);fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(cfg,JSON.stringify(config));
  const a={video:'video.mp4',covers:{'3x4':'3x4.png','4x3':'4x3.png','16x9':'16x9.jpg'}},c={douyin:0,xhs:1,bilibili:0};
  for(const f of [a.video,...Object.values(a.covers)])fs.writeFileSync(path.join(dir,f),'synthetic placeholder, never upload');
  exportPlan(config.rootPath,b,d,c,a,reviewHash(b,d,c,a));
  for(let i=0;i<2;i++){const x=registerPlan(root,b.id);assert.equal(x.id,b.id);assert.equal(x.status,'registered');}
  const db=new DatabaseSync(dbfile,{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) n FROM episodes').get().n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE state='planned'").get().n,3);}finally{db.close();}
 }finally{if(path.dirname(path.resolve(root))===path.resolve(tmpdir())&&path.basename(root).startsWith('xuan-integration-'))fs.rmSync(root,{recursive:true,force:true});}
});
test('copy quality gate flags unsupported promises and clickbait without pretending to fact-check',async()=>{
 const {draftWarnings}=await import('../../studio/lab/content.mjs');
 const b=normalizeBrief(brief),d=templateDraft(b);
 assert.equal(draftWarnings(b,d).length,0);
 d.platforms.xhs.title='软件工程学生必看，保证100%成功';
 const w=draftWarnings(b,d);
 assert.ok(w.some(x=>x.platform==='xhs'&&x.kind==='unsupported-promise'));
 assert.ok(w.some(x=>x.platform==='xhs'&&x.kind==='clickbait'));
});
test('next-experiment card is generated only from comparable evidence, not missing data',async()=>{
 const {demoReview}=await import('../../studio/lab/insights.mjs');
 const r=demoReview(),p=r.platforms.find(p=>p.platform==='douyin'),x=r.platforms.find(p=>p.platform==='bilibili');
 assert.equal(p.nextExperiment.variable,'开头风格');assert.equal(p.nextExperiment.metric,'互动率');
 assert.ok(p.nextExperiment.hypothesis.includes('假设'));
 assert.equal(p.nextExperiment.source,'demo');assert.equal(x.nextExperiment,undefined);
});
test('registration refuses a separately edited publish.json, preserving reviewed evidence',()=>{
 const root=fs.mkdtempSync(path.join(tmpdir(),'xuan-reviewed-'));
 try{
  const config=makeConfig(root,'a'.repeat(48)),b=normalizeBrief(brief),d=templateDraft(b),project=path.join(config.rootPath,b.id);
  fs.mkdirSync(project,{recursive:true});fs.writeFileSync(path.join(root,'config.json'),JSON.stringify(config));
  const a={video:'v.mp4',covers:{'3x4':'3.png','4x3':'4.png','16x9':'16.jpg'}},c={douyin:0,xhs:1,bilibili:0};
  for(const f of [a.video,...Object.values(a.covers)])fs.writeFileSync(path.join(project,f),'fixture');
  const hash=reviewHash(b,d,c,a),p=exportPlan(config.rootPath,b,d,c,a,hash);
  const receipt=JSON.parse(fs.readFileSync(path.join(project,'xuan-review.json'),'utf8'));
  assert.equal(receipt.reviewHash,hash);assert.deepEqual(receipt.brief.facts,b.facts);
  p.platforms.xhs.title='tampered after approval';fs.writeFileSync(path.join(project,'publish.json'),JSON.stringify(p));
  assert.throws(()=>registerPlan(root,b.id),/review|integrity/i);
  assert.equal(fs.existsSync(path.join(root,'hub.db')),false);
 }finally{if(path.dirname(path.resolve(root))===path.resolve(tmpdir())&&path.basename(root).startsWith('xuan-reviewed-'))fs.rmSync(root,{recursive:true,force:true});}
});


test('publication evidence rejects impossible dates and partial time while preserving upstream Beijing format',()=>{
 assert.equal(publicationTime('2028-02-29 08:30'),Date.parse('2028-02-29T00:30:00Z'));
 assert.equal(publicationTime('2027-03-01T08:30:00+08:00'),Date.parse('2027-03-01T00:30:00Z'));
 for(const v of ['2027-02-29 08:30','2027-02-30T00:00:00Z','2027-04-31T00:00:00Z','2027-01-01T24:00:00Z','2027-03-01','2027-03-01T00:00:00'])assert.ok(Number.isNaN(publicationTime(v)),v);
});
test('same-age review never turns a date-only or impossible sampling timestamp into comparable evidence',()=>{
 const d=fs.mkdtempSync(path.join(tmpdir(),'xuan-review-')),f=path.join(d,'time.db'),db=new DatabaseSync(f);
 try{
  db.exec("CREATE TABLE tasks(episode_id TEXT,platform TEXT,state TEXT,published_at TEXT);CREATE TABLE samples(ts TEXT,episode_id TEXT,platform TEXT,views INTEGER,likes INTEGER,comments INTEGER,favorites INTEGER,shares INTEGER);");
  const task=db.prepare('INSERT INTO tasks VALUES (?,?,?,?)'),sample=db.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?,?,?)');
  for(const p of ['douyin','xhs','bilibili']){
   task.run('a',p,'published','2027-03-01T00:00:00Z');task.run('b',p,'published','2027-03-05T00:00:00Z');
   sample.run(p==='douyin'?'2027-02-30T00:00':'2027-03-02T00:00','a',p,1000,10,10,10,10);
   sample.run(p==='xhs'?'2027-03-06':'2027-03-06T00:00','b',p,1000,30,20,20,10);
  }
  db.close();
  const r=reviewExperiment(f,'a','b',1,'demo');
  for(const p of ['douyin','xhs']) assert.equal(r.platforms.find(x=>x.platform===p).status,'insufficient',p);
  assert.equal(r.platforms.find(x=>x.platform==='bilibili').status,'comparable');
 }finally{try{db.close()}catch{}if(path.dirname(path.resolve(d))===path.resolve(tmpdir())&&path.basename(d).startsWith('xuan-review-'))fs.rmSync(d,{recursive:true,force:true});}
});

test('regenerated plan digest cannot substitute new content or assets for the approved review',async()=>{
 const {createHash}=await import('node:crypto');
 const {readReviewed}=await import('../../studio/lab/registration.mjs');
 const root=fs.mkdtempSync(path.join(tmpdir(),'xuan-reviewed-'));
 try{
  const config=makeConfig(root,'a'.repeat(48)),b=normalizeBrief(brief),d=templateDraft(b),project=path.join(config.rootPath,b.id);
  fs.mkdirSync(project,{recursive:true});fs.writeFileSync(path.join(root,'config.json'),JSON.stringify(config));
  const a={video:'v.mp4',covers:{'3x4':'3.png','4x3':'4.png','16x9':'16.jpg'}},c={douyin:0,xhs:1,bilibili:0};
  for(const f of [a.video,...Object.values(a.covers),'other.mp4'])fs.writeFileSync(path.join(project,f),'fixture');
  const hash=reviewHash(b,d,c,a),original=exportPlan(config.rootPath,b,d,c,a,hash);
  const planFile=path.join(project,'publish.json'),receiptFile=path.join(project,'xuan-review.json');
  const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
  assert.deepEqual(readReviewed(config.rootPath,b.id).plan,original);
  for(const edit of [p=>p.platforms.xhs.title='unreviewed title',p=>p.video='other.mp4',p=>p.schedule='2027-01-06T10:00:00.000Z',p=>p.platforms.douyin.body='unreviewed copy']){
   const changed=structuredClone(original);edit(changed);
   fs.writeFileSync(planFile,JSON.stringify(changed));
   fs.writeFileSync(receiptFile,JSON.stringify({...receipt,planDigest:createHash('sha256').update(JSON.stringify(changed)).digest('hex')}));
   assert.throws(()=>readReviewed(config.rootPath,b.id),/review|integrity/i);
   assert.throws(()=>registerPlan(root,b.id,hash),/review|integrity/i);
   assert.equal(fs.existsSync(path.join(root,'hub.db')),false);
  }
  fs.writeFileSync(planFile,JSON.stringify(original));fs.writeFileSync(receiptFile,JSON.stringify(receipt));
  assert.equal(readReviewed(config.rootPath,b.id).receipt.reviewHash,hash);
 }finally{if(path.dirname(path.resolve(root))===path.resolve(tmpdir())&&path.basename(root).startsWith('xuan-reviewed-'))fs.rmSync(root,{recursive:true,force:true});}
});
