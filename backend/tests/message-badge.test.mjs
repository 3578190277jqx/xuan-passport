import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
process.env.MAITIAN_CONFIG=fileURLToPath(new URL('./fixture-config.json',import.meta.url));
const {parseBadge,parseXhsBadge,createBadgeStore}=await import('../src/message-badge.mjs');
test('only explicit visible badge accepted, no invented zero',()=>{
 assert.equal(parseBadge(['消息\n99+','消息\n99+']),'99+');
 assert.equal(parseBadge(['消息 0']),'0');
 assert.equal(parseBadge(['消息 7']),'7');
 for(const value of [['消息'],['登录'],['消息 9','消息 2'],['消息 123456'],['消息 1e2'],['消息 9!']])assert.equal(parseBadge(value),null);
});
test('fresh, missing and expired are distinguished',()=>{
 const s=createBadgeStore(); const now=1700000000000;
 assert.deepEqual(s.read('douyin',now),{badge:null,checkedAt:null});
 s.set('douyin','99+',now);
 assert.deepEqual(s.read('douyin',now+1),{badge:'99+',checkedAt:new Date(now).toISOString()});
 assert.equal(s.read('douyin',now+31*60000).badge,null);
 assert.equal(s.read('douyin',now-1).badge,null);
 s.set('douyin',null,now+2);
 assert.equal(s.read('douyin',now+2).badge,null);
 assert.equal(s.read('xhs',now+2).badge,null);
});

test('XHS explicit message badge is distinct from notifications',()=>{
 assert.equal(parseXhsBadge(['99+\n消息']),'99+');
 assert.equal(parseXhsBadge(['9\n消息']),'9');
 assert.equal(parseXhsBadge(['消息','99+\n通知']),null);
 assert.equal(parseXhsBadge(['99+\n消息','1\n消息']),null);
});

test('expired badge can never reappear after wall clock rollback; only new observation restores it',()=>{
 let mono=100;const s=createBadgeStore(()=>mono),start=1700000000000;
 s.set('douyin','99+',start);mono+=31*60000;
 assert.equal(s.read('douyin',start+31*60000).badge,null);
 assert.equal(s.read('douyin',start+1000).badge,null);
 s.set('douyin','0',start+1000);
 assert.equal(s.read('douyin',start+1001).badge,'0');
});
test('monotonic elapsed time caps badge validity even if wall clock stops or is corrected',()=>{
 let mono=10;const s=createBadgeStore(()=>mono),start=1700000000000;
 s.set('xhs','8',start);
 mono+=29*60000;assert.equal(s.read('xhs',start).badge,'8');
 mono+=60000;assert.equal(s.read('xhs',start).badge,null);
 s.set('xhs','9',NaN);assert.deepEqual(s.read('xhs',start),{badge:null,checkedAt:null});
});

test('badge has one full second left at the boundary and stays expired after a time correction',()=>{
 const s=createBadgeStore(()=>0),now=1700000000000,expires=now+30*60000;
 s.set('douyin','99+',now);
 assert.equal(s.inspect('douyin',expires-1000).validForSeconds,1);
 assert.equal(s.read('douyin',expires-1000).badge,'99+');
 assert.equal(s.inspect('douyin',expires-1).state,'expired');
 assert.equal(s.read('douyin',expires).badge,null);
 assert.equal(s.read('douyin',now).badge,null);
});
