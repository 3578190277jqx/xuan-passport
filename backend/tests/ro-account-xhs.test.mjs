import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the same collector and DOM expressions without contacting an account.
// The only replaced boundary is readonly-driver: fake tab + DOM + clock.
const source=fs.readFileSync(new URL('../src/ro-account-xhs.mjs',import.meta.url),'utf8');
const visible={width:80,height:20};
const makeElement=(innerText,className='',shown=true)=>({
  innerText,className,disabled:false,
  getBoundingClientRect:()=>shown?visible:{width:0,height:0},
  getAttribute:()=>null,
  querySelectorAll:()=>[],querySelector:()=>null,
});
function fixture({total=0,selected='\u5168\u90e8',marker='\u6ca1\u6709\u627e\u5230\u76f8\u5173\u7b14\u8bb0',shown=true,
    loading=false,login=false,endText=false,nextDisabled=false,cards=[]}={}) {
  const all=makeElement('\u5168\u90e8 '+total,'tab-item'+(selected==='\u5168\u90e8'?' tab-item--active':''));
  const active=selected==='\u5168\u90e8'?all:makeElement(selected,'tab-item tab-item--active');
  const notes=makeElement(marker,'notes-container',shown);
  const tab=makeElement(all.innerText+'\n'+selected,'tab-list');
  tab.querySelector=(q)=>q.includes('active')?active:null;
  tab.querySelectorAll=(q)=>q.includes('active')?[active]:[all,active].filter((e,i,a)=>a.indexOf(e)===i);
  const next=makeElement('\u4e0b\u4e00\u9875','pagination-next');
  next.disabled=nextDisabled;
  const text=tab.innerText+'\n'+marker+(loading?'\n\u52a0\u8f7d\u4e2d':'')+(login?'\n\u626b\u7801\u767b\u5f55':'')+(endText?'\n\u6ca1\u6709\u66f4\u591a\u4e86':'');
  const document={
    body:{innerText:text,scrollHeight:0},documentElement:{scrollHeight:0},
    querySelector(q){if(q==='.tab-list')return tab;if(q.includes('tab-item--active'))return active;if(q==='.notes-container')return notes;return null;},
    querySelectorAll(q){if(q==='.note-card')return cards;if(q.includes('button'))return nextDisabled?[next]:[];if(q.includes('tab-item--active'))return [active];return [];}
  };
  return {document,location:{href:'https://creator.xiaohongshu.com/new/note-manager',pathname:'/new/note-manager'},window:{scrollTo(){}},
    getComputedStyle:()=>({visibility:shown?'visible':'hidden',display:shown?'block':'none',opacity:'1',overflowY:'visible'})};
}
async function collect(f) {
  const c=vm.createContext({
    evaluate:async (_tab,expr)=>vm.runInNewContext(expr,f),
    withTab:async (url,fn)=>{assert.equal(url,'https://creator.xiaohongshu.com/new/note-manager');return fn(1);},
    sleep:async()=>{},
  });
  const body=source.replace("import { evaluate, withTab, sleep } from './readonly-driver.mjs';",'')
    .replace('export async function collectXhsVideos','async function collectXhsVideos');
  vm.runInContext(body,c);
  return structuredClone(await vm.runInContext('collectXhsVideos()',c));
}
test('selected All 0 and visible explicit empty note list returns confirmed zero',async()=>{
  assert.deepEqual(await collect(fixture()),[]);
});


test('zero is never inferred from an end marker or disabled next button on a filtered or unknown list',async()=>{
  for(const f of [
    fixture({total:9,endText:true}),fixture({total:9,nextDisabled:true}),
    fixture({selected:'\u5df2\u53d1\u5e03',endText:true}),
    fixture({loading:true,endText:true}),fixture({shown:false,nextDisabled:true}),
    fixture({marker:'\u6682\u65e0\u7b14\u8bb0',total:4,endText:true}),
    fixture({marker:'',endText:true}),fixture({login:true,endText:true})
  ]) await assert.rejects(collect(f),/\u672a\u786e\u8ba4|\u6ca1\u6709\u767b\u5f55/);
});


function note({status='',id='fixture-1'}={}) {
  const elem=makeElement(status+'\n2026-12-24 20:00');
  elem.getAttribute=k=>k==='data-impression'?JSON.stringify({noteTarget:{value:{noteId:id}}}):null;
  elem.querySelector=q=>q==='.note-card__title'?makeElement('fixture title'):null;
  elem.querySelectorAll=q=>q==='.note-card__stat'?['9','1','2','3','4'].map(t=>makeElement(t)):[];
  return elem;
}
test('filtered unpublished card is not evidence there are no published works',async()=>{
  await assert.rejects(collect(fixture({total:1,selected:'\u5ba1\u6838\u4e2d',cards:[note({status:'\u5ba1\u6838\u4e2d'})],endText:true,marker:''})),/\u672a\u786e\u8ba4/);
});
test('confirmed All list still returns the normal work metrics and excludes unpublished cards',async()=>{
  const rows=await collect(fixture({total:2,cards:[note(),note({id:'fixture-2',status:'\u5ba1\u6838\u4e2d'})],marker:''}));
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,'fixture-1');
  assert.equal(rows[0].views,9);
  assert.equal(rows[0].likes,2);
  assert.equal(rows[0].publishedAt,'2026-12-24T12:00:00.000Z');
});
