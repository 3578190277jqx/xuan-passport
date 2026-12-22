// Read-only diagnostic for the local monitor. No browser, collection, or config writes.
import {config} from './src/config.mjs';
import net from 'node:net';
const host=process.env.XUAN_WIDGET_HOST||'127.0.0.1';
const port=Number(process.env.XUAN_WIDGET_PORT||8787);
if(!Number.isInteger(port)||port<1||port>65535){console.error('Invalid monitor port.');process.exit(1);}
const allowed=host==='localhost'||(net.isIPv4(host)&&(/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)));
if(!allowed){console.error('Set XUAN_WIDGET_HOST to the local monitor LAN IP (or localhost).');process.exit(1);}
try{
 const res=await fetch('http://'+host+':'+port+'/api/health',{headers:{'x-widget-token':config.web.widgetToken},redirect:'error',signal:AbortSignal.timeout(4000)});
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
 }
}catch{console.error('Monitor not reachable or diagnostic response invalid. Check the local service and LAN IP.');process.exitCode=2;}
