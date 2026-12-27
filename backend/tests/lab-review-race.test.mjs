import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the browser's actual review handlers with controllable network timing.
// A minimal DOM substitutes only the event and button APIs used by these handlers.
const script=fs.readFileSync(new URL('../../studio/lab/app.js',import.meta.url),'utf8');
function setup({deferOps=false}={}){
 const elements=new Map(),pending=[],downloads=[],blobs=new Map(),calls=[];
 class Element {
  constructor(){this.value='';this.files=[];this.disabled=false;this.checked=false;this._textContent='';this.listeners={};this.children=[];this.isConnected=true;this.classList={toggle(){}};}
  set textContent(v){this._textContent=v;this.children=[];} get textContent(){return this._textContent;}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  fire(type){return Promise.all((this.listeners[type]??[]).map(fn=>fn({target:this})))}
  dispatchEvent(event){this.fire(event.type);return true;}
  replaceChildren(...children){this.children=children;} append(...children){this.children.push(...children);} setAttribute(){} scrollIntoView(){} checkValidity(){return true} remove(){} click(){if(this.download)downloads.push({filename:this.download,blob:blobs.get(this.href)})}
 }
 const el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 const ctx=vm.createContext({document:{getElementById:el,querySelector:s=>s.startsWith('meta')?{content:s.includes('demo')?'false':'synthetic'}:el('main'),createElement:()=>new Element(),body:new Element()},Blob,URL:{createObjectURL:b=>{const u='blob:'+blobs.size;blobs.set(u,b);return u},revokeObjectURL:u=>blobs.delete(u)},setTimeout:fn=>fn(),register:el('register'),queueMicrotask,Event:class{constructor(type){this.type=type}},window:{confirm:()=>true},MutationObserver:class{observe(){}},Option:class{},fetch:async(route,init)=>{
  const body=JSON.parse(init.body);calls.push(route);
  if((deferOps&&route==='/api/operations/board')||['/api/preview','/api/export','/api/register','/api/workspace/distribution','/api/workspace/receipt','/api/workspace/metrics-list','/api/workspace/manual-compare','/api/workspace/publication-time','/api/workspace/metrics','/api/operations/export','/api/workspace/save','/api/workspace/load','/api/compare','/api/experiments/capture','/api/assets/list','/api/assets/prepare'].includes(route))return new Promise(resolve=>pending.push({route,body,resolve:(data,ok=true,status=ok?200:500)=>resolve({ok,status,json:async()=>data})}));
  const data=route==='/api/experiments/list'?{cards:[]}:route==='/api/workspace/list'?{projects:[]}:{source:'live',days:body.days,unavailableSources:[],summary:{},calendar:[],rows:[]};
  return {ok:true,json:async()=>data};
 }});
 el('opsDays').value='7';el('opsFilter').value='all';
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
 return {el,approve,edit,request,downloads,ctx,calls};
}
async function reopenSyntheticDraft(h,state){
 const content={title:'demo',body:'body',hooks:['A','B'],tags:['test'],factRefs:[1]};
 const done=vm.runInContext("loadRevision('synthetic')",h.ctx);
 h.request('/api/workspace/load').resolve({
  revision:1,latestRevision:1,hash:'stored',history:[{revision:1,updatedAt:'2026-10-10T01:00:00Z'}],
  brief:{id:'synthetic',topic:'demo',audience:'test',goal:'test',facts:['fact'],schedule:'2027-01-01T10:00:00Z'},
  draft:{provider:'template',platforms:{douyin:content,xhs:content,bilibili:content}},choices:{douyin:0,xhs:1,bilibili:0},
  assets:{video:'video.mp4',covers:{'3x4':'a.png','4x3':'b.png','16x9':'c.jpg'}}
 });
 await new Promise(setImmediate);
 h.request('/api/workspace/distribution').resolve(state);
 assert.equal(await done,true);
}
test('reloading a reviewed draft offers only the current distribution step, including after registration elsewhere',async()=>{
 const h=setup();
 await reopenSyntheticDraft(h,{status:'exported',mediaVerified:true,tasks:[]});
 assert.doesNotMatch(h.el('libraryStatus').textContent,/需要重新审核/);
 assert.match(h.el('exportstatus').textContent,/可继续登记/);
 assert.equal(h.el('register').disabled,false);
 const boardReads=()=>h.calls.filter(route=>route==='/api/operations/board').length;
 const before=boardReads();
 const done=h.el('refreshDistribution').fire('click');
 assert.equal(h.el('register').disabled,true);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'douyin',state:'planned'}]});
 await done;
 assert.match(h.el('exportstatus').textContent,/已登记/);
 assert.doesNotMatch(h.el('exportstatus').textContent,/可继续登记/);
 assert.equal(h.el('register').disabled,true);
 assert.equal(boardReads(),before+1);
 await h.el('opsRefresh').fire('click');
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'douyin',state:'planned',updatedAt:'2026-12-27T17:15:13.000Z'}]});
 await new Promise(setImmediate);
 assert.ok(h.el('distributionTasks').children.some(e=>/北京时间.*2026.12.28.*01:15:13/.test(e.textContent)));
});
test('changed media, a different reviewed version or failed checks cannot leave an active registration prompt',async()=>{
 const h=setup();
 await reopenSyntheticDraft(h,{status:'exported',mediaVerified:true,tasks:[]});
 for(const [result,notice] of [
  [{status:'exported',mediaVerified:false,tasks:[]},/素材/],
  [{status:'different_version'},/其他版本/],
  [{status:'not_exported'},/尚未导出/],
  [{error:'temporarily offline'},/核对失败/]
 ]){
  const done=h.el('refreshDistribution').fire('click');
  h.request('/api/workspace/distribution').resolve(result,!result.error);
  await done;
  assert.equal(h.el('register').disabled,true);
  assert.match(h.el('exportstatus').textContent,notice);
  assert.doesNotMatch(h.el('exportstatus').textContent,/可继续登记/);
 }
 assert.equal(h.el('refreshDistribution').disabled,false);
});
test('overlapping reads cannot replace registered state with an older pending plan',async()=>{
 const h=setup();
 await reopenSyntheticDraft(h,{status:'exported',mediaVerified:true,tasks:[]});
 const earlier=vm.runInContext('refreshDistribution()',h.ctx),old=h.request('/api/workspace/distribution');
 const latest=vm.runInContext('refreshDistribution()',h.ctx);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'xhs',state:'planned'}]});
 await latest;
 old.resolve({status:'exported',mediaVerified:true,tasks:[]});await earlier;
 assert.equal(h.el('register').disabled,true);
 assert.match(h.el('exportstatus').textContent,/已登记/);
});
test('registration stays disabled until refreshed after an ambiguous response; a changed edit discards the result',async()=>{
 const h=setup();
 await reopenSyntheticDraft(h,{status:'exported',mediaVerified:true,tasks:[]});
 const registration=h.el('register').fire('click');
 const req=h.request('/api/register');
 assert.equal(h.el('refreshDistribution').disabled,true);
 req.resolve({error:'timeout'},false);await registration;
 assert.equal(h.el('register').disabled,true);
 assert.equal(h.el('refreshDistribution').disabled,false);
 const pending=h.el('refreshDistribution').fire('click');
 const state=h.request('/api/workspace/distribution');
 await h.edit('new.mp4');
 state.resolve({status:'exported',mediaVerified:true,tasks:[]});await pending;
 assert.equal(h.el('register').disabled,true);
 assert.equal(h.el('exportstatus').textContent,'');
});

