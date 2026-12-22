// Read-only browser bridge for the two explicitly authorized creator dashboards.
// No publishing plugin, no browser profile export, no arbitrary network/API clients.
import { chrome, launchChrome, closeConnection } from './chrome-shim.mjs';
const hosts=new Set(['creator.douyin.com','creator.xiaohongshu.com']);
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const isAllowed=url=>{try {const u=new URL(url);return u.protocol==='https:'&&hosts.has(u.hostname);}catch{return false;}};
export async function withTab(url,fn,{wait=8000}={}){
 if(!isAllowed(url))throw new Error('Unsupported platform');
 await launchChrome();
 const t=await chrome.tabs.create({url,active:false});
 try {await sleep(wait);return await fn(t.id);}finally{await chrome.tabs.remove(t.id).catch(()=>{});}
}
export async function evaluate(tabId,expression){
 const tab=await chrome.tabs.get(tabId);
 if(!isAllowed(tab.url))throw new Error('登录未完成或页面已离开创作者后台');
 const r=await chrome.debugger.sendCommand({tabId},'Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:false});
 if(r.exceptionDetails)throw new Error('创作者后台读取失败或需登录');
 return r.result?.value;
}
// Only the fixed upstream next-page selector is passed by account collector.
export const click=(tabId,expr)=>evaluate(tabId,`(()=>{const e=${expr}; if(!e||e.disabled||e.getAttribute('aria-disabled')==='true')return false;e.click();return true})()`);
export const close=()=>closeConnection();
