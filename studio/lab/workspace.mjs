import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {normalizeBrief,validateDraft,normalizedChoices,normalizedAssets,reviewHash} from './content.mjs';

export class WorkspaceError extends Error {
 constructor(status,message){super(message);this.status=status;}
}
const projectId=id=>{
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id))throw new WorkspaceError(400,'Invalid project id');
 return id;
};
const validRevision=(r,min=1)=>Number.isSafeInteger(r)&&r>=min;
function open(file){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS revisions (id TEXT NOT NULL, revision INTEGER NOT NULL, hash TEXT NOT NULL, payload TEXT NOT NULL, topic TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(id,revision)); CREATE TABLE IF NOT EXISTS archived_drafts (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,archived_at TEXT NOT NULL);');
  return db;
 }catch(e){db.close();throw e;}
}
function withDb(file,fn){const db=open(file);try{return fn(db)}finally{db.close()}}
// Read operations cannot migrate a legacy database or see two revisions
// from different committed snapshots while another Lab session saves.
function withReadDb(file,fn){
 const db=new DatabaseSync(file,{readOnly:true});
 try{db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=4000; BEGIN;');return fn(db)}
 finally{db.close()}
}
const hasTable=(db,name)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const latest=(db,id)=>db.prepare('SELECT revision,hash FROM revisions WHERE id=? ORDER BY revision DESC LIMIT 1').get(id);


function assertNotRegistered(id,targets){
 if(targets.dbfile&&fs.existsSync(targets.dbfile)){
  const hub=new DatabaseSync(targets.dbfile,{readOnly:true});
  try{if(hub.prepare("SELECT 1 FROM sqlite_master WHERE name='episodes' AND type='table'").get()&&hub.prepare('SELECT 1 FROM episodes WHERE lower(id)=?').get(id))throw new WorkspaceError(409,'Project already registered');}finally{hub.close()}
 }
}
function assertNewId(db,newId,targets){
 if(latest(db,newId))throw new WorkspaceError(409,'Project ID already exists');
 if(targets.projectRoot&&fs.existsSync(targets.projectRoot)&&fs.readdirSync(targets.projectRoot).some(name=>name.toLowerCase()===newId))throw new WorkspaceError(409,'Project directory already exists');
 assertNotRegistered(newId,targets);
}
function assertUnreviewed(id,targets){
 if(targets.projectRoot&&fs.existsSync(targets.projectRoot)){
  const root=fs.realpathSync(targets.projectRoot),name=fs.readdirSync(root).find(x=>x.toLowerCase()===id);
  if(name!==undefined){
   const dir=path.join(root,name);
   if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==dir)throw new WorkspaceError(409,'Invalid local project directory');
   if(fs.readdirSync(dir).some(x=>['publish.json','xuan-review.json'].includes(x.toLowerCase())))throw new WorkspaceError(409,'Reviewed or incomplete export cannot be archived');
  }
 }
 assertNotRegistered(id,targets);
}
const archiveRow=(db,id)=>db.prepare('SELECT revision,archived_at AS archivedAt FROM archived_drafts WHERE id=?').get(id);
function assertReviewRevision(head,expected){
 if(!validRevision(expected,0))throw new WorkspaceError(400,'Invalid expected draft revision');
 if((head?.revision??0)!==expected)throw new WorkspaceError(409,'Draft changed in another session. Reload the latest draft and review again.');
}
export function assertActiveWorkspace(file,id,expected=0){
 projectId(id);
 if(!fs.existsSync(file)){assertReviewRevision(null,expected);return;}
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('BEGIN');
  const hasRevisions=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='revisions'").get();
  const head=hasRevisions?latest(db,id):null;
  const a=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archived_drafts'").get()?archiveRow(db,id):null;
  if(a&&head?.revision===a.revision)throw new WorkspaceError(409,'Draft is archived; restore it before editing or review');
  assertReviewRevision(head,expected);
 }finally{db.close()}
}
// Hold the same SQLite writer lock used by archive/save until the synchronous
// export or registration completes. A second Lab instance must not archive
// a draft between the active check and creation of its reviewed plan.
export function withActiveWorkspace(file,id,fn,expected){
 projectId(id);
 return withDb(file,db=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const a=archiveRow(db,id),head=latest(db,id);
   if(a&&head?.revision===a.revision)throw new WorkspaceError(409,'Draft is archived; restore it before editing or review');
   if(expected!==undefined)assertReviewRevision(head,expected);
   const result=fn();
   db.exec('COMMIT');return result;
  }catch(e){db.exec('ROLLBACK');throw e}
 });
}
function portableContent(source){
 const base={...source.brief};delete base.experiment;
 const brief=normalizeBrief(base),draft=validateDraft(brief,source.draft),choices=normalizedChoices(source.choices);
 return {brief,draft,choices};
}
const digestBackup=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex');
function insertNewDraft(db,source,newId,schedule){
 const {brief:oldBrief,draft,choices}=portableContent(source);
 const brief=normalizeBrief({...oldBrief,id:newId,schedule});
 const assets=normalizedAssets({video:'video.mp4',covers:{'3x4':'cover-3x4.png','4x3':'cover-4x3.png','16x9':'cover-16x9.png'}});
 const hash=reviewHash(brief,draft,choices,assets),payload=JSON.stringify({brief,draft,choices,assets});
 db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?,?)').run(newId,1,hash,payload,brief.topic,new Date().toISOString());
 return {id:newId,revision:1,hash,created:true};
}
export function workspaceRequest(file,action,input,targets={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new WorkspaceError(400,'Invalid workspace input');
 if(action==='list'){
  if(input.archived!==undefined&&typeof input.archived!=='boolean')throw new WorkspaceError(400,'Invalid archive filter');
  if(!fs.existsSync(file))return {projects:[]};
  return withReadDb(file,db=>{
   if(!hasTable(db,'revisions'))return {projects:[]};
   const archived=hasTable(db,'archived_drafts');
   if(input.archived&&!archived)return {projects:[]};
   const base='SELECT r.id,r.revision,r.topic,r.updated_at AS updatedAt'+(input.archived?',a.archived_at AS archivedAt':'')+' FROM revisions r JOIN (SELECT id,MAX(revision) AS revision FROM revisions GROUP BY id) x ON r.id=x.id AND r.revision=x.revision';
   const filter=archived?' LEFT JOIN archived_drafts a ON a.id=r.id AND a.revision=r.revision WHERE a.id IS '+(input.archived?'NOT NULL':'NULL'):'';
   return {projects:db.prepare(base+filter+' ORDER BY r.updated_at DESC,r.id').all()};
  });
 }


 if(action==='archive'||action==='restore-archive'){
  const id=projectId(input.id),expected=input.expectedRevision;
  if(input.confirm!==true||!validRevision(expected))throw new WorkspaceError(400,'Explicit confirmation and latest revision required');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  return withDb(file,db=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const head=latest(db,id),a=archiveRow(db,id);
    if(!head)throw new WorkspaceError(404,'Draft not found');
    if(head.revision!==expected)throw new WorkspaceError(409,'Draft changed; reload latest revision');
    if(action==='archive'){
     assertUnreviewed(id,targets);
     if(a?.revision===expected)throw new WorkspaceError(409,'Already archived; reload the draft list');
     const archivedAt=new Date().toISOString();
     db.prepare('INSERT INTO archived_drafts VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,archived_at=excluded.archived_at').run(id,expected,archivedAt);
     db.exec('COMMIT');return {id,revision:expected,archived:true,archivedAt,created:true};
    }
    if(a?.revision!==expected||a.archivedAt!==input.archivedAt)throw new WorkspaceError(409,'Archive state changed; reload the archive list');
    db.prepare('DELETE FROM archived_drafts WHERE id=?').run(id);
    db.exec('COMMIT');return {id,revision:expected,archived:false};
   }catch(e){db.exec('ROLLBACK');throw e}
  });
 }
 if(action==='backup'){
  const id=projectId(input.id),revision=input.revision;
  if(!validRevision(revision))throw new WorkspaceError(400,'Explicit saved revision required');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   const row=db.prepare('SELECT payload FROM revisions WHERE id=? AND revision=?').get(id,revision);
   if(!row)throw new WorkspaceError(404,'Revision not found');
   const body={version:1,revision,content:portableContent(JSON.parse(row.payload))};
   return {...body,digest:digestBackup(body)};
  }finally{db.close()}
 }
 if(action==='import-backup'){
  const newId=projectId(input.newId),backup=input.backup;
  if(input.confirm!==true||!backup||typeof backup!=='object'||Array.isArray(backup)||Object.keys(backup).length!==4||backup.version!==1||!validRevision(backup.revision)||typeof backup.digest!=='string')throw new WorkspaceError(400,'Invalid or unconfirmed backup');
  const content=portableContent(backup.content),body={version:1,revision:backup.revision,content};
  if(JSON.stringify(content)!==JSON.stringify(backup.content)||digestBackup(body)!==backup.digest)throw new WorkspaceError(400,'Backup integrity check failed');
  if(newId===content.brief.id)throw new WorkspaceError(400,'Choose a new project ID distinct from the backup source');
  // Validate the target before creating the DB.
  normalizeBrief({...content.brief,id:newId,schedule:input.schedule});
  return withDb(file,db=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    assertNewId(db,newId,targets);
    const result=insertNewDraft(db,content,newId,input.schedule);
    db.exec('COMMIT');return result;
   }catch(e){db.exec('ROLLBACK');throw e}
  });
 }
 if(action==='fork'){
  const id=projectId(input.id),newId=projectId(input.newId),rev=input.revision;
  if(!validRevision(rev)||input.confirm!==true)throw new WorkspaceError(400,'Explicit source revision and confirmation required');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  return withDb(file,db=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    assertNewId(db,newId,targets);
    const row=db.prepare('SELECT payload FROM revisions WHERE id=? AND revision=?').get(id,rev);
    if(!row)throw new WorkspaceError(404,'Revision not found');
    const result=insertNewDraft(db,JSON.parse(row.payload),newId,input.schedule);
    db.exec('COMMIT');return result;
   }catch(e){db.exec('ROLLBACK');throw e}
  });
 }
 if(action==='diff'){
  const id=projectId(input.id),rev=input.revision;
  if(!validRevision(rev))throw new WorkspaceError(400,'Invalid revision');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   const rows=db.prepare('SELECT revision,hash,payload FROM revisions WHERE id=? AND (revision=? OR revision=(SELECT MAX(revision) FROM revisions WHERE id=?)) ORDER BY revision').all(id,rev,id);
   const from=rows.find(r=>r.revision===rev),to=rows.at(-1);
   if(!from||!to)throw new WorkspaceError(404,'Revision not found');
   const before=JSON.parse(from.payload),after=JSON.parse(to.payload),changes=[];
   const add=(field,b,a)=>{b=b??null;a=a??null;if(JSON.stringify(b)!==JSON.stringify(a))changes.push({field,before:b,after:a})};
   for(const key of ['topic','audience','goal','facts','schedule','experiment'])add('brief.'+key,before.brief[key],after.brief[key]);
   add('draft.provider',before.draft.provider,after.draft.provider);
   for(const platform of ['douyin','xhs','bilibili']){
    for(const key of ['title','body','hooks','tags','factRefs'])add('draft.platforms.'+platform+'.'+key,before.draft.platforms[platform][key],after.draft.platforms[platform][key]);
   }
   for(const platform of ['douyin','xhs','bilibili'])add('choices.'+platform,before.choices[platform],after.choices[platform]);
   add('assets.video',before.assets.video,after.assets.video);
   for(const ratio of ['3x4','4x3','16x9'])add('assets.covers.'+ratio,before.assets.covers[ratio],after.assets.covers[ratio]);
   return {id,fromRevision:from.revision,toRevision:to.revision,fromHash:from.hash,toHash:to.hash,changes};
  }finally{db.close()}
 }
 if(action==='load'){
  const id=projectId(input.id),rev=input.revision;
  if(rev!==undefined&&!validRevision(rev))throw new WorkspaceError(400,'Invalid revision');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  return withReadDb(file,db=>{
   if(!hasTable(db,'revisions'))throw new WorkspaceError(404,'Draft not found');
   const head=latest(db,id);
   if(!head)throw new WorkspaceError(404,'Draft not found');
   const row=db.prepare('SELECT * FROM revisions WHERE id=? AND revision=?').get(id,rev??head.revision);
   if(!row)throw new WorkspaceError(404,'Revision not found');
   const history=db.prepare('SELECT revision,hash,updated_at AS updatedAt FROM revisions WHERE id=? ORDER BY revision DESC').all(id);
   return {...JSON.parse(row.payload),hash:row.hash,revision:row.revision,latestRevision:head.revision,history};
  });
 }
 if(action!=='save')throw new WorkspaceError(404,'Unknown workspace action');
 const expected=input.expectedRevision;
 if(!validRevision(expected,0))throw new WorkspaceError(400,'Expected revision required');
 const brief=normalizeBrief(input.brief),draft=validateDraft(brief,input.draft),choices=normalizedChoices(input.choices),assets=normalizedAssets(input.assets);
 const hash=reviewHash(brief,draft,choices,assets),payload=JSON.stringify({brief,draft,choices,assets});
 return withDb(file,db=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const head=latest(db,brief.id),revision=head?.revision??0;
   if(archiveRow(db,brief.id)?.revision===revision)throw new WorkspaceError(409,'Draft is archived; restore it before editing');
   if(expected!==revision)throw new WorkspaceError(409,'Draft changed in another session. Reload latest revision before saving.');
   if(head?.hash===hash){db.exec('COMMIT');return {id:brief.id,revision,hash,created:false};}
   if(revision>=500)throw new WorkspaceError(409,'Revision limit reached; use a new project ID');
   db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?,?)').run(brief.id,revision+1,hash,payload,brief.topic,new Date().toISOString());
   db.exec('COMMIT');return {id:brief.id,revision:revision+1,hash,created:true};
  }catch(e){db.exec('ROLLBACK');throw e;}
 });
}
