import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createLabHandler} from '../../studio/lab/server.mjs';
const token='synthetic-catalog-test';
async function withCatalog(fn,demoOnly=false){
 const runtime=fs.mkdtempSync(path.join(tmpdir(),'xuan-catalog-'));
 const projectRoot=path.join(runtime,'projects'),dir=path.join(projectRoot,'test-work');
 fs.mkdirSync(dir,{recursive:true});
 const server=http.createServer(createLabHandler({token,demoOnly,runtimeRoot:runtime}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const root='http://127.0.0.1:'+server.address().port;
 const call=(body,headers={},route='/api/assets/list')=>fetch(root+route,{method:'POST',headers:{Origin:root,'Content-Type':'application/json','x-lab-token':token,...headers},body:JSON.stringify(body)});
 try{await fn({runtime,dir,projectRoot,call})}
 finally{await new Promise(r=>server.close(r));if(path.dirname(path.resolve(runtime))===path.resolve(tmpdir())&&path.basename(runtime).startsWith('xuan-catalog-'))fs.rmSync(runtime,{recursive:true,force:true});}
}
test('catalog lists only bounded local project media candidates without reading content or creating files',async()=>withCatalog(async({runtime,dir,projectRoot,call})=>{
 fs.writeFileSync(path.join(dir,'clip.mp4'),'not a valid video');fs.writeFileSync(path.join(dir,'cover.png'),'fake image');
 fs.writeFileSync(path.join(dir,'empty.jpg'),'');fs.writeFileSync(path.join(dir,'config.json'),'secret');
 fs.writeFileSync(path.join(dir,'bad#name.jpg'),'x');fs.mkdirSync(path.join(dir,'nested'));
 fs.writeFileSync(path.join(dir,'nested','nested.mp4'),'x');
 fs.mkdirSync(path.join(projectRoot,'other'));fs.writeFileSync(path.join(projectRoot,'other','private.mp4'),'x');
 fs.symlinkSync(path.join(projectRoot,'other'),path.join(dir,'linked.mp4'),'junction');
 const before=fs.readdirSync(dir);
 assert.equal((await call({id:'test-work'},{'x-lab-token':''})).status,403);
 assert.equal((await call({id:'test-work'},{Origin:'http://other.example'})).status,403);
 assert.equal((await call({id:'../other'})).status,400);
 let r=await call({id:'missing-project'});assert.equal(r.status,200);assert.equal((await r.json()).state,'missing_project');
 assert.equal(fs.existsSync(path.join(projectRoot,'missing-project')),false);
 r=await call({id:'test-work'});assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.state,'ready');assert.equal(result.truncated,false);
 assert.deepEqual(result.files,[{name:'clip.mp4',kind:'video',size:17},{name:'cover.png',kind:'cover',size:10}]);
 assert.equal(JSON.stringify(result).includes(runtime),false);
 assert.deepEqual(fs.readdirSync(dir),before);
 assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);
 for(let i=0;i<90;i++)fs.writeFileSync(path.join(dir,'clip'+String(i).padStart(2,'0')+'.mp4'),'x');
 r=await call({id:'test-work'});const capped=await r.json();assert.equal(capped.files.length,64);assert.equal(capped.truncated,true);
}));
test('demo catalog cannot disclose live files',async()=>withCatalog(async({dir,call})=>{
 fs.writeFileSync(path.join(dir,'private.mp4'),'x');
 assert.equal((await call({id:'test-work'})).status,403);
},true));

