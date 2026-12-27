// Derived from MIT mdldm-maitian; only two configured platforms.
import { evaluate, withTab, sleep } from './readonly-driver.mjs';
import {db} from './db.mjs';
db.exec("CREATE TABLE IF NOT EXISTS followers (day TEXT, platform TEXT, total INTEGER, gain INTEGER, loss INTEGER, source TEXT, collected_at TEXT, PRIMARY KEY (day, platform));");
db.exec('CREATE INDEX IF NOT EXISTS followers_by_platform_day ON followers(platform, day DESC) WHERE total IS NOT NULL');
const dayOf=d=>new Date(+new Date(d)+8*3600e3).toISOString().slice(0,10);
export const today=()=>dayOf(Date.now());
const get=u=>`fetch(${JSON.stringify(u)},{credentials:'include'}).then(r=>r.json())`;
export const followerCollectors={
  async douyin() {
    const n = await withTab('https://creator.douyin.com/creator-micro/home', async (t) => { await sleep(3000); return evaluate(t, `${get('/web/api/media/user/info/')}.then(x=>x.user&&x.user.follower_count)`); });
    return n != null && { total: n, history: [] };
  },
  async xhs() {
    const r = await withTab('https://creator.xiaohongshu.com/statistics/fans-data', async (t) => { await sleep(3000); return evaluate(t, `${get('/api/galaxy/creator/data/fans/overall_new')}.then(x=>{const d=x.data.thirty,m=(a)=>Object.fromEntries((a||[]).map(i=>[i.date,i.count]));const g=m(d.rise_fans_list),l=m(d.leave_fans_list);return {total:d.fans_count,list:(d.fans_list||[]).map(i=>({date:i.date,total:i.count,gain:g[i.date],loss:l[i.date]}))}})`); });
    return r && r.total != null && { total: r.total, history: r.list.map(x => ({ day: dayOf(x.date), total: x.total, gain: x.gain ?? null, loss: x.loss ?? null })) };
  },
};
const up = db.prepare(`INSERT INTO followers (day, platform, total, gain, loss, source, collected_at) VALUES (?,?,?,?,?,?,?)
  ON CONFLICT(day, platform) DO UPDATE SET total=excluded.total, gain=COALESCE(excluded.gain, gain), loss=COALESCE(excluded.loss, loss), source=excluded.source, collected_at=excluded.collected_at`);
const has = db.prepare(`SELECT source FROM followers WHERE day=? AND platform=?`);

// 存今天的实测值；历史只补还没有实测值的日子
export function saveFollowers(platform, r) {
  const now = new Date().toISOString(), t = today();
  up.run(t, platform, r.total, null, null, 'live', now);
  let hist = (r.history || []).filter(h => h.day < t).sort((a, b) => a.day < b.day ? 1 : -1), n = 0;
  if (hist.length && hist[0].total == null) {   // 只有每日净增：从今天的总数往回推每天结束时的总数（今天的净增取平台给的当日数，没有就按 0 算）
    let run = r.total - (r.todayNet || 0); for (const h of hist) { h.total = run; run -= h.net || 0; }
  }
  for (const h of hist) { if (h.total == null || (has.get(h.day, platform) || {}).source === 'live') continue; up.run(h.day, platform, h.total, h.gain ?? (h.net > 0 ? h.net : null), h.loss ?? null, 'backfill', now); n++; }
  return n;
}
export async function collectFollowers(only=['douyin','xhs']){
 const out={};
 for(const [p,fn] of Object.entries(followerCollectors)){
  if(!only.includes(p))continue;
  try{const r=await fn();if(!r||!Number.isSafeInteger(r.total)||r.total<0){out[p]='unavailable';continue;}const n=saveFollowers(p,r);out[p]={total:r.total,backfilled:n};}
  catch{out[p]='unavailable';}
 }
 return out;
}
