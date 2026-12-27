import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {reviewedExperimentLink} from './registration.mjs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {reviewExperiment} from './insights.mjs';
import {WorkspaceError} from './workspace.mjs';
import {PLATFORMS} from '../policy.mjs';
const validId=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(v);
function open(file){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const db=new DatabaseSync(file);
 try{db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS experiment_cards (id TEXT PRIMARY KEY, card TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS experiment_results (id TEXT PRIMARY KEY, card_id TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);');return db;}
 catch(e){db.close();throw e;}
}
function withDb(file,fn){const db=open(file);try{return fn(db)}finally{db.close()}}
export function experimentRequest(file,dbfile,action,input,projectRoot,now=Date.now()){
 if(action==='list'){
  if(!fs.existsSync(file))return {cards:[]};
  return withDb(file,db=>({cards:db.prepare('SELECT card FROM experiment_cards ORDER BY created_at DESC,id').all().map(r=>{
   const card=JSON.parse(r.card);
   return {...card,results:db.prepare('SELECT result FROM experiment_results WHERE card_id=? ORDER BY created_at DESC,id').all(card.id).map(v=>JSON.parse(v.result))};
  })}));
 }
 if(action==='evaluate')return evaluateExperiment(file,dbfile,projectRoot,input,now);
 if(action!=='capture')throw new WorkspaceError(404,'Unknown experiment action');
 const {before,after,days,platform,key}=input??{};
 if(!validId(before)||!validId(after)||before===after||!PLATFORMS.includes(platform)||![1,3,7].includes(days)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw new WorkspaceError(400,'Invalid experiment evidence selection');
 const report=reviewExperiment(dbfile,before,after,days,'live',now),p=report?.platforms.find(p=>p.platform===platform);
 if(!p||p.status!=='comparable')throw new WorkspaceError(400,'Comparable evidence required on this platform');
 if(p.experimentKey!==key)throw new WorkspaceError(409,'Comparison changed; refresh evidence before saving');
 const card={id:key,source:'live',beforeId:before,baselineId:after,platform,days,previous:p.before,baseline:p.after,observedDelta:p.deltaRatePoints,variable:p.nextExperiment.variable,metric:p.nextExperiment.metric,hypothesis:p.nextExperiment.hypothesis,controls:p.nextExperiment.controls,criterion:p.nextExperiment.criterion,caution:report.caution,createdAt:new Date().toISOString()};
 return withDb(file,db=>{
  const r=db.prepare('INSERT OR IGNORE INTO experiment_cards VALUES (?,?,?)').run(key,JSON.stringify(card),card.createdAt);
  return {created:r.changes===1,card:JSON.parse(db.prepare('SELECT card FROM experiment_cards WHERE id=?').get(key).card)};
 });
}
export function resolveExperiment(file,brief){
 if(!brief.experiment)return null;
 const {id,style}=brief.experiment;
 if(!fs.existsSync(file))throw new WorkspaceError(404,'Experiment not found');
 const card=withDb(file,db=>{const r=db.prepare('SELECT card FROM experiment_cards WHERE id=?').get(id);return r?JSON.parse(r.card):null;});
 if(!card||card.source!=='live')throw new WorkspaceError(404,'Experiment not found');
 if([card.beforeId,card.baselineId].includes(brief.id))throw new WorkspaceError(400,'Next experiment needs a different project ID');
 return {id:card.id,platform:card.platform,style,days:card.days,baselineId:card.baselineId};
}
export function assertExperimentSelection(file,brief,choices,draft){
 const context=resolveExperiment(file,brief);
 if(context&&choices?.[context.platform]!==0)throw new WorkspaceError(400,'Choose hook A on the experiment platform, or detach the experiment');
 if(context){const hook=draft?.platforms?.[context.platform]?.hooks?.[0];if(typeof hook!=='string'||(context.style==='question')!==/[?？]/.test(hook))throw new WorkspaceError(400,'Hook A punctuation does not match chosen question or direct style; edit the hook and review again');}
 return context;
}


function evaluateExperiment(file,dbfile,projectRoot,input,now){
 const {id,candidateId}=input??{};
 if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||!validId(candidateId))throw new WorkspaceError(400,'Invalid evaluation selection');
 if(!fs.existsSync(file))throw new WorkspaceError(404,'Experiment not found');
 const card=withDb(file,db=>{const v=db.prepare('SELECT card FROM experiment_cards WHERE id=?').get(id);return v?JSON.parse(v.card):null});
 if(!card)throw new WorkspaceError(404,'Experiment not found');
 if([card.beforeId,card.baselineId].includes(candidateId))throw new WorkspaceError(400,'Choose a new experiment work');
 const linked=reviewedExperimentLink(projectRoot,dbfile,candidateId);
 if(!linked||linked.brief.experiment?.id!==id||linked.choices?.[card.platform]!==0)throw new WorkspaceError(400,'Candidate must be a reviewed work linked to this experiment using hook A');
 if(!linked.registered)return {status:'waiting',reason:'Candidate not registered'};
 const report=reviewExperiment(dbfile,card.baselineId,candidateId,card.days,'live',now),p=report?.platforms.find(v=>v.platform===card.platform);
 if(!p||p.status!=='comparable')return {status:'waiting',reason:'No comparable actual publication and same-age sample yet'};
 if(JSON.stringify(p.before)!==JSON.stringify(card.baseline))return {status:'baseline_changed',reason:'Stored baseline evidence differs from current source; capture a new card instead'};
 const evidence={cardId:id,candidateId,platform:card.platform,days:card.days,style:linked.brief.experiment.style,reviewHash:linked.reviewHash,baseline:card.baseline,observed:p.after,deltaRatePoints:p.deltaRatePoints};
 const resultId=createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
 const result={id:resultId,status:'observed',...evidence,caution:report.caution,createdAt:new Date().toISOString()};
 return withDb(file,db=>{
  const r=db.prepare('INSERT OR IGNORE INTO experiment_results VALUES (?,?,?,?)').run(resultId,id,JSON.stringify(result),result.createdAt);
  return {status:'observed',created:r.changes===1,result:JSON.parse(db.prepare('SELECT result FROM experiment_results WHERE id=?').get(resultId).result)};
 });
}