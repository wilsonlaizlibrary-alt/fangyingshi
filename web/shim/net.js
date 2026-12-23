import { kv } from '../store.js';
export const UA = '';
const wiki = /(^|\.)(wikidata|wikipedia|wikimedia)\.org$/;
const lanes = new Map(), inflight = new Map();
const lane = (host, job) => { if (!wiki.test(host)) return job(); const p = (lanes.get(host) || Promise.resolve()).catch(() => {}).then(job); lanes.set(host, p); return p; };
export const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
export async function getJSON(url, { ttl = 6 * 3600e3, headers = {}, timeout = 15000 } = {}) {
  const host = new URL(url).hostname, key = `net:${url}`, hit = kv.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  if (inflight.has(key)) return inflight.get(key);
  const real = wiki.test(host) ? `${url}&origin=*` : url; // 維基要求網頁帶這個參數
  const p = lane(host, async () => {
    try {
      for (let n = 0; ; n++) {
        const r = await fetch(real, { headers, signal: AbortSignal.timeout(timeout) });
        if ((r.status === 429 || r.status === 503) && n < 2) { await new Promise((f) => setTimeout(f, Math.min(8, (+r.headers.get('retry-after') || 1) + n) * 1000)); continue; }
        if (!r.ok) throw new Error(r.status === 429 ? `${host} 暫時太忙` : `${host} 返回 ${r.status}`);
        const v = await r.json();
        if (v?.error && wiki.test(host)) throw new Error(`${host} 暫時太忙`);
        kv.set(key, { at: Date.now(), v });
        return v;
      }
    } catch (e) { if (hit) return hit.v; throw /返回|太忙/.test(e.message) ? e : new Error(navigator.onLine ? `連不上 ${host}` : '現在沒有網路'); }
  });
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}
