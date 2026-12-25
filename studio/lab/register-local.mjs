// A deliberately narrow subprocess, using the fixed upstream SQLite API without
// importing the hub CLI or any browser/notification functionality.
import fs from 'node:fs';
import path from 'node:path';
import {assertManualConfig,PLATFORMS} from '../policy.mjs';
import {readReviewed} from './registration.mjs';
import {verifyMediaManifest} from './media.mjs';
const cfg=process.env.MAITIAN_CONFIG,dbfile=process.env.MAITIAN_DB;
let db;
try{
 if(!cfg||!dbfile||!path.isAbsolute(cfg)||!path.isAbsolute(dbfile)||path.basename(cfg)!=='config.json'||dbfile!==path.join(path.dirname(cfg),'hub.db'))throw new Error('Invalid local registration configuration');
 const config=JSON.parse(fs.readFileSync(cfg,'utf8'));assertManualConfig(config,path.dirname(cfg));
 const input=JSON.parse(fs.readFileSync(0,'utf8')),reviewed=readReviewed(config.rootPath,input.id);
 if(!reviewed||reviewed.receipt.reviewHash!==input.hash||reviewed.receipt.planDigest!==input.planDigest||(reviewed.receipt.media?.hash??null)!==input.mediaHash)throw new Error('Reviewed export changed');
 if(reviewed.receipt.version===2&&!verifyMediaManifest(config.rootPath,input.id,reviewed.receipt.assets,reviewed.receipt.media))throw new Error('Reviewed media changed');
 const upstream=await import('../maitian/src/db.mjs');db=upstream.db;
 db.exec('BEGIN IMMEDIATE');
 try{
  const {plan,dir}=reviewed,id=plan.id,duplicate=Boolean(upstream.getEpisode(id));
  if(!duplicate){
   if(upstream.getSnapshot(id)||upstream.getTasks(id).length)throw new Error('Existing incomplete records; do not overwrite');
   upstream.upsertEpisode({id,episode:plan.episode,name:plan.name,dir,schedule:plan.schedule||null});
   upstream.saveSnapshot(id,plan);
   for(const platform of PLATFORMS){const off=config.disabled.includes(platform);upstream.setTask(id,platform,off?'skipped':'planned',off?'\u5df2\u5728\u7cfb\u7edf\u91cc\u505c\u7528':'');}
   upstream.log(id,'','plan',dir);
  }
  db.exec('COMMIT');console.log(JSON.stringify({duplicate}));
 }catch(e){db.exec('ROLLBACK');throw e;}
}catch{console.error('Local registration failed; no incomplete transaction is committed.');process.exitCode=1;}
finally{db?.close();}
