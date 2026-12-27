const $=id=>document.getElementById(id);
const token=document.querySelector('meta[name=lab-token]').content,demo=document.querySelector('meta[name=lab-demo]').content==='true';
const names={douyin:'抖音',xhs:'小红书',bilibili:'B站'};
if(!demo){
 $('workbenchHelp').hidden=false;
 $('workbenchHelp').addEventListener('click',()=>$('workbenchGuide').showModal());
}
let activeExperiment=null,experimentCards=[],mediaHash=null,draft=null,brief=null,hash=null,choices={douyin:0,xhs:0,bilibili:0};
// The reviewed draft and the last verified, registerable plan are separate.
let distributionRef=null,readyRef=null,registeringRef=null,distributionRequest=0;
const api=async(route,body)=>{
 const r=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});
 const j=await r.json();if(!r.ok)throw Object.assign(new Error(j.error||'请求失败'),{status:r.status});return j;
};
function status(id,msg,error=false){$(id).textContent=msg;$(id).classList.toggle('error',error)}
function currentBrief(){return {id:$('id').value,topic:$('topic').value,audience:$('audience').value,goal:$('goal').value,facts:$('facts').value.split('\n').map(s=>s.trim()).filter(Boolean),schedule:$('schedule').value+':00+08:00',...(activeExperiment?{experiment:activeExperiment}:{})}}
const assets=()=>({video:$('video').value,covers:{'3x4':$('cover3').value,'4x3':$('cover4').value,'16x9':$('cover16').value}});
let reviewEpoch=0,previewRequest=0,reviewRevision=null;
function resetApproval(){
 reviewEpoch++;reviewRevision=null;mediaHash=null;distributionRef=null;readyRef=null;hash=null;
 $('stage').textContent=draft?'02 / 选择与编辑':'01 / 素材准备';
 $('refreshDistribution').disabled=true;$('register').disabled=true;
 $('distributionTasks').textContent='未核对当前版本的分发任务。';
 $('mediaReport').textContent='锁定文案时检查实际视频、封面和文件摘要。';
 $('confirmed').checked=false;$('confirmed').disabled=true;$('export').disabled=true;
 status('exportstatus','');
}
function node(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
function drawDraft(){
 const root=$('variants');root.className='variantgrid';root.replaceChildren();
 for(const p of Object.keys(names)){
  const d=draft.platforms[p],el=node('article',undefined,'variant');el.append(node('h3',names[p]));if(brief.experiment&&experimentCards.find(c=>c.id===brief.experiment.id)?.platform===p)el.append(node('p','实验平台：请选开头 A，并核对是否符合所选风格。','note'));
  const title=node('label','标题','inputlabel'),ti=node('input');ti.value=d.title;ti.addEventListener('input',()=>{d.title=ti.value;resetApproval()});title.append(ti);el.append(title);
  d.hooks.forEach((h,i)=>{const l=node('div'),r=node('input');r.type='radio';r.setAttribute('aria-label',names[p]+' 选择开头 '+(i===0?'A':'B'));r.name='hook-'+p;r.checked=choices[p]===i;r.addEventListener('change',()=>{choices[p]=i;resetApproval()});const hText=node('input');hText.type='text';hText.value=h;hText.maxLength=90;hText.setAttribute('aria-label',names[p]+' 开头 '+(i===0?'A':'B'));hText.addEventListener('input',()=>{d.hooks[i]=hText.value;resetApproval()});l.className='hook-edit';l.append(r,node('span',i===0?'A':'B'),hText);el.append(l)});
  const text=node('label','正文','inputlabel'),ta=node('textarea');ta.rows=5;ta.value=d.body;ta.addEventListener('input',()=>{d.body=ta.value;resetApproval()});text.append(ta);el.append(text);
  el.append(node('p',d.tags.map(t=>'#'+t).join(' '),'muted'));
  const refs=node('div','素材依据：'+d.factRefs.map(i=>i+'. '+brief.facts[i-1]).join('；'),'refs');el.append(refs);root.append(el)
 }
 $('preview').disabled=false;$('stage').textContent='02 / 选择与编辑';$('provider').textContent=draft.provider==='template'?'模板草案 · 无模型调用':'本地模型草案 · '+draft.provider.slice(7);
}
if(demo){$('scope').textContent='仅演示 · 不写正式工作库';$('mode').disabled=true;$('liveReview').disabled=true;status('exportstatus','演示模式不能导出。')}
$('mode').addEventListener('change',()=>{$('modelwrap').hidden=$('mode').value!=='ollama'});
for(const id of ['id','topic','audience','goal','facts','schedule'])$(id).addEventListener('input',()=>{
 if(draft){draft=null;brief=null;$('variants').replaceChildren(node('div','素材已修改，请重新生成草案。'));$('variants').className='empty';$('preview').disabled=true;$('provider').textContent='素材待生成';resetApproval()}
});
for(const id of ['video','cover3','cover4','cover16'])$(id).addEventListener('input',resetApproval);
$('generate').addEventListener('click',async()=>{
 $('generate').disabled=true;$('preview').disabled=true;resetApproval();
 status('genstatus','正在生成草案…'); const requestBrief=JSON.stringify(currentBrief());
 try{const data=await api('/api/draft',{brief:JSON.parse(requestBrief),mode:$('mode').value,model:$('model').value});if(requestBrief!==JSON.stringify(currentBrief()))throw new Error('素材已变更，请重新生成');brief=data.brief;draft=data.draft;choices={douyin:0,xhs:0,bilibili:0};drawDraft();status('genstatus','三平台草案已生成，请核对事实。'+(data.warnings.length?' 有 '+data.warnings.length+' 条文案风险提示，锁定时查看。':''))}catch(e){status('genstatus',e.message,true);$('preview').disabled=!draft}
 finally{$('generate').disabled=false}
});
const payload=()=>({brief,draft,choices,assets:assets()});
$('preview').addEventListener('click',async()=>{
 if(!draft)return;resetApproval();const epoch=reviewEpoch,request=++previewRequest,snapshot=JSON.stringify(payload()),expectedRevision=brief.id===loadedProject?headRevision:0;$('preview').disabled=true;
 try{const r=await api('/api/preview',{...JSON.parse(snapshot),expectedRevision});if(epoch!==reviewEpoch)return;if(snapshot!==JSON.stringify(payload()))throw new Error('文案已变更，请重新确认');hash=r.hash;reviewRevision=expectedRevision;mediaHash=r.media?.ok?r.media.hash:null;drawMedia(r.media);$('confirmed').disabled=demo||!mediaHash;$('stage').textContent='03 / 审核与导出';status('exportstatus',(demo?'演示版本 '+hash.slice(0,12)+' 已锁定，正式导出禁用。':'版本 '+hash.slice(0,12)+' 已锁定，勾选人工核对后导出。')+(r.warnings.length?' 风险提示：'+r.warnings.map(w=>names[w.platform]+'：'+w.detail).join(' '):''),r.warnings.length>0)}catch(e){if(epoch===reviewEpoch)status('exportstatus',e.message,true)}finally{if(request===previewRequest)$('preview').disabled=!draft}
});
$('confirmed').addEventListener('change',()=>{$('export').disabled=demo||$('confirmed').disabled||!hash||!mediaHash||!$('confirmed').checked});
$('export').addEventListener('click',async()=>{
 if(demo||$('export').disabled||!hash||!mediaHash||!$('confirmed').checked)return;const epoch=reviewEpoch,submittedHash=hash,submittedSnapshot=JSON.stringify(payload());$('export').disabled=true;$('confirmed').disabled=true;
 try{
  const r=await api('/api/export',{...payload(),hash,mediaHash,expectedRevision:reviewRevision,confirm:true});
  refreshOperations();
  if(epoch!==reviewEpoch||submittedSnapshot!==JSON.stringify(payload()))return;
  distributionRef={id:r.projectId,hash:submittedHash};
  $('confirmed').checked=false;$('confirmed').disabled=true;hash=null;
  await refreshDistribution({exported:true});
 }
 catch(e){if(epoch===reviewEpoch){if(e.status===409){resetApproval();status('exportstatus',e.message+' 请重新加载最新草稿或重新预检，再次人工确认。',true)}else{status('exportstatus',e.message,true);$('confirmed').disabled=demo||!hash||!mediaHash;$('export').disabled=$('confirmed').disabled||!$('confirmed').checked}}}
});
$('register').addEventListener('click',async()=>{
 const ref=distributionRef;
 if(!ref||readyRef!==ref||demo||$('register').disabled)return;
 readyRef=null;registeringRef=ref;
 $('stage').textContent='03 / 登记中';
 $('register').disabled=true;$('refreshDistribution').disabled=true;
 status('exportstatus','正在登记本地任务…');
 let result;
 try{
  result=await api('/api/register',{...ref,confirm:true});
  refreshOperations();
 }catch(e){
  if(ref===distributionRef){
   $('stage').textContent='03 / 待核对';
   status('exportstatus','登记结果待确认，请先刷新登记状态。'+e.message,true);
   $('refreshDistribution').disabled=false;
  }
  return;
 }finally{if(registeringRef===ref)registeringRef=null}
 if(ref===distributionRef)await refreshDistribution({registration:result});
});
const n=v=>v===null||v===undefined?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
let compareSeq=0;
function drawReport(r,seq){
 const root=$('review');root.className='';root.replaceChildren();
 root.append(node('p',(r.source==='demo'?'模拟数据 / ':'正式库 / ')+'发布后第 '+r.days+' 天 · 同平台对照','note'));
 root.append(node('p',r.beforeId+' / '+r.afterId,'note'));
 const table=node('table',undefined,'reviewtable'),head=node('thead'),tr=node('tr');for(const name of ['平台','上期播放','本期播放','互动率变化','下期建议'])tr.append(node('th',name));head.append(tr);table.append(head);
 const body=node('tbody'),experiment=node('div',undefined,'experiment');experiment.hidden=true;
 for(const p of r.platforms){
  const row=node('tr');row.append(node('td',names[p.platform]||p.platform),node('td',n(p.before?.views)),node('td',n(p.after?.views)));
  row.append(node('td',p.status==='comparable'?(p.deltaRatePoints>0?'+':'')+n(p.deltaRatePoints)+' pp':'待补数据',p.status==='insufficient'?'insufficient':p.deltaRatePoints>0?'positive':p.deltaRatePoints<0?'negative':'muted'));
  const cell=node('td',p.recommendation);
  if(p.status==='comparable'){cell.append(node('div','采样：'+p.before.ageHours.toFixed(1)+'h / '+p.after.ageHours.toFixed(1)+'h','note'));const btn=node('button','生成下一期实验卡');btn.addEventListener('click',()=>{if(seq!==compareSeq)return;const e=p.nextExperiment;if(!e)return;experiment.hidden=false;experiment.replaceChildren(node('h3','下一期实验 / '+names[p.platform]),node('p',e.source==='demo'?'模拟假设（不可当成真实成绩）':'基于本期真实采样的探索性假设','note'),node('p',e.hypothesis),node('p','变量：'+e.variable+'；指标：'+e.metric+'；基准 '+e.baselineRate+'%（'+e.baselineViews+' 次播放）'),node('p','控制条件：'+e.controls),node('p','验收：'+e.criterion,'note'));if(r.source==='live'&&!demo){const save=node('button','保存到运营实验库');save.addEventListener('click',async()=>{if(seq!==compareSeq||save.disabled)return;save.disabled=true;try{const v=await api('/api/experiments/capture',{before:r.beforeId,after:r.afterId,days:r.days,platform:p.platform,key:p.experimentKey});if(seq!==compareSeq)return;await refreshExperiments(v.card.id);if(seq!==compareSeq)return;status('experimentStatus',v.created?'真实实验卡已保存。可以关联下一条内容。':'此证据已保存，没有重复建卡。');save.textContent='已保存';}catch(err){if(seq===compareSeq){status('experimentStatus',err.message,true);save.disabled=false;}}});experiment.append(save);}else experiment.append(node('p','模拟卡仅供演示，不进入真实实验库。','note'));});cell.append(btn)}
  row.append(cell);body.append(row)
 }
 table.append(body);root.append(table,node('p',r.caution,'note'),experiment)
}
function invalidateComparison(){
 compareSeq++;const root=$('review');root.className='empty';root.textContent='条件已更改，请重新复盘。';
 $('demoReview').disabled=false;$('liveReview').disabled=demo;
}
for(const key of ['before','after','days'])for(const event of ['input','change'])$(key).addEventListener(event,invalidateComparison);
async function compare(mode){
 const seq=++compareSeq;
 $('demoReview').disabled=true;$('liveReview').disabled=true;const root=$('review');root.className='empty';root.textContent='正在计算…';
 try{const r=await api('/api/compare',{mode,before:$('before').value,after:$('after').value,days:Number($('days').value)});if(seq===compareSeq)drawReport(r,seq)}
 catch(e){if(seq===compareSeq)root.textContent=e.message}finally{if(seq===compareSeq){$('demoReview').disabled=false;$('liveReview').disabled=demo}}
}
$('demoReview').addEventListener('click',()=>compare('demo'));$('liveReview').addEventListener('click',()=>compare('live'));
// A saved draft alone never grants approval. Reconcile it against the reviewed export.
let loadedProject=null,headRevision=0,viewRevision=0,savedSnapshot=null,libraryBusy=false;
let activeHeads=[],archiveHeads=[];
const libraryStatus=(msg,err=false)=>status('libraryStatus',msg,err);
const libSnapshot=()=>draft?JSON.stringify(payload()):null;
function syncLibrary(){
 const archivedCurrent=Boolean(draft&&archiveHeads.some(p=>p.id===brief.id));
 $('saveDraft').disabled=demo||libraryBusy||!draft||archivedCurrent||$('generate').disabled;
 $('archiveDraft').disabled=demo||libraryBusy||!activeHeads.some(p=>p.id===$('savedProject').value)||$('generate').disabled;
 $('archivedProject').disabled=demo||libraryBusy;
 $('savedProject').disabled=demo||libraryBusy;$('savedVersion').disabled=demo||libraryBusy;
 $('unarchiveDraft').disabled=demo||libraryBusy||!archiveHeads.some(p=>p.id===$('archivedProject').value)||$('generate').disabled;
 $('loadProject').disabled=demo||libraryBusy||!$('savedProject').value||$('generate').disabled;
 $('loadVersion').disabled=demo||libraryBusy||!$('savedVersion').value||$('savedProject').value!==loadedProject||$('generate').disabled;
 $('diffVersion').disabled=$('loadVersion').disabled;
 $('forkVersion').disabled=$('loadVersion').disabled||!$('forkId').value.trim()||!$('forkSchedule').value;
 $('backupVersion').disabled=$('loadVersion').disabled;
 $('backupFile').disabled=demo||libraryBusy;
 $('restoreBackup').disabled=demo||libraryBusy||$('generate').disabled||!$('backupFile').files.length||!$('restoreId').value.trim()||!$('restoreSchedule').value;
 const editing=loadedProject&&draft&&brief.id===loadedProject;
 $('savedRevision').textContent=editing?('v'+viewRevision+' / latest v'+headRevision+(libSnapshot()!==savedSnapshot?' · 未保存修改':'')):'未保存';
 $('saveDraft').textContent=editing&&viewRevision<headRevision?'恢复此版本为新版本':'保存新版本';
}
function replaceOptions(select,items,placeholder){
 select.replaceChildren(new Option(placeholder,''));
 for(const [value,label] of items)select.append(new Option(label,String(value)));
}
async function refreshProjects(){
 const previous=$('savedProject').value;
 const [r,archived]=await Promise.all([api('/api/workspace/list',{}),api('/api/workspace/list',{archived:true})]);
 activeHeads=r.projects;archiveHeads=archived.projects;
 const oldArchived=$('archivedProject').value;
 replaceOptions($('archivedProject'),archiveHeads.map(p=>[p.id,p.topic+' · '+p.id+' · v'+p.revision]),'选择归档作品');
 if(archiveHeads.some(p=>p.id===oldArchived))$('archivedProject').value=oldArchived;
 replaceOptions($('savedProject'),r.projects.map(p=>[p.id,p.topic+' · '+p.id+' · v'+p.revision]),'选择作品');
 if(r.projects.some(p=>p.id===previous))$('savedProject').value=previous;
}
function restoreForm(r){
 const b=r.brief;
 for(const k of ['id','topic','audience','goal'])$(k).value=b[k];
 $('assetFolder').value='';clearAssetCatalog();
 $('facts').value=b.facts.join('\n');
 $('schedule').value=new Date(Date.parse(b.schedule)+8*3600000).toISOString().slice(0,16);
 $('video').value=r.assets.video;$('cover3').value=r.assets.covers['3x4'];$('cover4').value=r.assets.covers['4x3'];$('cover16').value=r.assets.covers['16x9'];
 brief=b;draft=r.draft;choices=r.choices;activeExperiment=b.experiment??null;if(activeExperiment&&experimentCards.some(c=>c.id===activeExperiment.id)){$('experimentSelect').value=activeExperiment.id;$('hookStyle').value=activeExperiment.style;}syncExperiment();
 resetApproval();drawDraft();
 loadedProject=b.id;headRevision=r.latestRevision;viewRevision=r.revision;
 savedSnapshot=libSnapshot();
 $('savedProject').value=b.id;
 replaceOptions($('savedVersion'),r.history.map(v=>[v.revision,'v'+v.revision+' · '+new Date(v.updatedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})]),'选择版本');
 $('savedVersion').value=String(r.revision);
}
async function reconcileDistribution(r){
 distributionRef={id:r.brief.id,hash:r.hash};
 return refreshProjectStatus();
}
async function loadRevision(id,revision,refresh=false){
 if(demo||libraryBusy||$('generate').disabled)return false;
 if(draft&&libSnapshot()!==savedSnapshot&&!window.confirm('当前草稿有未保存的修改。确定载入其他版本？'))return;
 clearRevisionDiff();libraryBusy=true;syncLibrary();
 const snapshot=libSnapshot(),form=JSON.stringify(currentBrief());
 try{
  if(refresh)await refreshProjects();
  const r=await api('/api/workspace/load',{id,...(revision===undefined?{}:{revision})});
  if(snapshot!==libSnapshot()||form!==JSON.stringify(currentBrief()))throw new Error('当前编辑已改变，请重新载入。');
  restoreForm(r);
  libraryStatus('已载入 v'+r.revision+(r.revision===r.latestRevision?'。':'，这是历史版本，可另存为新版本。'));
  await reconcileDistribution(r);
  return true;
 }catch(e){libraryStatus(e.message,true);return false}finally{libraryBusy=false;syncLibrary()}
}
let diffRequest=0;
function clearRevisionDiff(){diffRequest++;$('revisionDiff').replaceChildren()}
$('savedProject').addEventListener('change',()=>{clearRevisionDiff();syncLibrary()});
$('savedVersion').addEventListener('change',()=>{clearRevisionDiff();syncLibrary()});
const diffLabels={topic:'主题',audience:'目标人群',goal:'目标',facts:'素材事实',schedule:'计划时间',experiment:'实验引用',provider:'生成方式',title:'标题',body:'正文',hooks:'开头文案',tags:'标签',factRefs:'素材引用',video:'视频',douyin:'抖音',xhs:'小红书',bilibili:'B站'};
function diffLabel(field){
 const parts=field.split('.');
 if(parts[0]==='choices')return names[parts[1]]+' · 选定开头';
 if(parts[0]==='assets')return parts[1]==='video'?'视频文件':'封面 '+parts[2];
 if(parts[1]==='platforms')return names[parts[2]]+' · '+(diffLabels[parts[3]]||parts[3]);
 return diffLabels[parts.at(-1)]||field;
}
function diffValue(field,value){
 if(value===null)return '未设置';
 if(field.startsWith('choices.'))return value===0?'A':'B';
 if(Array.isArray(value))return value.map(String).join('\n');
 return typeof value==='object'?JSON.stringify(value,null,2):String(value);
}
$('diffVersion').addEventListener('click',async()=>{
 if($('diffVersion').disabled)return;
 const id=$('savedProject').value,revision=Number($('savedVersion').value),request=++diffRequest,root=$('revisionDiff');
 root.textContent='正在对比已保存版本…';
 try{
  const r=await api('/api/workspace/diff',{id,revision});
  if(request!==diffRequest||id!==$('savedProject').value||revision!==Number($('savedVersion').value))return;
  root.replaceChildren(node('p','已保存 v'+r.fromRevision+' → v'+r.toRevision+' 快照 · '+r.changes.length+' 项变更（不含未保存编辑；不会恢复或修改草稿）','note'));
  for(const c of r.changes){
   const row=node('details',undefined,'revision-diff-row');row.append(node('summary',diffLabel(c.field)));
   const columns=node('div',undefined,'revision-diff-columns');
   for(const [label,value] of [['旧版本',c.before],['最新版本',c.after]]){
    const box=node('div');box.append(node('strong',label),node('pre',diffValue(c.field,value)));columns.append(box);
   }
   row.append(columns);root.append(row);
  }
 }catch(e){if(request===diffRequest)root.textContent='对比失败：'+e.message}
});

