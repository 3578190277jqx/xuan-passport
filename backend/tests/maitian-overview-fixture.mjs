// Exercise the pinned "hub web" entry point, including all DB initializers.
// Only generated test media, accounts and a temporary SQLite database are used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertManualConfig} from '../../studio/policy.mjs';

export async function checkMaitianOverview(runtime,expectedId,env){
 const config=JSON.parse(fs.readFileSync(path.join(runtime,'config.json'),'utf8'));
 assertManualConfig(config,runtime);
 assert.equal(config.web.key,'a'.repeat(48));
 // Keep the original CLI config intact. The standalone test server uses an
 // ephemeral port and its optional Chrome health check cannot hit a user profile.
 const file=path.join(runtime,'test-web.json');
 config.web.port=0;
 config.chromePort=1;
 fs.writeFileSync(file,JSON.stringify(config),{flag:'wx'});
 const hub=fileURLToPath(new URL('../../studio/maitian/src/hub.mjs',import.meta.url));
 const child=spawn(process.execPath,[hub,'web'],{
  env:{...env,MAITIAN_CONFIG:file,MAITIAN_DB:path.join(runtime,'hub.db')},
  cwd:path.dirname(path.dirname(hub)),stdio:['ignore','pipe','pipe'],windowsHide:true
 });
 const closed=once(child,'close');
 const timeout=AbortSignal.timeout(7000);
 let output='',errors='';
 child.stderr.on('data',b=>{errors+=b});
 try{
  const port=await new Promise((resolve,reject)=>{
   child.stdout.on('data',b=>{
    output+=b;
    const m=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if(m)resolve(Number(m[1]));
   });
   child.once('error',reject);
   child.once('exit',()=>reject(new Error('Workbench exited: '+errors)));
   timeout.addEventListener('abort',()=>reject(new Error('Workbench timeout: '+errors)),{once:true});
  });
  assert.ok(port>0&&port!==8790);
  const url='http://127.0.0.1:'+port+'/api/overview';
  const request=headers=>fetch(url,{headers,signal:timeout,redirect:'error'});
  const guest=await request({});
  assert.equal(guest.status,401);
  await guest.text();
  const response=await request({cookie:'mt_key='+config.web.key});
  const data=await response.json();
  assert.equal(response.status,200,data.error);
  assert.equal(data.episodes.length,1);
  const episode=data.episodes[0];
  assert.equal(episode.id,expectedId);
  assert.deepEqual(episode.tasks.map(t=>t.platform).sort(),['bilibili','douyin','xhs']);
  assert.ok(episode.tasks.every(t=>t.state==='planned'&&!t.publishedAt));
  assert.deepEqual(data.actions,[]);
 }finally{
  child.kill();
  await closed;
 }
}