test('explicit asset-folder preparation creates only the selected empty project directory, never overwrites existing contents',async()=>withCatalog(async({runtime,dir,projectRoot,call})=>{
 const prepare=(body,headers={})=>call(body,headers,'/api/assets/prepare'),id='fresh-work',target=path.join(projectRoot,id);
 assert.equal((await call({id})).status,200);assert.equal(fs.existsSync(target),false,'scan remains read only');
 assert.equal((await prepare({id,confirm:true},{'x-lab-token':''})).status,403);
 assert.equal((await prepare({id,confirm:true},{Origin:'http://other.example'})).status,403);
 assert.equal((await prepare({id})).status,400);assert.equal(fs.existsSync(target),false);
 for(const bad of ['../outside','con','com1','Fresh-Work'])assert.equal((await prepare({id:bad,confirm:true})).status,400,bad);
 fs.writeFileSync(path.join(projectRoot,'blocked'),'preserve');assert.equal((await prepare({id:'blocked',confirm:true})).status,400);assert.equal(fs.readFileSync(path.join(projectRoot,'blocked'),'utf8'),'preserve');
 fs.symlinkSync(dir,path.join(projectRoot,'linked'),'junction');assert.equal((await prepare({id:'linked',confirm:true})).status,400);assert.deepEqual(fs.readdirSync(dir),[]);
 let r=await prepare({id,confirm:true});assert.equal(r.status,201);let result=await r.json();assert.deepEqual(result,{id,created:true,location:'projects/'+id});assert.ok(!JSON.stringify(result).includes(runtime));assert.deepEqual(fs.readdirSync(target),[]);
 fs.writeFileSync(path.join(target,'media.mp4'),'fixture');r=await prepare({id,confirm:true});assert.equal(r.status,200);assert.deepEqual(await r.json(),{id,created:false,location:'projects/'+id});assert.equal(fs.readFileSync(path.join(target,'media.mp4'),'utf8'),'fixture');
 const list=await(await call({id})).json();assert.deepEqual(list.files,[{name:'media.mp4',kind:'video',size:7}]);
 assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);assert.equal(fs.existsSync(path.join(runtime,'lab-drafts.db')),false);
}));
test('demo cannot prepare a real asset directory',async()=>withCatalog(async({projectRoot,call})=>{
 assert.equal((await call({id:'demo-must-not-create',confirm:true},{},'/api/assets/prepare')).status,403);
 assert.equal(fs.existsSync(path.join(projectRoot,'demo-must-not-create')),false);
},true));

test('explicit project subfolder browsing returns only selectable relative media paths and never follows links',async()=>withCatalog(async({runtime,dir,projectRoot,call})=>{
 const folder='media/\u89c6\u9891',selected=path.join(dir,'media','\u89c6\u9891');fs.mkdirSync(selected,{recursive:true});
 fs.writeFileSync(path.join(dir,'root.mp4'),'root');fs.writeFileSync(path.join(selected,'clip.mp4'),'clip');fs.writeFileSync(path.join(selected,'cover.png'),'cover');
 fs.mkdirSync(path.join(selected,'deeper'));fs.writeFileSync(path.join(selected,'deeper','not-scanned.mp4'),'x');
 const outside=path.join(projectRoot,'other');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'private.mp4'),'private');
 fs.symlinkSync(outside,path.join(dir,'media','linked'),'junction');fs.symlinkSync(outside,path.join(selected,'linked.mp4'),'junction');
 const root=await(await call({id:'test-work'})).json();assert.deepEqual(root.files,[{name:'root.mp4',kind:'video',size:4}]);
 const response=await call({id:'test-work',folder});assert.equal(response.status,200);const nested=await response.json();assert.deepEqual(nested.files,[{name:folder+'/clip.mp4',kind:'video',size:4},{name:folder+'/cover.png',kind:'cover',size:5}]);assert.equal(nested.state,'ready');assert.ok(!JSON.stringify(nested).includes(runtime));
 for(const invalid of ['../other','/media','media//nested','media/..','media\\nested','C:/media','.hidden','media/con','media/name.','media/name ',3,null])assert.equal((await call({id:'test-work',folder:invalid})).status,400,String(invalid));
 for(const missing of ['media/linked','media/linked/deeper','media/missing']){const r=await call({id:'test-work',folder:missing});assert.equal(r.status,200);assert.deepEqual(await r.json(),{state:'missing_folder',files:[],truncated:false});}
 assert.equal(fs.existsSync(path.join(dir,'media','missing')),false);assert.equal(fs.existsSync(path.join(runtime,'hub.db')),false);
}));