for(const field of ['forkId','forkSchedule'])$(field).addEventListener('input',syncLibrary);
$('forkVersion').addEventListener('click',async()=>{
 if($('forkVersion').disabled)return;
 const id=$('savedProject').value,revision=Number($('savedVersion').value),newId=$('forkId').value.trim(),schedule=$('forkSchedule').value+':00+08:00';
 libraryBusy=true;syncLibrary();
 try{
  const r=await api('/api/workspace/fork',{id,revision,newId,schedule,confirm:true});
  $('forkId').value='';$('forkSchedule').value='';
  try{await refreshProjects();libraryStatus('已创建独立草稿 '+r.id+' v1。请在作品列表选择新草稿，重新准备素材并审核。原作品未修改。')}
  catch(e){libraryStatus('独立草稿 '+r.id+' 创建成功；列表刷新失败，请重新加载页面。',true)}
 }catch(e){libraryStatus('创建独立草稿失败：'+e.message,true)}
 finally{libraryBusy=false;syncLibrary()}
});

for(const field of ['backupFile','restoreId','restoreSchedule'])for(const event of ['input','change'])$(field).addEventListener(event,syncLibrary);
$('backupVersion').addEventListener('click',async()=>{
 if($('backupVersion').disabled)return;
 const id=$('savedProject').value,revision=Number($('savedVersion').value);
 libraryBusy=true;syncLibrary();
 try{
  const backup=await api('/api/workspace/backup',{id,revision});
  if(id!==$('savedProject').value||revision!==Number($('savedVersion').value))throw new Error('选择已改变，请重新下载。');
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='xuan-draft-'+id+'-v'+revision+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  libraryStatus('已生成本地备份下载，内容可能含私人信息，请妥善保存。');
 }catch(e){libraryStatus('备份失败：'+e.message,true)}
 finally{libraryBusy=false;syncLibrary()}
});
$('restoreBackup').addEventListener('click',async()=>{
 if($('restoreBackup').disabled)return;
 const file=$('backupFile').files[0],newId=$('restoreId').value.trim(),schedule=$('restoreSchedule').value+':00+08:00';
 libraryBusy=true;syncLibrary();
 try{
  if(file.size>100*1024)throw new Error('备份文件超过 100KB。');
  const backup=JSON.parse(await file.text());
  if($('backupFile').files[0]!==file||$('restoreId').value.trim()!==newId||$('restoreSchedule').value+':00+08:00'!==schedule)throw new Error('恢复选项已变化，请重试。');
  const r=await api('/api/workspace/import-backup',{backup,newId,schedule,confirm:true});
  $('backupFile').value='';$('restoreId').value='';$('restoreSchedule').value='';
  try{await refreshProjects();libraryStatus('已恢复新草稿 '+r.id+' v1；请重新准备素材并审核。原作品不变。')}
  catch{libraryStatus('恢复已成功，刷新列表失败，请重载页面。',true)}
 }catch(e){libraryStatus('恢复失败：'+e.message,true)}
 finally{libraryBusy=false;syncLibrary()}
});

