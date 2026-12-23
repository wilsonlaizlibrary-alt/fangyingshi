import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import QRCode from 'qrcode';
import { ROOT, DATA, settings, markPaired, updateSettings, publicSettings, readJSON, writeJSON } from './config.js';
import { UA } from './net.js';
import { remote } from './remote.js';
import * as src from './sources.js';
import * as lib from './library.js';
import * as media from './media.js';
import { parseSubs, decode, guessLang, isTraditional, lang2 } from './subs.js';
import { liveJob } from './live.js';
import { stopAI, translate } from './ai.js';

const PORT = +process.env.PORT || 8686;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment' };
const err = (status, m) => Object.assign(new Error(m), { status });
const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
async function body(req, max = 5 << 20) { const b = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw err(413, '檔案太大'); b.push(c); } return Buffer.concat(b); }

// ---------- 誰可以用：電腦本機直接用；其他裝置要掃過 QR 碼 ----------
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const cookie = (req) => (req.headers.cookie || '').match(/(?:^|;\s*)sr=([\w-]+)/)?.[1] || '';
const isLocal = (req) => /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '') && !req.headers['x-forwarded-for'];

function lanIPs() {
  const bad = /^(docker|br-|veth|vmnet|vEthernet|utun|VirtualBox|zt)/i;
  const all = Object.entries(os.networkInterfaces()).flatMap(([n, a]) => a.filter((x) => x.family === 'IPv4' && !x.internal).map((x) => ({ n, ip: x.address })));
  const score = (x) => (bad.test(x.n) ? 10 : 0) + (/^192\.168\./.test(x.ip) ? 0 : /^10\./.test(x.ip) ? 1 : /^172\./.test(x.ip) ? 2 : 3);
  return all.sort((a, b) => score(a) - score(b)).map((x) => x.ip);
}

function sendFile(req, res, file, { cache = 'no-cache', type } = {}) {
  let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: '找不到' }); }
  if (!st.isFile()) return send(res, 404, { error: '找不到' });
  const h = { 'content-type': type || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': cache, 'last-modified': st.mtime.toUTCString() };
  if (cache === 'no-cache' && req.headers['if-modified-since'] === h['last-modified'] && !req.headers.range) { res.writeHead(304, h); return res.end(); }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let a = 0, b = st.size - 1, code = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(+m[2], b); } else a = Math.max(0, st.size - +m[2]);
    if (a > b) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    code = 206; h['content-range'] = `bytes ${a}-${b}/${st.size}`;
  }
  h['content-length'] = Math.max(0, b - a + 1);
  res.writeHead(code, h);
  if (req.method === 'HEAD' || st.size === 0) return res.end();
  pipeline(fs.createReadStream(file, { start: a, end: b }), res).catch(() => {});
}

