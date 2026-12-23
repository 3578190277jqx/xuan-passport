import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the browser's actual review handlers with controllable network timing.
// A minimal DOM substitutes only the event and button APIs used by these handlers.
const script=fs.readFileSync(new URL('../../studio/lab/app.js',import.meta.url),'utf8');
function setup(){
 const elements=new Map(),pending=[],downloads=[],blobs=new Map();
 class Element {
  constructor(){this.value='';this.disabled=false;this.checked=false;this._textContent='';this.listeners={};this.children=[];this.isConnected=true;this.classList={toggle(){}};}
  set textContent(v){this._textContent=v;this.children=[];} get textContent(){return this._textContent;}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  fire(type){return Promise.all((this.listeners[type]??[]).map(fn=>fn({target:this})))}
  replaceChildren(...children){this.children=children;} append(...children){this.children.push(...children);} setAttribute(){} checkValidity(){return true} remove(){} click(){if(this.download)downloads.push({filename:this.download,blob:blobs.get(this.href)})}
 }
 const el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 const ctx=vm.createContext({document:{getElementById:el,querySelector:s=>s.startsWith('meta')?{content:s.includes('demo')?'false':'synthetic'}:el('main'),createElement:()=>new Element(),body:new Element()},Blob,URL:{createObjectURL:b=>{const u='blob:'+blobs.size;blobs.set(u,b);return u},revokeObjectURL:u=>blobs.delete(u)},setTimeout:fn=>fn(),register:el('register'),queueMicrotask,MutationObserver:class{observe(){}},Option:class{},fetch:async(route,init)=>{
  const body=JSON.parse(init.body);
  if(['/api/preview','/api/export','/api/register','/api/workspace/distribution','/api/workspace/receipt','/api/workspace/metrics-list'].includes(route))return new Promise(resolve=>pending.push({route,body,resolve:(data,ok=true)=>resolve({ok,json:async()=>data})}));
  const data=route==='/api/experiments/list'?{cards:[]}:route==='/api/workspace/list'?{projects:[]}:{source:'live',summary:{},calendar:[],rows:[]};
  return {ok:true,json:async()=>data};
 }});
 vm.runInContext(script,ctx);
 // The already-generated draft is synthetic; no real account or file is accessed.
 vm.runInContext("brief={id:'synthetic',facts:[]};draft={platforms:{}};drawMedia=()=>{};",ctx);
 const request=route=>{const i=pending.findIndex(p=>p.route===route);assert.notEqual(i,-1,route);return pending.splice(i,1)[0]};
 async function approve(label){
  const completion=el('preview').fire('click');
  request('/api/preview').resolve({hash:label,media:{ok:true,hash:'media-'+label},warnings:[]});
  await completion;el('confirmed').checked=true;await el('confirmed').fire('change');
  assert.equal(el('export').disabled,false);
 }
 async function edit(value){el('video').value=value;await el('video').fire('input')}
 return {el,approve,edit,request,downloads,ctx};
}
test('a delayed export success cannot clear a newer completed review',async()=>{
 const h=setup();await h.approve('old-review');
 const old=h.el('export').fire('click');const response=h.request('/api/export');
 await h.edit('replacement.mp4');await h.approve('new-review');
 const reviewed=h.el('exportstatus').textContent;
 response.resolve({projectId:'synthetic'});await old;
 assert.equal(h.el('confirmed').checked,true);
 assert.equal(h.el('confirmed').disabled,false);
 assert.equal(h.el('export').disabled,false);
 assert.equal(h.el('register').disabled,true);
 assert.equal(h.el('exportstatus').textContent,reviewed);
 const newer=h.el('export').fire('click');const latest=h.request('/api/export');
 assert.equal(latest.body.hash,'new-review');latest.resolve({projectId:'synthetic'});await new Promise(setImmediate);h.request('/api/workspace/distribution').resolve({status:'exported',mediaVerified:true,tasks:[]});await newer;
});
test('a delayed failed export cannot re-enable export for an unreviewed edit',async()=>{
 const h=setup();await h.approve('old-review');
 const old=h.el('export').fire('click');const response=h.request('/api/export');
 await h.edit('replacement.mp4');
 response.resolve({error:'old failure'},false);await old;
 assert.equal(h.el('export').disabled,true);
 assert.equal(h.el('confirmed').disabled,true);
 assert.equal(h.el('exportstatus').textContent,'');
});
test('editing back to the old values still invalidates an in-flight review',async()=>{
 const h=setup();const pending=h.el('preview').fire('click');const response=h.request('/api/preview');
 await h.edit('other.mp4');await h.edit('');
 response.resolve({hash:'obsolete',media:{ok:true,hash:'old-media'},warnings:[]});await pending;
 assert.equal(h.el('confirmed').disabled,true);
 assert.equal(h.el('export').disabled,true);
});
test('approved copy package renders nine readonly fields and cannot reappear after edit',async()=>{
 const h=setup();await h.approve('copy-review');
 const exportDone=h.el('export').fire('click');
 h.request('/api/export').resolve({projectId:'synthetic'});
 await new Promise(setImmediate);
 const pack={reviewHash:'copy-review',schedule:'2026-12-25T01:00:00.000Z',platforms:['douyin','xhs','bilibili'].map(platform=>({platform,title:platform+' title',body:platform+' body',tags:['test'],video:'video.mp4',covers:[{ratio:'3x4',file:'cover.png'}]}))};
 h.request('/api/workspace/distribution').resolve({status:'exported',mediaVerified:true,tasks:[],copyPackage:pack});await exportDone;
 const root=h.el('distributionTasks'),flatten=e=>[e,...e.children.flatMap(flatten)];
 const fields=flatten(root).filter(e=>e.readOnly===true);
 assert.equal(fields.length,9);assert.deepEqual(fields.map(e=>e.value),pack.platforms.flatMap(e=>[e.title,e.body,'#test']));
 const refresh=h.el('refreshDistribution').fire('click'),late=h.request('/api/workspace/distribution');
 await h.edit('changed.mp4');
 late.resolve({status:'exported',mediaVerified:true,tasks:[],copyPackage:pack});await refresh;
 assert.equal(flatten(root).filter(e=>e.readOnly===true).length,0);
 assert.equal(h.el('register').disabled,true);
});

