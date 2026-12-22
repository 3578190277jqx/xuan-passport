import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

// Only aggregate per-platform task states. Never read content, URLs or account data.
const groups={
 planned:'planned',pending:'planned',running:'planned',
 filled:'awaiting',awaiting_user:'awaiting',
 scheduled:'scheduled',published:'published',
 failed:'errors',not_logged_in:'errors',stopped:'errors'
};
export function readStudioSummary(file,source){
 if(!file||!['demo','live'].includes(source)||!fs.existsSync(file))return null;
 let db;
 try{
  if(!fs.statSync(file).isFile())return null;
  db=new DatabaseSync(file,{readOnly:true});
  db.exec('PRAGMA busy_timeout=1000; PRAGMA query_only=ON;');
  const rows=db.prepare("SELECT t.state,COUNT(*) AS n FROM tasks t INNER JOIN episodes e ON e.id=t.episode_id WHERE t.state IS NULL OR t.state<>'skipped' GROUP BY t.state").all();
  const summary={source,total:0,planned:0,awaiting:0,scheduled:0,published:0,errors:0,unknown:0};
  for(const row of rows){
   if(!Number.isSafeInteger(row.n)||row.n<0)return null;
   const group=Object.hasOwn(groups,row.state)?groups[row.state]:'unknown';
   summary[group]+=row.n;summary.total+=row.n;
  }
  return summary;
 }catch{return null;}finally{db?.close();}
}
