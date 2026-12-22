import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const file=process.env.MAITIAN_CONFIG||path.join(root,'config.json');
if(!fs.existsSync(file))throw new Error('Run node setup.mjs first');
export const config=JSON.parse(fs.readFileSync(file,'utf8'));
if(typeof config.web?.widgetToken!=='string'||config.web.widgetToken.length<24||config.web.widgetToken==="REPLACE_WITH_A_RANDOM_LOCAL_TOKEN")throw new Error('Set a strong random widgetToken');
config.chromeProfile=path.resolve(root,config.chromeProfile||'chrome-profile');
if(config.chromePort!==19333)throw new Error('Dedicated browser port must be 19333');