test('a second tab registering the same plan keeps the confirmed status and editing clears it',async()=>{
 const h=setup();
 await reopenSyntheticDraft(h,{status:'exported',mediaVerified:true,tasks:[]});
 assert.match(h.el('stage').textContent,/待登记/);
 const registration=h.el('register').fire('click');
 const request=h.request('/api/register');
 assert.equal(request.body.hash,'stored');assert.equal(request.body.confirm,true);
 await h.el('register').fire('click');
 assert.equal(h.calls.filter(route=>route==='/api/register').length,1);
 request.resolve({duplicate:true});
 await new Promise(setImmediate);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'xhs',state:'planned'}]});
 await registration;
 assert.match(h.el('exportstatus').textContent,/没有重复登记/);
 assert.match(h.el('stage').textContent,/已登记/);
 assert.equal(h.el('register').disabled,true);
 await h.edit('other.mp4');
 assert.doesNotMatch(h.el('stage').textContent,/已登记/);
 assert.equal(h.el('exportstatus').textContent,'');
});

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

test('operations board lets a user select actual current manual review windows without typing IDs or comparing across platforms',async()=>{
 const h=setup();await new Promise(setImmediate);
 const board={source:'live',summary:{},calendar:[],rows:[
  {id:'a',topic:'A',stage:'registered',media:{state:'unchecked'},flags:[],tasks:[{platform:'douyin',state:'planned'}],manualReviews:[{platform:'douyin',publishedAt:'2026-12-20T00:00:00Z',windows:[{days:1,state:'recorded'}]}]},
  {id:'b',topic:'B',stage:'registered',media:{state:'unchecked'},flags:[],tasks:[{platform:'douyin',state:'planned'},{platform:'xhs',state:'planned'}],manualReviews:[{platform:'douyin',publishedAt:'2026-12-20T00:00:00Z',windows:[{days:1,state:'recorded'}]},{platform:'xhs',publishedAt:'2026-12-20T00:00:00Z',windows:[{days:1,state:'recorded'}]}]},
  {id:'c',topic:'C',stage:'registered',media:{state:'unchecked'},flags:[],tasks:[{platform:'douyin',state:'planned'}],manualReviews:[{platform:'douyin',publishedAt:null,windows:[]}]}
 ]};
 h.el('opsFilter').value='all';h.el('manualPlatform').value='douyin';h.el('manualDays').value='1';
 vm.runInContext('operations='+JSON.stringify(board)+';drawOperations()',h.ctx);
 const flatten=e=>[e,...e.children.flatMap(flatten)],lanes=flatten(h.el('opsRows')).filter(e=>e.className==='manual-review-lane');
 const buttons=lane=>flatten(lane).filter(e=>e.className==='manual-compare-select');
 assert.equal(lanes.length,4);assert.equal(buttons(lanes[0]).length,2);assert.equal(buttons(lanes[3]).length,0);
 await buttons(lanes[0])[0].fire('click');await buttons(lanes[1])[1].fire('click');
 assert.equal(h.el('manualBefore').value,'a');assert.equal(h.el('manualAfter').value,'b');assert.equal(h.el('manualPlatform').value,'douyin');
 const comparison=h.el('manualCompare').fire('click'),request=h.request('/api/workspace/manual-compare');assert.deepEqual(request.body,{before:'a',after:'b',platform:'douyin',days:1});
 await buttons(lanes[2])[1].fire('click');
 assert.equal(h.el('manualPlatform').value,'xhs');assert.equal(h.el('manualBefore').value,'');assert.equal(h.el('manualAfter').value,'b');
 const selected=h.el('manualComparison').textContent;
 request.resolve({source:'user_reported',platform:'douyin',days:1,before:{id:'a',state:'recorded'},after:{id:'b',state:'recorded'},comparable:false});await comparison;
 assert.equal(h.el('manualComparison').textContent,selected);assert.equal(h.el('manualComparison').children.length,0);
 vm.runInContext('operations.source="demo";drawOperations()',h.ctx);
 assert.equal(flatten(h.el('opsRows')).filter(e=>e.className==='manual-compare-select').length,0);
});

