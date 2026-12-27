import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {normalizedAssets} from './content.mjs';
const caps={video:512*1024*1024,cover:20*1024*1024};
const ratios={'3x4':3/4,'4x3':4/3,'16x9':16/9};
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const entries=a=>[['video',a.video],...Object.entries(a.covers)];
function basePath(root,id){
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw Error('Invalid project ID');
 const base=fs.realpathSync(root),dir=fs.realpathSync(path.join(base,id));
 if(path.dirname(dir)!==base||path.basename(dir)!==id)throw Error('Invalid project directory');
 return dir;
}
function error(code){const e=Error(code);e.code=code;return e}
function safeFile(dir,role,name){
 let file;
 try{file=fs.realpathSync(path.join(dir,name))}catch{throw error('missing')}
 const rel=path.relative(dir,file);
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw error('outside_project');
 const st=fs.statSync(file);
 if(!st.isFile()||!st.size||st.size>caps[role==='video'?'video':'cover'])throw error('size_or_type');
 return {file,st};
}
const sameStat=(a,b)=>a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.ino===b.ino;
function bytesDigest(file,st){
 const fd=fs.openSync(file,'r'),h=createHash('sha256'),buf=Buffer.allocUnsafe(256*1024);
 try{
  if(!sameStat(st,fs.fstatSync(fd)))throw error('changed');
  let n,total=0;
  while((n=fs.readSync(fd,buf,0,buf.length,null))>0){total+=n;if(total>st.size)throw error('changed');h.update(buf.subarray(0,n));}
  if(total!==st.size||!sameStat(st,fs.fstatSync(fd))||!sameStat(st,fs.statSync(file)))throw error('changed');
  return h.digest('hex');
 }finally{fs.closeSync(fd)}
}
function probe(file,role,name){
 const format=role==='video'?'mov':/\.png$/i.test(name)?'png_pipe':'jpeg_pipe';
 const args=['-v','error','-protocol_whitelist','file','-f',format,...(role==='video'?['-enable_drefs','0']:[]),'-show_entries','stream=codec_type,codec_name,width,height,duration:format=duration','-of','json',file];
 const r=spawnSync('ffprobe',args,{timeout:6000,maxBuffer:256*1024,windowsHide:true,encoding:'utf8'});
 if(r.error?.code==='ENOENT')throw error('ffprobe_missing');
 if(r.status!==0||r.error)throw error('unreadable_media');
 let p;try{p=JSON.parse(r.stdout)}catch{throw error('unreadable_media')}
 const v=p.streams?.find(s=>s.codec_type==='video');
 if(!v||!Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<=0||v.height<=0)throw error('unreadable_media');
 const audio=p.streams.some(s=>s.codec_type==='audio');
 const durationSec=role==='video'?Number(p.format?.duration??v.duration):null;
 if(role==='video'&&(!Number.isFinite(durationSec)||durationSec<=0))throw error('unreadable_media');
 if(role!=='video'){
  if(v.codec_name!==(format==='png_pipe'?'png':'mjpeg'))throw error('unreadable_media');
  if(Math.abs(v.width/v.height/ratios[role]-1)>0.01){
   const [rw,rh]=role.split('x').map(Number),scale=Math.floor(Math.min(v.width/rw,v.height/rh));
   const e=error('wrong_ratio');
   e.details={width:v.width,height:v.height,expectedRatio:rw+':'+rh,crop:scale>0?{width:rw*scale,height:rh*scale}:null};
   throw e;
  }
 }
 return {width:v.width,height:v.height,codec:v.codec_name,durationSec,audio:role==='video'?audio:null};
}
// Metadata probe, not full-frame decoding or an assertion of platform acceptance.
export function preflightMedia(projectRoot,id,assets){
 const a=normalizedAssets(assets),rows=[],manifest=[];
 let dir;try{dir=basePath(projectRoot,id)}catch{return {ok:false,rows:entries(a).map(([role,name])=>({role,name,ok:false,code:'missing_project'})),hash:null};}
 for(const [role,name] of entries(a)){
  try{
   const {file,st}=safeFile(dir,role,name),meta=probe(file,role,name);
   const sha256=bytesDigest(file,st);
   manifest.push({role,name,size:st.size,sha256});
   rows.push({role,name,ok:true,size:st.size,...meta});
  }catch(e){rows.push({role,name,ok:false,code:['missing','outside_project','size_or_type','changed','ffprobe_missing','unreadable_media','wrong_ratio'].includes(e.code)?e.code:'unreadable_media',...(e.code==='wrong_ratio'?e.details:{})});}
 }
 const ok=rows.every(r=>r.ok);
 return {ok,rows,hash:ok?digest(manifest):null,...(ok?{manifest}: {})};
}
export function verifyMediaManifest(projectRoot,id,assets,media){
 if(!media||!Array.isArray(media.manifest)||typeof media.hash!=='string'||digest(media.manifest)!==media.hash)return false;
 try{
  const a=normalizedAssets(assets),dir=basePath(projectRoot,id),expected=entries(a);
  if(media.manifest.length!==expected.length)return false;
  return expected.every(([role,name],i)=>{
   const m=media.manifest[i],{file,st}=safeFile(dir,role,name);
   return m.role===role&&m.name===name&&m.size===st.size&&m.sha256===bytesDigest(file,st);
  });
 }catch{return false;}
}

 // Cheap dashboard check: path and size only. Equal byte counts never mean the SHA matches.