test('download revalidates the exact approved pack and saves only verified text',async()=>{
 const h=setup();await h.approve('download-review');
 const done=h.el('export').fire('click');h.request('/api/export').resolve({projectId:'synthetic'});await new Promise(setImmediate);
 const pack={reviewHash:'download-review',schedule:'2026-12-25T01:00:00.000Z',platforms:['douyin','xhs','bilibili'].map(platform=>({platform,title:platform+' title',body:platform+' body',tags:['test'],video:'video.mp4',covers:[{ratio:'3x4',file:'cover.png'}]}))};
 const result={status:'exported',mediaVerified:true,tasks:[],copyPackage:pack};
 h.request('/api/workspace/distribution').resolve(result);await done;
 const root=h.el('distributionTasks'),flatten=e=>[e,...e.children.flatMap(flatten)];
 const button=flatten(root).find(e=>e.className==='download-copy-package');assert.ok(button);
 const downloading=button.fire('click');assert.equal(button.disabled,true);
 h.request('/api/workspace/distribution').resolve(result);await downloading;
 assert.equal(h.downloads.length,1);assert.equal(h.downloads[0].filename,'synthetic-download-review.txt');
 const content=await h.downloads[0].blob.text();for(const item of pack.platforms){assert.ok(content.includes(item.title));assert.ok(content.includes(item.body));}
 assert.ok(content.includes('video.mp4'));assert.ok(content.includes('cover.png'));assert.ok(content.includes('#test'));assert.ok(content.includes(pack.reviewHash));
 const current=flatten(root).find(e=>e.className==='download-copy-package');
 const invalid=current.fire('click');h.request('/api/workspace/distribution').resolve({status:'exported',mediaVerified:false,tasks:[]});await invalid;
 assert.equal(h.downloads.length,1);assert.equal(flatten(root).filter(e=>e.readOnly===true).length,0);
});
test('an edit while download verification is pending cannot save stale text',async()=>{
 const h=setup();await h.approve('download-review');
 const done=h.el('export').fire('click');h.request('/api/export').resolve({projectId:'synthetic'});await new Promise(setImmediate);
 const pack={reviewHash:'download-review',schedule:'2026-12-25T01:00:00.000Z',platforms:[]};
 const result={status:'exported',mediaVerified:true,tasks:[],copyPackage:pack};
 h.request('/api/workspace/distribution').resolve(result);await done;
 const flatten=e=>[e,...e.children.flatMap(flatten)],button=flatten(h.el('distributionTasks')).find(e=>e.className==='download-copy-package');assert.ok(button);
 const download=button.fire('click');const request=h.request('/api/workspace/distribution');await h.edit('different.mp4');request.resolve(result);await download;
 assert.equal(h.downloads.length,0);assert.equal(flatten(h.el('distributionTasks')).filter(e=>e.className==='download-copy-package').length,0);
});

