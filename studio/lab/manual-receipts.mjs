import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {WorkspaceError} from './workspace.mjs';
import {distributionStatus,readReviewed,registered} from './registration.mjs';
const routes={
 douyin:{hosts:['www.douyin.com','douyin.com'],host:'www.douyin.com',path:/^\/video\/\d{8,30}\/?$/},
 xhs:{hosts:['www.xiaohongshu.com','xiaohongshu.com'],host:'www.xiaohongshu.com',path:/^\/explore\/[a-fA-F0-9]{24}\/?$/},
 bilibili:{hosts:['www.bilibili.com','bilibili.com'],host:'www.bilibili.com',path:/^\/video\/(?:BV[A-Za-z0-9]{10}|av\d{1,20})\/?$/}
};
function cleanLink(platform,value){
 const rule=Object.hasOwn(routes,platform)?routes[platform]:null;
 if(!rule||typeof value!=='string'||value.length>2048)throw new WorkspaceError(400,'Invalid platform or public post URL');
 let u;try{u=new URL(value.trim())}catch{throw new WorkspaceError(400,'Invalid public post URL')}
 if(u.protocol!=='https:'||u.username||u.password||u.port||!rule.hosts.includes(u.hostname)||!rule.path.test(u.pathname))
  throw new WorkspaceError(400,'Use a canonical HTTPS video or post link for the selected platform');
 return 'https://'+rule.host+u.pathname.replace(/\/$/,'');
}
function readRows(db,id,hash){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_receipts'").get())return [];
 const hasAudit=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_receipt_corrections'").get();
 const revision=hasAudit?'COALESCE((SELECT MAX(c.revision) FROM manual_receipt_corrections c WHERE c.project_id=r.project_id AND c.review_hash=r.review_hash AND c.platform=r.platform),1)':'1';
 return db.prepare('SELECT platform,url,recorded_at AS recordedAt,'+revision+' AS revision FROM manual_receipts r WHERE project_id=? AND review_hash=? ORDER BY platform').all(id,hash).map(r=>({...r,source:'user_reported'}));
}
export function readManualReceipts(file,id,hash){
 if(!fs.existsSync(file))return [];
 const db=new DatabaseSync(file,{readOnly:true});try{return readRows(db,id,hash)}finally{db.close()}
}
export function manualReceiptHistory(file,projectRoot,dbfile,input){
 const {id,hash,platform,limit=10,beforeRevision=Number.MAX_SAFE_INTEGER}=input??{};
 if(!Object.hasOwn(routes,platform)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash)||!Number.isSafeInteger(limit)||limit<1||limit>20||!Number.isSafeInteger(beforeRevision)||beforeRevision<1)throw new WorkspaceError(400,'Invalid receipt history request');
 if(distributionStatus(projectRoot,dbfile,id,hash).status!=='registered')throw new WorkspaceError(409,'Only the exact registered review has link history');
 const empty={currentRevision:null,entries:[],nextBeforeRevision:null};
 if(!fs.existsSync(file))return empty;
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN;');
  const current=readRows(db,id,hash).find(r=>r.platform===platform);
  if(!current)return empty;
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_receipt_corrections'").get())return {...empty,currentRevision:current.revision};
  const rows=db.prepare('SELECT revision,old_url AS oldUrl,new_url AS newUrl,reason,corrected_at AS correctedAt FROM manual_receipt_corrections WHERE project_id=? AND review_hash=? AND platform=? AND revision<? ORDER BY revision DESC LIMIT ?').all(id,hash,platform,beforeRevision,limit+1);
  const entries=rows.slice(0,limit);return {currentRevision:current.revision,entries,nextBeforeRevision:rows.length>limit?entries.at(-1).revision:null};
 }finally{db.close()}
}
export function saveManualReceipt(file,projectRoot,dbfile,input,now=Date.now()){
 if(input?.confirm!==true)throw new WorkspaceError(400,'Explicit user confirmation required');
 const {id,hash,platform,correction}=input,url=cleanLink(platform,input.url);
 const correcting=Object.hasOwn(input,'correction');
 if(correcting&&(!correction||typeof correction.expectedUrl!=='string'||!Number.isSafeInteger(correction.expectedRevision)||correction.expectedRevision<1||!['incorrect_link','replaced_post'].includes(correction.reason)))throw new WorkspaceError(400,'Correction needs current link, revision and reason');
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw new WorkspaceError(400,'Invalid review hash');
 const status=distributionStatus(projectRoot,dbfile,id,hash);
 if(status.status!=='registered'||!status.mediaVerified)throw new WorkspaceError(409,'Register and verify the exact reviewed media before recording a link');
 const recordedAt=new Date(now).toISOString();
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS manual_receipts (project_id TEXT NOT NULL, review_hash TEXT NOT NULL, platform TEXT NOT NULL, url TEXT NOT NULL, recorded_at TEXT NOT NULL, PRIMARY KEY(project_id,review_hash,platform)); CREATE TABLE IF NOT EXISTS manual_receipt_corrections (project_id TEXT NOT NULL, review_hash TEXT NOT NULL, platform TEXT NOT NULL, revision INTEGER NOT NULL, old_url TEXT NOT NULL, new_url TEXT NOT NULL, reason TEXT NOT NULL, corrected_at TEXT NOT NULL, PRIMARY KEY(project_id,review_hash,platform,revision)); BEGIN IMMEDIATE;');
  try{
   const row=readRows(db,id,hash).find(r=>r.platform===platform);
   if(correcting){
    if(!row||row.url!==correction.expectedUrl||row.revision!==correction.expectedRevision)throw new WorkspaceError(409,'Link changed; reload the recorded version before correcting');
    if(row.url===url){db.exec('COMMIT');return {receipt:row,created:false,corrected:false}}
    const revision=row.revision+1;
    db.prepare('INSERT INTO manual_receipt_corrections VALUES (?,?,?,?,?,?,?,?)').run(id,hash,platform,revision,row.url,url,correction.reason,recordedAt);
    db.prepare('UPDATE manual_receipts SET url=?,recorded_at=? WHERE project_id=? AND review_hash=? AND platform=?').run(url,recordedAt,id,hash,platform);
    db.exec('COMMIT');return {receipt:{platform,url,recordedAt,revision,source:'user_reported'},created:false,corrected:true};
   }
   if(row){
    if(row.url!==url)throw new WorkspaceError(409,'A different link is already recorded; no overwrite');
    db.exec('COMMIT');return {receipt:row,created:false};
   }
   db.prepare('INSERT INTO manual_receipts VALUES (?,?,?,?,?)').run(id,hash,platform,url,recordedAt);
   db.exec('COMMIT');return {receipt:{platform,url,recordedAt,revision:1,source:'user_reported'},created:true};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}

const metricNames=['views','likes','comments','favorites','shares'];
function metricRef(projectRoot,dbfile,input){
 const {id,hash,platform}=input??{};
 if(!Object.hasOwn(routes,platform)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw new WorkspaceError(400,'Invalid observation reference');
 if(distributionStatus(projectRoot,dbfile,id,hash).status!=='registered')throw new WorkspaceError(409,'Register the exact reviewed work before recording observations');
 return {id,hash,platform};
}
function isoTime(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v))throw new WorkspaceError(400,'Use explicit UTC timestamps');
 const ms=Date.parse(v);
 if(!Number.isFinite(ms)||new Date(ms).toISOString()!==(v.length===20?v.replace('Z','.000Z'):v))throw new WorkspaceError(400,'Invalid timestamp');
 return new Date(ms).toISOString();
}
function hasMetrics(db){return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_observations'").get())}
function knownPublication(db,id,hash,platform,revision){
 const explicit=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_publications'").get()
  ?db.prepare('SELECT published_at FROM manual_publications WHERE project_id=? AND review_hash=? AND platform=? AND revision=?').get(id,hash,platform,revision)?.published_at:null;
 if(explicit)return explicit;
 const legacy=hasMetrics(db)?db.prepare('SELECT observation FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? ORDER BY sampled_at DESC LIMIT 1').get(id,hash,platform,revision):null;
 return legacy?JSON.parse(legacy.observation).publishedAt:null;
}
export function saveManualPublication(file,projectRoot,dbfile,input,now=Date.now()){
 if(input?.confirm!==true)throw new WorkspaceError(400,'Explicit user confirmation required');
 const {id,hash,platform}=metricRef(projectRoot,dbfile,input);
 const publishedAt=isoTime(input.publishedAt),expectedRevision=input.expectedRevision;
 const correcting=Object.hasOwn(input,'correction');
 const expected=correcting?isoTime(input.correction?.expectedPublishedAt):null;
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||Date.parse(publishedAt)>now)throw new WorkspaceError(400,'Provide the current link revision and an actual past publication time');
 if(!fs.existsSync(file))throw new WorkspaceError(409,'Record a public post link first');
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA busy_timeout=4000; BEGIN IMMEDIATE;');
  try{
   const receipt=readRows(db,id,hash).find(r=>r.platform===platform);
   if(!receipt||receipt.revision!==expectedRevision)throw new WorkspaceError(409,'Post link changed or missing; refresh before recording');
   const known=knownPublication(db,id,hash,platform,receipt.revision);
   if(correcting){
    if(!known||known!==expected)throw new WorkspaceError(409,'Publication time changed; reload before correcting');
    if(known===publishedAt){db.exec('COMMIT');return {created:false,corrected:false,publishedAt}}
    if(hasMetrics(db)&&db.prepare('SELECT 1 FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? LIMIT 1').get(id,hash,platform,receipt.revision))throw new WorkspaceError(409,'Publication time is locked after an observation is recorded');
    db.exec('CREATE TABLE IF NOT EXISTS manual_publication_corrections (seq INTEGER PRIMARY KEY, project_id TEXT NOT NULL, review_hash TEXT NOT NULL, platform TEXT NOT NULL, revision INTEGER NOT NULL, old_time TEXT NOT NULL, new_time TEXT NOT NULL, corrected_at TEXT NOT NULL)');
    db.prepare('INSERT INTO manual_publication_corrections (project_id,review_hash,platform,revision,old_time,new_time,corrected_at) VALUES (?,?,?,?,?,?,?)').run(id,hash,platform,receipt.revision,known,publishedAt,new Date(now).toISOString());
    const updated=db.prepare('UPDATE manual_publications SET published_at=? WHERE project_id=? AND review_hash=? AND platform=? AND revision=? AND published_at=?').run(publishedAt,id,hash,platform,receipt.revision,known);
    if(updated.changes!==1)throw new WorkspaceError(409,'Publication time changed; reload before correcting');
    db.exec('COMMIT');return {created:false,corrected:true,publishedAt};
   }
   if(known&&known!==publishedAt)throw new WorkspaceError(409,'Publication time differs from the recorded time for this link version');
   if(known){db.exec('COMMIT');return {created:false,publishedAt}}
   db.exec('CREATE TABLE IF NOT EXISTS manual_publications (project_id TEXT NOT NULL, review_hash TEXT NOT NULL, platform TEXT NOT NULL, revision INTEGER NOT NULL, published_at TEXT NOT NULL, PRIMARY KEY(project_id,review_hash,platform,revision))');
   db.prepare('INSERT INTO manual_publications VALUES (?,?,?,?,?)').run(id,hash,platform,receipt.revision,publishedAt);
   db.exec('COMMIT');return {created:true,publishedAt};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}
// Manual review windows use actual sample ages, not a later count substituted for an earlier one.
function reviewMilestones(db,id,hash,platform,revision,publishedAt,now){
 const hour=3600000, start=Date.parse(publishedAt);
 const iso=ms=>new Date(ms).toISOString();
 const common='SELECT sampled_at,observation FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? AND sampled_at>=? AND sampled_at<=?';
 const available=hasMetrics(db);
 const earlier=available?db.prepare(common+' ORDER BY sampled_at DESC LIMIT 1'):null;
 const later=available?db.prepare(common+' ORDER BY sampled_at ASC LIMIT 1'):null;
 const windows=[[1,3],[3,6],[7,12]].map(([days,toleranceHours])=>{
  const target=start+days*24*hour, from=target-toleranceHours*hour, to=target+toleranceHours*hour;
  const prefix=[id,hash,platform,revision];
  const a=earlier?.get(...prefix,iso(from),iso(target));
  const b=later?.get(...prefix,iso(target),iso(to));
  const best=!a?b:!b?a:target-Date.parse(a.sampled_at)<=Date.parse(b.sampled_at)-target?a:b;
  const state=best?'recorded':now<from?'waiting':now<=to?'open':'missed';
  return {days,toleranceHours,targetAt:iso(target),windowStart:iso(from),windowEnd:iso(to),state,observation:best?JSON.parse(best.observation):null};
 });
 return {source:'user_reported',publishedAt,windows};
}
// The operations board needs only milestones and status, never stored links or counts.
export function readManualReviewMap(db,now){
 const map=new Map();
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_receipts'").get())return map;
 const hasAudit=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_receipt_corrections'").get();
 const revision=hasAudit?'COALESCE((SELECT MAX(c.revision) FROM manual_receipt_corrections c WHERE c.project_id=r.project_id AND c.review_hash=r.review_hash AND c.platform=r.platform),1)':'1';
 for(const r of db.prepare('SELECT project_id,review_hash,platform,'+revision+' AS revision FROM manual_receipts r ORDER BY platform').all()){
  const publishedAt=knownPublication(db,r.project_id,r.review_hash,r.platform,r.revision);
  const milestones=publishedAt?reviewMilestones(db,r.project_id,r.review_hash,r.platform,r.revision,publishedAt,now):null;
  const result={platform:r.platform,source:'user_reported',publishedAt,windows:milestones?milestones.windows.map(({observation,...window})=>window):[]};
  const key=r.project_id+'|'+r.review_hash;
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(result);
 }
 return map;
}
export function manualMetricsList(file,projectRoot,dbfile,input,now=Date.now()){
 const {id,hash,platform}=metricRef(projectRoot,dbfile,input);
 const empty={currentRevision:null,entries:[],priorCount:0,total:0,milestones:null};
 if(!fs.existsSync(file))return empty;
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN;');
  const receipt=readRows(db,id,hash).find(r=>r.platform===platform);
  if(!receipt)return empty;
  const publishedAt=knownPublication(db,id,hash,platform,receipt.revision);
  const milestones=publishedAt?reviewMilestones(db,id,hash,platform,receipt.revision,publishedAt,now):null;
  if(!hasMetrics(db))return {...empty,currentRevision:receipt.revision,milestones};
  const [current,prior]=[db.prepare('SELECT COUNT(*) AS n FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=?').get(id,hash,platform,receipt.revision).n,db.prepare('SELECT COUNT(*) AS n FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision<>?').get(id,hash,platform,receipt.revision).n];
  const entries=db.prepare('SELECT observation FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? ORDER BY sampled_at DESC LIMIT 100').all(id,hash,platform,receipt.revision).map(r=>JSON.parse(r.observation));
  return {currentRevision:receipt.revision,entries,priorCount:prior,total:current,milestones};
 }finally{db.close()}
}
export function saveManualMetrics(file,projectRoot,dbfile,input,now=Date.now()){
 if(input?.confirm!==true)throw new WorkspaceError(400,'Explicit user confirmation required');
 const {id,hash,platform}=metricRef(projectRoot,dbfile,input);
 const {expectedRevision,metrics}=input;
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||!metrics||Object.keys(metrics).length!==metricNames.length||!metricNames.every(k=>Object.hasOwn(metrics,k)&&(metrics[k]===null||Number.isSafeInteger(metrics[k])&&metrics[k]>=0&&metrics[k]<=1e12))||metrics.views===null)throw new WorkspaceError(400,'Provide views and nonnegative integer or unknown interaction counts');
 const publishedAt=isoTime(input.publishedAt),sampledAt=isoTime(input.sampledAt);
 const ageHours=(Date.parse(sampledAt)-Date.parse(publishedAt))/3600000;
 if(ageHours<0||Date.parse(sampledAt)>now)throw new WorkspaceError(400,'Observation must follow publication and not be in the future');
 if(!fs.existsSync(file))throw new WorkspaceError(409,'Record a public post link first');
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA busy_timeout=4000; BEGIN IMMEDIATE;');
  try{
   const receipt=readRows(db,id,hash).find(r=>r.platform===platform);
   if(!receipt||receipt.revision!==expectedRevision)throw new WorkspaceError(409,'Post link changed or missing; refresh before recording');
   db.exec('CREATE TABLE IF NOT EXISTS manual_observations (project_id TEXT NOT NULL, review_hash TEXT NOT NULL, platform TEXT NOT NULL, revision INTEGER NOT NULL, sampled_at TEXT NOT NULL, observation TEXT NOT NULL, PRIMARY KEY(project_id,review_hash,platform,revision,sampled_at))');
   const counts=Object.fromEntries(metricNames.map(k=>[k,metrics[k]]));
   const complete=metricNames.slice(1).every(k=>counts[k]!==null);
   const interactionRate=complete&&counts.views>0?Math.round(metricNames.slice(1).reduce((sum,k)=>sum+counts[k],0)/counts.views*10000)/100:null;
   const observation={source:'user_reported',receiptRevision:receipt.revision,publishedAt,sampledAt,ageHours,metrics:counts,interactionRate};
   const row=db.prepare('SELECT observation FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? AND sampled_at=?').get(id,hash,platform,receipt.revision,sampledAt);
   if(row){
    const previous=JSON.parse(row.observation);
    if(JSON.stringify(previous)!==JSON.stringify(observation))throw new WorkspaceError(409,'Observation at this time already exists; use a new actual sample time');
    db.exec('COMMIT');return {created:false,observation:previous};
   }
   const known=knownPublication(db,id,hash,platform,receipt.revision);
   if(known&&known!==publishedAt)throw new WorkspaceError(409,'Publication time differs from existing observations for this link version');
   db.prepare('INSERT INTO manual_observations VALUES (?,?,?,?,?,?)').run(id,hash,platform,receipt.revision,sampledAt,JSON.stringify(observation));
   db.exec('COMMIT');return {created:true,observation};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{db.close()}
}

