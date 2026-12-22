import path from 'node:path';
import {spawnSync} from 'node:child_process';
export function makeMedia(dir,assets){
 const ff=(args)=>{const r=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{timeout:15000,windowsHide:true});if(r.status!==0)throw Error('FFmpeg fixture generation failed: '+(r.error?.message??r.stderr?.toString()));};
 ff(['-f','lavfi','-i','color=c=blue:s=240x320:r=10:d=1','-c:v','libx264','-pix_fmt','yuv420p','-an',path.join(dir,assets.video)]);
 for(const [key,file] of Object.entries(assets.covers)){
  const size={'3x4':'240x320','4x3':'320x240','16x9':'320x180'}[key];
  ff(['-f','lavfi','-i','color=c=green:s='+size,'-frames:v','1','-threads','1','-update','1',path.join(dir,file)]);
 }
}
