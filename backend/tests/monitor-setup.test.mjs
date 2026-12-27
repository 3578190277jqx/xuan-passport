import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

function fixture(fn){
 const dir=fs.mkdtempSync(path.join(tmpdir(),'xuan-monitor-setup-')),checkout=path.join(dir,'checkout','backend');
 fs.mkdirSync(path.join(checkout,'src'),{recursive:true});
 for(const file of ['setup.mjs','config.example.json','src/config.mjs'])fs.copyFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),path.join(checkout,file));
 const env={...process.env};delete env.MAITIAN_CONFIG;delete env.MAITIAN_DB;
 try{return fn({dir,checkout,env})}finally{if(path.dirname(path.resolve(dir))===path.resolve(tmpdir())&&path.basename(dir).startsWith('xuan-monitor-setup-'))fs.rmSync(dir,{recursive:true,force:true});}
}
const setup=(checkout,env)=>spawnSync(process.execPath,[path.join(checkout,'setup.mjs')],{cwd:checkout,env,encoding:'utf8'});
test('fresh monitor setup honours external release config, preserves token and binds new profile outside checkout',()=>fixture(({dir,checkout,env})=>{
 const runtime=path.join(dir,'runtime'),config=path.join(runtime,'config.json'),db=path.join(runtime,'hub.db');
 Object.assign(env,{MAITIAN_CONFIG:config,MAITIAN_DB:db});
 let r=setup(checkout,env);assert.equal(r.status,0,r.stderr);assert.equal(fs.existsSync(config),true);assert.equal(fs.existsSync(path.join(checkout,'config.json')),false);
 const bytes=fs.readFileSync(config),cfg=JSON.parse(bytes);assert.match(cfg.web.widgetToken,/^[a-f0-9]{64}$/);assert.equal(cfg.chromeProfile,path.join(runtime,'chrome-profile'));assert.ok(!r.stdout.includes(cfg.web.widgetToken));
 const read=spawnSync(process.execPath,['--input-type=module','-e',`import {config} from ${JSON.stringify(pathToFileURL(path.join(checkout,'src','config.mjs')).href)}; console.log(config.chromeProfile)`],{cwd:checkout,env,encoding:'utf8'});
 assert.equal(read.status,0,read.stderr);assert.equal(read.stdout.trim(),cfg.chromeProfile);
 r=setup(checkout,env);assert.equal(r.status,0,r.stderr);assert.deepEqual(fs.readFileSync(config),bytes);assert.ok(!r.stdout.includes(cfg.web.widgetToken));
 assert.deepEqual(fs.readdirSync(runtime),['config.json']);assert.equal(fs.existsSync(db),false);
}));
test('ordinary monitor setup continues to create the default private config and never overwrite it',()=>fixture(({checkout,env})=>{
 let r=setup(checkout,env);assert.equal(r.status,0,r.stderr);const file=path.join(checkout,'config.json'),before=fs.readFileSync(file),cfg=JSON.parse(before);
 assert.equal(cfg.chromeProfile,'chrome-profile');assert.match(cfg.web.widgetToken,/^[a-f0-9]{64}$/);
 r=setup(checkout,env);assert.equal(r.status,0);assert.deepEqual(fs.readFileSync(file),before);assert.ok(!r.stdout.includes(cfg.web.widgetToken));
 assert.equal(fs.existsSync(path.join(checkout,'chrome-profile')),false);assert.equal(fs.existsSync(path.join(checkout,'data')),false);
}));
