import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {WorkspaceError} from './workspace.mjs';
import {distributionStatus} from './registration.mjs';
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