test('saving an actual publication time refreshes operations review windows automatically',async()=>{
 const h=setup();await new Promise(setImmediate);
 const done=vm.runInContext("reconcileDistribution({brief:{id:'synthetic'},hash:'reopened'})",h.ctx);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'douyin',state:'planned'}],manualReceipts:[{platform:'douyin',url:'https://www.douyin.com/video/123456789',recordedAt:'2026-12-01T00:00:00Z',revision:1}]});
 await done;
 const flatten=e=>[e,...e.children.flatMap(flatten)],panel=flatten(h.el('distributionTasks')).find(e=>e.className==='manual-metrics');
 panel.open=true;const load=panel.fire('toggle');h.request('/api/workspace/metrics-list').resolve({currentRevision:1,entries:[],priorCount:0,total:0,milestones:null});await load;
 const pub=flatten(panel).find(e=>e.type==='datetime-local'),check=flatten(panel).find(e=>e.type==='checkbox'),save=flatten(panel).find(e=>e.className==='manual-publication-save');
 pub.value='2026-12-20T10:00';await pub.fire('input');check.checked=true;await check.fire('change');assert.equal(save.disabled,false);
 const before=h.calls.filter(r=>r==='/api/operations/board').length;
 const saving=save.fire('click');h.request('/api/workspace/publication-time').resolve({created:true,publishedAt:'2026-12-20T02:00:00.000Z'});await new Promise(setImmediate);
 h.request('/api/workspace/metrics-list').resolve({currentRevision:1,entries:[],priorCount:0,total:0,milestones:{source:'user_reported',publishedAt:'2026-12-20T02:00:00.000Z',windows:[]}});await saving;
 assert.ok(h.calls.filter(r=>r==='/api/operations/board').length>before);
});