export function quickMedia(projectRoot,id,assets,media=null){
 let dir,a;try{a=normalizedAssets(assets);dir=basePath(projectRoot,id)}catch{return {state:'missing',roles:['project']};}
 const bad=[],changed=[];
 for(const [role,name] of entries(a)){
  try{const {st}=safeFile(dir,role,name);if(media){const m=media.manifest?.find(x=>x.role===role);if(!m||m.name!==name||m.size!==st.size)changed.push(role);}}
  catch{bad.push(role)}
 }
 if(bad.length)return {state:'missing',roles:bad};
 if(changed.length)return {state:'changed',roles:changed};
 return {state:media?'needs_digest_check':'needs_preflight',roles:[]};
}

// Discovery only: never probe, open or copy media bytes until explicit review.
export function catalogMedia(projectRoot,id,folder=''){
 if(typeof folder!=='string'||folder.length>256)throw Error('Invalid asset subfolder');
 const segments=folder?folder.split('/'):[];
 if(segments.length>8||segments.some(x=>!x||x.length>128||x.startsWith('.')||/[. ]$/.test(x)||!/^[-\p{L}\p{N}_ .]+$/u.test(x)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)))throw Error('Invalid asset subfolder');
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw Error('Invalid project ID');
 let dir;
 try{
  if(fs.lstatSync(path.join(projectRoot,id)).isSymbolicLink())return {state:'missing_project',files:[],truncated:false};
  dir=basePath(projectRoot,id);
 }catch{return {state:'missing_project',files:[],truncated:false};}
 // A user must name one directory explicitly. Never recurse, and reject a
 // symlink/junction at each component before enumerating any names.
 for(const segment of segments){
  const candidate=path.join(dir,segment);
  try{const st=fs.lstatSync(candidate);if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(candidate)!==candidate)throw Error('Invalid folder');dir=candidate;}
  catch{return {state:'missing_folder',files:[],truncated:false};}
 }
 const files=[];let scanned=0,truncated=false;
 let reader;
 try{
  reader=fs.opendirSync(dir);
  for(let entry;(entry=reader.readSync())!==null;){
   if(++scanned>256){truncated=true;break;}
   const name=entry.name;
   if(!entry.isFile()||entry.isSymbolicLink()||name.startsWith('.')||!/^[-\p{L}\p{N}_ .]+$/u.test(name))continue;
   const kind=/\.mp4$/i.test(name)?'video':/\.(png|jpe?g)$/i.test(name)?'cover':null;
   if(!kind)continue;
   try{
    const candidate=path.join(dir,name),st=fs.lstatSync(candidate);
    if(st.isSymbolicLink()||!st.isFile()||!st.size||st.size>caps[kind]||fs.realpathSync(candidate)!==candidate)continue;
    files.push({name:folder?folder+'/'+name:name,kind,size:st.size});
   }catch{/* Concurrent removal or inaccessible file: not a candidate. */}
  }
 }catch{return {state:'unavailable',files:[],truncated:false};}
 finally{reader?.closeSync();}
 files.sort((a,b)=>a.name.localeCompare(b.name,'en'));
 return {state:'ready',files:files.slice(0,64),truncated:truncated||files.length>64};
}

// Explicit operator action, separate from read-only discovery. Only one empty
// project directory may be created under an already initialized workspace.
export function prepareAssetDirectory(projectRoot,id){
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id))throw new Error('Invalid project ID');
 const root=fs.realpathSync(projectRoot);
 if(!fs.lstatSync(projectRoot).isDirectory()||fs.lstatSync(projectRoot).isSymbolicLink())throw new Error('Initialize the local workspace first');
 const dir=path.join(root,id);let created=false;
 try{fs.mkdirSync(dir);created=true;}catch(e){if(e.code!=='EEXIST')throw e;}
 const st=fs.lstatSync(dir);
 if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir)throw new Error('Project path is not a regular local directory');
 return {id,created,location:'projects/'+id};
}
