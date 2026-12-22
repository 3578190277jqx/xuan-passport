import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {assertManualConfig,PLATFORMS} from '../policy.mjs';
import {createHash} from 'node:crypto';
import {reviewHash} from './content.mjs';
const hub=fileURLToPath(new URL('../maitian/src/hub.mjs',import.meta.url));
export function registerPlan(runtime,id){
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw new Error('Invalid project ID');
 const cfg=path.join(runtime,'config.json'),dbfile=path.join(runtime,'hub.db');
 const config=JSON.parse(fs.readFileSync(cfg,'utf8'));assertManualConfig(config,runtime);
 const root=fs.realpathSync(config.rootPath),dir=fs.realpathSync(path.join(root,id));
 if(path.dirname(dir)!==root||path.basename(dir)!==id)throw new Error('Project outside workspace');
 const file=path.join(dir,'publish.json'),real=fs.realpathSync(file);
 if(path.dirname(real)!==dir||path.basename(real)!=='publish.json')throw new Error('Invalid project file');
 const plan=JSON.parse(fs.readFileSync(file,'utf8'));
 const receiptFile=path.join(dir,'xuan-review.json');
 if(!fs.existsSync(receiptFile)||fs.realpathSync(receiptFile)!==receiptFile)throw new Error('Missing review receipt');
 const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
 if(receipt.version!==1||receipt.planDigest!==createHash('sha256').update(JSON.stringify(plan)).digest('hex')||
 receipt.reviewHash!==reviewHash(receipt.brief,receipt.draft,receipt.choices,receipt.assets))throw new Error('Review integrity mismatch; create a new reviewed plan');
 if(plan.version!==1||plan.id!==id||!plan.platforms||Object.keys(plan.platforms).length!==3||!PLATFORMS.every(p=>Object.hasOwn(plan.platforms,p)&&!plan.platforms[p].skip))throw new Error('Expected one reviewed Xuan three-platform plan');
 function check(){
  if(!fs.existsSync(dbfile))return false;
  const db=new DatabaseSync(dbfile,{readOnly:true});try{
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='episodes'").get())return false;
   const ep=db.prepare('SELECT id,dir FROM episodes WHERE id=?').get(id);
   if(!ep)return false;
   const snap=db.prepare('SELECT project FROM snapshots WHERE episode_id=?').get(id);
   const tasks=db.prepare('SELECT platform FROM tasks WHERE episode_id=? ORDER BY platform').all(id).map(t=>t.platform);
   if(path.resolve(ep.dir)!==dir||!snap||JSON.stringify(JSON.parse(snap.project))!==JSON.stringify(plan)||JSON.stringify(tasks)!==JSON.stringify([...PLATFORMS].sort()))throw new Error('Existing project ID has different or incomplete records; do not overwrite');
   return true;
  }finally{db.close()}
 }
 if(check())return {id,status:'registered',duplicate:true};
 // Only the upstream plan command. No browser, fill, daemon, or submit.
 const r=spawnSync(process.execPath,[hub,'plan',dir],{encoding:'utf8',env:{...process.env,MAITIAN_CONFIG:cfg,MAITIAN_DB:dbfile},timeout:15000});
 if(r.status!==0||!check())throw new Error('Registration not verified; inspect local workbench before retrying');
 return {id,status:'registered',duplicate:false};
}