$('archivedProject').addEventListener('change',syncLibrary);
$('archiveDraft').addEventListener('click',async()=>{
 if($('archiveDraft').disabled)return;
 const target=activeHeads.find(p=>p.id===$('savedProject').value);if(!target)return;
 if(draft&&brief.id===target.id&&(viewRevision!==headRevision||libSnapshot()!==savedSnapshot)){libraryStatus('当前作品有未保存的编辑或正在查看历史版本；请先保存或重新加载最新版。',true);return}
 if(!window.confirm('归档 '+target.topic+' v'+target.revision+'？这会从待办移除，历史版本和素材将保留。'))return;
 libraryBusy=true;syncLibrary();
 try{
  const r=await api('/api/workspace/archive',{id:target.id,expectedRevision:target.revision,confirm:true});
  if(draft&&brief.id===target.id){resetApproval();$('preview').disabled=true}
  clearRevisionDiff();await refreshProjects();refreshOperations();
  libraryStatus('已归档 '+r.id+'，未删除任何草稿或素材。可从归档列表恢复。');
 }catch(e){libraryStatus('归档失败或列表未刷新：'+e.message,true)}
 finally{libraryBusy=false;syncLibrary()}
});
$('unarchiveDraft').addEventListener('click',async()=>{
 if($('unarchiveDraft').disabled)return;
 const target=archiveHeads.find(p=>p.id===$('archivedProject').value);if(!target)return;
 libraryBusy=true;syncLibrary();
 try{
  const r=await api('/api/workspace/restore-archive',{id:target.id,expectedRevision:target.revision,archivedAt:target.archivedAt,confirm:true});
  await refreshProjects();refreshOperations();
  if(draft&&brief.id===target.id){resetApproval();$('preview').disabled=false}
  libraryStatus('已恢复 '+r.id+' 到待办，原版本保留；发布前请重新审核。');
 }catch(e){libraryStatus('恢复失败或列表未刷新：'+e.message,true)}
 finally{libraryBusy=false;syncLibrary()}
});
$('loadProject').addEventListener('click',()=>loadRevision($('savedProject').value));
$('loadVersion').addEventListener('click',()=>loadRevision($('savedProject').value,Number($('savedVersion').value)));
$('saveDraft').addEventListener('click',async()=>{
 if(!draft||demo||libraryBusy)return;
 const data=JSON.parse(libSnapshot()),snapshot=libSnapshot(),expected=data.brief.id===loadedProject?headRevision:0;
 clearRevisionDiff();libraryBusy=true;syncLibrary();
 try{
  const r=await api('/api/workspace/save',{...data,expectedRevision:expected});
  loadedProject=r.id;headRevision=viewRevision=r.revision;savedSnapshot=snapshot;
  if(r.created&&draft&&brief.id===r.id&&(hash||$('preview').disabled)){resetApproval();status('exportstatus','已保存新版本，旧审核已失效，请重新预检并确认。',true)}
  await refreshProjects();$('savedProject').value=r.id;
  const loaded=await api('/api/workspace/load',{id:r.id});
  headRevision=loaded.latestRevision;
  replaceOptions($('savedVersion'),loaded.history.map(v=>[v.revision,'v'+v.revision+' · '+new Date(v.updatedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})]),'选择版本');
  $('savedVersion').value=String(r.revision);
  // If another writer committed after our save, do not let this tab overwrite it.
  if(headRevision!==r.revision)headRevision=r.revision;
  libraryStatus((r.created?'已保存新版本 v':'内容未变化，仍为 v')+r.revision+'。未发布。');refreshOperations();
 }catch(e){libraryStatus(e.message,true)}finally{libraryBusy=false;syncLibrary()}
});
document.querySelector('main').addEventListener('input',()=>queueMicrotask(syncLibrary));
document.querySelector('main').addEventListener('change',()=>queueMicrotask(syncLibrary));
new MutationObserver(syncLibrary).observe($('generate'),{attributes:true,attributeFilter:['disabled']});
if(!demo)refreshProjects().then(syncLibrary).catch(e=>libraryStatus(e.message,true));
else{libraryStatus('演示模式不访问本地草稿库。');$('savedProject').disabled=true;$('savedVersion').disabled=true;syncLibrary()}

