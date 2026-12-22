import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {initAccountTraffic} from './account-traffic.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), file=process.env.MAITIAN_DB||path.join(root,'data','hub.db');
if(file!==':memory:')fs.mkdirSync(path.dirname(file),{recursive:true});
export const db=new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');initAccountTraffic(db);
