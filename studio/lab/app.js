const $=id=>document.getElementById(id);
const token=document.querySelector('meta[name=lab-token]').content,demo=document.querySelector('meta[name=lab-demo]').content==='true';
const names={douyin:'抖音',xhs:'小红书',bilibili:'B站'};
let exportedId=null,draft=null,brief=null,hash=null,choices={douyin:0,xhs:0,bilibili:0};
const api=async(route,body)=>{
 const r=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json','x-lab-token':token},body:JSON.stringify(body)});
 const j=await r.json();if(!r.ok)throw new Error(j.error||'请求失败');return j;
};
function status(id,msg,error=false){$(id).textContent=msg;$(id).classList.toggle('error',error)}
function currentBrief(){return {id:$('id').value,topic:$('topic').value,audience:$('audience').value,goal:$('goal').value,facts:$('facts').value.split('\n').map(s=>s.trim()).filter(Boolean),schedule:$('schedule').value+':00+08:00'}}
const assets=()=>({video:$('video').value,covers:{'3x4':$('cover3').value,'4x3':$('cover4').value,'16x9':$('cover16').value}});
function resetApproval(){exportedId=null;register.disabled=true;hash=null;$('confirmed').checked=false;$('confirmed').disabled=true;$('export').disabled=true;status('exportstatus','');}
function node(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
function drawDraft(){
 const root=$('variants');root.className='variantgrid';root.replaceChildren();
 for(const p of Object.keys(names)){
  const d=draft.platforms[p],el=node('article',undefined,'variant');el.append(node('h3',names[p]));
  const title=node('label','标题','inputlabel'),ti=node('input');ti.value=d.title;ti.addEventListener('input',()=>{d.title=ti.value;resetApproval()});title.append(ti);el.append(title);
  d.hooks.forEach((h,i)=>{const l=node('label'),r=node('input');r.type='radio';r.name='hook-'+p;r.checked=choices[p]===i;r.addEventListener('change',()=>{choices[p]=i;resetApproval()});l.append(r,node('span',(i===0?'A · ':'B · ')+h));el.append(l)});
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
 if(!draft)return;resetApproval();const snapshot=JSON.stringify(payload());$('preview').disabled=true;
 try{const r=await api('/api/preview',JSON.parse(snapshot));if(snapshot!==JSON.stringify(payload()))throw new Error('文案已变更，请重新确认');hash=r.hash;$('confirmed').disabled=demo;$('stage').textContent='03 / 审核与导出';status('exportstatus',(demo?'演示版本 '+hash.slice(0,12)+' 已锁定，正式导出禁用。':'版本 '+hash.slice(0,12)+' 已锁定，勾选人工核对后导出。')+(r.warnings.length?' 风险提示：'+r.warnings.map(w=>names[w.platform]+'：'+w.detail).join(' '):''),r.warnings.length>0)}catch(e){status('exportstatus',e.message,true)}finally{$('preview').disabled=!draft}
});
$('confirmed').addEventListener('change',()=>{$('export').disabled=demo||!hash||!$('confirmed').checked});
$('export').addEventListener('click',async()=>{
 if(!hash||!$('confirmed').checked)return;$('export').disabled=true;
 try{const r=await api('/api/export',{...payload(),hash,confirm:true});status('exportstatus','已写入 '+r.projectId+'/publish.json；未上传或发布。');exportedId=r.projectId;register.disabled=false;$('confirmed').checked=false;$('confirmed').disabled=true;hash=null}
 catch(e){status('exportstatus',e.message,true);$('export').disabled=false}
});
$('register').addEventListener('click',async()=>{
 if(!exportedId||demo)return;$('register').disabled=true;
 try{const r=await api('/api/register',{id:exportedId,confirm:true});status('exportstatus',r.duplicate?'计划已存在，没有重复登记。':'麦田日历已登记三平台待发布任务，未上传或发布。')}
 catch(e){status('exportstatus',e.message,true);$('register').disabled=false}
});
const n=v=>v===null||v===undefined?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
function drawReport(r){
 const root=$('review');root.className='';root.replaceChildren();
 root.append(node('p',(r.source==='demo'?'模拟数据 / ':'正式库 / ')+'发布后第 '+r.days+' 天 · 同平台对照','note'));
 const table=node('table',undefined,'reviewtable'),head=node('thead'),tr=node('tr');for(const name of ['平台','上期播放','本期播放','互动率变化','下期建议'])tr.append(node('th',name));head.append(tr);table.append(head);
 const body=node('tbody'),experiment=node('div',undefined,'experiment');experiment.hidden=true;
 for(const p of r.platforms){
  const row=node('tr');row.append(node('td',names[p.platform]||p.platform),node('td',n(p.before?.views)),node('td',n(p.after?.views)));
  row.append(node('td',p.status==='comparable'?(p.deltaRatePoints>0?'+':'')+n(p.deltaRatePoints)+' pp':'待补数据',p.status==='insufficient'?'insufficient':p.deltaRatePoints>0?'positive':p.deltaRatePoints<0?'negative':'muted'));
  const cell=node('td',p.recommendation);
  if(p.status==='comparable'){cell.append(node('div','采样：'+p.before.ageHours.toFixed(1)+'h / '+p.after.ageHours.toFixed(1)+'h','note'));const btn=node('button','生成下一期实验卡');btn.addEventListener('click',()=>{const e=p.nextExperiment;if(!e)return;experiment.hidden=false;experiment.replaceChildren(node('h3','下一期实验 / '+names[p.platform]),node('p',e.source==='demo'?'模拟假设（不可当成真实成绩）':'基于本期真实采样的探索性假设','note'),node('p',e.hypothesis),node('p','变量：'+e.variable+'；指标：'+e.metric+'；基准 '+e.baselineRate+'%（'+e.baselineViews+' 次播放）'),node('p','控制条件：'+e.controls),node('p','验收：'+e.criterion,'note'));});cell.append(btn)}
  row.append(cell);body.append(row)
 }
 table.append(body);root.append(table,node('p',r.caution,'note'),experiment)
}
async function compare(mode){
 $('demoReview').disabled=true;$('liveReview').disabled=true;const root=$('review');root.className='empty';root.textContent='正在计算…';
 try{drawReport(await api('/api/compare',{mode,before:$('before').value,after:$('after').value,days:Number($('days').value)}))}
 catch(e){root.textContent=e.message}finally{$('demoReview').disabled=false;$('liveReview').disabled=demo}
}
$('demoReview').addEventListener('click',()=>compare('demo'));$('liveReview').addEventListener('click',()=>compare('live'));
