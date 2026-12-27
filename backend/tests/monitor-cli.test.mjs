import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawn,spawnSync,execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
let monitor,isolatedListenVerified=false;
const fixtureConfig=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
const isolatedEnv=()=>{
 const env={...process.env,MAITIAN_CONFIG:fixtureConfig,MAITIAN_DB:':memory:',XUAN_WIDGET_HOST:'127.0.0.1',XUAN_WIDGET_PORT:'0'};
 for(const key of ['XUAN_SYNC','XUAN_BADGES','XUAN_STUDIO_DB','XUAN_STUDIO_MODE','XUAN_OPS_RUNTIME','XUAN_OPS_MODE'])delete env[key];
 return env;
};
test('monitor CLI passes the requested isolated port to listen without touching the production port',async t=>{
 const saved=process.env,argv=process.argv,seen=[];
 try{
  process.env=isolatedEnv();process.argv=[...argv,'--serve'];
  // Intercept listen so even the unfixed CLI cannot bind production 8787.
  t.mock.method(http.Server.prototype,'listen',function(port,host){seen.push([port,host]);return this;});
  monitor=await import('../src/xuan-monitor.mjs');
  assert.deepEqual(seen,[[0,'127.0.0.1']]);isolatedListenVerified=true;
 }finally{process.env=saved;process.argv=argv;t.mock.restoreAll();}
});

test('alternate ports require loopback and no collection, while existing endpoint is unchanged',()=>{
 assert.ok(isolatedListenVerified);
 const options=monitor.monitorListenOptions;
 assert.deepEqual(options({}),{port:8787,host:'127.0.0.1',collect:false});
 assert.deepEqual(options({XUAN_WIDGET_HOST:'192.168.0.10',XUAN_SYNC:'1'}),{port:8787,host:'192.168.0.10',collect:true});
 assert.deepEqual(options({XUAN_WIDGET_PORT:'8798'}),{port:8798,host:'127.0.0.1',collect:false});
 for(const port of ['65536','-1','1.5','not-a-port','1e3'])assert.throws(()=>options({XUAN_WIDGET_PORT:port}),/Invalid monitor port/);
 for(const extra of [{XUAN_WIDGET_HOST:'0.0.0.0'},{XUAN_WIDGET_HOST:'192.168.0.10'},{XUAN_SYNC:'1'},{XUAN_BADGES:'1'}])assert.throws(()=>options({XUAN_WIDGET_PORT:'0',...extra}),/disabled collection/);
});

test('actual isolated monitor CLI starts at its announced ephemeral port, doctor verifies both contracts, then closes', {timeout:15000},async()=>{
 assert.ok(isolatedListenVerified,'do not start a CLI until its intercepted bind is verified');
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-monitor-port-')),env={...isolatedEnv(),MAITIAN_DB:path.join(dir,'hub.db')};
 let child,closed;
 try{
  const dbUrl=new URL('../src/db.mjs',import.meta.url).href;
  const seed=spawnSync(process.execPath,['--input-type=module','-e',`import {db} from ${JSON.stringify(dbUrl)};db.exec('CREATE TABLE followers (day TEXT, platform TEXT, total INTEGER, gain INTEGER, loss INTEGER, source TEXT, collected_at TEXT, PRIMARY KEY(day,platform))');const t=new Date().toISOString(),d=new Date(Date.now()+8*3600e3).toISOString().slice(0,10),q=db.prepare('INSERT INTO followers VALUES (?,?,?,?,?,?,?)');q.run(d,'douyin',2,null,null,'live',t);q.run(d,'xhs',3,null,null,'live',t);db.close();`],{env,encoding:'utf8',windowsHide:true});assert.equal(seed.status,0,seed.stderr);
  child=spawn(process.execPath,[fileURLToPath(new URL('../src/xuan-monitor.mjs',import.meta.url)),'--serve'],{env,stdio:['ignore','pipe','pipe'],windowsHide:true});closed=once(child,'close');
  let stderr='';child.stderr.on('data',b=>stderr+=b);
  const port=await new Promise((resolve,reject)=>{let stdout='';child.stdout.on('data',b=>{stdout+=b;const m=stdout.match(/Widget-only server ready 127\.0\.0\.1 (\d+)/);if(m)resolve(Number(m[1]));});child.once('error',reject);child.once('exit',code=>reject(new Error('Isolated monitor exited '+code+': '+stderr)));});
  assert.ok(port>0&&port!==8787);
  const url='http://127.0.0.1:'+port;assert.equal((await fetch(url+'/api/health')).status,401);
  const {stdout}=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../doctor.mjs',import.meta.url)),'--check-widget'],{env:{...env,XUAN_WIDGET_PORT:String(port)},timeout:6000,windowsHide:true});
  assert.match(stdout,/Collection: paused/);assert.match(stdout,/Badge collection: paused/);assert.match(stdout,/Widget contract legacy: pass/);assert.match(stdout,/Widget contract schema 2: pass/);
  child.kill();await closed;child=null;
  await assert.rejects(fetch(url+'/api/health',{signal:AbortSignal.timeout(1000)}));
 }finally{if(child){child.kill();await closed;}if(path.dirname(path.resolve(dir))===path.resolve(tmpdir())&&path.basename(dir).startsWith('xuan-monitor-port-'))fs.rmSync(dir,{recursive:true,force:true});}
});
