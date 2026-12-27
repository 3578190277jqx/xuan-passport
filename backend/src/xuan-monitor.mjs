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
import { createBadgeStore,readDouyinBadge,readXhsBadge } from './message-badge.mjs';
import {readStudioSummary} from './studio-summary.mjs';
import {readOpsSummary} from './ops-summary.mjs';
export {readStudioSummary};
export const messageBadges=createBadgeStore();
const names={douyin:'抖音',xhs:'小红书'}, ids=Object.keys(names);
const day=(date=Date.now())=>new Date(+date+8*3600e3).toISOString().slice(0,10);
const minus=(d,n)=>day(Date.parse(d+'T00:00:00+08:00')-n*86400000);
const maxAge=36*3600e3, staleAge=12*3600e3;
// Both widget generations use signed 32-bit C counters; never send a value
// that the device would saturate or truncate into a different observation.
const countMax=2147483647;
const validCount=n=>Number.isSafeInteger(n)&&n>=0&&n<=countMax;
function validDay(v,now){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v>day(now))return false;
 const parsed=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===v;
}
// One row per platform/day. The newest 30 rows cover the chart even with gaps.
const recentFollowers=db.prepare(`SELECT day,total,collected_at FROM followers
 WHERE platform=? AND total IS NOT NULL ORDER BY day DESC LIMIT ?`);
const publishedVideo=db.prepare(`SELECT platform,id,title,views,likes,comments,favorites,shares,published_at,collected_at
 FROM account_videos WHERE active=1 AND platform IN ('douyin','xhs')
 AND published_at IS NOT NULL
 ORDER BY julianday(published_at) DESC,platform,id LIMIT 1`);