test('operations action download uses explicit scope and ignores a response after scope changes',async()=>{
 const h=setup();await new Promise(setImmediate);
 h.el('opsDays').value='7';h.el('opsExportScope').value='actions';
 const pending=h.el('opsDownload').fire('click'),req=h.request('/api/operations/export');
 assert.equal(req.body.scope,'actions');assert.equal(req.body.days,7);
 h.el('opsExportScope').value='calendar';await h.el('opsExportScope').fire('change');
 h.el('opsExportScope').value='actions';await h.el('opsExportScope').fire('change');
 req.resolve({source:'live',scope:'actions',count:2,csv:'old',filename:'old.csv'});await pending;
 assert.equal(h.downloads.length,0);
 const next=h.el('opsDownload').fire('click');h.request('/api/operations/export').resolve({source:'live',scope:'actions',count:3,csv:'new',filename:'xuan-actions.csv'});await next;
 assert.equal(h.downloads.length,1);assert.equal(h.downloads[0].filename,'xuan-actions.csv');assert.equal(await h.downloads[0].blob.text(),'new');
});

test('export carries the saved revision that was reviewed, not a later local save',async()=>{
 const h=setup();vm.runInContext("loadedProject='synthetic';headRevision=3;",h.ctx);
 const preview=h.el('preview').fire('click'),req=h.request('/api/preview');
 assert.equal(req.body.expectedRevision,3);
 req.resolve({hash:'review-v3',media:{ok:true,hash:'media-v3'},warnings:[]});await preview;
 h.el('confirmed').checked=true;await h.el('confirmed').fire('change');
 vm.runInContext("headRevision=4;",h.ctx);
 const done=h.el('export').fire('click'),exportReq=h.request('/api/export');
 assert.equal(exportReq.body.expectedRevision,3);
 exportReq.resolve({error:'Draft changed'},false);await done;
});

test('an export conflict clears the approval and prevents repeated stale export',async()=>{
 const h=setup();await h.approve('old-review');
 const done=h.el('export').fire('click');
 h.request('/api/export').resolve({error:'Draft changed; reload current version'},false,409);await done;
 assert.equal(h.el('export').disabled,true);
 assert.equal(h.el('confirmed').disabled,true);
 assert.equal(h.el('confirmed').checked,false);
 assert.equal(h.el('register').disabled,true);
 assert.match(h.el('exportstatus').textContent,/Draft changed/);
 const calls=h.calls.filter(r=>r==='/api/export').length;
 await h.el('export').fire('click');
 assert.equal(h.calls.filter(r=>r==='/api/export').length,calls);
});

test('saving a new revision invalidates a completed review of the previous revision',async()=>{
 const h=setup();await h.approve('old-review');
 const done=h.el('saveDraft').fire('click');
 h.request('/api/workspace/save').resolve({id:'synthetic',revision:1,created:true});
 await new Promise(setImmediate);
 h.request('/api/workspace/load').resolve({latestRevision:1,history:[{revision:1,updatedAt:'2026-12-24T00:00:00Z'}]});await done;
 assert.equal(h.el('confirmed').checked,false);
 assert.equal(h.el('confirmed').disabled,true);
 assert.equal(h.el('export').disabled,true);
 await h.approve('new-review');
 const request=h.el('export').fire('click'),exp=h.request('/api/export');
 assert.equal(exp.body.expectedRevision,1);
 exp.resolve({error:'simulated transient failure'},false,503);await request;
 assert.equal(h.el('confirmed').checked,true);
 assert.equal(h.el('export').disabled,false);
});

