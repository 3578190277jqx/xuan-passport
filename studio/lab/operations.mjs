import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readReviewed,registered} from './registration.mjs';
import {quickMedia} from './media.mjs';
import {publicationTime} from './insights.mjs';
import {WorkspaceError} from './workspace.mjs';
import {readManualReviewMap} from './manual-receipts.mjs';
const dayMs=86400000,offset=8*3600000;
const dayKey=x=>new Date(x+offset).toISOString().slice(0,10);
const idOk=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id);
const attentionStates=new Set(['filled','awaiting_user','failed','not_logged_in','stopped','unknown']);
const terminal=new Set(['published','skipped']);
function readDb(file,fn){
 if(!fs.existsSync(file))return null;
 const db=new DatabaseSync(file,{readOnly:true});
 try{db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');return fn(db)}finally{db.close()}
}
const tableExists=(db,t)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));
function heads(file){
 return readDb(file,db=>tableExists(db,'revisions')?db.prepare('SELECT r.id,r.revision,r.hash,r.payload,r.topic FROM revisions r JOIN (SELECT id,MAX(revision) AS revision FROM revisions GROUP BY id) x ON r.id=x.id AND r.revision=x.revision'+(tableExists(db,'archived_drafts')?' LEFT JOIN archived_drafts a ON a.id=r.id AND a.revision=r.revision WHERE a.id IS NULL':'')).all():[])??[];
}
function experimentMap(file){
 const cards=new Map(),results=new Map();
 readDb(file,db=>{
  if(tableExists(db,'experiment_cards'))for(const row of db.prepare('SELECT id,card FROM experiment_cards').all())cards.set(row.id,JSON.parse(row.card));
  if(tableExists(db,'experiment_results'))for(const row of db.prepare('SELECT card_id,result FROM experiment_results').all()){
   const r=JSON.parse(row.result),key=row.card_id+'|'+r.candidateId+'|'+r.reviewHash;results.set(key,r);
  }
 });
 return {cards,results};
}
function receiptMap(file,now){
 return readDb(file,db=>{db.exec('BEGIN;');return readManualReviewMap(db,now)})??new Map();
}
function receiptProgress(platforms,recorded){
 return {recorded:platforms.filter(p=>recorded.has(p)),missing:platforms.filter(p=>!recorded.has(p))};
}
function projectIds(root,drafts){
 const ids=new Set(drafts.map(d=>d.id).filter(idOk));
 if(fs.existsSync(root))for(const e of fs.readdirSync(root,{withFileTypes:true})){
  if(e.isDirectory()&&!e.isSymbolicLink()&&idOk(e.name)&&fs.existsSync(path.join(root,e.name,'xuan-review.json')))ids.add(e.name);
 }
 return [...ids];
}
function reviewDue(brief,tasks,reviewHash,experiments,now){
 const ref=brief?.experiment;if(!ref)return null;
 const card=experiments.cards.get(ref.id);if(!card)return {state:'unavailable'};
 const saved=experiments.results.get(ref.id+'|'+brief.id+'|'+reviewHash);
 if(saved)return {state:'saved',days:card.days,platform:card.platform,deltaRatePoints:saved.deltaRatePoints};
 const t=tasks.find(t=>t.platform===card.platform);
 if(!t||t.state!=='published')return {state:'waiting_publication',days:card.days,platform:card.platform};
 const pub=publicationTime(t.publishedAt);
 if(!Number.isFinite(pub))return {state:'unknown_publication_time',days:card.days,platform:card.platform};
 const due=pub+card.days*dayMs;
 return {state:now>=due?'due':'waiting_window',days:card.days,platform:card.platform,dueAt:new Date(due).toISOString()};
}
function rowFor(id,head,files,experiments,now,receipts){
 let latest=null,reviewed=null,tasks=[],stage='draft',media={state:'unchecked'},versionConflict=false,issue=null;
 try{if(head)latest=JSON.parse(head.payload);reviewed=readReviewed(files.projectRoot,id);
  if(reviewed){stage='exported';versionConflict=Boolean(head&&head.hash!==reviewed.receipt.reviewHash);
   const found=registered(files.dbfile,id,reviewed);if(found){stage='registered';tasks=found;}
   media=quickMedia(files.projectRoot,id,reviewed.receipt.assets,reviewed.receipt.version===2?reviewed.receipt.media:null);
  }else if(latest)media=quickMedia(files.projectRoot,id,latest.assets);
 }catch{stage='invalid';issue='review_or_task_integrity';}
 const b=reviewed?.receipt.brief??latest?.brief;
 const schedule=b?.schedule??null,ms=Date.parse(schedule??''),day=Number.isFinite(ms)?dayKey(ms):null;
 const review=reviewDue(b,tasks,reviewed?.receipt.reviewHash,experiments,now);
 const manualReviews=stage==='registered'&&receipts?(receipts.get(id+'|'+reviewed.receipt.reviewHash)??[]).filter(r=>tasks.some(t=>t.platform===r.platform)):null;
 // A skipped platform has no outstanding publication/link requirement, but preserve any
 // existing user-reported publication evidence if the upstream task was subsequently skipped.
 const recorded=new Set(manualReviews?.map(r=>r.platform)??[]);
 const manualReceiptProgress=manualReviews?receiptProgress(tasks.filter(t=>t.state!=='skipped'||recorded.has(t.platform)).map(t=>t.platform),recorded):null;
 // User-reported links resolve the scheduling reminder only; do not change upstream task states.
 const complete=stage==='registered'&&tasks.length>0&&tasks.every(t=>terminal.has(t.state)||recorded.has(t.platform));
 const overdue=Number.isFinite(ms)&&now>ms&&!complete;
 return {manualReceiptProgress,manualReviews,id,topic:b?.topic??head?.topic??id,revision:head?.revision??null,schedule,day,draftSchedule:versionConflict?latest?.brief.schedule??null:null,stage,media,tasks,overdue,versionConflict,issue,review,experimentLinked:Boolean(b?.experiment),experimentId:b?.experiment?.id??null};
}
function assemble(rows,now,days,source,unavailableSources=[]){
 const today=dayKey(now),last=dayKey(now+(days-1)*dayMs);
 for(const r of rows){
  const flags=[];
  if(r.issue||r.stage==='invalid')flags.push('integrity');
  if(r.versionConflict)flags.push('version_conflict');
  if(r.media.state==='missing'||r.media.state==='changed')flags.push('media');
  if(r.stage==='exported'&&r.media.state==='needs_preflight')flags.push('legacy_media');
  if(r.tasks.some(t=>attentionStates.has(t.state)))flags.push('platform');
  if(r.overdue)flags.push('overdue');
  if(r.review?.state==='due'||r.review?.state==='unknown_publication_time'||r.review?.state==='unavailable')flags.push('review');
  if(r.stage==='draft')flags.push('draft');
  if(r.stage==='exported')flags.push('register');
  r.flags=flags;
 }
 const manualAvailable=!unavailableSources.includes('manual_receipts');
 const manualRows=rows.flatMap(r=>r.manualReviews??[]);
 const manualCount=state=>manualAvailable?manualRows.reduce((n,r)=>n+r.windows.filter(w=>w.state===state).length,0):null;
 const range=Array.from({length:days},(_,i)=>{const day=dayKey(now+i*dayMs),list=rows.filter(r=>r.day===day);return {day,ids:list.map(r=>r.id),count:list.length};});
 rows.sort((a,b)=>(b.flags.filter(f=>!['draft','register'].includes(f)).length-a.flags.filter(f=>!['draft','register'].includes(f)).length)||(a.schedule??'9999').localeCompare(b.schedule??'9999')||a.id.localeCompare(b.id));
 return {source,today,rangeEnd:last,days,checkedAt:new Date(now).toISOString(),unavailableSources,rows,calendar:range,summary:{total:rows.length,drafts:rows.filter(r=>r.stage==='draft').length,exported:rows.filter(r=>r.stage==='exported').length,registered:rows.filter(r=>r.stage==='registered').length,attention:rows.filter(r=>r.flags.some(f=>!['draft','register'].includes(f))).length,platformAttention:rows.reduce((n,r)=>n+r.tasks.filter(t=>attentionStates.has(t.state)).length,0),overdue:rows.filter(r=>r.overdue).length,reviewDue:rows.filter(r=>r.review?.state==='due').length,manualReviewOpen:manualCount('open'),manualReviewMissed:manualCount('missed'),manualReviewUninitialized:manualAvailable?manualRows.filter(r=>!r.publishedAt).length:null,manualReceiptRecorded:unavailableSources.includes('manual_receipts')?null:rows.reduce((n,r)=>n+(r.manualReceiptProgress?.recorded.length??0),0),manualReceiptMissing:unavailableSources.includes('manual_receipts')?null:rows.reduce((n,r)=>n+(r.manualReceiptProgress?.missing.length??0),0)}};
}
function demoRows(now){
 const row=(id,topic,delta,stage,media,tasks,review=null)=>({id:'demo-'+id,topic,revision:1,schedule:new Date(now+delta*dayMs).toISOString(),day:dayKey(now+delta*dayMs),draftSchedule:null,stage,media:{state:media},tasks,overdue:delta<0&&tasks.some(t=>!terminal.has(t.state)),versionConflict:false,issue:null,review,experimentLinked:!!review,manualReviews:stage==='registered'?[{platform:'bilibili',source:'user_reported',publishedAt:null,windows:[]}]:null,manualReceiptProgress:stage==='registered'?receiptProgress(tasks.map(t=>t.platform),new Set(['bilibili'])):null});
 return [row('draft','模拟：新选题',1,'draft','missing',[]),row('waiting','模拟：已审核待登记',0,'exported','needs_digest_check',[]),row('release','模拟：三平台分发',-1,'registered','needs_digest_check',[{platform:'douyin',state:'awaiting_user'},{platform:'xhs',state:'failed'},{platform:'bilibili',state:'published'}]),row('review','模拟：实验复盘',-3,'registered','needs_digest_check',[{platform:'douyin',state:'published'},{platform:'xhs',state:'published'},{platform:'bilibili',state:'published'}],{state:'due',days:1,platform:'douyin',dueAt:new Date(now-dayMs).toISOString()})];
}
export function operationsBoard(files,input,now=Date.now(),demoOnly=false){
 const days=input?.days??7;
 if(![7,14,30].includes(days)||!Number.isFinite(now))throw new WorkspaceError(400,'Choose a 7, 14 or 30 day window');
 if(demoOnly||input?.mode==='demo')return assemble(demoRows(now),now,days,'demo');
 let drafts=[],ids=[],experiments={cards:new Map(),results:new Map()};const unavailable=[];
 try{drafts=heads(files.workspaceFile)}catch{unavailable.push('drafts')}
 try{ids=projectIds(files.projectRoot,drafts)}catch{ids=drafts.map(d=>d.id).filter(idOk);unavailable.push('projects')}
 try{experiments=experimentMap(files.experimentFile)}catch{unavailable.push('experiments')}
 let receipts=null;
 if(files.receiptFile)try{receipts=receiptMap(files.receiptFile,now)}catch{unavailable.push('manual_receipts')}
 const map=new Map(drafts.map(d=>[d.id,d]));
 return assemble(ids.map(id=>rowFor(id,map.get(id),files,experiments,now,receipts)),now,days,'live',unavailable);
}