export function compareManualMetrics(file,projectRoot,dbfile,input,now=Date.now()){
 const {before,after,platform,days}=input??{};
 if(typeof before!=='string'||typeof after!=='string'||before===after||!Object.hasOwn(routes,platform)||![1,3,7].includes(days))throw new WorkspaceError(400,'Use two distinct registered works, one platform and D1/D3/D7');
 const refs=[before,after].map(id=>{
  const review=readReviewed(projectRoot,id);
  if(!review||!registered(dbfile,id,review))throw new WorkspaceError(409,'Both works must have an exact registered review');
  return {id,hash:review.receipt.reviewHash};
 });
 const empty=(r,state)=>({id:r.id,state,observation:null});
 const result=(a,b,duplicate=false)=>{
  const observed=!!a.observation&&!!b.observation;
  // Both samples can belong to the same D3/D7 window yet be many hours apart.
  // Use the same maximum age gap as automated same-platform reviews.
  const ageMismatch=observed&&(!Number.isFinite(a.observation.ageHours)||!Number.isFinite(b.observation.ageHours)||Math.abs(a.observation.ageHours-b.observation.ageHours)>3);
  const comparable=observed&&!duplicate&&!ageMismatch;
  const ar=a.observation?.interactionRate,br=b.observation?.interactionRate;
  const delta=comparable?{views:b.observation.metrics.views-a.observation.metrics.views,interactionRatePoints:ar!=null&&br!=null?Math.round((br-ar)*100)/100:null}:null;
  return {source:'user_reported',platform,days,before:a,after:b,comparable,reason:duplicate?'same_post':ageMismatch?'age_mismatch':comparable?null:'missing_window',delta};
 };
 if(!fs.existsSync(file))return result(...refs.map(r=>empty(r,'missing_link')));
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN;');
  const receipts=refs.map(r=>readRows(db,r.id,r.hash).find(v=>v.platform===platform));
  const rows=refs.map((r,i)=>{
   const receipt=receipts[i];if(!receipt)return empty(r,'missing_link');
   const publication=knownPublication(db,r.id,r.hash,platform,receipt.revision);
   if(!publication)return empty(r,'uninitialized');
   const w=reviewMilestones(db,r.id,r.hash,platform,receipt.revision,publication,now).windows.find(v=>v.days===days);
   return {id:r.id,state:w.state,observation:w.observation};
  });
  return result(...rows,Boolean(receipts[0]&&receipts[1]&&receipts[0].url===receipts[1].url));
 }finally{db.close()}
}

