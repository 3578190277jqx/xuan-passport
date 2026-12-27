import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
process.env.MAITIAN_CONFIG=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
process.env.MAITIAN_DB=':memory:';process.env.TZ='Asia/Shanghai';
const {handler,messageBadges}=await import('../src/xuan-monitor.mjs');
const {db}=await import('../src/db.mjs');
const {config}=await import('../src/config.mjs');
const now=new Date().toISOString();
const date=(n=0)=>new Date(Date.now()+8*3600e3-n*86400000).toISOString().slice(0,10);
const put=db.prepare('INSERT INTO followers VALUES (?,?,?,?,?,?,?)');
const reset=()=>db.exec('DELETE FROM followers');
const pair=(n,d,x,t=now)=>{put.run(date(n),'douyin',d,null,null,'live',t);put.run(date(n),'xhs',x,null,null,'live',t);};
const srv=http.createServer(handler);await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const root='http://127.0.0.1:'+srv.address().port, headers={'x-widget-token':config.web.widgetToken};
const get=()=>fetch(root+'/api/widget',{headers});
test.after(()=>srv.close());
test('rejects missing token, mutations and partial data',async()=>{
 reset();assert.equal((await fetch(root+'/api/widget')).status,401);
 assert.equal((await fetch(root+'/api/widget',{method:'POST',headers})).status,404);
 assert.equal((await fetch(root+'/api/config',{headers})).status,404);
 put.run(date(),'douyin',123,null,null,'live',now);
 assert.equal((await get()).status,503);
});
test('aligned 30-day history retains zero and gaps, including partial day',async()=>{
 reset();pair(0,123,0);pair(2,100,0);pair(7,80,0);
 put.run(date(1),'douyin',105,null,null,'live',now);
 const j=await(await get()).json();
 assert.equal(j.history30.length,30);
 assert.equal(j.history30.at(-1),123);
 assert.equal(j.history30.at(-2),null);
 assert.equal(j.history30.at(-3),100);
 assert.equal(j.history30.at(-8),80);
 assert.equal(j.history30.at(-30),null);
 assert.equal(j.fans.todayKnown,false);assert.equal(j.fans.weekKnown,true);assert.equal(j.fans.week,43);
 assert.equal(j.platforms[1].total,0);assert.equal(j.stale,false);
});
test('old but usable snapshot marked stale; >36 hours and invalid date rejected',async()=>{
 reset();pair(0,123,0,new Date(Date.now()-13*3600e3).toISOString());let j=await(await get()).json();assert.equal(j.stale,true);
 reset();pair(0,123,0,new Date(Date.now()-37*3600e3).toISOString());assert.equal((await get()).status,503);
 reset();pair(0,123,0,'invalid');assert.equal((await get()).status,503);
});

test('widget exposes only aggregate badge and timestamp, independently of followers',async()=>{
 reset();pair(0,123,0);messageBadges.set('douyin','99+');
 const j=await(await get()).json();assert.equal(j.messages.douyin.badge,'99+');assert.ok(j.messages.douyin.checkedAt);assert.equal(j.messages.xhs.badge,null);
 messageBadges.set('douyin',null);assert.equal((await(await get()).json()).messages.douyin.badge,null);
});

test('invalid historical follower counts remain unknown instead of producing false growth',async()=>{
 reset();pair(0,100,10);pair(1,-10,10);pair(7,0,0.5);
 const res=await get();assert.equal(res.status,200);const j=await res.json();
 assert.equal(j.history30.at(-2),null);assert.equal(j.history30.at(-8),null);
 assert.equal(j.platforms[0].todayKnown,false);assert.equal(j.platforms[0].today,0);
 assert.equal(j.platforms[1].weekKnown,false);assert.equal(j.platforms[1].week,0);
 assert.equal(j.fans.todayKnown,false);assert.equal(j.fans.weekKnown,false);
 assert.equal(j.platforms[0].weekKnown,true);assert.equal(j.platforms[0].week,100);
});
test('future or nonexistent observation days cannot masquerade as a stale usable snapshot',async()=>{
 reset();pair(0,100,10);pair(-1,999,999);
 assert.equal((await get()).status,503);
 const h=await(await fetch(root+'/api/health',{headers})).json();assert.equal(h.followers.douyin.state,'invalid');
 reset();pair(0,100,10);put.run('9999-02-30','douyin',99,null,null,'live',now);
 assert.equal((await get()).status,503);
});

