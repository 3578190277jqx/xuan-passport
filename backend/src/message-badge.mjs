// Read-only top navigation badge. Do not click, query private APIs, read inbox contents or infer zero.
import {chrome,launchChrome} from './chrome-shim.mjs';
const valid=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,2}|99\+)$/.test(v);
export function parseBadge(labels){
 const values=new Set(labels.map(s=>typeof s==='string'?s.trim().match(/^消息\s+(\d{1,3}|99\+)$/)?.[1]:null).filter(valid));
 return values.size===1?[...values][0]:null;
}
export function createBadgeStore(monotonic=()=>performance.now()){
 const map=new Map(),ttl=30*60000;
 function inspect(id,now=Date.now()){
  const item=map.get(id);
  if(!item)return {badge:null,checkedAt:null,state:'missing',validForSeconds:0};
  const tick=monotonic(),wallAge=now-item.at,elapsed=tick-item.tick;
  // Neither a wall-clock correction nor a later read can resurrect evidence.
  if(!Number.isFinite(wallAge)||wallAge<0||!Number.isFinite(elapsed)||elapsed<0)item.expired=true;
  else if(!item.expired){
   item.age=Math.max(wallAge,item.age+elapsed);item.tick=tick;
   if(ttl-item.age<1000)item.expired=true;
  }
  const badge=item.expired?null:item.badge;
  return {badge,checkedAt:item.checkedAt,state:item.expired?'expired':badge===null?'unavailable':'fresh',validForSeconds:badge===null?0:Math.floor((ttl-item.age)/1000)};
 }
 return {
  set(id,badge,now=Date.now()){
   if(!['douyin','xhs'].includes(id))return;
   const date=new Date(now),tick=monotonic();
   if(!Number.isFinite(now)||!Number.isFinite(date.getTime())||!Number.isFinite(tick)){map.delete(id);return;}
   map.set(id,{badge:valid(badge)?badge:null,at:now,checkedAt:date.toISOString(),tick,age:0,expired:false});
  },
  inspect,
  read(id,now=Date.now()){const {badge,checkedAt}=inspect(id,now);return {badge,checkedAt};}
 };
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function readDouyinBadge(){
 let tab;
 try{
  await launchChrome();tab=await chrome.tabs.create({url:'https://www.douyin.com/',active:false});
  for(let i=0;i<13;i++){
   await pause(i===0?8000:2000);
   const nav=await chrome.tabs.get(tab.id);
   if(new URL(nav.url).hostname!=='www.douyin.com')continue;
   const out=await chrome.debugger.sendCommand({tabId:tab.id},'Runtime.evaluate',{
    expression:`(()=>[...document.querySelectorAll('li,button,a,div')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.top>=0&&r.bottom<100&&getComputedStyle(e).visibility==='visible'&&/^消息\\s+(?:[0-9]{1,3}|99\\+)$/.test(e.innerText.trim())}).map(e=>e.innerText.trim()))()`,returnByValue:true,userGesture:false
   });
   const badge=parseBadge(out.result?.value||[]);if(badge!==null)return badge;
  }
  return null;
 }catch{return null;}finally{if(tab)await chrome.tabs.remove(tab.id).catch(()=>{});}
}
export function parseXhsBadge(labels){
 const values=new Set(labels.map(s=>typeof s==='string'?s.trim().match(/^(\d{1,3}|99\+)\s+消息$/)?.[1]:null).filter(valid));
 return values.size===1?[...values][0]:null;
}
export async function readXhsBadge(){
 let tab;
 try{
  await launchChrome();tab=await chrome.tabs.create({url:'https://www.xiaohongshu.com/explore',active:false});
  for(let i=0;i<6;i++){
   await pause(i===0?8000:2000);
   const nav=await chrome.tabs.get(tab.id);
   if(new URL(nav.url).hostname!=='www.xiaohongshu.com')continue;
   const out=await chrome.debugger.sendCommand({tabId:tab.id},'Runtime.evaluate',{
    expression:`(()=>[...document.querySelectorAll('a.link-wrapper')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=0&&r.right<250&&getComputedStyle(e).visibility==='visible'&&e.querySelector('span.channel')?.innerText.trim()==='消息'}).map(e=>{const c=e.querySelector('.badge-container .count');return c&&c.getBoundingClientRect().width>0&&getComputedStyle(c).visibility==='visible'?c.innerText.trim()+' 消息':''}))()`,returnByValue:true,userGesture:false
   });
   const badge=parseXhsBadge(out.result?.value||[]);if(badge!==null)return badge;
  }
  return null;
 }catch{return null;}finally{if(tab)await chrome.tabs.remove(tab.id).catch(()=>{});}
}
