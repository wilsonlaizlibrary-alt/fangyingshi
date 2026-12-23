// 和電腦版同名的介面，但全部在手機裡完成
import * as src from '../server/sources.js';
import { dec, enc } from '../server/names.js';
import { parseSubs, decode, guessLang, isTraditional, lang2 } from '../server/subs.js';
import { liveJob } from '../server/live.js';
import { settings, updateSettings, publicSettings } from './shim/config.js';
import { translate } from './shim/ai.js';
import { probe } from './shim/media.js';
import { kv, films } from './store.js';

const LANGNAME = { zh: '中文', en: '英語', ja: '日語', ko: '韓語', fr: '法語', de: '德語', es: '西班牙語', it: '義大利語', ru: '俄語', pt: '葡萄牙語' };
const canPlay = (() => { const v = document.createElement('video'); return (t) => v.canPlayType(t) !== ''; })();
/** 檔案館專門開給網頁用的通道 */
export const corsURL = (u) => u.replace('https://archive.org/download/', 'https://archive.org/cors/');
const urls = new Map();
async function media(mid) {
  const k = dec(mid), m = await src.resolve(mid);
  if (k.k === 'lib') {
    const f = films.get(k.i), file = await films.file(k.i);
    if (!urls.has(k.i)) urls.set(k.i, [URL.createObjectURL(file), file]);
    const [url, blob] = urls.get(k.i);
    const info = await probe(blob).catch(() => ({ duration: f.dur || 0, video: null, audio: [{ codec: 'aac', channels: 2, lang: '' }], subs: [] }));
    return { ...m, title: f.title, input: blob, url, info: { ...info, cors: true, listen: true }, subs: f.subs || [], lang: f.lang };
  }
  const audio = [{ codec: 'aac', channels: 2, lang: '' }];
  if (k.k === 'wc') return { ...m, url: m.input, subs: [], info: { duration: k.d || 0, video: null, audio, subs: [], cors: true, listen: true } };
  if (k.k === 'ia') return { ...m, url: m.input, subs: m.subs.map((s) => ({ ...s, url: corsURL(s.url) })), info: { duration: 0, video: null, audio, subs: [], cors: false, listen: false } };
  const open = await fetch(m.input, { headers: { range: 'bytes=0-99' }, signal: AbortSignal.timeout(8000) }).then((r) => { r.body?.cancel(); return r.status === 206; }, () => false);
  return { ...m, url: m.input, subs: [], info: { duration: 0, video: null, audio, subs: [], cors: open, listen: open } };
}
const opened = new Map();
const open = (mid) => { if (!opened.has(mid)) { if (opened.size > 4) opened.clear(); const p = media(mid); opened.set(mid, p); p.catch(() => opened.delete(mid)); } return opened.get(mid); };
const ups = (m) => kv.get(`up:${m.key}`) || [];
const tracks = (m) => [
  ...ups(m).map((u, i) => ({ id: `up${i}`, label: u.name, from: '你新增的' })),
  ...m.subs.map((s, i) => { const l = lang2(s.name.replace(/\.\w+$/, '').split(/[._-]/).pop()); return { id: `ext${i}`, label: LANGNAME[l] || (/\.asr\./.test(s.name) ? '自動聽寫稿' : '字幕'), lang: l, from: '片源附帶' }; }),
];
const texts = new Map();
async function cuesOf(m, id) {
  const n = +id.replace(/\D/g, '');
  if (id.startsWith('up')) return ups(m)[n]?.cues || [];
  const s = m.subs[n]; if (!s) return [];
  if (s.text) return parseSubs(s.text);
  if (!texts.has(s.url)) { const p = fetch(s.url, { signal: AbortSignal.timeout(20000) }).then(async (r) => { if (!r.ok) throw new Error('字幕下載失敗'); return parseSubs(decode(new Uint8Array(await r.arrayBuffer()))); }); texts.set(s.url, p); p.catch(() => texts.delete(s.url)); }
  return texts.get(s.url);
}
/** 手機放得動、瀏覽器認得的版本才留下；4K 排到後面，免得一點就耗光流量 */
function phoneFriendly(d) {
  const webm = canPlay('video/webm; codecs="vp9"');
  for (const s of d.sources || []) for (const p of s.parts) if (!s.mine) {
    p.versions = p.versions.filter((v) => { const k = dec(v.mid), n = (k.f || k.u || '').toLowerCase().split('?')[0]; return /\.(mp4|m4v)$/.test(n) || (webm && n.endsWith('.webm')); });
    p.versions.sort((a, b) => ((a.h || 0) > 1080) - ((b.h || 0) > 1080));
  }
  if (d.sources) { for (const s of d.sources) s.parts = s.parts.filter((p) => p.versions.length); d.sources = d.sources.filter((s) => s.parts.length); }
  return d;
}
const progress = () => kv.get('progress') || {};
const api = {
  settings: (_, b) => { if (b) updateSettings(b); return publicSettings(); },
  home: async () => ({ rows: await src.homeRows() }),
  search: ({ q }) => src.search(q),
  title: async ({ id }) => phoneFriendly(await src.detail(id)),
  library: () => ({ items: films.all().filter((f) => f.done).map(src.libCard), dirs: 1 }),
  progress: () => ({ items: Object.values(progress()).filter((p) => p.t > 30 && p.t < p.d * 0.95).sort((a, b) => b.at - a.at).slice(0, 20) }),
  position: ({ mid } = {}, b) => {
    if (!b) return progress()[mid] || {};
    if (!(b.d > 0)) return {};
    const all = { ...progress(), [b.mid]: { ...b, at: Date.now() } }, ks = Object.keys(all);
    if (ks.length > 300) for (const k of ks.sort((x, y) => all[x].at - all[y].at).slice(0, 50)) delete all[k];
    kv.set('progress', all); return {};
  },
  play: async ({ mid }) => { const m = await open(mid); return { title: m.title, ...m.info, mode: 'direct', url: m.url, subs: tracks(m), lang: lang2(m.lang) }; },
  cues: async ({ mid, track }) => { const m = await open(mid), cues = await cuesOf(m, track), l = guessLang(cues, tracks(m).find((t) => t.id === track)?.lang); return { cues, lang: l === 'zh' ? (isTraditional(cues.slice(0, 300).map((c) => c.t).join('')) ? 'zh-Hant' : 'zh-Hans') : l }; },
  live: async ({ mid, track, to, t, audio, src: s }) => {
    const m = await open(mid); let cues, srcLang = lang2(s); const forced = !!srcLang;
    if (track !== 'ai') { cues = await cuesOf(m, track); srcLang = guessLang(cues); } else if (!m.info.listen) throw new Error('這部要先下載到手機，才能即時聽寫');
    const j = liveJob({ mediaKey: `${m.key}|${settings.engine}`, track, audio: +audio || 0, srcLang, forced, to, cues, input: m.input, info: m.info, title: m.title });
    j.poke(+t || 0); return j.state(+t || 0);
  },
  open: async (_, b) => { const u = String(b.url || '').trim(); if (!/^https:\/\/\S+$/i.test(u)) throw new Error('請貼上 https 開頭的影片連結'); return { mid: enc({ k: 'url', u }) }; },
  upload: async ({ mid, name }, b) => { const m = await open(mid), cues = parseSubs(decode(new Uint8Array(await b.arrayBuffer()))); if (!cues.length) throw new Error('讀不出字幕內容，支援 SRT、VTT、ASS'); const l = [...ups(m), { name: String(name).slice(0, 80), cues }]; await kv.set(`up:${m.key}`, l); return { id: `up${l.length - 1}` }; },
  testai: async () => ({ out: await translate(['The show is about to begin.'], { from: 'en', to: settings.lang }) }),
};
export default (name, params, body) => { if (!Object.hasOwn(api, name)) return Promise.resolve({}); return Promise.resolve().then(() => api[name](params || {}, body)); };