/** 網路片源經電腦轉送：手機不必直連，也不受跨網域限制 */
async function proxy(req, res, url, type) {
  const f = await remote(url);
  if (f) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), end = f.size - 1;
    const a = m?.[1] ? +m[1] : m?.[2] ? Math.max(0, f.size - +m[2]) : 0, b = m?.[1] && m[2] ? Math.min(+m[2], end) : end;
    if (a > end) { res.writeHead(416, { 'content-range': `bytes */${f.size}` }); return res.end(); }
    res.writeHead(m ? 206 : 200, { 'content-type': type || f.type || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${f.size}` } : {}) });
    if (req.method === 'HEAD') return res.end();
    return pipeline(Readable.from(f.read(a, b, () => res.destroyed), { objectMode: false, highWaterMark: 1 << 18 }), res).catch(() => {});
  }
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const r = await fetch(url, { headers: { 'user-agent': UA, ...(req.headers.range ? { range: req.headers.range } : {}) }, signal: ac.signal });
  if (!r.ok && r.status !== 416) throw err(502, `片源返回 ${r.status}`);
  const h = { 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'content-type': type || (/^(video|audio)\//.test(r.headers.get('content-type') || '') ? r.headers.get('content-type') : 'application/octet-stream') };
  for (const k of ['content-length', 'content-range']) if (r.headers.get(k) && !r.headers.get('content-encoding')) h[k] = r.headers.get(k);
  res.writeHead(r.status, h);
  if (!r.body || req.method === 'HEAD') return res.end();
  await pipeline(Readable.fromWeb(r.body), res).catch(() => {});
}

const IMG_HOSTS = /^([\w-]+\.wikimedia\.org|image\.tmdb\.org|archive\.org|[\w-]+\.us\.archive\.org)$/;
async function image(res, url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !IMG_HOSTS.test(u.hostname)) throw err(400, '不允許的圖片來源');
  const file = path.join(DATA, 'thumbs', crypto.createHash('sha1').update(url).digest('hex'));
  if (!fs.existsSync(file)) {
    const r = await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(jpeg|png|webp|gif|avif)/.test(type)) throw err(404, '沒有圖片');
    const b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(`${file}.t`, type); fs.writeFileSync(file, b);
  }
  send(res, 200, fs.readFileSync(file), fs.readFileSync(`${file}.t`, 'utf8'), { 'cache-control': 'private, max-age=604800', 'content-security-policy': "default-src 'none'" });
}

// ---------- 字幕 ----------
const uploads = (key) => path.join(DATA, 'subs', `up-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 20)}.json`);
const LANGNAME = { zh: '中文', en: '英語', ja: '日語', ko: '韓語', fr: '法語', de: '德語', es: '西班牙語', it: '義大利語', ru: '俄語', pt: '葡萄牙語', th: '泰語', vi: '越南語' };
function trackList(m, info) {
  const L = [];
  readJSON(uploads(m.key), []).forEach((u, i) => L.push({ id: `up${i}`, label: u.name, from: '你新增的' }));
  if (m.local) lib.sidecars(m.local.path).forEach((s, i) => L.push({ id: `side${i}`, label: LANGNAME[lang2(s.tag)] || s.tag || '字幕', lang: lang2(s.tag), from: '外掛' }));
  (m.subs || []).forEach((s, i) => { const l = lang2(s.name.replace(/\.\w+$/, '').split(/[._-]/).pop()); L.push({ id: `ext${i}`, label: LANGNAME[l] || (/\.asr\./.test(s.name) ? '自動聽寫稿' : '字幕'), lang: l, from: '片源附帶' }); });
  info.subs.forEach((s) => L.push({ id: `emb${s.index}`, label: s.title || LANGNAME[lang2(s.lang)] || s.lang || '字幕', lang: lang2(s.lang), from: '內嵌', disabled: !s.text, note: s.text ? '' : '圖片字幕，無法顯示' }));
  return L;
}
const cueCache = new Map();
async function loadCues(m, id) {
  // 外掛字幕可能被換掉，用修改時間區分新舊
  const side = id.startsWith('side') ? lib.sidecars(m.local?.path || '')[+id.slice(4)] : null;
  const k = `${m.key}|${id}|${side ? fs.statSync(side.path).mtimeMs : ''}`;
  if (!cueCache.has(k)) {
    const p = (async () => {
      let text; const n = +id.replace(/\D/g, '');
      if (id.startsWith('up')) return readJSON(uploads(m.key), [])[n]?.cues || [];
      if (id.startsWith('side')) text = decode(fs.readFileSync(lib.sidecars(m.local.path)[n].path));
      else if (id.startsWith('ext')) { const r = await fetch(m.subs[n].url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw err(502, '字幕下載失敗'); text = decode(Buffer.from(await r.arrayBuffer())); }
      else {
        const r = await media.run(['-v', 'error', ...media.inputArgs(m.input), '-map', `0:${n}`, '-f', 'srt', '-'], { timeout: 600_000 });
        text = r.out.toString('utf8');
      }
      return parseSubs(text);
    })();
    cueCache.set(k, p);
    p.catch(() => cueCache.delete(k));
    if (cueCache.size > 60) cueCache.delete(cueCache.keys().next().value);
  }
  return cueCache.get(k);
}

// ---------- 介面 ----------
const PROGRESS = path.join(DATA, 'progress.json');
const progress = readJSON(PROGRESS, {});
let progressTimer;
const saveProgress = () => { clearTimeout(progressTimer); progressTimer = setTimeout(() => writeJSON(PROGRESS, progress), 1000); };
const open = async (mid) => {
  const m = await src.resolve(mid);
  // ffmpeg 也從本機快取讀，不各自去連片源
  if (!m.local && await remote(m.input)) m.input = `http://127.0.0.1:${PORT}/k/${settings.token}/media/${mid}`;
  return { m, info: await media.probe(m.input) };
};
const capsOf = (q) => (q.get('caps') || '').split(',').slice(0, 30);
const LANGS = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'];