const mediaLabels={video:'视频','3x4':'小红书 3:4','4x3':'抖音 4:3','16x9':'B站 16:9'};
const mediaErrors={missing:'文件不存在',missing_project:'作品文件夹不存在',outside_project:'素材不在作品目录内',size_or_type:'空文件、非文件或超过本地限制',changed:'检查期间文件发生变化',ffprobe_missing:'未找到 ffprobe，请安装 FFmpeg',unreadable_media:'无法识别有效媒体',wrong_ratio:'封面宽高比不符'};
function drawMedia(m){
 const root=$('mediaReport');root.replaceChildren();
 if(!m){root.textContent='演示模式不读取本地媒体；不能真实导出。';return;}
 root.append(node('strong',m.ok?'素材预检通过':'素材预检未通过'));
 for(const r of m.rows){
  let info=r.ok?r.width+'×'+r.height+' · '+r.codec+(r.role==='video'?' · '+r.durationSec.toFixed(1)+'秒 · '+(r.audio?'有音轨':'无音轨'):'')+' · '+(r.size/1024).toFixed(1)+' KB':mediaErrors[r.code]||'无法验证';
  if(r.code==='wrong_ratio'&&r.width&&r.height&&r.expectedRatio){
   info+='：当前 '+r.width+'×'+r.height+'，目标 '+r.expectedRatio+(r.crop?'，建议裁剪为 '+r.crop.width+'×'+r.crop.height:'，请换用尺寸更大的封面');
  }
  root.append(node('div',mediaLabels[r.role]+' '+(r.ok?'✓ ':'✕ ')+info,r.ok?'positive':'negative'));
 }
 root.append(node('p','预检读取媒体元数据及 SHA-256，未逐帧解码或上传，平台限制仍需人工核对。','note'));
}
const taskLabels={planned:'计划中',pending:'等待',running:'处理中',filled:'已填表',awaiting_user:'待人工发布',scheduled:'已定时',published:'本地记录已发布',failed:'异常',not_logged_in:'未登录',stopped:'已停止',skipped:'跳过',unknown:'未知'};
function packText(id,pack){
 const lines=['XUAN Creator Studio / 已审核手动分发文案','作品 ID: '+id,'审核版本: '+pack.reviewHash,'计划时间: '+new Date(pack.schedule).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' (UTC+8)','仅供人工复制；不代表已经发布。'];
 for(const item of pack.platforms){
  lines.push('', '=== '+(names[item.platform]||item.platform)+' ===','标题: '+item.title,'正文:',item.body,'标签: '+item.tags.map(t=>'#'+t).join(' '),'视频: '+item.video,'封面: '+item.covers.map(c=>c.ratio+' '+c.file).join(' / '));
 }
 return lines.join('\r\n')+'\r\n';
}
async function downloadCopyPackage(button,pack){
 if(button.disabled||demo||!distributionRef||pack.reviewHash!==distributionRef.hash)return;
 const ref=distributionRef;button.disabled=true;
 try{
  const state=await refreshDistribution();
  if(!state||ref!==distributionRef)return;
  const verified=state.copyPackage;
  if(!state.mediaVerified||!verified||verified.reviewHash!==ref.hash){
   status('exportstatus','素材或审核凭证发生变化，已停止下载。请重新核对。',true);return;
  }
  const blob=new Blob(['\uFEFF',packText(ref.id,verified)],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob),link=node('a');link.href=url;link.download=ref.id+'-'+ref.hash+'.txt';document.body.append(link);
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  status('exportstatus','已生成经重新核对的本地文案文件，未上传或发布。');
 }catch(e){
  if(ref===distributionRef){$('distributionTasks').textContent='无法重新核对分发文案：'+e.message;$('register').disabled=true;readyRef=null;status('exportstatus','下载已停止，请重新核对。',true);}
 }finally{button.disabled=false}
}
function drawCopyPackage(root,pack){
 if(!pack)return;
 const section=node('div',undefined,'copy-package');
 const download=node('button','下载审核文案 TXT','download-copy-package');download.type='button';download.addEventListener('click',()=>downloadCopyPackage(download,pack));section.append(download);
 section.append(node('h3','已审核分平台文案'),node('p','手动选择复制，不自动上传或发布。版本 '+pack.reviewHash.slice(0,12)+' · '+new Date(pack.schedule).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' (UTC+8)','note'));
 for(const item of pack.platforms){
  const card=node('article',undefined,'variant');card.append(node('h3',names[item.platform]||item.platform));
  for(const [label,value,rows] of [['标题',item.title,2],['正文',item.body,5],['标签',item.tags.map(t=>'#'+t).join(' '),2]]){
   const field=node('label',label,'inputlabel'),input=node('textarea');input.readOnly=true;input.rows=rows;input.value=value;input.setAttribute('aria-label',(names[item.platform]||item.platform)+' '+label);field.append(input);card.append(field);
  }
  card.append(node('p','视频: '+item.video+'\n封面: '+item.covers.map(c=>c.ratio+' '+c.file).join(' / '),'note'));section.append(card);
 }
 root.append(section);
}


function drawManualMetrics(card,task,existing){
 const panel=node('details',undefined,'manual-metrics'),summary=node('summary','人工运营复盘（非平台核验）');
 panel.append(summary,node('p','手工记录已发布作品的实际发布时间和观察时间（北京时间），缺失互动项留空，不自动访问平台或参与平台数据实验。','note'));
 const items=node('div',undefined,'manual-metrics-list'),form=node('div',undefined,'manual-metrics-form'),ref=distributionRef;
 const fields={};
 for(const [key,label,type] of [['publishedAt','实际发布时间（UTC+8）','datetime-local'],['sampledAt','观察时间（UTC+8）','datetime-local'],['views','播放/浏览量（必填）','number'],['likes','点赞','number'],['comments','评论','number'],['favorites','收藏','number'],['shares','分享','number']]){
  const field=node('label',label,'inputlabel'),input=node('input');input.type=type;input.setAttribute('aria-label',label);
  if(type==='number'){input.min='0';input.max='1000000000000';input.step='1';input.placeholder=key==='views'?'必填':'未知留空'}
  else input.step='60';
  field.append(input);form.append(field);fields[key]=input;
 }
 const consent=node('label','确认时间与数据均由本人记录，非平台自动采集','inputlabel'),check=node('input');check.type='checkbox';consent.append(check);
 const save=node('button','保存观察记录','manual-metrics-save');save.type='button';save.disabled=true;
 const setup=node('button','仅保存发布时间，开启复盘窗口','manual-publication-save');setup.type='button';setup.disabled=true;
 const correct=node('button','纠正发布时间（尚无观察记录）','manual-publication-correct');correct.type='button';correct.hidden=true;
 const exportHistory=node('button','导出当前链接观察记录 CSV','manual-observations-export');exportHistory.type='button';exportHistory.disabled=true;
 const notice=node('p','','note');let loaded=false,busy=false,current=false,lockedPublishedAt=null,correctingTime=false,observationCount=null;
 const live=()=>ref===distributionRef&&panel.isConnected&&!demo;
 const update=()=>{exportHistory.disabled=!current||busy||correctingTime||!observationCount;save.disabled=!current||busy||correctingTime||!check.checked||!fields.publishedAt.value||!fields.sampledAt.value||!fields.views.value||!Object.values(fields).every(v=>v.checkValidity());setup.disabled=!current||busy||!check.checked||(!correctingTime&&!!lockedPublishedAt)||!fields.publishedAt.value||!fields.publishedAt.checkValidity();setup.hidden=!!lockedPublishedAt&&!correctingTime;correct.hidden=!current||!lockedPublishedAt||observationCount!==0;correct.disabled=busy||correct.hidden;correct.textContent=correctingTime?'取消纠正':'纠正发布时间（尚无观察记录）';setup.textContent=correctingTime?'确认纠正发布时间':'仅保存发布时间，开启复盘窗口';};
 for(const el of Object.values(fields))el.addEventListener('input',update);check.addEventListener('change',update);
 const labels={views:'播放/浏览',likes:'赞',comments:'评',favorites:'藏',shares:'分享'};
 const beijing=iso=>new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,16);
 const showTime=iso=>beijing(iso).replace('T',' ')+' UTC+8';
 correct.addEventListener('click',()=>{if(correct.disabled||correct.hidden||!live())return;correctingTime=!correctingTime;check.checked=false;fields.publishedAt.readOnly=!correctingTime;if(!correctingTime)fields.publishedAt.value=beijing(lockedPublishedAt);notice.textContent=correctingTime?'仅在当前链接没有观察记录时可纠正；确认后会重新计算复盘窗口。':'';update()});
 const load=async()=>{
  current=false;update();items.textContent='读取本地观察记录…';
  try{
   const data=await api('/api/workspace/metrics-list',{...ref,platform:task.platform});
   if(!live())return;
   items.replaceChildren();
   if(data.currentRevision!==existing.revision){items.textContent='链接版本变化，请刷新分发状态。';return}
   loaded=true;current=true;
   items.append(node('p','当前链接 v'+existing.revision+' · '+data.total+' 条观察；旧链接版本保留 '+data.priorCount+' 条（不混入当前数据）。','note'));
   if(data.total>data.entries.length)items.append(node('p','仅显示最近100条记录。','note'));
   if(!data.entries.length)items.append(node('p','尚无人工观察记录','note'));
   if(data.milestones?.source==='user_reported'){
    const lane=node('section',undefined,'manual-metrics-milestones');
    lane.append(node('h4','固定龄期复盘 D1 / D3 / D7'),node('p','仅用本人记录的实际观察，窗口内选最接近目标时刻的一次；不跨链接版本、不补造缺失数据。','note'));
    const states={waiting:'尚未到窗',open:'观察窗口已开启',missed:'已错过窗口，无可用观察',recorded:'已记录'};
    for(const w of data.milestones.windows){
     const row=node('article',undefined,'variant'),o=w.observation;
     row.append(node('strong','D'+w.days+' · '+states[w.state]),node('p','目标 '+showTime(w.targetAt)+'（±'+w.toleranceHours+' 小时）','note'));
     if(o)row.append(node('p','实际 '+Math.round(o.ageHours*10)/10+' 小时 · 播放/阅读 '+o.metrics.views+' · 互动率 '+(o.interactionRate===null?'未知':o.interactionRate+'%')));
     lane.append(row);
    }
    items.append(lane);
   }
   for(const entry of data.entries){
    const row=node('article',undefined,'variant');
    row.append(node('p','本人记录 · '+showTime(entry.sampledAt)+' · 发布后 '+Math.round(entry.ageHours*10)/10+' 小时','note'),node('p',Object.entries(labels).map(([k,v])=>v+' '+(entry.metrics[k]??'未知')).join(' / ')),node('p','互动率 '+(entry.interactionRate===null?'未知':entry.interactionRate+'%')+'（非平台核验）','note'));
    items.append(row);
   }
   observationCount=data.total;correctingTime=false;
   if(data.milestones?.publishedAt){lockedPublishedAt=data.milestones.publishedAt;fields.publishedAt.value=beijing(lockedPublishedAt);fields.publishedAt.readOnly=true;}
   update();
  }catch(e){if(live())items.textContent='观察记录读取失败：'+e.message;}
 };
 panel.addEventListener('toggle',()=>{if(panel.open&&!loaded&&!busy&&live())return load()});
 save.addEventListener('click',async()=>{
  if(save.disabled||!live())return;
  busy=true;update();notice.textContent='';
  try{
   const toUtc=v=>new Date(v+':00+08:00').toISOString();
   const metrics=Object.fromEntries(Object.keys(labels).map(k=>[k,fields[k].value===''?null:Number(fields[k].value)]));
   const result=await api('/api/workspace/metrics',{...ref,platform:task.platform,expectedRevision:existing.revision,publishedAt:lockedPublishedAt??toUtc(fields.publishedAt.value),sampledAt:toUtc(fields.sampledAt.value),metrics,confirm:true});
   if(result.created)refreshOperations();
   if(!live())return;
   check.checked=false;notice.textContent=result.created?'人工记录已保存（未核验平台）':'该观察已存在，未重复保存。';
   await load();
  }catch(e){if(live())notice.textContent=e.message;}
  finally{busy=false;if(live())update()}
 });
 setup.addEventListener('click',async()=>{
  if(setup.disabled||!live())return;
  busy=true;update();notice.textContent='';
  try{
   const publishedAt=new Date(fields.publishedAt.value+':00+08:00').toISOString();
   const result=await api('/api/workspace/publication-time',{...ref,platform:task.platform,expectedRevision:existing.revision,publishedAt,confirm:true,...(correctingTime?{correction:{expectedPublishedAt:lockedPublishedAt}}:{})});
   if(result.created||result.corrected)refreshOperations();
   if(!live())return;
   check.checked=false;notice.textContent=result.corrected?'发布时间已纠正，复盘窗口已更新。':result.created?'发布时间已保存，复盘窗口已开启；无需填写虚构的指标。':'发布时间已存在，未重复保存。';
   await load();
  }catch(e){if(live())notice.textContent=e.message;}
  finally{busy=false;if(live())update()}
 });
 exportHistory.addEventListener('click',async()=>{
  if(exportHistory.disabled||!live())return;
  busy=true;update();notice.textContent='';
  try{
   const report=await api('/api/workspace/metrics-export',{...ref,platform:task.platform,expectedRevision:existing.revision});
   if(!live())return;
   const url=URL.createObjectURL(new Blob([report.csv],{type:'text/csv;charset=utf-8'})),link=node('a');
   link.href=url;link.download=report.filename;document.body.append(link);
   try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
   notice.textContent='已导出 '+report.count+' 条本人观察记录，未独立核实。';
  }catch(e){if(live()){notice.textContent=e.message;await load()}}
  finally{busy=false;if(live())update()}
 });
 form.append(consent,correct,setup,save,exportHistory,notice);panel.append(form,items);card.append(panel);
}

