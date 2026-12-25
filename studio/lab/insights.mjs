import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PLATFORMS} from '../policy.mjs';
const H=3600000;
// Date.parse rolls impossible calendar dates forward. Evidence must have
// a real calendar date and known timezone.
function explicitTime(v){
 const m=typeof v==='string'&&v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/);
 if(!m)return NaN;
 const [,year,month,day,hour,minute,second]=m,y=Number(year),mo=Number(month),d=Number(day);
 const leap=y%4===0&&(y%100!==0||y%400===0);
 const max=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][mo-1];
 if(!max||d<1||d>max||Number(hour)>23||Number(minute)>59||Number(second??0)>59)return NaN;
 return Date.parse(v.replace(' ','T'));
}
export const publicationTime=v=>{
 if(typeof v!=='string')return NaN;
 // Upstream normalized timezone-less publication datetime is Beijing time.
 const local=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v);
 return explicitTime(local?v.replace(' ','T')+(v.length===16?':00':'')+'+08:00':v);
};
// Upstream stores samples using toISOString().slice(0,16): minute precision UTC.
const sampleTime=v=>typeof v==='string'?explicitTime(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)?v+':00Z':v):NaN;

function observation(db,id,platform,days,now){
 const t=db.prepare("SELECT published_at FROM tasks WHERE episode_id=? AND platform=? AND state='published'").get(id,platform),pub=publicationTime(t?.published_at);
 if(!Number.isFinite(pub)||pub>now)return null;
 const cutoff=pub+days*24*H,tolerance=(days===1?6:12)*H;
 const rows=db.prepare('SELECT ts,views,likes,comments,favorites,shares FROM samples WHERE episode_id=? AND platform=? ORDER BY ts DESC').all(id,platform);
 const nearest=rows.map(r=>({r,t:sampleTime(r.ts)})).filter(x=>Number.isFinite(x.t)&&x.t<=now&&x.t<=cutoff&&x.t>=cutoff-tolerance).sort((a,b)=>b.t-a.t)[0];
 if(!nearest)return null;
 const r=nearest.r,values=[r.views,r.likes,r.comments,r.favorites,r.shares];
 if(values.some(v=>!Number.isSafeInteger(v)||v<0)||r.views<100)return null;
 const interactions=r.likes+r.comments+r.favorites+r.shares;
 return {sampledAt:new Date(nearest.t).toISOString(),publishedAt:new Date(pub).toISOString(),ageHours:(nearest.t-pub)/H,views:r.views,interactions,rate:interactions/r.views*100};
}
export function reviewExperiment(file,beforeId,afterId,days,source,now=Date.now()){
 if(!file||!fs.existsSync(file)||!Number.isFinite(now)||!['demo','live'].includes(source)||![1,3,7].includes(days)||typeof beforeId!=='string'||typeof afterId!=='string'||beforeId===afterId||!beforeId||!afterId)return null;
 let db;
 try{
  db=new DatabaseSync(file,{readOnly:true});db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN;');
  return reviewDb(db,beforeId,afterId,days,source,source==='demo'?Infinity:now);
 }catch{return null;}finally{db?.close();}
}

function reviewDb(db,beforeId,afterId,days,source,now=Infinity){
  const platforms=PLATFORMS.map(platform=>{
   const before=observation(db,beforeId,platform,days,now),after=observation(db,afterId,platform,days,now);
   if(!before||!after||Math.abs(before.ageHours-after.ageHours)>3||Date.parse(after.publishedAt)<=Date.parse(before.publishedAt))return {platform,status:'insufficient',before,after,recommendation:'补采同一平台、相近发布时间的完整数据；缺失或样本不足不判输赢。'};
   const deltaRatePoints=Math.round((after.rate-before.rate)*100)/100;
   const deltaViews=after.views-before.views;
   const nextExperiment={source,variable:'开头风格',metric:'互动率',baselineRate:Math.round(after.rate*100)/100,baselineViews:after.views,
    hypothesis:deltaRatePoints>0?'假设下一期尝试一种开头形式后，同龄互动率能维持本期基准。既有数据没有记录开头风格，不能判断哪种更好。':'假设改变开头风格可能提升互动率；下一期只改这一项，复测相同指标。',
    controls:'主题、时长、形式、发布时间尽量相近。按实际发布后相同天数采样；至少100次播放且四项互动数据完整。',
    criterion:'对比本期同龄互动率，观察是否达到或超过基准；结论仍为探索性，不宣称因果胜出。'};
   return {platform,status:'comparable',before,after,deltaRatePoints,deltaViews,nextExperiment,experimentKey:createHash('sha256').update(JSON.stringify({source,beforeId,afterId,days,platform,before,after})).digest('hex'),recommendation:deltaRatePoints>0?'互动率提升。若只改了开头，保留开头并控制其余条件再测。':deltaRatePoints<0?'互动率下降。下一期只改变开头的一项变量并复测。':'互动率持平。下一期尝试一个新的开头，其他条件保持一致。'};
  });
  return {source,days,beforeId,afterId,platforms,caution:'观察性比较，不是随机A/B实验；样本差异可能来自主题、受众或发布时间，不能证明文案的因果效果。'};
}
export function demoReview(){
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE tasks(episode_id TEXT,platform TEXT,state TEXT,published_at TEXT);CREATE TABLE samples(ts TEXT,episode_id TEXT,platform TEXT,views INTEGER,likes INTEGER,comments INTEGER,favorites INTEGER,shares INTEGER);");
  const t=db.prepare('INSERT INTO tasks VALUES (?,?,?,?)'),s=db.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?,?,?)');
  for(const p of PLATFORMS){t.run('demo-a',p,'published','2026-01-01T00:00:00Z');t.run('demo-b',p,'published','2026-01-05T00:00:00Z');}
  s.run('2026-01-02T00:00','demo-a','douyin',1200,35,10,15,0);
  s.run('2026-01-06T00:00','demo-b','douyin',1300,60,10,20,14);
  s.run('2026-01-02T00:00','demo-a','xhs',800,18,6,16,0);
  s.run('2026-01-06T00:00','demo-b','xhs',900,11,4,8,4);
  // Bilibili lacks a verified sample intentionally.
  return reviewDb(db,'demo-a','demo-b',1,'demo');
 }finally{db.close();}
}
