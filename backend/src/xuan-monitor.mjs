import http from 'node:http';
import crypto from 'node:crypto';
import { config } from './config.mjs';
import { db } from './db.mjs';
import { collectFollowers } from './ro-followers.mjs';
import { collectDouyinVideos } from './ro-account-douyin.mjs';
import { collectXhsVideos } from './ro-account-xhs.mjs';
import { saveAccountVideos } from './account-traffic.mjs';
import { close } from './readonly-driver.mjs';
import { closeConnection } from './chrome-shim.mjs';
import { badgeLifetimeMs,createBadgeStore,readDouyinBadge,readXhsBadge } from './message-badge.mjs';
import {readStudioSummary} from './studio-summary.mjs';
import {readOpsSummary} from './ops-summary.mjs';
export {readStudioSummary};
export const messageBadges=createBadgeStore();
const names={douyin:'抖音',xhs:'小红书'}, ids=Object.keys(names);
const day=(date=Date.now())=>new Date(+date+8*3600e3).toISOString().slice(0,10);
const minus=(d,n)=>day(Date.parse(d+'T00:00:00+08:00')-n*86400000);
const maxAge=36*3600e3, staleAge=12*3600e3;
// One row per platform/day. The newest 30 rows cover the chart even with gaps.
const recentFollowers=db.prepare(`SELECT day,total,collected_at FROM followers
 WHERE platform=? AND total IS NOT NULL ORDER BY day DESC LIMIT ?`);
const publishedVideo=db.prepare(`SELECT platform,id,title,views,likes,comments,favorites,shares,published_at
 FROM account_videos WHERE active=1 AND platform IN ('douyin','xhs')
 AND typeof(views)='integer' AND views>=0 AND julianday(published_at)<=julianday(?)
 ORDER BY julianday(published_at) DESC,platform,id LIMIT 1`);
