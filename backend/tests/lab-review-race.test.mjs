import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the browser's actual review handlers with controllable network timing.
// A minimal DOM substitutes only the event and button APIs used by these handlers.
const script=fs.readFileSync(new URL('../../studio/lab/app.js',import.meta.url),'utf8');
function setup(){
 const elements=new Map(),pending=[];
 class Element {
  constructor(){this.value='';this.disabled=false;this.checked=false;this._textContent='';this.listeners={};this.children=[];this.classList={toggle(){}};}
  set textContent(v){this._textContent=v;this.children=[];} get textContent(){return this._textContent;}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  fire(type){return Promise.all((this.listeners[type]??[]).map(fn=>fn({target:this})))}
  replaceChildren(...children){this.children=children;} append(...children){this.children.push(...children);} setAttribute(){}
 }
 const el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 const ctx=vm.createContext({document:{getElementById:el,querySelector:s=>s.startsWith('meta')?{content:s.includes('demo')?'false':'synthetic'}:el('main'),createElement:()=>new Element()},register:el('register'),queueMicrotask,MutationObserver:class{observe(){}},Option:class{},fetch:async(route,init)=>{
  const body=JSON.parse(init.body);
  if(['/api/preview','/api/export','/api/register','/api/workspace/distribution'].includes(route))return new Promise(resolve=>pending.push({route,body,resolve:(data,ok=true)=>resolve({ok,json:async()=>data})}));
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
 return {el,approve,edit,request};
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