test('manual receipt requires a user confirmation and does not restore after edit',async()=>{
 const h=setup();await h.approve('receipt-review');
 const done=h.el('export').fire('click');h.request('/api/export').resolve({projectId:'synthetic'});await new Promise(setImmediate);
 const pack={reviewHash:'receipt-review',schedule:'2026-12-25T01:00:00.000Z',platforms:['douyin','xhs','bilibili'].map(platform=>({platform,title:platform,body:'text',tags:[],video:'video.mp4',covers:[]}))};
 const state={status:'registered',mediaVerified:true,tasks:pack.platforms.map(p=>({platform:p.platform,state:'planned'})),copyPackage:pack,manualReceipts:[]};
 h.request('/api/workspace/distribution').resolve(state);await done;
 const flatten=e=>[e,...e.children.flatMap(flatten)],root=h.el('distributionTasks');
 const nodes=flatten(root),url=nodes.find(e=>e.className==='manual-receipt-url'),check=nodes.find(e=>e.className==='manual-receipt-confirm'),save=nodes.find(e=>e.className==='manual-receipt-save');
 assert.ok(url&&check&&save);assert.equal(save.disabled,true);
 url.value='https://www.douyin.com/video/1234567890123456789';await url.fire('input');assert.equal(save.disabled,true);
 check.checked=true;await check.fire('change');assert.equal(save.disabled,false);
 const recording=save.fire('click'),req=h.request('/api/workspace/receipt');
 assert.equal(req.body.confirm,true);assert.equal(req.body.hash,'receipt-review');assert.equal(req.body.platform,'douyin');
 await h.edit('changed.mp4');req.resolve({receipt:{platform:'douyin',url:url.value,source:'user_reported'},created:true});await recording;
 assert.equal(flatten(root).filter(e=>e.className==='manual-receipt-url').length,0);assert.equal(h.el('register').disabled,true);
});

test('reopening a saved reviewed work binds observation controls to its current distribution reference',async()=>{
 const h=setup(),done=vm.runInContext("reconcileDistribution({brief:{id:'synthetic'},hash:'reopened'})",h.ctx);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'douyin',state:'planned'}],manualReceipts:[{platform:'douyin',url:'https://www.douyin.com/video/123456789',recordedAt:'2026-12-01T00:00:00Z',revision:1}]});
 await done;
 const flatten=e=>[e,...e.children.flatMap(flatten)],panel=flatten(h.el('distributionTasks')).find(e=>e.className==='manual-metrics');
 assert.ok(panel);panel.open=true;const loading=panel.fire('toggle');
 const req=h.request('/api/workspace/metrics-list');assert.deepEqual(req.body,{id:'synthetic',hash:'reopened',platform:'douyin'});
 req.resolve({currentRevision:1,entries:[],priorCount:0,total:0});await loading;
 assert.ok(flatten(panel).some(e=>e.textContent.includes('0 条观察')),JSON.stringify(flatten(panel).map(e=>e.textContent)));
});