function drawManualReceipts(root,d){
 if(d.status!=='registered')return;
 const section=node('div',undefined,'copy-package');
 section.append(node('h3','人工发布链接记录'),node('p','仅在你已亲自发布后登记作品的公开链接。记录是本人报告，未验证外部平台，不改变麦田任务状态，不自动访问、上传或发布。','note'));
 for(const task of d.tasks){
  const card=node('article',undefined,'variant');card.append(node('h3',names[task.platform]||task.platform));
  const existing=(d.manualReceipts||[]).find(r=>r.platform===task.platform);
  if(existing){
   const label=node('label','本人已记录（未核验）','inputlabel'),input=node('textarea');input.readOnly=true;input.rows=2;input.value=existing.url;label.append(input);card.append(label,node('p',new Date(existing.recordedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' (UTC+8)','note'));
   card.append(node('p','记录版本 v'+existing.revision+' · 更正不等于重新发布','note'));
   drawManualMetrics(card,task,existing);
   if(existing.revision>1){
    const history=node('div',undefined,'receipt-history'),load=node('button','查看更正历史','receipt-history-load'),items=node('div',undefined,'receipt-history-items');
    load.type='button';history.append(load,items);card.append(history);
    const ref=distributionRef;let cursor=null,started=false;
    load.addEventListener('click',async()=>{
     if(load.disabled||demo||ref!==distributionRef||!history.isConnected)return;
     load.disabled=true;
     try{
      const page=await api('/api/workspace/receipt-history',{...ref,platform:task.platform,limit:10,...(cursor!==null?{beforeRevision:cursor}:{})});
      if(ref!==distributionRef||!history.isConnected)return;
      if(page.currentRevision!==existing.revision){items.replaceChildren(node('p','记录已更新，请先刷新分发状态再查看历史。','note'));return;}
      if(!started){items.replaceChildren();started=true}
      if(!page.entries.length)items.append(node('p','暂无更正历史','note'));
      for(const entry of page.entries){
       const row=node('article',undefined,'variant');
       row.append(node('p','v'+entry.revision+' · '+(entry.reason==='incorrect_link'?'填错链接':entry.reason==='replaced_post'?'重新发布':'更正')+' · '+new Date(entry.correctedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' (UTC+8)','note'));
       for(const [label,value] of [['旧链接',entry.oldUrl],['更正后链接',entry.newUrl]]){const field=node('label',label,'inputlabel'),input=node('textarea');input.readOnly=true;input.rows=2;input.value=value;field.append(input);row.append(field)}
       items.append(row);
      }
      cursor=page.nextBeforeRevision;load.textContent=cursor===null?'已显示全部更正':'加载更早记录';load.disabled=cursor===null;
     }catch(e){if(ref===distributionRef&&history.isConnected){items.append(node('p','历史读取失败：'+e.message,'note'));load.disabled=false;}}
    });
   }
   if(d.mediaVerified){
    const panel=node('details',undefined,'receipt-correction');panel.append(node('summary','更正误填链接'));
    const field=node('label','正确的公开作品链接','inputlabel'),url=node('input',undefined,'receipt-correction-url');url.type='url';url.placeholder='https://...';field.append(url);
    const reasonLabel=node('label','更正原因','inputlabel'),reason=node('select',undefined,'receipt-correction-reason');
    for(const [value,label] of [['','请选择原因'],['incorrect_link','此前填错链接'],['replaced_post','本人重新发布作品']]){const option=node('option',label);option.value=value;reason.append(option)}
    reasonLabel.append(reason);
    const consent=node('label','我确认此更正对应同一已审核作品；仅修改本地报告记录','inputlabel'),check=node('input',undefined,'receipt-correction-confirm');check.type='checkbox';consent.append(check);
    const save=node('button','保存更正','receipt-correction-save');save.type='button';save.disabled=true;
    let busy=false;const update=()=>{save.disabled=busy||!(url.value.trim()&&url.value.trim()!==existing.url&&reason.value&&check.checked)};
    url.addEventListener('input',update);reason.addEventListener('change',update);check.addEventListener('change',update);
    const ref=distributionRef;
    save.addEventListener('click',async()=>{
     if(save.disabled||demo||ref!==distributionRef)return;
     busy=true;update();
     try{
      const r=await api('/api/workspace/receipt',{...ref,platform:task.platform,url:url.value,confirm:true,correction:{expectedUrl:existing.url,expectedRevision:existing.revision,reason:reason.value}});refreshOperations();
      if(ref!==distributionRef)return;
      await refreshDistribution();if(ref===distributionRef)status('exportstatus',r.corrected?'更正已保存，历史版本保留；未核验发布状态。':'链接未变化。');
     }catch(e){if(ref===distributionRef){status('exportstatus',e.message,true);busy=false;update();}}
    });
    panel.append(field,reasonLabel,consent,save);card.append(panel);
   }
  }else if(d.mediaVerified){
   const label=node('label','公开作品链接','inputlabel'),url=node('input',undefined,'manual-receipt-url');url.type='url';url.placeholder='https://...';url.setAttribute('aria-label',(names[task.platform]||task.platform)+' 公开作品链接');label.append(url);
   const consent=node('label','我已手动发布该作品，并确认链接对应当前审核版本','inputlabel'),check=node('input',undefined,'manual-receipt-confirm');check.type='checkbox';consent.append(check);
   const save=node('button','记录链接','manual-receipt-save');save.type='button';save.disabled=true;
   const update=()=>{save.disabled=!(url.value.trim()&&check.checked)};
   url.addEventListener('input',update);check.addEventListener('change',update);
   save.addEventListener('click',async()=>{
    if(save.disabled||!check.checked||!distributionRef||demo)return;
    const ref=distributionRef;save.disabled=true;
    try{
     await api('/api/workspace/receipt',{...ref,platform:task.platform,url:url.value,confirm:true});refreshOperations();
     if(ref!==distributionRef)return;
     await refreshDistribution();if(ref===distributionRef)status('exportstatus','已保存本人报告的公开链接，未核验发布状态。');
    }catch(e){if(ref===distributionRef){status('exportstatus',e.message,true);update();}}
   });
   card.append(label,consent,save);
  }else card.append(node('p','素材摘要不匹配，暂不能添加新链接。','note'));
  section.append(card);
 }
 root.append(section);
}

function taskTime(value){
 const ms=Date.parse(value);
 return Number.isFinite(ms)?'北京时间 '+new Date(ms).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23'}):'时间未知';
}
function drawDistribution(d){
 const root=$('distributionTasks');root.replaceChildren();
 $('stage').textContent=d.status==='registered'?'03 / 已登记':d.status==='exported'&&d.mediaVerified?'03 / 待登记':'03 / 审核与导出';
 if(d.status==='different_version'){root.textContent='登记计划属于其他版本，不能覆盖。';return;}
 if(d.status==='not_exported'){root.textContent='尚未导出本地计划。';return;}
 root.append(node('p',d.mediaVerified?'素材摘要与已审核版本相符':'旧版未验证素材或当前素材有变动','note'));
 drawCopyPackage(root,d.copyPackage);
 drawManualReceipts(root,d);
 if(!d.tasks.length){root.append(node('p','已导出，尚未登记任务。'));return;}
 for(const t of d.tasks){
  const time=t.publishedAt?' · 发布于 '+taskTime(t.publishedAt):t.updatedAt?' · 更新于 '+taskTime(t.updatedAt):'';
  root.append(node('div',(names[t.platform]||t.platform)+' · '+(taskLabels[t.state]||taskLabels.unknown)+time));
 }
 root.append(node('p','以上仅为麦田本地状态记录，不等同于独立的平台发布回执。','note'));
}
function distributionNotice(d,{exported,registration}){
 if(d.status==='registered'){
  const message=registration?.duplicate?'计划已存在，没有重复登记。':registration?'麦田日历已登记三平台待处理任务，未上传或发布。':'此版本已登记至麦田日历，登记不代表已发布。';
  return [message+(d.mediaVerified?'':'当前素材与审核记录不符，请先核对素材。'),!d.mediaVerified];
 }
 if(d.status==='exported'){
  if(!d.mediaVerified)return ['缺少素材校验或素材已修改，暂不能登记。请恢复已审核素材或使用新作品编号。',true];
  return [exported?'已写入本地项目，可继续登记至麦田日历。未上传或发布。':'此版本已审核导出，可继续登记至麦田日历。未上传或发布。'];
 }
 if(d.status==='not_exported')return ['当前版本尚未导出。请锁定文案、核对素材后再导出。'];
 if(d.status==='different_version')return ['该作品已导出其他版本，不能覆盖现有计划。请切回对应版本或使用新作品编号。',true];
 return ['分发状态未知，请刷新登记状态。',true];
}
async function refreshDistribution(context={}){
 const ref=distributionRef;
 if(!ref||demo||registeringRef===ref)return;
 const request=++distributionRequest,snapshot=libSnapshot();
 const current=()=>ref===distributionRef&&request===distributionRequest;
 readyRef=null;$('register').disabled=true;$('refreshDistribution').disabled=true;
 $('stage').textContent='03 / 核对中';
 status('exportstatus','正在核对导出文件、素材和登记状态…');
 try{
  const d=await api('/api/workspace/distribution',ref);
  if(!current())return;
  if(snapshot!==libSnapshot()){resetApproval();return;}
  drawDistribution(d);
  status('exportstatus',...distributionNotice(d,context));
  if(d.status==='exported'&&d.mediaVerified===true){readyRef=ref;$('register').disabled=false;}
  return d;
 }catch(e){
  if(current()){
   $('stage').textContent='03 / 待核对';
   $('distributionTasks').textContent='未能核对当前版本的分发任务。';
   status('exportstatus','状态核对失败，请刷新登记状态。'+e.message,true);
  }
 }finally{if(current())$('refreshDistribution').disabled=false}
}
// Another tab may have registered the plan since the board was loaded.
async function refreshProjectStatus(){
 const state=await refreshDistribution();
 if(state&&opsMode==='live')await refreshOperations();
}
$('refreshDistribution').addEventListener('click',refreshProjectStatus);

function syncExperiment(){
 const selected=experimentCards.find(c=>c.id===$('experimentSelect').value);
 const linked=activeExperiment?experimentCards.find(c=>c.id===activeExperiment.id):null;
 $('experimentBadge').textContent=activeExperiment?(linked?('已关联 '+names[linked.platform]+' / '+(activeExperiment.style==='question'?'问题式':'直接陈述式')):'已关联实验，等待加载'):'未关联实验';
 $('applyExperiment').disabled=demo||!selected;
 $('detachExperiment').disabled=demo||!activeExperiment;
 $('evaluateExperiment').disabled=demo||!selected||!$('experimentCandidate').value.trim();
 const info=$('experimentInfo'),out=$('experimentResults');info.replaceChildren();out.replaceChildren();
 if(!selected){info.textContent='从下方真实复盘保存实验卡，或选择已有卡片。模拟数据不会入库。';return;}
 info.append(node('p',names[selected.platform]+' · 第 '+selected.days+' 天 · 基准 '+selected.baselineId+' · '+n(selected.baseline.rate)+'% 互动率 / '+n(selected.baseline.views)+' 播放'));
 info.append(node('p',selected.hypothesis),node('p','控制条件：'+selected.controls,'note'),node('p',selected.caution,'note'));
 if(!selected.results?.length){out.textContent='尚未记录下一条作品的可比较观察结果。';return;}
 for(const r of selected.results){out.append(node('div',r.candidateId+' · '+(r.style==='question'?'问题式':'直接陈述式')+' · '+n(r.baseline.rate)+'% → '+n(r.observed.rate)+'% · '+(r.deltaRatePoints>0?'+':'')+n(r.deltaRatePoints)+' pp','note'));}
 out.append(node('p','以上是同龄观察结果，不是随机 A/B 因果证明。','note'));
}
async function refreshExperiments(preferred=null){
 if(demo)return;
 const previous=preferred??$('experimentSelect').value;
 const r=await api('/api/experiments/list',{});experimentCards=r.cards;
 replaceOptions($('experimentSelect'),experimentCards.map(c=>[c.id,names[c.platform]+' · '+c.baselineId+' · '+c.days+'天']),'请选择实验');
 if(experimentCards.some(c=>c.id===previous))$('experimentSelect').value=previous;
 syncExperiment();
}
function changeExperiment(next){
 if(draft&&libSnapshot()!==savedSnapshot&&!window.confirm('关联变化会使当前草稿失效。确定继续？'))return;
 activeExperiment=next;
 $('id').dispatchEvent(new Event('input',{bubbles:true}));
 if(next){
  const c=experimentCards.find(v=>v.id===next.id);
  if(c&&[c.beforeId,c.baselineId].includes($('id').value))status('experimentStatus','请填写与基准不同的新作品 ID，再生成。',true);
  else status('experimentStatus','已设为编辑约束，生成后选择指定平台开头 A，仍需人工核对。');
 }else status('experimentStatus','已解除关联。');
 syncExperiment();
}
$('experimentSelect').addEventListener('change',syncExperiment);
$('experimentCandidate').addEventListener('input',syncExperiment);
$('applyExperiment').addEventListener('click',()=>changeExperiment({id:$('experimentSelect').value,style:$('hookStyle').value}));
$('detachExperiment').addEventListener('click',()=>changeExperiment(null));
$('evaluateExperiment').addEventListener('click',async()=>{
 const id=$('experimentSelect').value,candidateId=$('experimentCandidate').value.trim();$('evaluateExperiment').disabled=true;
 try{
  const r=await api('/api/experiments/evaluate',{id,candidateId});
  if(r.status==='waiting')status('experimentStatus','等待实际发布及符合时间窗口的采样，不生成结果。');
  else if(r.status==='baseline_changed')status('experimentStatus','基准数据已变化，请从新复盘保存新实验卡。',true);
  else{await refreshExperiments(id);refreshOperations();status('experimentStatus',r.created?'已保存真实观察结果，未自动宣告胜者。':'此观察结果已保存，没有重复建档。');}
 }catch(e){status('experimentStatus',e.message,true)}finally{syncExperiment()}
});
if(!demo)refreshExperiments().catch(e=>status('experimentStatus',e.message,true));
else{$('experimentSelect').disabled=true;$('hookStyle').disabled=true;$('experimentCandidate').disabled=true;status('experimentStatus','演示模式不访问真实实验库。');syncExperiment()}

let operations=null,opsDay=null,opsMode=demo?'demo':'live',opsSeq=0,opsExportBusy=false,opsExportEpoch=0;
const opsStage={draft:'草稿待审核',exported:'已审核导出 · 待登记',registered:'已登记',invalid:'记录异常'};
const opsMedia={missing:'素材缺失或路径异常',changed:'素材大小有变化',needs_preflight:'需完整素材预检',needs_digest_check:'路径与大小初检一致，摘要待核',unchecked:'素材未核对'};
const opsFlags={integrity:'记录完整性异常',version_conflict:'最新草稿与已导出版本不同',media:'素材待处理',legacy_media:'旧版素材待校验',platform:'平台待操作/异常',overdue:'计划时间已过',review:'复盘待处理',draft:'待人工审核',register:'待登记'};
const opsReview={unavailable:'实验卡不可用',waiting_publication:'等待实际发布',unknown_publication_time:'缺实际发布时间',due:'复盘时间已到',waiting_window:'等待复盘窗口',saved:'观察结果已保存'};
const manualReviewLabels={waiting:'等待',open:'窗口开放',missed:'错过窗口',recorded:'已记录'};
function drawOperations(){
 if(!operations)return;
 const b=operations;
 $('opsSource').textContent=b.source==='demo'?'模拟数据':'本地数据 · 北京时间';
 const sum=$('opsSummary');sum.replaceChildren();
 for(const [key,label] of [['total','作品'],['drafts','草稿'],['exported','待登记'],['attention','需处理作品'],['platformAttention','平台待办'],['reviewDue','待复盘'],['manualReceiptRecorded','本人已报链接'],['manualReceiptMissing','待报链接'],['manualReviewOpen','人工复盘窗口开放'],['manualReviewMissed','人工复盘窗口错过'],['manualReviewUninitialized','人工复盘待录发布时间']]){
  const el=node('div',undefined,'ops-metric');el.append(node('strong',b.summary[key]===null?'未知':String(b.summary[key])),node('span',label));sum.append(el);
 }
 const calendar=$('opsCalendar');calendar.replaceChildren();
 for(const day of b.calendar){
  const btn=node('button',undefined,'ops-day');btn.type='button';btn.classList.toggle('selected',day.day===opsDay);btn.setAttribute('aria-pressed',String(day.day===opsDay));btn.append(node('span',day.day.slice(5)),node('strong',String(day.count)),node('span',day.day===b.today?'今天':'作品'));
  btn.addEventListener('click',()=>{if(operations!==b)return;opsDay=opsDay===day.day?null:day.day;drawOperations()});calendar.append(btn);
 }
 $('opsClearDay').disabled=!opsDay;
 const f=$('opsFilter').value;
 const rows=b.rows.filter(r=>(!opsDay||r.day===opsDay)&&(f==='all'||(f==='attention'&&r.flags.some(v=>!['draft','register'].includes(v)))||(f==='overdue'&&r.overdue)||(f==='review'&&r.review?.state==='due')||(f==='draft'&&r.stage==='draft')||(f==='register'&&r.stage==='exported')||(f==='receipts'&&r.manualReceiptProgress?.missing.length>0)||(f==='manual-open'&&r.manualReviews?.some(x=>x.windows.some(w=>w.state==='open')))||(f==='manual-missed'&&r.manualReviews?.some(x=>x.windows.some(w=>w.state==='missed')))||(f==='manual-setup'&&r.manualReviews?.some(x=>!x.publishedAt))));
 $('opsFilterNote').textContent=(opsDay?'日期 '+opsDay+' · ':'')+'共 '+rows.length+' 条 · 计划与实际发布有区别。';
 const root=$('opsRows');root.replaceChildren();
 if(!rows.length){root.append(node('p',b.source==='demo'?'此筛选下无模拟待办。':'此筛选下暂无记录。可保存草稿或登记已审核计划。','empty'));return;}
 for(const r of rows){
  const el=node('article',undefined,'ops-row');const top=node('div',undefined,'row');
  const title=node('div');title.append(node('h3',r.topic),node('p',r.id+(r.revision?' · v'+r.revision:' · 未保存草稿版本'),'note'));top.append(title,node('span',opsStage[r.stage]||r.stage,'chip'));el.append(top);
  const when=r.schedule?new Date(r.schedule).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'计划时间未知';
  el.append(node('p','计划 '+when+' · '+(opsMedia[r.media.state]||'待核'),'muted'));
  if(r.versionConflict)el.append(node('p','已登记计划不会被新草稿覆盖；如需新分发，请用新作品 ID。','negative'));
  const tags=node('div',undefined,'ops-tags');
  for(const tag of r.flags)tags.append(node('span',opsFlags[tag]||tag,['draft','register'].includes(tag)?'chip':'ops-alert'));
  if(tags.childElementCount)el.append(tags);
  if(r.tasks.length){const task=node('div',undefined,'ops-tags');for(const t of r.tasks)task.append(node('span',(names[t.platform]||t.platform)+' · '+(taskLabels[t.state]||'未知'),'chip'));el.append(task)}
  if(r.stage==='registered'){
   const p=r.manualReceiptProgress;
   el.append(node('p',p?'人工链接（本人报告，未核验）：'+p.recorded.length+'/'+(p.recorded.length+p.missing.length)+(p.missing.length?' · 待报告 '+p.missing.map(x=>names[x]||x).join(' / '):p.recorded.length?' · 全部已报告':' · 无需报告'):'人工链接记录暂不可用','note'));
  }
  if(r.manualReviews===null&&r.stage==='registered')el.append(node('p','人工复盘状态暂不可用','note'));
  for(const m of r.manualReviews??[]){
   const lane=node('div',undefined,'manual-review-lane');lane.append(node('p',(names[m.platform]||m.platform)+' · 人工复盘（本人记录，未验证）','note'));
   if(!m.publishedAt)lane.append(node('span','待录实际发布时间','chip'));
   else for(const w of m.windows){const when=new Date(w.windowEnd).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});lane.append(node('span','D'+w.days+' · '+manualReviewLabels[w.state]+(w.state==='open'?' · 截至 '+when:''),w.state==='open'?'ops-alert':'chip'))}
   if(b.source==='live'&&!demo)for(const w of m.windows.filter(w=>w.state==='recorded')){
    const actions=node('div',undefined,'ops-tags');
    for(const [field,label] of [['manualBefore','作为基准'],['manualAfter','作为对照']]){
     const button=node('button','D'+w.days+' '+label,'manual-compare-select');button.type='button';
     button.addEventListener('click',()=>{if(operations===b)selectManualComparison(r.id,m.platform,w.days,field)});actions.append(button);
    }
    lane.append(actions);
   }
   el.append(lane);
  }
  if(r.review)el.append(node('p','实验复盘：'+(opsReview[r.review.state]||'待核')+(r.review.dueAt?' · '+new Date(r.review.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):''),'note'));
  if(b.source==='live'&&!demo){
   const actions=node('div',undefined,'ops-tags');
   if(r.revision){const open=node('button','打开最新草稿');open.addEventListener('click',async()=>{if(operations!==b)return;if(await loadRevision(r.id,undefined,true))$('library-title').scrollIntoView({behavior:'smooth'})});actions.append(open);}
   if(r.experimentId){const review=node('button','跳到实验复盘');review.addEventListener('click',async()=>{if(operations!==b)return;await refreshExperiments(r.experimentId);if(operations!==b)return;$('experimentCandidate').value=r.id;syncExperiment();$('experimentLibrary').scrollIntoView({behavior:'smooth'})});actions.append(review)}
   el.append(actions);
  }
  root.append(el);
 }
}
function clearOperations(message){
 operations=null;
 $('opsSource').textContent=message;
 $('opsSummary').replaceChildren();$('opsCalendar').replaceChildren();
 $('opsRows').textContent=message;$('opsFilterNote').textContent='';$('opsClearDay').disabled=true;
}
const canExportOperations=()=>!opsExportBusy&&!$('opsRefresh').disabled&&Boolean(operations)&&operations.source===opsMode&&operations.days===Number($('opsDays').value)&&!operations.unavailableSources?.length;
async function refreshOperations(mode=opsMode){
 const seq=++opsSeq;opsMode=demo?'demo':mode;$('opsRefresh').disabled=true;$('opsDownload').disabled=true;
 clearOperations('正在读取新快照…');status('opsStatus','');status('opsExportStatus','');
 try{
  const b=await api('/api/operations/board',{days:Number($('opsDays').value),mode:opsMode});
  if(seq!==opsSeq)return;operations=b;
  if(opsDay&&!b.calendar.some(d=>d.day===opsDay))opsDay=null;
  drawOperations();status('opsStatus',(b.source==='demo'?'模拟示例。':'只读快照，不发送任何内容。')+(b.unavailableSources?.length?' 部分数据源无法读取：'+b.unavailableSources.join(' / '):''),Boolean(b.unavailableSources?.length));
 }catch(e){if(seq===opsSeq){clearOperations('状态未知，请刷新');status('opsStatus','状态获取失败：'+e.message,true)}}finally{if(seq===opsSeq){$('opsRefresh').disabled=false;$('opsDownload').disabled=!canExportOperations()}}
}
$('opsDays').addEventListener('change',()=>{opsDay=null;refreshOperations()});
$('opsFilter').addEventListener('change',()=>{if($('opsFilter').value.startsWith('manual-'))opsDay=null;drawOperations()});
$('opsClearDay').addEventListener('click',()=>{opsDay=null;drawOperations()});
$('opsRefresh').addEventListener('click',()=>{
 opsDay=null;
 refreshOperations(demo?'demo':'live');
 if(!demo&&distributionRef&&!$('refreshDistribution').disabled)void refreshDistribution();
});
$('opsDemo').addEventListener('click',()=>{opsDay=null;refreshOperations('demo')});
$('opsExportScope').addEventListener('change',()=>{opsExportEpoch++;status('opsExportStatus','')});
$('opsDownload').addEventListener('click',async()=>{
 const seq=opsSeq,days=Number($('opsDays').value),mode=opsMode,scope=$('opsExportScope').value||'calendar',epoch=opsExportEpoch;
 if(!canExportOperations())return;opsExportBusy=true;$('opsDownload').disabled=true;
 try{
  const data=await api('/api/operations/export',{days,mode,scope});
  if(seq!==opsSeq||epoch!==opsExportEpoch)return;
  const url=URL.createObjectURL(new Blob([data.csv],{type:'text/csv;charset=utf-8'})),link=node('a');
  link.href=url;link.download=data.filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  status('opsExportStatus','已下载 '+data.count+' 条'+(data.source==='demo'?'模拟':'本地')+(scope==='actions'?'待办事项（每项一行）':'计划')+'，不代表已发布。');
 }catch(e){if(seq===opsSeq&&epoch===opsExportEpoch)status('opsExportStatus',e.message,true)}
 finally{opsExportBusy=false;$('opsDownload').disabled=!canExportOperations()}
});
refreshOperations();
// Asset candidates are not approved media; selecting one invalidates an existing review.
let assetSeq=0,assetProject=null;
function clearAssetCatalog(){
 assetSeq++;assetProject=null;$('assetResults').replaceChildren();$('assetScan').disabled=demo;$('assetFolder').disabled=demo;
 status('assetStatus',demo?'演示模式不读取本地素材。':'点击查找后选择当前作品素材。');
}
function assignAsset(expectedId,field,name){
 if(demo||assetProject!==expectedId||$('id').value!==expectedId){clearAssetCatalog();return;}
 const input=$(field);input.value=name;input.dispatchEvent(new Event('input',{bubbles:true}));
 status('assetStatus','已选择 '+name+'；请重新预检及审核。');
}
$('assetScan').addEventListener('click',async()=>{
 const id=$('id').value,folder=$('assetFolder').value,seq=++assetSeq;assetProject=null;$('assetResults').replaceChildren();$('assetScan').disabled=true;status('assetStatus','正在检查当前作品目录…');
 try{
  const result=await api('/api/assets/list',{id,folder});if(seq!==assetSeq||$('id').value!==id||$('assetFolder').value!==folder)return;
  assetProject=id;
  if(result.state==='missing_project'){
   status('assetStatus','\u5f53\u524d\u4f5c\u54c1\u76ee\u5f55\u5c1a\u672a\u51c6\u5907\u6216\u4e0d\u53ef\u7528\u3002',true);
   if(!demo){
    const button=node('button','\u51c6\u5907\u4f5c\u54c1\u7d20\u6750\u76ee\u5f55','asset-prepare');button.type='button';
    button.addEventListener('click',async()=>{
     if(button.disabled||seq!==assetSeq||assetProject!==id||$('id').value!==id)return;
     if(!window.confirm('\u786e\u8ba4\u51c6\u5907\u672c\u5730\u76ee\u5f55 projects/'+id+'\uff1f\u4e0d\u4e0a\u4f20\u3001\u8986\u76d6\u6216\u642c\u79fb\u6587\u4ef6\u3002'))return;
     button.disabled=true;$('assetScan').disabled=true;
     try{
      const prepared=await api('/api/assets/prepare',{id,confirm:true});
      if(seq!==assetSeq||$('id').value!==id)return;
      if(prepared.id!==id||prepared.location!=='projects/'+id)throw new Error('Unexpected directory response');
      $('assetResults').replaceChildren();status('assetStatus',(prepared.created?'\u5df2\u521b\u5efa ':'\u76ee\u5f55\u5df2\u5b58\u5728 ')+prepared.location+'\uff0c\u8bf7\u5c06\u7d20\u6750\u653e\u5165\u540e\u91cd\u65b0\u67e5\u627e\u3002');
     }catch(e){if(seq===assetSeq){status('assetStatus',e.message,true);button.disabled=false;}}
     finally{if(seq===assetSeq)$('assetScan').disabled=demo;}
    });$('assetResults').append(button);
   }
   return;
  }
  if(result.state==='missing_folder'){status('assetStatus','\u5b50\u76ee\u5f55\u4e0d\u5b58\u5728\u6216\u4e0d\u53ef\u7528\uff0c\u8bf7\u6838\u5bf9\u5f53\u524d\u4f5c\u54c1\u4e2d\u7684\u8def\u5f84\u3002',true);return;}
  if(result.state!=='ready'){status('assetStatus','\u65e0\u6cd5\u8bfb\u53d6\u76ee\u5f55\u3002',true);return;}
  if(!result.files.length){status('assetStatus','尚无符合命名和大小要求的候选素材；没有上传任何文件。');return;}
  status('assetStatus',result.files.length+' 个素材候选'+(result.truncated?'（仅显示有限结果，可手动输入文件名）':'')+'，待正式预检。');
  for(const f of result.files){
   const row=node('div',undefined,'asset-row'),info=node('div');info.append(node('strong',f.name),node('span',(f.size/1024).toFixed(1)+' KB · '+(f.kind==='video'?'视频候选':'封面候选'),'muted'));row.append(info);
   if(f.kind==='video'){
    const btn=node('button','选为视频');btn.type='button';btn.addEventListener('click',()=>assignAsset(id,'video',f.name));row.append(btn);
   }else{
    const select=node('select');select.setAttribute('aria-label','使用 '+f.name+' 作为封面');replaceOptions(select,[['cover3','小红书 3:4'],['cover4','抖音 4:3'],['cover16','B站 16:9']],'选择封面角色');
    select.addEventListener('change',()=>{if(select.value)assignAsset(id,select.value,f.name);select.value=''});row.append(select);
   }
   $('assetResults').append(row);
  }
 }catch(e){if(seq===assetSeq)status('assetStatus',e.message,true)}finally{if(seq===assetSeq)$('assetScan').disabled=demo}
});
$('id').addEventListener('input',()=>{$('assetFolder').value='';clearAssetCatalog()});
$('assetFolder').addEventListener('input',clearAssetCatalog);
clearAssetCatalog();