// 正在播放時別讓 Mac 睡著（手機在看、電腦沒人碰的時候）；停播兩分鐘後恢復正常
let awakeAt = 0;
function stayAwake() {
  if (process.platform !== 'darwin' || Date.now() - awakeAt < 90_000) return;
  awakeAt = Date.now();
  spawn('/usr/bin/caffeinate', ['-i', '-t', '120'], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const GET = {
  'settings': (q, req) => publicSettings(isLocal(req)),
  'home': async () => ({ rows: await src.homeRows() }),
  'library': () => ({ items: lib.scan(true).sort((a, b) => b.mtime - a.mtime).map(src.libCard), dirs: settings.libraryDirs.length }),
  'search': (q) => src.search(q.get('q') || ''),
  'title': (q) => src.detail(q.get('id') || ''),
  'progress': () => ({ items: Object.values(progress).filter((p) => p.t > 30 && p.t < p.d * 0.95).sort((a, b) => b.at - a.at).slice(0, 20) }),
  'position': (q) => progress[q.get('mid')] || {},
  'connect': async () => {
    const urls = lanIPs().slice(0, 3).map((ip) => `http://${ip}:${PORT}/?k=${settings.token}`);
    return { urls, qr: urls[0] ? await QRCode.toString(urls[0], { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : '' };
  },
  'play': async (q) => {
    const mid = q.get('mid'), caps = capsOf(q);
    const { m, info } = await open(mid);
    const p = media.plan(info, caps, 0);
    return { title: m.title, duration: info.duration, video: info.video, audio: info.audio, mode: p.mode, base: `/k/${settings.token}`, url: `/k/${settings.token}/media/${mid}`, subs: trackList(m, info), lang: lang2(m.lang) || lang2(info.audio[0]?.lang) };
  },
  'cues': async (q) => {
    const { m, info } = await open(q.get('mid')); const cues = await loadCues(m, q.get('track') || '');
    const l = guessLang(cues, trackList(m, info).find((t) => t.id === q.get('track'))?.lang);
    return { cues, lang: l === 'zh' ? (isTraditional(cues.slice(0, 300).map((c) => c.t).join('')) ? 'zh-Hant' : 'zh-Hans') : l };
  },
  'live': async (q) => {
    const { m, info } = await open(q.get('mid'));
    const track = q.get('track') || 'ai', to = LANGS.includes(q.get('to')) ? q.get('to') : settings.lang, t = Math.max(0, +q.get('t') || 0), audio = +q.get('audio') || 0;
    let cues, srcLang = lang2(q.get('src'));
    const forced = !!srcLang;
    if (track !== 'ai') { cues = await loadCues(m, track); srcLang = guessLang(cues); }
    const j = liveJob({ mediaKey: m.key, track, audio, srcLang, forced, to, cues, input: m.input, info, title: m.title });
    j.poke(t);
    return j.state(t);
  },
};
const POST = {
  'settings': (b, req) => { updateSettings(b, isLocal(req)); if (b.libraryDirs) lib.scan(true); return publicSettings(isLocal(req)); },
  'hls': async (b) => {
    const { m, info } = await open(b.mid);
    const r = await media.startHLS(m.input, info, { audio: Math.max(0, Math.min(+b.audio || 0, Math.max(0, info.audio.length - 1))), start: Math.max(0, +b.start || 0), caps: Array.isArray(b.caps) ? b.caps : [], speed: Math.min(2, +b.speed || 1), client: String(b.client || '').slice(0, 40) });
    return { ...r, url: `/k/${settings.token}/hls/${r.sid}/index.m3u8` };
  },
  'ping': (b) => media.pingHLS(String(b.sid), +b.t || 0),
  'stop': (b) => { media.stopHLS(String(b.sid)); return {}; },
  'position': (b) => {
    if (typeof b.mid !== 'string' || b.mid.length > 2000 || !(b.d > 0)) return {};
    progress[b.mid] = { mid: b.mid, t: +b.t, d: +b.d, title: String(b.title || '').slice(0, 200), poster: String(b.poster || '').slice(0, 600), id: String(b.id || '').slice(0, 300), at: Date.now() };
    const ks = Object.keys(progress); if (ks.length > 500) for (const k of ks.sort((x, y) => progress[x].at - progress[y].at).slice(0, 100)) delete progress[k];
    saveProgress(); stayAwake(); return {};
  },
  'open': async (b) => {
    const u = String(b.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(u)) throw err(400, '請貼上 http 或 https 開頭的影片連結');
    const mid = Buffer.from(JSON.stringify({ k: 'url', u })).toString('base64url');
    await open(mid); return { mid };
  },
  'testai': async () => ({ out: await translate(['The show is about to begin.'], { from: 'en', to: settings.lang }) }),
};

const VENDOR = { '/vendor/hls.mjs': 'hls.js/dist/hls.min.mjs', '/vendor/hls.worker.js': 'hls.js/dist/hls.worker.js', '/vendor/font.css': '@fontsource/noto-serif-tc/700.css' };
const PUBLIC = path.join(ROOT, 'public');

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  let ok = isLocal(req) || same(cookie(req), settings.token);
  // 投放裝置（AirPlay）不帶 cookie，所以影片地址自帶鑰匙
  const k = p.match(/^\/k\/([\w-]+)(\/(?:media|hls)\/.*)$/);
  if (k) { ok ||= same(k[1], settings.token); p = k[2]; }
  if (url.searchParams.has('k') && p === '/') {
    if (!same(url.searchParams.get('k'), settings.token)) return send(res, 403, LOCKED, MIME['.html']);
    if (!isLocal(req) && !settings.paired) markPaired();
    res.writeHead(302, { location: '/', 'set-cookie': `sr=${settings.token}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`, 'cache-control': 'no-store' });
    return res.end();
  }
  // iPhone 主畫面上的圖示不共用 Safari 的登入狀態，所以把鑰匙放進它的起始網址
  if (p === '/manifest.webmanifest' && ok) return send(res, 200, { ...readJSON(path.join(PUBLIC, p), {}), start_url: `/?k=${settings.token}`, id: '/' }, MIME['.webmanifest']);
  if (p === '/manifest.webmanifest' || p === '/icon.png' || p === '/icon.svg') return sendFile(req, res, path.join(PUBLIC, p));
  if (!ok) return p.startsWith('/api/') ? send(res, 401, { error: '請用手機重新掃描電腦上的 QR 碼' }) : send(res, 403, LOCKED, MIME['.html']);

  let m;
  if ((m = p.match(/^\/api\/(\w+)$/))) {
    if (req.method === 'GET' && Object.hasOwn(GET, m[1])) return send(res, 200, await GET[m[1]](url.searchParams, req));
    if (req.method === 'POST') {
      if (req.headers['x-sr'] !== '1') throw err(403, '拒絕跨站請求');
      if (m[1] === 'upload') {
        const { m: md } = await open(url.searchParams.get('mid'));
        const cues = parseSubs(decode(await body(req)));
        if (!cues.length) throw err(400, '讀不出字幕內容，支援 SRT、VTT、ASS');
        const f = uploads(md.key), l = readJSON(f, []);
        l.push({ name: (url.searchParams.get('name') || '字幕').slice(0, 80), cues }); writeJSON(f, l);
        return send(res, 200, { id: `up${l.length - 1}` });
      }
      if (Object.hasOwn(POST, m[1])) { let b; try { b = JSON.parse((await body(req)).toString() || '{}'); } catch (e) { throw e.status ? e : err(400, '請求格式錯誤'); } return send(res, 200, await POST[m[1]](b, req)); }
    }
    throw err(404, '沒有這個介面');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') throw err(405, '不支援');
  if ((m = p.match(/^\/media\/([\w-]+)$/))) {
    const r = await src.resolve(m[1]);
    if (r.local) return sendFile(req, res, r.input, { cache: 'no-store' });
    return proxy(req, res, r.input, MIME[path.extname(new URL(r.input).pathname).toLowerCase()]);
  }
  if ((m = p.match(/^\/hls\/([\w-]+)\/([\w.]+)$/))) {
    const f = media.hlsFile(m[1], m[2]);
    if (!f) throw err(404, '播放會話已結束');
    if (f.endsWith('.m3u8')) return send(res, 200, fs.readFileSync(f, 'utf8').replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n'), MIME['.m3u8']);
    return sendFile(req, res, f, { cache: 'no-store', type: f.endsWith('.mp4') ? 'video/mp4' : undefined });
  }
  if ((m = p.match(/^\/img\/ia\/([\w.\-]+)$/))) return image(res, `https://archive.org/services/img/${m[1]}`);
  if (p === '/img/url') return image(res, url.searchParams.get('u') || '');
  if ((m = p.match(/^\/img\/lib\/([\w-]+)$/))) {
    const it = lib.getItem(m[1]); if (!it) throw err(404, '沒有圖片');
    const own = lib.posterFile(it.path); if (own) return sendFile(req, res, own);
    const f = path.join(DATA, 'thumbs', `lib-${it.id}.jpg`);
    if (!fs.existsSync(f)) { const i = await media.probe(it.path); if (!i.video || !(await media.thumbnail(it.path, i.duration * 0.12, f))) throw err(404, '沒有圖片'); }
    return sendFile(req, res, f, { cache: 'private, max-age=86400' });
  }
  if (VENDOR[p]) return sendFile(req, res, path.join(ROOT, 'node_modules', VENDOR[p]));
  if ((m = p.match(/^\/vendor\/files\/([\w.\-[\]]+\.woff2?)$/))) return sendFile(req, res, path.join(ROOT, 'node_modules/@fontsource/noto-serif-tc/files', m[1]), { cache: 'max-age=31536000' });
  const f = path.join(PUBLIC, p === '/' ? 'index.html' : p);
  if (!f.startsWith(PUBLIC + path.sep)) throw err(404, '找不到');
  return sendFile(req, res, f);
}
const LOCKED = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>放映室</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b100f;color:#ede8dc;font:17px/1.7 system-ui;text-align:center"><p style="padding:24px">請在電腦上開啟放映室，點「手機連線」，<br>再用這台裝置掃描 QR 碼。</p>';

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (e.name === 'AbortError' || res.destroyed) return;
    if (!e.status) console.error('[錯誤]', e);
    if (res.headersSent) return res.destroy();
    send(res, e.status || 500, { error: e.status ? e.message : '出了點問題，請再試一次' });
  });
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `放映室可能已經在運行了，請直接開啟 http://localhost:${PORT}` : e.message); process.exit(1); });
server.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  const u = `http://localhost:${PORT}`;
  console.log(`\n  放映室已啟動：${u}\n  手機請連同一個 Wi-Fi，在頁面裡點「手機連線」掃碼。\n  關閉這個視窗就會停止。\n`);
  if (!process.env.SR_NO_OPEN) {
    const [c, a] = process.platform === 'darwin' ? ['open', [u]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : ['xdg-open', [u]];
    spawn(c, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
});
const bye = () => { writeJSON(PROGRESS, progress); media.stopAll(); stopAI(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