test('publication time correction is explicit, stale-safe, and unavailable after observations',async()=>{
 const h=setup();await new Promise(setImmediate);
 const done=vm.runInContext("reconcileDistribution({brief:{id:'synthetic'},hash:'reopened'})",h.ctx);
 h.request('/api/workspace/distribution').resolve({status:'registered',mediaVerified:true,tasks:[{platform:'douyin',state:'planned'}],manualReceipts:[{platform:'douyin',url:'https://www.douyin.com/video/123456789',recordedAt:'2026-12-01T00:00:00Z',revision:1}]});await done;
 const flatten=e=>[e,...e.children.flatMap(flatten)],panel=flatten(h.el('distributionTasks')).find(e=>e.className==='manual-metrics');
 panel.open=true;const load=panel.fire('toggle');h.request('/api/workspace/metrics-list').resolve({currentRevision:1,entries:[],priorCount:0,total:0,milestones:{source:'user_reported',publishedAt:'2026-12-20T02:00:00.000Z',windows:[]}});await load;
 const pub=flatten(panel).find(e=>e.type==='datetime-local'),check=flatten(panel).find(e=>e.type==='checkbox'),save=flatten(panel).find(e=>e.className==='manual-publication-save'),edit=flatten(panel).find(e=>e.className==='manual-publication-correct');
 assert.ok(edit&&!edit.hidden);assert.equal(pub.readOnly,true);
 await edit.fire('click');assert.equal(pub.readOnly,false);assert.equal(save.disabled,true);
 pub.value='2026-12-20T11:00';await pub.fire('input');check.checked=true;await check.fire('change');assert.equal(save.disabled,false);
 const saving=save.fire('click'),req=h.request('/api/workspace/publication-time');assert.equal(req.body.correction.expectedPublishedAt,'2026-12-20T02:00:00.000Z');assert.equal(req.body.publishedAt,'2026-12-20T03:00:00.000Z');
 req.resolve({created:false,corrected:true,publishedAt:'2026-12-20T03:00:00.000Z'});await new Promise(setImmediate);
 h.request('/api/workspace/metrics-list').resolve({currentRevision:1,entries:[],priorCount:0,total:1,milestones:{source:'user_reported',publishedAt:'2026-12-20T03:00:00.000Z',windows:[]}});await saving;
 assert.equal(pub.readOnly,true);assert.equal(pub.value,'2026-12-20T11:00');assert.equal(edit.hidden,true);assert.equal(check.checked,false);
});


const comparisonFixture=(beforeId,afterId,days,marker)=>({source:'live',beforeId,afterId,days,caution:marker,platforms:[{platform:'douyin',status:'comparable',before:{views:10,ageHours:24},after:{views:20,ageHours:24},deltaRatePoints:1,recommendation:'synthetic',experimentKey:'test-key',nextExperiment:{source:'live',hypothesis:'synthetic',variable:'hook',metric:'rate',baselineRate:2,baselineViews:20,controls:'same platform',criterion:'synthetic'}}]});
const descendants=e=>[e,...e.children.flatMap(descendants)];
test('changing comparison input invalidates an in-flight review, even if the original input is restored',async()=>{
 const h=setup(),before=h.el('before'),after=h.el('after'),days=h.el('days');
 before.value='a';after.value='b';days.value='1';
 const old=h.el('liveReview').fire('click'),oldRequest=h.request('/api/compare');
 assert.equal(oldRequest.body.days,1);
 after.value='c';await after.fire('input');
 after.value='b';await after.fire('input');
 assert.equal(h.el('liveReview').disabled,false);
 days.value='3';await days.fire('change');
 const current=h.el('liveReview').fire('click'),currentRequest=h.request('/api/compare');
 assert.equal(currentRequest.body.days,3);
 currentRequest.resolve(comparisonFixture('a','b',3,'current evidence'));await current;
 oldRequest.resolve(comparisonFixture('a','b',1,'obsolete evidence'));await old;
 const texts=descendants(h.el('review')).map(e=>e.textContent);
 assert.ok(texts.includes('current evidence'));assert.ok(!texts.includes('obsolete evidence'));
 assert.ok(texts.some(t=>t.includes('a')&&t.includes('b')));
 assert.equal(h.el('liveReview').disabled,false);
});
test('editing a completed comparison removes its experiment action and invalidates a queued stale click',async()=>{
 const h=setup();h.el('before').value='a';h.el('after').value='b';h.el('days').value='1';
 const compare=h.el('liveReview').fire('click');h.request('/api/compare').resolve(comparisonFixture('a','b',1,'prior evidence'));await compare;
 const card=descendants(h.el('review')).find(e=>e.listeners.click);assert.ok(card);await card.fire('click');
 const save=descendants(h.el('review')).filter(e=>e.listeners.click).at(-1);assert.ok(save&&save!==card);
 h.el('after').value='new';await h.el('after').fire('input');
 assert.ok(!descendants(h.el('review')).includes(save));
 await save.fire('click');
 assert.ok(!h.calls.includes('/api/experiments/capture'));
});
test('late failure from an older comparison cannot replace a current rendered report',async()=>{
 const h=setup();h.el('before').value='a';h.el('after').value='b';h.el('days').value='1';
 const old=h.el('liveReview').fire('click'),req=h.request('/api/compare');
 h.el('after').value='new';await h.el('after').fire('input');
 const current=h.el('liveReview').fire('click');h.request('/api/compare').resolve(comparisonFixture('a','new',1,'new evidence'));await current;
 req.resolve({error:'old failure'},false);await old;
 assert.ok(descendants(h.el('review')).some(e=>e.textContent==='new evidence'));
 assert.notEqual(h.el('review').textContent,'old failure');
});