let manualCompareSeq=0,manualReportReady=false,manualExportBusy=false;
const manualCompareInput=()=>({before:$('manualBefore').value.trim(),after:$('manualAfter').value.trim(),platform:$('manualPlatform').value,days:Number($('manualDays').value)});
function manualExportState(ready){manualReportReady=ready;$('manualCompareExport').disabled=demo||!ready||manualExportBusy;}
const manualCompareFields=['manualBefore','manualAfter','manualPlatform','manualDays'];
function invalidateManualComparison(){manualCompareSeq++;manualExportState(false);$('manualExportStatus').textContent='';$('manualComparison').textContent='条件已更改，请重新对比。';$('manualCompare').disabled=demo;}
function selectManualComparison(id,platform,days,field){
 if(demo||operations?.source!=='live')return;
 const other=field==='manualBefore'?'manualAfter':'manualBefore';
 if($('manualPlatform').value!==platform||Number($('manualDays').value)!==days||$(other).value.trim()===id)$(other).value='';
 $('manualPlatform').value=platform;$('manualDays').value=String(days);$(field).value=id;
 invalidateManualComparison();
 $('manualComparison').textContent='已选择 '+id+' · '+(names[platform]||platform)+' D'+days+'，选择另一作品后手动对比。';
 $('manualComparison').scrollIntoView({behavior:'smooth',block:'center'});
}
for(const key of manualCompareFields)$(key).addEventListener('input',invalidateManualComparison);
$('manualCompare').disabled=demo;
$('manualCompare').addEventListener('click',async()=>{
 const seq=++manualCompareSeq,out=$('manualComparison');manualExportState(false);$('manualExportStatus').textContent='';out.textContent='正在核对人工记录……';$('manualCompare').disabled=true;
 try{
  const r=await api('/api/workspace/manual-compare',manualCompareInput());
  if(seq!==manualCompareSeq)return;
  drawManualComparison(r);manualExportState(true);
 }catch(e){if(seq===manualCompareSeq)out.textContent='对比失败：'+e.message}
 finally{if(seq===manualCompareSeq)$('manualCompare').disabled=demo}
});

