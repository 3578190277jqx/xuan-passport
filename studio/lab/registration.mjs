import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {assertManualConfig,PLATFORMS} from '../policy.mjs';
import {createHash} from 'node:crypto';
import {reviewHash,planForReview} from './content.mjs';
import {verifyMediaManifest} from './media.mjs';
const localPlan=fileURLToPath(new URL('./register-local.mjs',import.meta.url));
function validId(id){
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id))throw new Error('Invalid project ID');
}
export function readReviewed(projectRoot,id){
 validId(id);
 const candidate=path.join(projectRoot,id);
 if(!fs.existsSync(candidate))return null;
 const root=fs.realpathSync(projectRoot),dir=fs.realpathSync(candidate);
 if(path.dirname(dir)!==root||path.basename(dir)!==id)throw new Error('Project outside workspace');
 const file=path.join(dir,'publish.json'),receiptFile=path.join(dir,'xuan-review.json');
 if(!fs.existsSync(file)&&!fs.existsSync(receiptFile))return null;
 if(!fs.existsSync(file)||!fs.existsSync(receiptFile))throw new Error('Incomplete reviewed export');
 if(fs.realpathSync(file)!==file||fs.realpathSync(receiptFile)!==receiptFile)throw new Error('Invalid project file');
 const plan=JSON.parse(fs.readFileSync(file,'utf8')),receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
 if(![1,2].includes(receipt.version)||receipt.planDigest!==createHash('sha256').update(JSON.stringify(plan)).digest('hex')||
 receipt.reviewHash!==reviewHash(receipt.brief,receipt.draft,receipt.choices,receipt.assets)||
 JSON.stringify(plan)!==JSON.stringify(planForReview(receipt.brief,receipt.draft,receipt.choices,receipt.assets)))throw new Error('Review integrity mismatch; create a new reviewed plan');
 if(plan.version!==1||plan.id!==id||receipt.brief.id!==id||!plan.platforms||Object.keys(plan.platforms).length!==3||!PLATFORMS.every(p=>Object.hasOwn(plan.platforms,p)&&!plan.platforms[p].skip))throw new Error('Expected one reviewed Xuan three-platform plan');
 return {dir,plan,receipt};
}
export function registered(dbfile,id,{dir,plan}){
 if(!fs.existsSync(dbfile))return false;
 const db=new DatabaseSync(dbfile,{readOnly:true});try{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='episodes'").get())return false;
  const ep=db.prepare('SELECT id,dir FROM episodes WHERE id=?').get(id);
  if(!ep)return false;
  const snap=db.prepare('SELECT project FROM snapshots WHERE episode_id=?').get(id);
  const tasks=db.prepare('SELECT platform,state,updated_at,published_at FROM tasks WHERE episode_id=? ORDER BY platform').all(id);
  if(path.resolve(ep.dir)!==dir||!snap||JSON.stringify(JSON.parse(snap.project))!==JSON.stringify(plan)||JSON.stringify(tasks.map(t=>t.platform))!==JSON.stringify([...PLATFORMS].sort()))throw new Error('Existing project ID has different or incomplete records; do not overwrite');
  return tasks.map(t=>({platform:t.platform,state:['planned','pending','running','filled','awaiting_user','scheduled','published','failed','not_logged_in','stopped','skipped'].includes(t.state)?t.state:'unknown',updatedAt:t.updated_at??null,publishedAt:t.state==='published'?t.published_at??null:null}));
 }finally{db.close()}
}
// Read-only reconciliation: file receipt and upstream SQLite are the sources of truth.
export function distributionStatus(projectRoot,dbfile,id,hash){
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid review hash');
 const reviewed=readReviewed(projectRoot,id);
 if(!reviewed)return {id,status:'not_exported'};
 if(reviewed.receipt.reviewHash!==hash)return {id,status:'different_version'};
 const tasks=registered(dbfile,id,reviewed);
 const mediaVerified=reviewed.receipt.version===2&&verifyMediaManifest(projectRoot,id,reviewed.receipt.assets,reviewed.receipt.media);
 const {plan,receipt}=reviewed;
 const copyPackage=mediaVerified?{reviewHash:receipt.reviewHash,schedule:plan.schedule,platforms:PLATFORMS.map(platform=>{
  const v=plan.platforms[platform];
  return {platform,title:v.title,body:v.body??v.desc,tags:v.topics??v.tags,video:plan.video,covers:v.covers.map(ratio=>({ratio,file:plan.covers[ratio]}))};
 })}:undefined;
 return {id,status:tasks?'registered':'exported',mediaVerified,tasks:tasks||[],...(copyPackage?{copyPackage}:{})};
}
export function registerPlan(runtime,id,expectedHash,requireMedia=false){
 validId(id);
 const cfg=path.join(runtime,'config.json'),dbfile=path.join(runtime,'hub.db');
 const config=JSON.parse(fs.readFileSync(cfg,'utf8'));assertManualConfig(config,runtime);
 const reviewed=readReviewed(config.rootPath,id);
 if(!reviewed)throw new Error('Missing reviewed export');
 if(expectedHash!==undefined&&expectedHash!==reviewed.receipt.reviewHash)throw new Error('Reviewed version changed; reload before registration');
 if((requireMedia||reviewed.receipt.version===2)&&!(reviewed.receipt.version===2&&verifyMediaManifest(config.rootPath,id,reviewed.receipt.assets,reviewed.receipt.media)))throw new Error('Media not verified or changed; create a newly reviewed plan');
 if(registered(dbfile,id,reviewed))return {id,status:'registered',duplicate:true};
 // The dedicated child uses the pinned upstream DB APIs in one transaction.
 // No browser, fill, daemon, submit, or notification command is loaded.
 const input={id,hash:reviewed.receipt.reviewHash,planDigest:reviewed.receipt.planDigest,mediaHash:reviewed.receipt.media?.hash??null};
 const r=spawnSync(process.execPath,[localPlan],{input:JSON.stringify(input),encoding:'utf8',env:{...process.env,MAITIAN_CONFIG:cfg,MAITIAN_DB:dbfile},timeout:15000,windowsHide:true});
 if(r.status!==0||!registered(dbfile,id,reviewed))throw new Error('Registration not verified; inspect local workbench before retrying');
 const result=JSON.parse(r.stdout);return {id,status:'registered',duplicate:result.duplicate===true};
}

export function reviewedExperimentLink(projectRoot,dbfile,id){
 const reviewed=readReviewed(projectRoot,id);
 if(!reviewed)return null;
 return {brief:reviewed.receipt.brief,choices:reviewed.receipt.choices,reviewHash:reviewed.receipt.reviewHash,registered:Boolean(registered(dbfile,id,reviewed))};
}
