import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

test('the demo CLI can launch on a free loopback port alongside a live Lab', {timeout:10000}, async()=>{
 const child=spawn(process.execPath,[fileURLToPath(new URL('../../studio/lab/server.mjs',import.meta.url)),'--serve','--demo-only','--port=0'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
 const closed=once(child,'close');
 let stderr='';
 child.stderr.on('data',chunk=>stderr+=chunk);
 try{
  const url=await new Promise((resolve,reject)=>{
   let stdout='';
   child.stdout.on('data',chunk=>{
    stdout+=chunk;
    const match=stdout.match(/DEMO ONLY (http:\/\/127\.0\.0\.1:\d+)/);
    if(match)resolve(match[1]);
   });
   child.once('error',reject);
   child.once('exit',code=>reject(new Error('Demo exited '+code+': '+stderr)));
  });
  assert.notEqual(new URL(url).port,'8791','demo must not use the production port');
  const response=await fetch(url);
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/XUAN/);
  assert.match(html,/name="lab-demo" content="true"/);
  const token=html.match(/name="lab-token" content="([^"]+)"/)[1];
  const post=(route,body)=>fetch(url+route,{method:'POST',headers:{Origin:url,'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});
  assert.equal((await post('/api/workspace/list',{})).status,403);
  assert.equal((await post('/api/compare',{mode:'demo'})).status,200);
 }finally{
  child.kill();
  await closed;
 }
});
