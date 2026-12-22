import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../../studio/policy.mjs';
test('studio default is local-only, manual publishing, independent Chrome and no notifications',()=>{
 const c=policy.makeConfig('C:/studio-runtime','a'.repeat(48));
 assert.equal(c.web.host,'127.0.0.1');
 assert.equal(c.web.port,8790);
 assert.equal(c.chromePort,19334);
 assert.deepEqual(c.auto,[]);
 assert.deepEqual(c.manual,['douyin','xhs','bilibili']);
 assert.ok(c.disabled.includes('youtube'));
 assert.doesNotThrow(()=>policy.assertManualConfig(c,'C:/studio-runtime'));
 assert.throws(()=>policy.assertManualConfig({...c,auto:['douyin']},'C:/studio-runtime'));
 assert.throws(()=>policy.assertManualConfig({...c,web:{...c.web,host:'0.0.0.0'}},'C:/studio-runtime'));
 assert.throws(()=>policy.assertManualConfig({...c,chromePort:19333},'C:/studio-runtime'));
});
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
test('a release checkout can reuse an explicitly selected absolute workspace without writing into its source tree',()=>{
 const fallback=path.resolve('studio/runtime'),external=path.join(tmpdir(),'xuan-release-runtime');
 assert.equal(policy.resolveRuntime(fallback,{}),fallback);
 assert.equal(policy.resolveRuntime(fallback,{XUAN_STUDIO_RUNTIME:external}),external);
 assert.throws(()=>policy.resolveRuntime(fallback,{XUAN_STUDIO_RUNTIME:'relative/runtime'}));
 assert.equal(policy.makeConfig(policy.resolveRuntime(fallback,{XUAN_STUDIO_RUNTIME:external}),'a'.repeat(48)).rootPath,path.join(external,'projects'));
});
test('CLI setup in release mode creates only the selected workspace and retains its manual-only policy',()=>{
 const runtime=fs.mkdtempSync(path.join(tmpdir(),'xuan-release-cli-'));
 try{
  const cli=fileURLToPath(new URL('../../studio/cli.mjs',import.meta.url));
  const r=spawnSync(process.execPath,[cli,'setup'],{encoding:'utf8',env:{...process.env,XUAN_STUDIO_RUNTIME:runtime}});
  assert.equal(r.status,0,r.stderr);
  const c=JSON.parse(fs.readFileSync(path.join(runtime,'config.json'),'utf8'));
  assert.doesNotThrow(()=>policy.assertManualConfig(c,runtime));
  assert.equal(fs.existsSync(path.join(runtime,'projects')),true);
  assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);
 }finally{if(path.dirname(path.resolve(runtime))===path.resolve(tmpdir())&&path.basename(runtime).startsWith('xuan-release-cli-'))fs.rmSync(runtime,{recursive:true,force:true});}
});
test('upstream plan registers distinct platform tasks once without Chrome or publish',()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-plan-test-'));
 const base=policy.makeConfig(dir,'a'.repeat(48)),cfg=path.join(dir,'config.json'),dbfile=path.join(dir,'hub.db');
 const project=path.join(base.rootPath,'synthetic');
 fs.mkdirSync(project,{recursive:true});fs.writeFileSync(cfg,JSON.stringify(base));
 fs.writeFileSync(path.join(project,'publish.json'),JSON.stringify({version:1,id:'synthetic-test',name:'Synthetic plan only',schedule:'2027-01-02T12:00:00+08:00',platforms:{douyin:{title:'demo'},xhs:{title:'demo'},youtube:{title:'disabled'}}}));
 const hub=fileURLToPath(new URL('../../studio/maitian/src/hub.mjs',import.meta.url));
 try{
  for(let i=0;i<2;i++){
   const r=spawnSync(process.execPath,[hub,'plan',project],{encoding:'utf8',env:{...process.env,MAITIAN_CONFIG:cfg,MAITIAN_DB:dbfile}});
   assert.equal(r.status,0,r.stderr);
  }
  const db=new DatabaseSync(dbfile,{readOnly:true});
  try{
   assert.equal(db.prepare('SELECT COUNT(*) n FROM episodes').get().n,1);
   const rows=db.prepare('SELECT platform,state FROM tasks ORDER BY platform').all().map(r=>[r.platform,r.state]);
   assert.deepEqual(rows,[['douyin','planned'],['xhs','planned'],['youtube','skipped']]);
  }finally{db.close();}
 }finally{
  if(path.dirname(path.resolve(dir))===path.resolve(tmpdir())&&path.basename(dir).startsWith('xuan-plan-test-'))fs.rmSync(dir,{recursive:true,force:true});
 }
});