test('current comparison captures only its displayed evidence and ignores repeated save clicks',async()=>{
 const h=setup();h.el('before').value='current-a';h.el('after').value='current-b';h.el('days').value='3';
 const compare=h.el('liveReview').fire('click');h.request('/api/compare').resolve(comparisonFixture('current-a','current-b',3,'current evidence'));await compare;
 await descendants(h.el('review')).find(e=>e.listeners.click).fire('click');
 const save=descendants(h.el('review')).filter(e=>e.listeners.click).at(-1);
 const saving=save.fire('click'),req=h.request('/api/experiments/capture');assert.equal(save.disabled,true);
 assert.deepEqual(req.body,{before:'current-a',after:'current-b',days:3,platform:'douyin',key:'test-key'});
 const duplicate=save.fire('click');
 assert.equal(h.calls.filter(r=>r==='/api/experiments/capture').length,1);
 await duplicate;
 req.resolve({card:{id:'synthetic-card'},created:true});await saving;
 assert.equal(save.disabled,true);
 assert.ok(h.calls.includes('/api/experiments/list'));
});


const boardFixture=(topic='known item',days=7,source='live',unavailableSources=[])=>({source,days,unavailableSources,today:'2027-01-01',summary:{total:1,drafts:0,exported:0,attention:0,platformAttention:0,reviewDue:0,manualReceiptRecorded:1,manualReceiptMissing:0,manualReviewOpen:0,manualReviewMissed:0,manualReviewUninitialized:0},calendar:[{day:'2027-01-01',count:1}],rows:[{id:'synthetic-work',topic,revision:1,stage:'registered',schedule:'2027-01-01T00:00:00Z',day:'2027-01-01',media:{state:'unchecked'},flags:[],tasks:[{platform:'douyin',state:'planned'}],manualReceiptProgress:{recorded:['douyin'],missing:[]},manualReviews:[{platform:'douyin',publishedAt:'2026-12-31T00:00:00Z',windows:[{days:1,state:'recorded',windowEnd:'2027-01-01T03:00:00Z'}]}]}]});
test('failed operations refresh removes prior snapshot and blocks its export and stale selection',async()=>{
 const h=setup({deferOps:true});
 h.request('/api/operations/board').resolve(boardFixture());await new Promise(setImmediate);
 assert.equal(h.el('opsDownload').disabled,false);
 const oldAction=descendants(h.el('opsRows')).find(e=>e.className==='manual-compare-select');assert.ok(oldAction);
 await h.el('opsRefresh').fire('click');const req=h.request('/api/operations/board');
 assert.equal(h.el('opsDownload').disabled,true);
 assert.ok(!descendants(h.el('opsRows')).includes(oldAction));
 await oldAction.fire('click');
 assert.equal(h.el('manualBefore').value,'');
 req.resolve({error:'simulated network failure'},false);await new Promise(setImmediate);
 assert.equal(h.el('opsDownload').disabled,true);
 assert.ok(!descendants(h.el('opsRows')).some(e=>e.textContent==='known item'));
 assert.equal(h.el('opsSummary').children.length,0);
 const count=h.calls.filter(r=>r==='/api/operations/export').length;
 const click=h.el('opsDownload').fire('click');await new Promise(setImmediate);
 assert.equal(h.calls.filter(r=>r==='/api/operations/export').length,count);await click;
 // Recovery must require a fresh snapshot, not a stale cache.
 await h.el('opsRefresh').fire('click');h.request('/api/operations/board').resolve(boardFixture('fresh item'));await new Promise(setImmediate);
 assert.equal(h.el('opsDownload').disabled,false);
 assert.ok(descendants(h.el('opsRows')).some(e=>e.textContent==='fresh item'));
});
test('a late failed refresh cannot clear a newer complete snapshot and partial snapshots cannot export',async()=>{
 const h=setup({deferOps:true}),old=h.request('/api/operations/board');
 h.el('opsDays').value='14';await h.el('opsDays').fire('change');
 h.request('/api/operations/board').resolve(boardFixture('fresh',14));await new Promise(setImmediate);
 old.resolve({error:'obsolete failure'},false);await new Promise(setImmediate);
 assert.equal(h.el('opsDownload').disabled,false);
 assert.ok(descendants(h.el('opsRows')).some(e=>e.textContent==='fresh'));
 await h.el('opsRefresh').fire('click');h.request('/api/operations/board').resolve(boardFixture('partial',14,'live',['drafts']));await new Promise(setImmediate);
 assert.equal(h.el('opsDownload').disabled,true);
 assert.ok(descendants(h.el('opsRows')).some(e=>e.textContent==='partial'));
 const count=h.calls.filter(r=>r==='/api/operations/export').length;
 const click=h.el('opsDownload').fire('click');await new Promise(setImmediate);
 assert.equal(h.calls.filter(r=>r==='/api/operations/export').length,count);await click;
});