function drawManualComparison(r){const out=$('manualComparison');
  out.replaceChildren(node('p',names[r.platform]+' · D'+r.days+' · 本人记录，未核验'));
  for(const side of [r.before,r.after]){
   const o=side.observation;
   out.append(node('p',side.id+' · '+(o?'实际 '+o.ageHours.toFixed(1)+' 小时 · 播放 '+o.metrics.views+' · 互动率 '+(o.interactionRate===null?'未知':o.interactionRate+'%'):({missing_link:'未记录链接',uninitialized:'未录入发布时间',waiting:'等待窗口',open:'窗口开放，未记录',missed:'已错过窗口'}[side.state]||'暂无数据'))));
  }
  out.append(node('p',r.comparable?'播放差值 '+r.delta.views+' · 互动率差值 '+(r.delta.interactionRatePoints===null?'未知':r.delta.interactionRatePoints+' pp')+'。仅描述差异，不代表因果。':r.reason==='age_mismatch'?'两条观察记录距发布的时长相差超过 3 小时，暂不计算差值。':r.reason==='same_post'?'两个作品指向同一帖子，不比较。':'缺少同龄记录，不计算差值。'));
}

$('manualCompareExport').addEventListener('click',async()=>{
 if(demo||!manualReportReady||manualExportBusy)return;
 const seq=manualCompareSeq,input=manualCompareInput();manualExportBusy=true;manualExportState(true);
 try{
  const report=await api('/api/workspace/manual-compare-export',input);
  if(seq!==manualCompareSeq)return;
  drawManualComparison(report.comparison);
  const url=URL.createObjectURL(new Blob([report.csv],{type:'text/csv;charset=utf-8'})),link=node('a');
  link.href=url;link.download=report.filename;document.body.append(link);
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  status('manualExportStatus','已导出人工复盘记录；非平台核验数据。');
 }catch(e){if(seq===manualCompareSeq){status('manualExportStatus',e.message,true);manualExportState(false)}}
 finally{manualExportBusy=false;manualExportState(manualReportReady)}
});