test('latest post keeps identity when metrics missing and never presents partial interactions as complete',async()=>{
 reset();pair(0,100,20);db.exec('DELETE FROM account_videos');
 const add=db.prepare('INSERT INTO account_videos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)');
 const older=new Date(Date.now()-48*3600e3).toISOString(),latest=new Date(Date.now()-2*3600e3).toISOString();
 add.run('douyin','old','older','https://example.invalid/old',older,200,10,2,3,4,'{}',now);
 add.run('xhs','new','newest','https://example.invalid/new',latest,null,5,0,null,0,'{}',now);
 let j=await(await fetch(root+'/api/widget',{headers:{...headers,'x-widget-schema':'2'}})).json();assert.ok(j.latest.title.includes('newest'));assert.equal(j.latest.views,null);assert.equal(j.latest.inter,null);
 db.prepare('UPDATE account_videos SET views=0,favorites=0 WHERE id=?').run('new');
 j=await(await fetch(root+'/api/widget',{headers:{...headers,'x-widget-schema':'2'}})).json();assert.equal(j.latest.views,0);assert.equal(j.latest.inter,5);
 db.exec('DELETE FROM account_videos');
});
test('expired or future latest post evidence fails closed, never rebrands older post as latest',async()=>{
 reset();pair(0,100,20);db.exec('DELETE FROM account_videos');
 const add=db.prepare('INSERT INTO account_videos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)');
 const older=new Date(Date.now()-48*3600e3).toISOString(),latest=new Date(Date.now()-2*3600e3).toISOString();
 add.run('douyin','old','older','https://example.invalid/old',older,200,10,2,3,4,'{}',now);
 add.run('xhs','new','newest','https://example.invalid/new',latest,300,5,0,0,0,'{}',new Date(Date.now()-37*3600e3).toISOString());
 assert.equal((await(await get()).json()).latest,null);
 db.prepare('UPDATE account_videos SET collected_at=?,published_at=? WHERE id=?').run(now,new Date(Date.now()+3600e3).toISOString(),'new');
 assert.equal((await(await get()).json()).latest,null);
 db.exec('DELETE FROM account_videos');
});

test('legacy widget never gets incomplete latest object while v2 explicitly negotiates nullable metrics',async()=>{
 reset();pair(0,100,20);db.exec('DELETE FROM account_videos');
 const add=db.prepare('INSERT INTO account_videos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)');
 const published=new Date(Date.now()-2*3600e3).toISOString();
 add.run('douyin','schema-post','versioned','https://example.invalid/post',published,0,5,0,null,0,'{}',now);
 const request=async(schema)=>{const response=await fetch(root+'/api/widget',{headers:schema===undefined?headers:{...headers,'x-widget-schema':schema}});assert.equal(response.status,200);return response.json()};
 for(const schema of [undefined,'1','3','2, 1']){
  const legacy=await request(schema);assert.equal(legacy.latest,null);assert.equal(legacy.widgetSchema,undefined);assert.equal(legacy.fans.total,120);
 }
 const modern=await request('2');assert.equal(modern.widgetSchema,2);assert.equal(modern.latest.views,0);assert.equal(modern.latest.inter,null);
 db.prepare('UPDATE account_videos SET favorites=0 WHERE id=?').run('schema-post');
 const legacy=await request();assert.equal(legacy.latest.views,0);assert.equal(legacy.latest.inter,5);
 assert.deepEqual((await request('2')).latest,legacy.latest);
 db.exec('DELETE FROM account_videos');
});

test('both widget schemas reject follower totals outside signed ESP32 range and report consistent health',async()=>{
 const max=2147483647;
 const request=schema=>fetch(root+'/api/widget',{headers:schema?{...headers,'x-widget-schema':'2'}:headers});
 for(const schema of [false,true]){
  reset();pair(0,max+1,0);assert.equal((await request(schema)).status,503);
  let h=await(await fetch(root+'/api/health',{headers})).json();assert.equal(h.followers.douyin.state,'invalid');assert.equal(h.widget,'unavailable');
  reset();pair(0,max,1);assert.equal((await request(schema)).status,503);
  h=await(await fetch(root+'/api/health',{headers})).json();assert.equal(h.widget,'unavailable');
  reset();pair(0,max-1,1);const res=await request(schema);assert.equal(res.status,200);assert.equal((await res.json()).fans.total,max);
 }
});

