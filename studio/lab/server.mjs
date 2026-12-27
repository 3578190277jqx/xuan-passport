import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {normalizeBrief,templateDraft,generateDraft,validateDraft,reviewHash,exportPlan,draftWarnings} from './content.mjs';
import {demoReview,reviewExperiment} from './insights.mjs';
import {registerPlan,distributionStatus} from './registration.mjs';
import {workspaceRequest,WorkspaceError,assertActiveWorkspace,withActiveWorkspace} from './workspace.mjs';
import {preflightMedia,catalogMedia,prepareAssetDirectory} from './media.mjs';
import {operationsBoard,calendarExport} from './operations.mjs';
import {readManualReceipts,saveManualReceipt,manualReceiptHistory,manualMetricsList,manualMetricsExport,saveManualMetrics,saveManualPublication,compareManualMetrics,manualComparisonExport} from './manual-receipts.mjs';
import {experimentRequest,resolveExperiment,assertExperimentSelection} from './experiments.mjs';
import {resolveRuntime} from '../policy.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/icon.svg':['icon.svg','image/svg+xml']};
const eq=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function createLabHandler({token,demoOnly=false,runtimeRoot=resolveRuntime(path.join(dir,'..','runtime')),projectRoot=path.join(runtimeRoot,'projects'),dbfile=path.join(runtimeRoot,'hub.db'),workspaceFile=path.join(path.dirname(projectRoot),'lab-drafts.db'),experimentFile=path.join(path.dirname(projectRoot),'lab-experiments.db'),receiptFile=path.join(path.dirname(projectRoot),'lab-manual-receipts.db'),clock=Date.now}){
 if(!token)throw new Error('Token required');
 let modelBusy=false;
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy','no-referrer');
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
  try{
   const host=req.headers.host;
   if(!/^127\.0\.0\.1:\d{1,5}$/.test(host??''))return send(403,{error:'Local host required'});
   if(req.method==='GET'&&Object.hasOwn(files,req.url)){
    const [name,type]=files[req.url];let data=fs.readFileSync(path.join(dir,name),'utf8');
    if(req.url==='/')data=data.replace('__LAB_TOKEN__',token).replace('__DEMO_MODE__',String(demoOnly));
    res.writeHead(200,{'Content-Type':type});return res.end(data);
   }
   if(req.method!=='POST'||!['/api/draft','/api/preview','/api/export','/api/register','/api/compare','/api/workspace/list','/api/workspace/load','/api/workspace/diff','/api/workspace/fork','/api/workspace/backup','/api/workspace/import-backup','/api/workspace/archive','/api/workspace/restore-archive','/api/workspace/save','/api/workspace/distribution','/api/workspace/receipt','/api/workspace/receipt-history','/api/workspace/metrics','/api/workspace/metrics-list','/api/workspace/metrics-export','/api/workspace/manual-compare','/api/workspace/manual-compare-export','/api/workspace/publication-time','/api/experiments/list','/api/experiments/capture','/api/experiments/evaluate','/api/operations/board','/api/operations/export','/api/assets/list','/api/assets/prepare'].includes(req.url))return send(404,{error:'Not found'});
   if(req.headers.origin!=='http://'+host||!eq(req.headers['x-lab-token'],token)||!(req.headers['content-type']||'').startsWith('application/json'))return send(403,{error:'Local session required'});
   let bytes=0,chunks=[];
   for await(const chunk of req){bytes+=chunk.length;if(bytes>131072){return send(413,{error:'Request too large'});}chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(req.url==='/api/operations/export')return send(200,calendarExport({projectRoot,dbfile,workspaceFile,experimentFile,receiptFile},body,clock(),demoOnly));
   if(req.url==='/api/operations/board')return send(200,operationsBoard({projectRoot,dbfile,workspaceFile,experimentFile,receiptFile},body,clock(),demoOnly));
   if(req.url==='/api/assets/prepare'){
    if(demoOnly)return send(403,{error:'Demo cannot prepare local assets'});
    if(body?.confirm!==true)return send(400,{error:'Explicit directory preparation required'});
    const result=prepareAssetDirectory(projectRoot,body.id);return send(result.created?201:200,result);
   }
   if(req.url==='/api/assets/list'){
    if(demoOnly)return send(403,{error:'Demo cannot access local assets'});
    return send(200,catalogMedia(projectRoot,body.id,body.folder));
   }
   if(req.url.startsWith('/api/experiments/')){
    if(demoOnly)return send(403,{error:'Demo cannot access live experiments'});
    const result=experimentRequest(experimentFile,dbfile,req.url.split('/').at(-1),body,projectRoot,clock());
    return send(result.created===true?201:200,result);
   }
   if(req.url.startsWith('/api/workspace/')){
    if(demoOnly)return send(403,{error:'Demo cannot access saved drafts'});
    if(req.url==='/api/workspace/distribution'){
     const state=distributionStatus(projectRoot,dbfile,body.id,body.hash);
     if(state.status==='registered')state.manualReceipts=readManualReceipts(receiptFile,body.id,body.hash);
     return send(200,state);
    }
    if(req.url==='/api/workspace/publication-time'){const result=saveManualPublication(receiptFile,projectRoot,dbfile,body,clock());return send(result.created?201:200,result);}
    if(req.url==='/api/workspace/manual-compare-export')return send(200,manualComparisonExport(receiptFile,projectRoot,dbfile,body,clock()));
    if(req.url==='/api/workspace/manual-compare')return send(200,compareManualMetrics(receiptFile,projectRoot,dbfile,body,clock()));
    if(req.url==='/api/workspace/metrics-export')return send(200,manualMetricsExport(receiptFile,projectRoot,dbfile,body,clock()));
    if(req.url==='/api/workspace/metrics-list')return send(200,manualMetricsList(receiptFile,projectRoot,dbfile,body,clock()));
    if(req.url==='/api/workspace/metrics'){const result=saveManualMetrics(receiptFile,projectRoot,dbfile,body,clock());return send(result.created?201:200,result);}
    if(req.url==='/api/workspace/receipt-history')return send(200,manualReceiptHistory(receiptFile,projectRoot,dbfile,body));
    if(req.url==='/api/workspace/receipt'){
     const result=saveManualReceipt(receiptFile,projectRoot,dbfile,body,clock());
     return send(result.created?201:200,result);
    }
    if(req.url==='/api/workspace/save')resolveExperiment(experimentFile,normalizeBrief(body.brief));
    const result=workspaceRequest(workspaceFile,req.url.split('/').at(-1),body,{projectRoot,dbfile});
    return send(result.created===true?201:200,result);
   }
   if(req.url==='/api/draft'){
    const brief=normalizeBrief(body.brief);
    if(demoOnly&&brief.experiment)return send(403,{error:'Demo cannot use live experiments'});
    const experiment=resolveExperiment(experimentFile,brief);
    if(body.mode==='template'){const draft=templateDraft(brief,experiment);return send(200,{brief,draft,experiment,warnings:draftWarnings(brief,draft)});}
    if(body.mode!=='ollama')return send(400,{error:'Unknown draft mode'});
    if(demoOnly)return send(403,{error:'Demo only'});
    if(modelBusy)return send(409,{error:'Model busy'});
    modelBusy=true;try{const draft=await generateDraft(brief,body.model,fetch,experiment);return send(200,{brief,draft,experiment,warnings:draftWarnings(brief,draft)});}finally{modelBusy=false;}
   }
   if(req.url==='/api/preview'){
    const brief=normalizeBrief(body.brief),draft=validateDraft(brief,body.draft);if(!demoOnly)assertActiveWorkspace(workspaceFile,brief.id,body.expectedRevision);if(demoOnly&&brief.experiment)return send(403,{error:'Demo cannot use live experiments'});assertExperimentSelection(experimentFile,brief,body.choices,draft);
    return send(200,{hash:reviewHash(brief,draft,body.choices,body.assets),warnings:draftWarnings(brief,draft),media:demoOnly?null:preflightMedia(projectRoot,brief.id,body.assets)});
   }
   if(req.url==='/api/export'){
    if(demoOnly)return send(403,{error:'Demo does not export'});
    if(body.confirm!==true)return send(400,{error:'Explicit review required'});
    const id=normalizeBrief(body.brief).id;
    const result=withActiveWorkspace(workspaceFile,id,()=>{
     assertExperimentSelection(experimentFile,normalizeBrief(body.brief),body.choices,body.draft);
     const media=preflightMedia(projectRoot,id,body.assets);
     if(!media.ok||typeof body.mediaHash!=='string'||body.mediaHash!==media.hash)throw new WorkspaceError(400,'Media changed or invalid; review current files again');
     const plan=exportPlan(projectRoot,body.brief,body.draft,body.choices,body.assets,body.hash,{hash:media.hash,manifest:media.manifest});
     return {projectId:plan.id,platforms:Object.keys(plan.platforms),note:'Saved publish.json locally, not registered or sent'};
    },body.expectedRevision===undefined?0:body.expectedRevision);
    return send(201,result);
   }
   if(req.url==='/api/register'){
    if(demoOnly)return send(403,{error:'Demo does not register'});
    if(body.confirm!==true)return send(400,{error:'Explicit registration required'});
    if(typeof body.hash!=='string'||!/^[a-f0-9]{64}$/.test(body.hash))return send(400,{error:'Valid reviewed hash required; reload before registration'});
    return send(200,withActiveWorkspace(workspaceFile,body.id,()=>registerPlan(path.dirname(projectRoot),body.id,body.hash,true)));
   }
   if(body.mode==='demo')return send(200,demoReview());
   if(demoOnly||body.mode!=='live')return send(403,{error:'Live comparison not enabled'});
   const report=reviewExperiment(dbfile,body.before,body.after,Number(body.days),'live',clock());
   return report?send(200,report):send(404,{error:'No verified workbench data'});
  }catch(e){
   if(e instanceof WorkspaceError)return send(e.status,{error:e.message});
   // Don't echo filesystem paths, secrets or arbitrary model output.
   const msg=e instanceof Error&&!(e.code||e.name==='SyntaxError')?e.message:'Invalid input, unavailable file or existing plan';
   if(!res.headersSent)send(400,{error:msg.slice(0,200)});else res.end();
  }
 };
}
if(process.argv.includes('--serve')){
 const demoOnly=process.argv.includes('--demo-only'),token=randomBytes(24).toString('hex');
 const portArgs=process.argv.slice(2).filter(arg=>arg.startsWith('--port='));
 if(portArgs.length>1||portArgs.length&&(!demoOnly||!/^--port=(0|[1-9]\d{0,4})$/.test(portArgs[0])||Number(portArgs[0].slice(7))>65535))throw new Error('Use --port=0 or --port=1..65535 with --demo-only');
 const port=portArgs.length?Number(portArgs[0].slice(7)):8791;
 const server=http.createServer(createLabHandler({token,demoOnly}));
 server.listen(port,'127.0.0.1',()=>console.log('XUAN Content Lab',demoOnly?'DEMO ONLY':'LOCAL ONLY','http://127.0.0.1:'+server.address().port));
}