test('manual comparison explains mismatched observation age instead of displaying a difference',()=>{
 const h=setup(),row=(id,ageHours,views)=>({id,state:'recorded',observation:{ageHours,metrics:{views},interactionRate:null}});
 const report={platform:'douyin',days:3,before:row('a',66,1200),after:row('b',78,1900),comparable:false,reason:'age_mismatch',delta:null};
 vm.runInContext('drawManualComparison('+JSON.stringify(report)+')',h.ctx);
 const texts=descendants(h.el('manualComparison')).map(e=>e.textContent);
 assert.ok(texts.some(v=>v.includes('3 '+String.fromCodePoint(0x5c0f,0x65f6))));
 assert.ok(!texts.some(v=>v.includes(String.fromCodePoint(0x64ad,0x653e,0x5dee,0x503c))));
});

test('operations draft shortcut cannot race a save, and resumes after the library is idle',async()=>{
 const h=setup();await new Promise(setImmediate);
 const board={source:'live',summary:{},calendar:[],rows:[{id:'another',topic:'Other draft',revision:1,stage:'draft',media:{state:'missing'},flags:['draft'],tasks:[]}]};
 h.el('opsFilter').value='all';vm.runInContext('operations='+JSON.stringify(board)+';drawOperations()',h.ctx);
 const flatten=e=>[e,...e.children.flatMap(flatten)],open=flatten(h.el('opsRows')).find(e=>e.textContent==='\u6253\u5f00\u6700\u65b0\u8349\u7a3f');assert.ok(open);
 const saving=h.el('saveDraft').fire('click'),save=h.request('/api/workspace/save');
 const before=h.calls.filter(r=>r==='/api/workspace/load').length;
 const blocked=open.fire('click');await new Promise(setImmediate);
 assert.equal(h.calls.filter(r=>r==='/api/workspace/load').length,before,'must not load a different draft while save is pending');
 await blocked;assert.equal(vm.runInContext('libraryBusy',h.ctx),true);
 save.resolve({id:'synthetic',revision:1,created:true});await new Promise(setImmediate);
 h.request('/api/workspace/load').resolve({latestRevision:1,history:[{revision:1,updatedAt:'2026-12-24T00:00:00Z'}]});await saving;
 assert.equal(vm.runInContext('libraryBusy',h.ctx),false);
 vm.runInContext('operations='+JSON.stringify(board)+';drawOperations()',h.ctx);
 const ready=flatten(h.el('opsRows')).find(e=>e.textContent==='\u6253\u5f00\u6700\u65b0\u8349\u7a3f');
 const loading=ready.fire('click');await new Promise(setImmediate);
 const request=h.request('/api/workspace/load');assert.equal(request.body.id,'another');
 const count=h.calls.filter(r=>r==='/api/workspace/load').length;
 await ready.fire('click');assert.equal(h.calls.filter(r=>r==='/api/workspace/load').length,count);
 request.resolve({error:'synthetic unavailable'},false,404);await loading;
 assert.equal(vm.runInContext('libraryBusy',h.ctx),false);assert.equal(vm.runInContext('loadedProject',h.ctx),'synthetic');
});