function latestWork(now){
 const row=publishedVideo.get(new Date(now).toISOString());
 if(!row)return null;
 const published=Date.parse(row.published_at);
 if(!Number.isFinite(published)||published>now)return null;
 // Some older collectors use the platform id as the title for an untitled work.
 const name=String(row.title??'').trim().replace(/\s+/gu,' ');
 const titleKnown=Boolean(name)&&name!==row.id;
 const title=names[row.platform]+(titleKnown?' '+Array.from(name).slice(0,120).join(''):' · 暂无标题');
 const metrics=[row.likes,row.comments,row.favorites,row.shares];
 const inter=metrics.every(x=>Number.isSafeInteger(x)&&x>=0)?metrics.reduce((a,b)=>a+b,0):null;
 return {title,titleKnown,views:row.views,inter,hours:Math.floor((now-published)/3600000)};
}
function followerStatus(row,now){
 if(!row)return {state:'missing',checkedAt:null};
 const at=Date.parse(row.collected_at);
 if(!Number.isFinite(at)||at>now+60000||!Number.isSafeInteger(row.total)||row.total<0)return {state:'invalid',checkedAt:null};
 return {state:now-at>maxAge?'expired':now-at>staleAge||row.day!==day(now)?'stale':'fresh',checkedAt:new Date(at).toISOString()};
}
function health(){
 const now=Date.now(),followers={},messages={};
 for(const id of ids){
  followers[id]=followerStatus(recentFollowers.get(id,1),now);
  const badge=messageBadges.read(id,now);
  const at=Date.parse(badge.checkedAt);
  messages[id]={state:!Number.isFinite(at)?'missing':at>now||now-at>=badgeLifetimeMs?'expired':badge.badge===null?'unavailable':'fresh',checkedAt:badge.checkedAt};
 }
 const states=Object.values(followers).map(p=>p.state);
 return {collection:process.env.XUAN_SYNC==='1'?'enabled':'paused',badgeCollection:process.env.XUAN_SYNC==='1'||process.env.XUAN_BADGES==='1'?'enabled':'paused',widget:states.every(s=>s==='fresh'||s==='stale')?(states.includes('stale')?'stale':'ready'):'unavailable',followers,messages};
}
function stats(){
 const now=Date.now(),today=day(now),platforms=[],history=new Map();
 let stale=false;
 for(const id of ids){
  const rows=recentFollowers.all(id,30);
  const last=rows[0], {state}=followerStatus(last,now);
  if(state!=='fresh'&&state!=='stale')return null;
  if(state==='stale')stale=true;
  const totals=new Map(rows.filter(x=>Number.isSafeInteger(x.total)&&x.total>=0).map(x=>[x.day,x.total]));
  history.set(id,totals);
  const prev=totals.get(minus(today,1)), week=totals.get(minus(today,7));
  const todayKnown=state==='fresh'&&prev!==undefined, weekKnown=state==='fresh'&&week!==undefined;
  platforms.push({id,name:names[id],total:last.total,today:todayKnown?last.total-prev:0,week:weekKnown?last.total-week:0,todayKnown,weekKnown,day:last.day,collectedAt:last.collected_at});
 }
 const sum=k=>platforms.reduce((a,x)=>a+x[k],0);
 const history30=Array.from({length:30},(_,i)=>{const d=minus(today,29-i);const totals=ids.map(id=>history.get(id).get(d));return totals.every(Number.isSafeInteger)?totals.reduce((a,n)=>a+n,0):null;});
 const dataAt=platforms.map(p=>p.collectedAt).sort()[0];
 const latest=latestWork(now);
 return {name:'XUAN OS',fans:{total:sum('total'),today:sum('today'),week:sum('week'),todayKnown:!stale&&platforms.every(p=>p.todayKnown),weekKnown:!stale&&platforms.every(p=>p.weekKnown)},platforms,history30,stale,latest,messages:{douyin:messageBadges.read('douyin',now),xhs:messageBadges.read('xhs',now)},studio:readStudioSummary(process.env.XUAN_STUDIO_DB,process.env.XUAN_STUDIO_MODE),site:null,now:dataAt};
}
function auth(req){
 const a=Buffer.from(String(req.headers['x-widget-token']||'')), b=Buffer.from(config.web.widgetToken||'');
 return a.length===b.length&&b.length>0&&crypto.timingSafeEqual(a,b);
}
export function handler(req,res){
 res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
 function send(code,obj){res.statusCode=code;res.end(JSON.stringify(obj));}
 if(req.method!=='GET'||!['/api/widget','/api/operations','/api/health','/api/messages'].includes(req.url))return send(404,{error:'Not found'});
 if(!auth(req))return send(401,{error:'Unauthorized'});
 if(req.url==='/api/health')return send(200,health());
 if(req.url==='/api/messages'){
  const now=Date.now();
  const current=id=>{
   const m=messageBadges.read(id,now), at=Date.parse(m.checkedAt);
   const validForSeconds=m.badge===null?0:Math.max(0,Math.floor((at+badgeLifetimeMs-now)/1000));
   return {...m,badge:validForSeconds?m.badge:null,validForSeconds};
  };
  return send(200,{douyin:current('douyin'),xhs:current('xhs')});
 }
 if(req.url==='/api/operations'){
  const ops=readOpsSummary(process.env.XUAN_OPS_MODE,process.env.XUAN_OPS_RUNTIME);
  return ops?send(200,ops):send(503,{error:'Operations unavailable'});
 }
 const s=stats();if(!s)return send(503,{error:'Waiting for fresh data from both platforms'});
 return send(200,s);
}
async function sync(){
 let r=await collectFollowers(ids);console.log('followers',JSON.stringify(Object.fromEntries(ids.map(id=>[id, typeof r[id]==='object'?'ok':'unavailable']))));
 for(const [id,fn] of [['douyin',collectDouyinVideos],['xhs',collectXhsVideos]]){
  if(typeof r[id]!=='object')continue;
  try{const rows=await fn();saveAccountVideos(db,id,rows);console.log(id,'works',rows.length);}
  catch(e){console.log(id,'works unavailable');}
 }
 close();
}
if(process.argv.includes('--sync')){await sync();process.exit();}
else if(process.argv.includes('--serve')){
 const host=process.env.XUAN_WIDGET_HOST||'127.0.0.1';
 http.createServer(handler).listen(8787,host,()=>console.log('Widget-only server ready',host,8787));
 // No collection until owner confirms login. Set XUAN_SYNC=1 after confirmation.
 if(process.env.XUAN_SYNC==='1'||process.env.XUAN_BADGES==='1'){
  let running=false,nextFollowers=Math.max(Date.now(),(Date.parse(stats()?.now)||0)+6*3600e3);
  const tick=async()=>{if(running)return;running=true;try{
   const badge=await readDouyinBadge();messageBadges.set('douyin',badge);console.log('douyin message badge',badge===null?'unavailable':'available',new Date().toISOString());
   const xhsBadge=await readXhsBadge();messageBadges.set('xhs',xhsBadge);console.log('xhs message badge',xhsBadge===null?'unavailable':'available',new Date().toISOString());
   if(process.env.XUAN_SYNC==='1'&&Date.now()>=nextFollowers){nextFollowers=Date.now()+6*3600e3;try{await sync()}catch{console.log('sync unavailable')}}
  }finally{closeConnection();running=false}};void tick();setInterval(tick,10*60000);
 }
}
