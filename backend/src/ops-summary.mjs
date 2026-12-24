import fs from 'node:fs';
import path from 'node:path';
import {operationsBoard} from '../../studio/lab/operations.mjs';

// Only counts, no titles, account identifiers, file paths or credentials.
export function readOpsSummary(mode,runtime,now=Date.now()){
 if(!['demo','live'].includes(mode))return null;
 try{
  if(mode==='live'&&(!runtime||!fs.statSync(runtime).isDirectory()))return null;
  const root=mode==='live'?path.resolve(runtime):'';
  const board=operationsBoard({projectRoot:path.join(root,'projects'),dbfile:path.join(root,'hub.db'),workspaceFile:path.join(root,'lab-drafts.db'),experimentFile:path.join(root,'lab-experiments.db'),receiptFile:path.join(root,'lab-manual-receipts.db')},{days:7},now,mode==='demo');
  if(board.unavailableSources.length)return null;
  const {total,drafts,exported,attention,platformAttention,overdue,reviewDue}=board.summary;
  if([total,drafts,exported,attention,platformAttention,overdue,reviewDue].some(n=>!Number.isSafeInteger(n)||n<0||n>999999)||drafts+exported>total||attention>total||overdue>total||reviewDue>total||platformAttention>3*total)return null;
  return {source:board.source,total,drafts,exported,attention,platformAttention,overdue,reviewDue};
 }catch{return null;}
}
