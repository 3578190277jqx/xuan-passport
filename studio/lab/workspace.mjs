import fs from 'node:fs';
import path from 'node:path';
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
  db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS revisions (id TEXT NOT NULL, revision INTEGER NOT NULL, hash TEXT NOT NULL, payload TEXT NOT NULL, topic TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(id,revision));');
  return db;
 }catch(e){db.close();throw e;}
}
function withDb(file,fn){const db=open(file);try{return fn(db)}finally{db.close()}}
const latest=(db,id)=>db.prepare('SELECT revision,hash FROM revisions WHERE id=? ORDER BY revision DESC LIMIT 1').get(id);
export function workspaceRequest(file,action,input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new WorkspaceError(400,'Invalid workspace input');
 if(action==='list'){
  if(!fs.existsSync(file))return {projects:[]};
  return withDb(file,db=>({projects:db.prepare('SELECT r.id,r.revision,r.topic,r.updated_at AS updatedAt FROM revisions r JOIN (SELECT id,MAX(revision) AS revision FROM revisions GROUP BY id) x ON r.id=x.id AND r.revision=x.revision ORDER BY r.updated_at DESC,r.id').all()}));
 }
 if(action==='load'){
  const id=projectId(input.id),rev=input.revision;
  if(rev!==undefined&&!validRevision(rev))throw new WorkspaceError(400,'Invalid revision');
  if(!fs.existsSync(file))throw new WorkspaceError(404,'Draft not found');
  return withDb(file,db=>{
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
   if(expected!==revision)throw new WorkspaceError(409,'Draft changed in another session. Reload latest revision before saving.');
   if(head?.hash===hash){db.exec('COMMIT');return {id:brief.id,revision,hash,created:false};}
   if(revision>=500)throw new WorkspaceError(409,'Revision limit reached; use a new project ID');
   db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?,?)').run(brief.id,revision+1,hash,payload,brief.topic,new Date().toISOString());
   db.exec('COMMIT');return {id:brief.id,revision:revision+1,hash,created:true};
  }catch(e){db.exec('ROLLBACK');throw e;}
 });
}
