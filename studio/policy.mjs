import path from 'node:path';
export function resolveRuntime(fallback,env=process.env){
 const chosen=env.XUAN_STUDIO_RUNTIME;
 if(chosen===undefined||chosen==='')return path.resolve(fallback);
 if(typeof chosen!=='string'||!path.isAbsolute(chosen))throw new Error('XUAN_STUDIO_RUNTIME must be an absolute local path');
 return path.resolve(chosen);
}
export const PLATFORMS=Object.freeze(['douyin','xhs','bilibili']);
const disabled=['channels','kuaishou','zhihu','youtube','x','instagram','threads','wechat','zsz'];
export function makeConfig(runtime,key){
 const root=path.resolve(runtime);
 return {name:'XUAN CREATOR STUDIO',driver:'direct',plugin:'store',
  rootPath:path.join(root,'projects'),chromeProfile:path.join(root,'chrome-profile'),chromePort:19334,
  auto:[],manual:[...PLATFORMS],batches:PLATFORMS.map(p=>[p]),disabled:[...disabled],
  keepAlive:[],accountTrafficAuto:false,web:{host:'127.0.0.1',port:8790,key}};
}
export function assertManualConfig(c,runtime){
 const expected=makeConfig(runtime,'unused');
 if(c.driver!=='direct'||c.plugin!=='store'||c.chromePort!==19334||c.chromeProfile!==expected.chromeProfile||
 c.rootPath!==expected.rootPath||JSON.stringify(c.auto)!=='[]'||JSON.stringify(c.manual)!==JSON.stringify(expected.manual)||
 JSON.stringify(c.batches)!==JSON.stringify(expected.batches)||!disabled.every(p=>c.disabled?.includes(p))||
 c.web?.host!=='127.0.0.1'||c.web?.port!==8790||typeof c.web?.key!=='string'||c.web.key.length<32||
 c.feishuWebhook||c.tunnel||c.site||c.web.login||c.web.access||c.accountTrafficAuto)
 throw new Error('Studio configuration no longer matches local manual-only policy.');
}
