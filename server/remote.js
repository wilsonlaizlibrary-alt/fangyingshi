// 网络片源的分块缓存：播放、听写、转码共用，同一段只下载一次，并提前多抓几块
import { UA } from './net.js';

const BLOCK = 1 << 20, AHEAD = 6, LIMIT = 256; // 每块 1 MB，最多留 256 MB
const files = new Map();
const lru = new Map();

class Remote {
  constructor(url) { this.url = url; this.at = url; this.blocks = new Map(); }

  async request(i) {
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(this.at, { headers: { 'user-agent': UA, range: `bytes=${i * BLOCK}-${(i + 1) * BLOCK - 1}` }, signal: AbortSignal.timeout(30000) });
        if (r.status === 206) {
          this.at = r.url || this.at; // 记住转址后的机房，下次直接去
          const total = +(r.headers.get('content-range') || '').split('/')[1];
          if (total) this.size = total;
          const type = r.headers.get('content-type') || '';
          if (/^(video|audio)\//.test(type)) this.type = type;
          return Buffer.from(await r.arrayBuffer());
        }
        await r.body?.cancel();
        if (r.ok) throw Object.assign(new Error('不支持分段'), { whole: true });
        throw Object.assign(new Error(`片源返回 ${r.status}`), { status: 502, gone: r.status < 500 && r.status !== 429 && this.at === this.url });
      } catch (e) {
        if (e.whole || e.gone || n >= 2) throw e.status || e.whole ? e : Object.assign(new Error('片源连接中断'), { status: 502 });
        this.at = this.url;
        await new Promise((f) => setTimeout(f, 400 * (n + 1)));
      }
    }
  }
  block(i) {
    const k = `${this.url}#${i}`;
    let p = this.blocks.get(i);
    if (!p) {
      p = this.request(i);
      this.blocks.set(i, p);
      p.catch(() => { this.blocks.delete(i); lru.delete(k); });
    }
    lru.delete(k); lru.set(k, [this, i]);
    while (lru.size > LIMIT) { const [old, [f, n]] = lru.entries().next().value; lru.delete(old); f.blocks.delete(n); }
    return p;
  }
  /** 读一段；gone() 为真时（对方已断开）立刻停手 */
  async *read(a, b, gone) {
    for (let i = Math.floor(a / BLOCK); i * BLOCK <= b; i++) {
      const p = this.block(i);
      if (i > Math.floor(a / BLOCK)) for (let k = 1; k <= AHEAD && (i + k) * BLOCK <= b; k++) this.block(i + k).catch(() => {});
      else if ((i + 1) * BLOCK <= b) this.block(i + 1).catch(() => {});
      const d = await p;
      if (gone()) return;
      const s = Math.max(0, a - i * BLOCK), e = Math.min(d.length, b - i * BLOCK + 1);
      if (e > s) yield d.subarray(s, e);
      if (d.length < BLOCK) return;
    }
  }
}

/** 支持分段的片源返回缓存对象；直播流或不支持的返回 null，走原来的路 */
export async function remote(url) {
  if (/\.(m3u8|mpd)(\?|$)/i.test(url)) return null;
  if (!files.has(url)) {
    if (files.size > 60) files.delete(files.keys().next().value);
    const f = new Remote(url);
    const p = f.block(0).then(() => (f.size ? f : null), (e) => { if (e.whole) return null; files.delete(url); throw e; });
    files.set(url, p);
  }
  return files.get(url);
}
