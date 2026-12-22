import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { makeConfig,assertManualConfig,PLATFORMS } from './policy.mjs';
import { readStudioSummary } from '../backend/src/studio-summary.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const upstream=path.join(root,'maitian'),runtime=path.join(root,'runtime'),cfg=path.join(runtime,'config.json'),db=path.join(runtime,'hub.db');
const [cmd,arg,p]=process.argv.slice(2);
const usage='Usage: node studio/cli.mjs setup|demo|summary|web|plan <project>|login <platform>|fill <project> <platform>|review <id>';
if(!fs.existsSync(path.join(upstream,'src','hub.mjs')))throw new Error('Run git submodule update --init --recursive first');
function run(args,env=process.env){const r=spawnSync(process.execPath,args,{cwd:upstream,env,stdio:'inherit'});if(r.error)throw r.error;process.exitCode=r.status??1;}
if(cmd==='setup'){
 fs.mkdirSync(path.join(runtime,'projects'),{recursive:true});
 if(!fs.existsSync(cfg))fs.writeFileSync(cfg,JSON.stringify(makeConfig(runtime,randomBytes(24).toString('hex')),null,2),{flag:'wx'});
 assertManualConfig(JSON.parse(fs.readFileSync(cfg,'utf8')),runtime);
 console.log('Manual-only local workspace ready. No services started. Config: studio/runtime/config.json');
}else if(cmd==='demo'){
 run(['src/demo.mjs']);
}else if(cmd==='summary'){
 const mode=arg==='demo'?'demo':arg==='live'?'live':null;
 if(!mode)throw new Error('Specify demo or live');
 console.log(JSON.stringify(readStudioSummary(mode==='demo'?path.join(upstream,'demo','hub.db'):db,mode)));
}else{
 if(!['web','plan','login','fill','review'].includes(cmd))throw new Error(usage);
 const config=JSON.parse(fs.readFileSync(cfg,'utf8'));assertManualConfig(config,runtime);
 const env={...process.env,MAITIAN_CONFIG:cfg,MAITIAN_DB:db};
 const validPlatform=x=>PLATFORMS.includes(x);
 function project(x){
  if(!x)throw new Error('Project path required');
  const base=fs.realpathSync(config.rootPath),resolved=fs.realpathSync(path.resolve(x));
  const rel=path.relative(base,resolved);
  if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw new Error('Project must be inside studio/runtime/projects');
  if(!fs.existsSync(path.join(resolved,'publish.json')))throw new Error('Missing publish.json');
  return resolved;
 }
 if(cmd==='web')run(['src/hub.mjs','web'],env);
 else if(cmd==='plan')run(['src/hub.mjs','plan',project(arg)],env);
 else if(cmd==='login'&&validPlatform(arg))run(['src/hub.mjs','login','--only',arg],env);
 else if(cmd==='fill'&&validPlatform(p))run(['src/hub.mjs','run',project(arg),'--only',p],env);
 else if(cmd==='review'&&arg&&!arg.startsWith('-'))run(['src/hub.mjs','review',arg],env);
 else throw new Error(usage);
}