test('historical aggregate overflow is unknown rather than a clamped count or invalid growth in either schema',async()=>{
 const max=2147483647;
 reset();pair(0,100,20);pair(1,max,max);pair(7,max-1,1);
 for(const schema of [undefined,'2']){
  const res=await fetch(root+'/api/widget',{headers:schema?{...headers,'x-widget-schema':schema}:headers});assert.equal(res.status,200);const j=await res.json();
  assert.equal(j.history30.at(-2),null);assert.equal(j.history30.at(-8),max);
  assert.equal(j.fans.todayKnown,false);assert.equal(j.fans.today,0);assert.equal(j.fans.weekKnown,true);assert.equal(j.fans.week,120-max);
  assert.equal(j.platforms[0].todayKnown,true);assert.equal(j.platforms[0].today,100-max);
 }
});

test('HTTP Date is live even when the snapshot is stale',async()=>{
 reset();
 const collected=new Date(Date.now()-13*3600e3).toISOString();
 pair(0,123,0,collected);
 const start=Date.now();
 const response=await get();
 const displayedDate=response.headers.get('date');
 const serverTime=Date.parse(displayedDate);
 assert.equal(response.status,200);
 assert.ok(serverTime>=start-2000 && serverTime<=Date.now()+1000);
 assert.equal(new Date(serverTime).toUTCString(),displayedDate);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const snapshot=await response.json();
 assert.equal(snapshot.now,collected);
 assert.equal(snapshot.stale,true);
});

test('long history keeps the oldest chart point and ignores invalid comparison counts',async()=>{
 reset();
 for(let i=0;i<120;i++)pair(i,200-i,i===1?-1:0);
 const j=await(await get()).json();
 assert.equal(j.history30[0],171);
 assert.equal(j.history30.at(-2),null);
 assert.equal(j.platforms[1].todayKnown,false);
 assert.equal(j.fans.todayKnown,false);
 assert.equal(j.fans.week,7);
 assert.equal(j.fans.weekKnown,true);
});

test('a previous-day snapshot cannot report yesterday’s gain as today’s',async()=>{
 reset();pair(1,120,80);pair(2,100,70);
 const j=await(await get()).json();
 assert.equal(j.stale,true);
 assert.equal(j.history30.at(-1),null);
 assert.equal(j.platforms[0].todayKnown,false);
 assert.equal(j.platforms[1].todayKnown,false);
});

test('latest work never leaks a fallback id, future work or unknown interactions as zero',async t=>{
 reset();pair(0,120,80);
 db.exec('DELETE FROM account_videos');
 t.after(()=>db.exec('DELETE FROM account_videos'));
 const add=db.prepare(`INSERT INTO account_videos
 (platform,id,title,views,published_at,likes,comments,favorites,shares,collected_at)
 VALUES ('douyin',?,?,0,?,0,0,0,?,?)`);
 const at=hours=>new Date(Date.now()-hours*3600000).toISOString();
 const id='1234567890123456789';
 add.run(id,id,at(2),null,now);
 add.run('2','Future',at(-10),3,now);
 add.run('3','Invalid','invalid',0,now);
 const modern=async()=> (await (await fetch(root+'/api/widget',{headers:{...headers,'x-widget-schema':'2'}})).json()).latest;
 assert.equal(await modern(),null);
 db.exec("DELETE FROM account_videos WHERE id='2'");
 assert.equal((await(await get()).json()).latest,null);
 const first=await modern();
 assert.deepEqual(first,{title:'抖音 · 暂无标题',titleKnown:false,views:0,inter:null,hours:2});
 assert.equal(JSON.stringify(first).includes(id),false);
 add.run('4','  2026  ',at(1),0,now);
 assert.deepEqual((await(await get()).json()).latest,
   {title:'抖音 2026',titleKnown:true,views:0,inter:0,hours:1});
 add.run('5','长'.repeat(2000),at(0.5),2,now);
 const last=(await(await get()).json()).latest;
 assert.equal(last.title,'抖音 '+'长'.repeat(120));
 assert.equal(last.inter,2);
});
