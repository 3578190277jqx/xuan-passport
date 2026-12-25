// Read-only diagnostic for the local monitor. No browser, collection, or config writes.
import {config} from './src/config.mjs';
import net from 'node:net';
const args=process.argv.slice(2),checkWidget=args.length===1&&args[0]==='--check-widget';
if(args.length&&!checkWidget){console.error('Usage: node doctor.mjs [--check-widget]');process.exit(1);}
const host=process.env.XUAN_WIDGET_HOST||'127.0.0.1';
const port=Number(process.env.XUAN_WIDGET_PORT||8787);
if(!Number.isInteger(port)||port<1||port>65535){console.error('Invalid monitor port.');process.exit(1);}
const allowed=host==='localhost'||(net.isIPv4(host)&&(/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)));
if(!allowed){console.error('Set XUAN_WIDGET_HOST to the local monitor LAN IP (or localhost).');process.exit(1);}
const base='http://'+host+':'+port;
const unsigned=n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
const signed=n=>Number.isSafeInteger(n)&&Math.abs(n)<=2147483647;
const counts=p=>p&&unsigned(p.total)&&signed(p.today)&&signed(p.week)&&typeof p.todayKnown==='boolean'&&typeof p.weekKnown==='boolean';
function widgetContract(j,schema2){
 if(!j|| (schema2?j.widgetSchema!==2:j.widgetSchema!==undefined)||!counts(j.fans)||typeof j.stale!=='boolean')return false;
 const platforms=j.platforms;
 if(!Array.isArray(platforms)||platforms.length!==2||!platforms.every(counts)||!['douyin','xhs'].every(id=>platforms.some(p=>p.id===id))||platforms.reduce((a,p)=>a+p.total,0)!==j.fans.total)return false;
 if(!Array.isArray(j.history30)||j.history30.length!==30||!j.history30.every(n=>n===null||unsigned(n)))return false;
 if(j.latest===null)return true;
 const latest=j.latest,metric=n=>unsigned(n)||(schema2&&n===null);
 return Boolean(latest&&typeof latest.title==='string'&&latest.title.length&&metric(latest.views)&&metric(latest.inter)&&unsigned(latest.hours));
}
async function verifyWidget(schema2){
 const label='Widget contract '+(schema2?'schema 2':'legacy');
 try{
  const headers={'x-widget-token':config.web.widgetToken};if(schema2)headers['x-widget-schema']='2';
  const res=await fetch(base+'/api/widget',{headers,redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!res.ok){console.error(label+': unavailable (HTTP '+res.status+')');return false;}
  if(!widgetContract(await res.json(),schema2)){console.error(label+': incompatible response');return false;}
  console.log(label+': pass');return true;
 }catch{console.error(label+': unreachable or invalid response');return false;}
}
try{
 const res=await fetch(base+'/api/health',{headers:{'x-widget-token':config.web.widgetToken},redirect:'error',signal:AbortSignal.timeout(4000)});
 if(res.status===401){console.error('Monitor reachable; widget token does not match local config.');process.exitCode=2;}
 else if(res.status===404){console.error('Monitor reachable; running version has no health endpoint. Restart the updated monitor when ready.');process.exitCode=2;}
 else if(!res.ok){console.error('Monitor reachable; diagnostic unavailable (HTTP '+res.status+').');process.exitCode=2;}
 else{
  const j=await res.json();
  const states=new Set(['fresh','stale','expired','invalid','missing','unavailable']);
  console.log('Collection: '+(j.collection==='enabled'?'enabled':'paused'));
  console.log('Badge collection: '+(j.badgeCollection==='enabled'?'enabled':'paused'));
  console.log('Widget: '+(['ready','stale','unavailable'].includes(j.widget)?j.widget:'unknown'));
  for(const source of ['followers','messages'])for(const id of ['douyin','xhs']){
   const p=j[source]?.[id],at=Date.parse(p?.checkedAt);
   console.log(source+' / '+id+': '+(states.has(p?.state)?p.state:'unknown')+(Number.isFinite(at)?' ('+new Date(at).toISOString()+')':''));
  }
  if(checkWidget){
   const legacy=await verifyWidget(false),modern=await verifyWidget(true);
   if(!legacy||!modern||!['ready','stale'].includes(j.widget))process.exitCode=2;
  }
 }
}catch{console.error('Monitor not reachable or diagnostic response invalid. Check the local service and LAN IP.');process.exitCode=2;}