test('missing asset folder offers explicit preparation and ignores a late result for another project',async()=>{
 const h=setup();h.el('id').value='new-work';await h.el('id').fire('input');
 const scan=h.el('assetScan').fire('click');h.request('/api/assets/list').resolve({state:'missing_project',files:[],truncated:false});await scan;
 assert.equal(h.calls.filter(x=>x==='/api/assets/prepare').length,0);
 const flatten=e=>[e,...e.children.flatMap(flatten)],button=()=>flatten(h.el('assetResults')).find(e=>e.className==='asset-prepare');
 const prepare=button();assert.ok(prepare);const making=prepare.fire('click'),req=h.request('/api/assets/prepare');assert.deepEqual(req.body,{id:'new-work',confirm:true});
 await prepare.fire('click');assert.equal(h.calls.filter(x=>x==='/api/assets/prepare').length,1);
 h.el('id').value='other-work';await h.el('id').fire('input');const notice=h.el('assetStatus').textContent;
 req.resolve({id:'new-work',created:true,location:'projects/new-work'});await making;assert.equal(h.el('assetStatus').textContent,notice);assert.equal(h.el('assetResults').children.length,0);
 const next=h.el('assetScan').fire('click');h.request('/api/assets/list').resolve({state:'missing_project',files:[],truncated:false});await next;
 const prepareNext=button().fire('click');h.request('/api/assets/prepare').resolve({id:'other-work',created:true,location:'projects/other-work'});await prepareNext;
 assert.ok(h.el('assetStatus').textContent.includes('projects/other-work'));assert.equal(h.el('assetResults').children.length,0);assert.equal(h.el('assetScan').disabled,false);
});

test('selecting a project subfolder invalidates an older catalog request and assigns the full relative media path',async()=>{
 const h=setup();h.el('id').value='synthetic';await h.el('id').fire('input');
 h.el('assetFolder').value='media/first';await h.el('assetFolder').fire('input');
 const first=h.el('assetScan').fire('click'),old=h.request('/api/assets/list');assert.deepEqual(old.body,{id:'synthetic',folder:'media/first'});
 h.el('assetFolder').value='media/second';await h.el('assetFolder').fire('input');
 const second=h.el('assetScan').fire('click'),fresh=h.request('/api/assets/list');assert.deepEqual(fresh.body,{id:'synthetic',folder:'media/second'});
 fresh.resolve({state:'ready',truncated:false,files:[{name:'media/second/clip.mp4',kind:'video',size:10}]});await second;
 old.resolve({state:'ready',truncated:false,files:[{name:'media/first/old.mp4',kind:'video',size:10}]});await first;
 const flatten=e=>[e,...e.children.flatMap(flatten)],items=flatten(h.el('assetResults'));assert.ok(items.some(e=>e.textContent==='media/second/clip.mp4'));assert.ok(!items.some(e=>e.textContent==='media/first/old.mp4'));
 const select=items.find(e=>e.textContent==='\u9009\u4e3a\u89c6\u9891');assert.ok(select);vm.runInContext("brief={id:'synthetic',facts:[]};draft={platforms:{}};$('preview').disabled=false;",h.ctx);await h.approve('before-asset');await select.fire('click');assert.equal(h.el('video').value,'media/second/clip.mp4');assert.equal(h.el('export').disabled,true);
});
