import crypto from 'node:crypto';
import path from 'node:path';
import { DATA, readJSON, writeJSON } from './config.js';

export const UA = 'ScreeningRoom/1.0 (personal media player)';
const mem = new Map();
const inflight = new Map();

// 维基百科系的接口要求不要同时猛发请求：同一网站排队，一次一个
const lanes = new Map();
const wiki = /(^|\.)(wikidata|wikipedia|wikimedia)\.org$/;
function lane(host, job) {
  if (!wiki.test(host)) return job();
  const p = (lanes.get(host) || Promise.resolve()).catch(() => {}).then(job);
  lanes.set(host, p);
  return p;
}
/** 被限流时照对方说的时间等一下再试 */
async function polite(url, headers, timeout) {
  for (let n = 0; ; n++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
    if ((r.status !== 429 && r.status !== 503) || n >= 2) return r;
    await r.body?.cancel();
    await new Promise((f) => setTimeout(f, Math.min(8, (+r.headers.get('retry-after') || 1) + n) * 1000 + Math.random() * 400));
  }
}

/** 带超时和磁盘缓存的 JSON 请求；网络失败时退回旧缓存 */
export async function getJSON(url, { ttl = 6 * 3600e3, headers = {}, timeout = 12000 } = {}) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(DATA, 'cache', `${key}.json`);
  const hit = mem.get(key) || readJSON(file, null);
  if (hit && Date.now() - hit.at < ttl) { mem.set(key, hit); return hit.v; }
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const r = await lane(new URL(url).hostname, () => polite(url, { 'user-agent': UA, accept: 'application/json', ...headers }, timeout));
      if (!r.ok) throw Object.assign(new Error(r.status === 429 ? `${new URL(url).hostname} 暂时太忙` : `${new URL(url).hostname} 返回 ${r.status}`), { status: 502, upstream: r.status });
      const v = await r.json();
      // 维基会用 200 回应包着错误（例如限流），绝不能当成「没有结果」存起来
      if (v?.error && wiki.test(new URL(url).hostname)) throw Object.assign(new Error(`${new URL(url).hostname} 暂时太忙`), { status: 502, upstream: 429 });
      const rec = { at: Date.now(), v };
      if (mem.size > 500) mem.clear();
      mem.set(key, rec);
      writeJSON(file, rec);
      return v;
    } catch (e) {
      if (hit) return hit.v;
      if (e.upstream) throw e;
      throw Object.assign(new Error(`连不上 ${new URL(url).hostname}`), { status: 502 });
    }
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

export const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
