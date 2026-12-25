import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
const defaultConfig=fileURLToPath(new URL('./config.json',import.meta.url));
const p=process.env.MAITIAN_CONFIG?path.resolve(process.env.MAITIAN_CONFIG):defaultConfig;
if(fs.existsSync(p)){console.log('Local config already exists; not overwritten.');process.exit(0);}
const cfg=JSON.parse(fs.readFileSync(new URL('./config.example.json',import.meta.url),'utf8'));cfg.web.widgetToken=crypto.randomBytes(32).toString('hex');
// Newly bootstrapped external configurations keep their dedicated Chrome profile
// outside the checkout. Existing configurations remain byte-for-byte unchanged.
if(p!==defaultConfig)cfg.chromeProfile=path.join(path.dirname(p),'chrome-profile');
fs.mkdirSync(path.dirname(p),{recursive:true});
fs.writeFileSync(p,JSON.stringify(cfg,null,2)+'\n',{flag:'wx',mode:0o600});console.log('Local config created; keep the token private.');