function comparisonCell(value){
 if(value===null||value===undefined)value='unknown';
 let s=String(value);
 if(typeof value!=='number'&&(/^[\s\u0000-\u001f]*[=+@-]/u.test(s.normalize('NFKC'))||/^[\t\r\n]/u.test(s)))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
// Export real manual observations, without publication URLs or prior link revisions.
export function manualMetricsExport(file,projectRoot,dbfile,input,now=Date.now()){
 const {id,hash,platform}=metricRef(projectRoot,dbfile,input);
 const revision=input.expectedRevision;
 if(!Number.isSafeInteger(revision)||revision<1)throw new WorkspaceError(400,'Current link revision required');
 if(!fs.existsSync(file))throw new WorkspaceError(409,'Record a public post link first');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN;');
  const receipt=readRows(db,id,hash).find(r=>r.platform===platform);
  if(!receipt||receipt.revision!==revision)throw new WorkspaceError(409,'Post link changed or missing; refresh before exporting');
  const entries=hasMetrics(db)?db.prepare('SELECT observation FROM manual_observations WHERE project_id=? AND review_hash=? AND platform=? AND revision=? ORDER BY sampled_at ASC LIMIT 10001').all(id,hash,platform,revision):[];
  if(entries.length>10000)throw new WorkspaceError(413,'More than 10000 observations; export limit exceeded, no partial file');
  const header=['source','platform','receipt_revision','work_id','review_hash','published_at_utc','sampled_at_utc','actual_age_hours','views','likes','comments','favorites','shares','interaction_rate_percent','exported_at_utc','evidence_limit'];
  const exportedAt=new Date(now).toISOString();
  const rows=entries.map(({observation})=>{
   const o=JSON.parse(observation),m=o.metrics;
   return ['user_reported',platform,revision,id,hash,o.publishedAt,o.sampledAt,o.ageHours,...metricNames.map(k=>m[k]),o.interactionRate,exportedAt,'Manual observations; not independently verified'];
  });
  return {source:'user_reported',revision,count:rows.length,filename:'xuan-observations-'+platform+'-v'+revision+'.csv',csv:'\uFEFF'+[header,...rows].map(row=>row.map(comparisonCell).join(',')).join('\r\n')+'\r\n'};
 }finally{db.close()}
}
export function manualComparisonExport(file,projectRoot,dbfile,input,now=Date.now()){
 const comparison=compareManualMetrics(file,projectRoot,dbfile,input,now);
 const {before,after,platform,days,comparable,reason,delta}=comparison;
 const header=['source','checked_at_utc','platform','window_days','side','work_id','state','receipt_revision','published_at_utc','sampled_at_utc','actual_age_hours','views','likes','comments','favorites','shares','interaction_rate_percent','comparable','reason','views_difference_after_minus_before','interaction_rate_difference_pp','evidence_limit'];
 const common=['user_reported',new Date(now).toISOString(),platform,days];
 const limit='Manual observations; not independently verified; no causal conclusion';
 const rows=[['baseline',before],['comparison',after]].map(([side,r])=>{
  const o=r.observation,m=o?.metrics;
  return [...common,side,r.id,r.state,o?.receiptRevision,o?.publishedAt,o?.sampledAt,o?.ageHours,m?.views,m?.likes,m?.comments,m?.favorites,m?.shares,o?.interactionRate,comparable,reason??'none','','',limit];
 });
 rows.push([...common,'difference','','',null,null,null,null,null,null,null,null,null,null,comparable,reason??'none',delta?.views,delta?.interactionRatePoints,limit]);
 return {source:'user_reported',comparable,comparison,filename:'xuan-manual-comparison-'+platform+'-D'+days+'.csv',csv:'\uFEFF'+[header,...rows].map(row=>row.map(comparisonCell).join(',')).join('\r\n')+'\r\n'};
}