function csvCell(value){
 let s=String(value??'');
 // Excel/Sheets should never evaluate untrusted project titles as formulas.
 if(/^[\s\u0000-\u001f]*[=+@-]/u.test(s.normalize('NFKC'))||/^[\t\r\n]/u.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
// One row per actionable issue, including work outside the calendar date range.
function actionExport(b){
 const data=[];
 const add=(r,kind,platform='',deadline='',detail='',priority='normal')=>data.push([b.source,b.checkedAt,r.id,r.topic,r.stage,priority,kind,platform,r.schedule??'',deadline,detail]);
 for(const r of b.rows){
  for(const flag of r.flags){
   if(flag==='platform')continue;
   add(r,flag,'',flag==='review'?r.review?.dueAt??'':flag==='overdue'?r.schedule??'':'',flag==='media'?r.media.state:flag==='review'?r.review?.state??'':'',['integrity','version_conflict','overdue','media','review'].includes(flag)?'high':'normal');
  }
  for(const t of r.tasks)if(attentionStates.has(t.state))add(r,'platform',t.platform,'',t.state,'high');
  for(const platform of r.manualReceiptProgress?.missing??[])add(r,'receipt-missing',platform,'','record_link_only_after_actual_publication');
  for(const m of r.manualReviews??[]){
   if(!m.publishedAt)add(r,'manual-setup',m.platform,'','publication_time_not_recorded');
   for(const w of m.windows)if(w.state==='open'||w.state==='missed')add(r,'manual-'+w.state,m.platform,w.windowEnd,'D'+w.days,w.state==='open'?'high':'review');
  }
 }
 const priority={high:0,review:1,normal:2};data.sort((a,z)=>priority[a[5]]-priority[z[5]]||(a[9]||'9999').localeCompare(z[9]||'9999')||a[2].localeCompare(z[2])||a[6].localeCompare(z[6])||a[7].localeCompare(z[7]));
 const header=['数据来源','核对时间 UTC','作品ID','作品名','阶段','优先级','待办类型','平台','计划时间 UTC','截止时间 UTC','说明'];
 return {scope:'actions',source:b.source,count:data.length,filename:'xuan-actions-'+b.source+'-'+b.today+'.csv',csv:'\uFEFF'+[header,...data].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'};
}
export function calendarExport(files,input,now=Date.now(),demoOnly=false){
 const scope=input?.scope??'calendar';if(!['calendar','actions'].includes(scope))throw new WorkspaceError(400,'Unknown export scope');
 const b=operationsBoard(files,input,now,demoOnly);
 if(b.unavailableSources.length)throw new WorkspaceError(409,'Some data sources are unavailable; refresh before exporting');
 if(scope==='actions')return actionExport(b);
 const header=['数据来源','检查时间 UTC','作品ID','作品名称','计划时间（北京时间）','阶段','抖音状态','小红书状态','B站状态','素材状态','风险标记','人工链接登记数（未验证）','人工链接待登记数','复盘状态'];
 const stages={draft:'草稿',exported:'待登记',registered:'已登记',invalid:'异常'};
 const taskState=(r,p)=>r.tasks.find(t=>t.platform===p)?.state??'未登记';
 const rows=b.rows.filter(r=>r.day&&r.day>=b.today&&r.day<=b.rangeEnd).sort((a,z)=>Date.parse(a.schedule)-Date.parse(z.schedule)||a.id.localeCompare(z.id));
 const data=rows.map(r=>[b.source==='demo'?'模拟':'本地快照',b.checkedAt,r.id,r.topic,new Date(Date.parse(r.schedule)+offset).toISOString().slice(0,19).replace('T',' '),stages[r.stage]??'未知',taskState(r,'douyin'),taskState(r,'xhs'),taskState(r,'bilibili'),r.media.state,r.flags.join('; '),r.manualReceiptProgress?.recorded.length??'未知',r.manualReceiptProgress?.missing.length??'未知',r.review?.state??'未关联']);
 return {source:b.source,count:rows.length,filename:'xuan-calendar-'+b.source+'-'+b.today+'-'+b.days+'d.csv',csv:'\uFEFF'+[header,...data].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'};
}
