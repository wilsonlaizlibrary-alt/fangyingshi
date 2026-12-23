import crypto from 'node:crypto';
import path from 'node:path';
import { DATA, readJSON, writeJSON } from './config.js';

export const UA = 'ScreeningRoom/1.0 (personal media player)';
const mem = new Map();
const inflight = new Map();

// 維基百科系的介面要求不要同時猛發請求：同一網站排隊，一次一個
const lanes = new Map();
const wiki = /(^|\.)(wikidata|wikipedia|wikimedia)\.org$/;
function lane(host, job) {
  if (!wiki.test(host)) return job();
  const p = (lanes.get(host) || Promise.resolve()).catch(() => {}).then(job);
  lanes.set(host, p);
  return p;
}
/** 被限流時照對方說的時間等一下再試 */
async function polite(url, headers, timeout) {
  for (let n = 0; ; n++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
    if ((r.status !== 429 && r.status !== 503) || n >= 2) return r;
    await r.body?.cancel();
    await new Promise((f) => setTimeout(f, Math.min(8, (+r.headers.get('retry-after') || 1) + n) * 1000 + Math.random() * 400));
  }
}

/** 帶超時和磁碟快取的 JSON 請求；網路失敗時退回舊快取 */
export async function getJSON(url, { ttl = 6 * 3600e3, headers = {}, timeout = 12000 } = {}) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(DATA, 'cache', `${key}.json`);
  const hit = mem.get(key) || readJSON(file, null);
  if (hit && Date.now() - hit.at < ttl) { mem.set(key, hit); return hit.v; }
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const r = await lane(new URL(url).hostname, () => polite(url, { 'user-agent': UA, accept: 'application/json', ...headers }, timeout));
      if (!r.ok) throw Object.assign(new Error(r.status === 429 ? `${new URL(url).hostname} 暫時太忙` : `${new URL(url).hostname} 返回 ${r.status}`), { status: 502, upstream: r.status });
      const v = await r.json();
      // 維基會用 200 回應包著錯誤（例如限流），絕不能當成「沒有結果」存起來
      if (v?.error && wiki.test(new URL(url).hostname)) throw Object.assign(new Error(`${new URL(url).hostname} 暫時太忙`), { status: 502, upstream: 429 });
      const rec = { at: Date.now(), v };
      if (mem.size > 500) mem.clear();
      mem.set(key, rec);
      writeJSON(file, rec);
      return v;
    } catch (e) {
      if (hit) return hit.v;
      if (e.upstream) throw e;
      throw Object.assign(new Error(`連不上 ${new URL(url).hostname}`), { status: 502 });
    }
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

export const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
