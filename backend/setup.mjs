import fs from 'node:fs';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
const p=fileURLToPath(new URL('./config.json',import.meta.url));
if(fs.existsSync(p)){console.log('Local config already exists; not overwritten.');process.exit(0);}
const cfg=JSON.parse(fs.readFileSync(new URL('./config.example.json',import.meta.url),'utf8'));cfg.web.widgetToken=crypto.randomBytes(32).toString('hex');fs.writeFileSync(p,JSON.stringify(cfg,null,2)+'\n',{flag:'wx',mode:0o600});console.log('Local config created; keep the token private.');
