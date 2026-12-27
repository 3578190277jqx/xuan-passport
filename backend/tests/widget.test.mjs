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

test('widget exposes only aggregate badge and timestamp, independently of followers',async()=>{
 reset();pair(0,123,0);messageBadges.set('douyin','99+');
 const j=await(await get()).json();assert.equal(j.messages.douyin.badge,'99+');assert.ok(j.messages.douyin.checkedAt);assert.equal(j.messages.xhs.badge,null);
 messageBadges.set('douyin',null);assert.equal((await(await get()).json()).messages.douyin.badge,null);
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
 (platform,id,title,views,published_at,likes,comments,favorites,shares)
 VALUES ('douyin',?,?,0,?,0,0,0,?)`);
 const at=hours=>new Date(Date.now()-hours*3600000).toISOString();
 const id='1234567890123456789';
 add.run(id,id,at(2),null);
 add.run('2','Future',at(-10),3);
 add.run('3','Invalid','invalid',0);
 const first=(await(await get()).json()).latest;
 assert.deepEqual(first,{title:'抖音 · 暂无标题',titleKnown:false,views:0,inter:null,hours:2});
 assert.equal(JSON.stringify(first).includes(id),false);
 add.run('4','  2026  ',at(1),0);
 assert.deepEqual((await(await get()).json()).latest,
   {title:'抖音 2026',titleKnown:true,views:0,inter:0,hours:1});
 add.run('5','长'.repeat(2000),at(0.5),2);
 const last=(await(await get()).json()).latest;
 assert.equal(last.title,'抖音 '+'长'.repeat(120));
 assert.equal(last.inter,2);
});