function latestWork(now){
 // Check freshness after selecting the newest post. An older complete post
 // must never stand in for a newer post with missing or inconsistent data.
 const row=publishedVideo.get();
 if(!row)return null;
 const published=Date.parse(row.published_at),collected=Date.parse(row.collected_at);
 if(!Number.isFinite(published)||published>now||!Number.isFinite(collected)||
    collected>now+60000||now-collected>maxAge||published>collected)return null;
 // Some older collectors use the platform id as the title for an untitled work.
 const name=String(row.title??'').trim().replace(/\s+/gu,' ');
 const titleKnown=Boolean(name)&&name!==row.id;
 const title=names[row.platform]+(titleKnown?' '+Array.from(name).slice(0,120).join(''):' · 暂无标题');
 const metrics=[row.likes,row.comments,row.favorites,row.shares];
 const inter=metrics.every(validCount)?metrics.reduce((a,b)=>a+b,0):null;
 return {title,titleKnown,views:validCount(row.views)?row.views:null,inter:validCount(inter)?inter:null,
  hours:Math.min(countMax,Math.floor((now-published)/3600000))};
}
function followerStatus(row,now){
 if(!row)return {state:'missing',checkedAt:null};
 const at=Date.parse(row.collected_at);
 if(!Number.isFinite(at)||at>now+60000||!validCount(row.total)||!validDay(row.day,now))return {state:'invalid',checkedAt:null};
 return {state:now-at>maxAge?'expired':now-at>staleAge||row.day!==day(now)?'stale':'fresh',checkedAt:new Date(at).toISOString()};
}
function health(){
 const now=Date.now(),followers={},messages={};let combined=0;
 for(const id of ids){
  const row=recentFollowers.get(id,1);followers[id]=followerStatus(row,now);
  if(validCount(row?.total))combined+=row.total;
  const {state,checkedAt}=messageBadges.inspect(id,now);
  messages[id]={state,checkedAt};
 }
 const states=Object.values(followers).map(p=>p.state);
 return {collection:process.env.XUAN_SYNC==='1'?'enabled':'paused',badgeCollection:process.env.XUAN_SYNC==='1'||process.env.XUAN_BADGES==='1'?'enabled':'paused',widget:validCount(combined)&&states.every(s=>s==='fresh'||s==='stale')?(states.includes('stale')?'stale':'ready'):'unavailable',followers,messages};
}
function stats(){
 const now=Date.now(),today=day(now),platforms=[],history=new Map();
 let stale=false;
 for(const id of ids){
  const rows=recentFollowers.all(id,30);
  const last=rows[0], {state}=followerStatus(last,now);
  if(state!=='fresh'&&state!=='stale')return null;
  if(state==='stale')stale=true;
  const totals=new Map(rows.filter(x=>validCount(x.total)&&validDay(x.day,now)).map(x=>[x.day,x.total]));
  history.set(id,totals);
  const prev=totals.get(minus(today,1)), week=totals.get(minus(today,7));
  const todayKnown=state==='fresh'&&prev!==undefined, weekKnown=state==='fresh'&&week!==undefined;
  platforms.push({id,name:names[id],total:last.total,today:todayKnown?last.total-prev:0,week:weekKnown?last.total-week:0,todayKnown,weekKnown,day:last.day,collectedAt:last.collected_at});
 }
 const sum=k=>platforms.reduce((a,x)=>a+x[k],0);
 const total=sum('total');if(!validCount(total))return null;
 const aggregateHistory=d=>{const totals=ids.map(id=>history.get(id).get(d));const combined=totals.reduce((a,n)=>a+n,0);return totals.every(validCount)&&validCount(combined)?combined:null;};
 const history30=Array.from({length:30},(_,i)=>aggregateHistory(minus(today,29-i)));
 const dataAt=platforms.map(p=>p.collectedAt).sort()[0];
 const latest=latestWork(now);
 const todayKnown=!stale&&aggregateHistory(minus(today,1))!==null,weekKnown=!stale&&aggregateHistory(minus(today,7))!==null;
 return {name:'XUAN OS',fans:{total,today:todayKnown?sum('today'):0,week:weekKnown?sum('week'):0,todayKnown,weekKnown},platforms,history30,stale,latest,messages:{douyin:messageBadges.read('douyin',now),xhs:messageBadges.read('xhs',now)},studio:readStudioSummary(process.env.XUAN_STUDIO_DB,process.env.XUAN_STUDIO_MODE),site:null,now:dataAt};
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
   const {badge,checkedAt,validForSeconds}=messageBadges.inspect(id,now);
   return {badge,checkedAt,validForSeconds};
  };
  return send(200,{douyin:current('douyin'),xhs:current('xhs')});
 }
 if(req.url==='/api/operations'){
  const ops=readOpsSummary(process.env.XUAN_OPS_MODE,process.env.XUAN_OPS_RUNTIME);
  return ops?send(200,ops):send(503,{error:'Operations unavailable'});
 }
 const s=stats();if(!s)return send(503,{error:'Waiting for fresh data from both platforms'});
 // Legacy C clients coerce null metric fields into 0. Only explicit schema 2
 // consumers can display partial latest data; preserve complete legacy cards.
 if(req.headers['x-widget-schema']==='2')return send(200,{...s,widgetSchema:2});
 if(s.latest&&(s.latest.views===null||s.latest.inter===null))s.latest=null;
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
// Alternative ports are intentionally an isolated, collection-disabled local
// verification path. The normal device endpoint stays on 8787.
export function monitorListenOptions(env=process.env){
 const host=env.XUAN_WIDGET_HOST||'127.0.0.1',value=env.XUAN_WIDGET_PORT||'8787';
 if(!/^(0|[1-9]\d{0,4})$/.test(value)||Number(value)>65535)throw new Error('Invalid monitor port');
 const port=Number(value),collect=env.XUAN_SYNC==='1'||env.XUAN_BADGES==='1';
 if(port!==8787&&(host!=='127.0.0.1'||collect))throw new Error('Alternative monitor ports require 127.0.0.1 and disabled collection');
 return {host,port,collect};
}
if(process.argv.includes('--sync')){await sync();process.exit();}
else if(process.argv.includes('--serve')){
 const {host,port,collect}=monitorListenOptions();
 const server=http.createServer(handler);
 server.listen(port,host,()=>{
  console.log('Widget-only server ready',host,server.address().port);
  // Start collection only after the normal endpoint has successfully bound.
  if(collect){
  let running=false,nextFollowers=Math.max(Date.now(),(Date.parse(stats()?.now)||0)+6*3600e3);
  const tick=async()=>{if(running)return;running=true;try{
   const badge=await readDouyinBadge();messageBadges.set('douyin',badge);console.log('douyin message badge',badge===null?'unavailable':'available',new Date().toISOString());
   const xhsBadge=await readXhsBadge();messageBadges.set('xhs',xhsBadge);console.log('xhs message badge',xhsBadge===null?'unavailable':'available',new Date().toISOString());
   if(process.env.XUAN_SYNC==='1'&&Date.now()>=nextFollowers){nextFollowers=Date.now()+6*3600e3;try{await sync()}catch{console.log('sync unavailable')}}
  }finally{closeConnection();running=false}};void tick();setInterval(tick,10*60000);
  }
 });
}
