// 手机独立版专有：安装提示、下载到手机、加入自己的影片
import { h, toast, clock } from './lib.js';
import { films, jobs, onJobs, runJob, saveStream, kv } from './store.js';
import { corsURL } from './api.js';
import { probe, toMp4 } from './shim/media.js';
import { dec } from '../server/names.js';
import { parseName } from '../server/names.js';
import { resolve } from '../server/sources.js';

const gb = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const short = (s) => [...s].reduce((a, c) => (Math.imul(a, 31) + c.codePointAt(0)) >>> 0, 7).toString(36);
let prompt; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; document.querySelector('#inst')?.replaceWith(installHint()); });

export function installHint() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone || localStorage.getItem('sr-hint') === 'x') return '';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (!ios && !prompt) return h('span', { id: 'inst', hidden: true });
  const n = h('div.note.hint', { id: 'inst' }, h('div', {}, h('b', {}, '装到主屏幕，像 App 一样用'), h('br'), ios ? '点 Safari 的「分享」，再选「添加到主屏幕」。' : '之后点图标就能打开，没有网络也能看下载好的影片。'),
    ios ? null : h('button.btn.main', { onclick: async () => { prompt.prompt(); await prompt.userChoice; n.remove(); } }, '安装'),
    h('button.x', { 'aria-label': '不再提示', onclick: () => { localStorage.setItem('sr-hint', 'x'); n.remove(); } }, '×'));
  return n;
}

// ---------- 下载 ----------
const pick = (part) => part.versions.filter((v) => !v.size || v.size < 3e9)[0] || part.versions.at(-1);
const idOf = (v) => `d${short(v.mid)}`;
function dlButton(v, part, d, cls) {
  const b = h(cls);
  const draw = () => {
    const id = idOf(v), j = jobs.get(id), f = films.get(id);
    b.disabled = false;
    if (j) { b.textContent = `${j.note || '下载中'} ${j.pct}%　点一下取消`; b.onclick = () => j.cancel(); }
    else if (f?.done) { b.textContent = '已下载，离线可看'; b.onclick = () => { location.hash = `#/title/lib%3A${id}`; }; }
    else { b.textContent = `下载到手机${v.size ? `（${gb(v.size)}）` : ''}`; b.onclick = () => download(v, part, d).catch((e) => { toast(e.message, 5000); byBrowser(v, b); }); }
  };
  draw(); const off = onJobs(() => { if (b.isConnected || jobs.size) draw(); if (!b.isConnected && !document.body.contains(b)) off(); });
  return b;
}
/** 片库那条下载通道不稳时的备用路：交给浏览器自己下载，再加进来 */
async function byBrowser(v, b) {
  if (b.parentNode?.querySelector('.alt')) return;
  const m = await resolve(v.mid);
  b.after(h('a.btn.alt', { href: m.input, target: '_blank', rel: 'noopener', onclick: () => toast('打开后点「分享」或「⋮」存到手机，再到「我的影片」加入', 8000) }, '改用浏览器下载'));
}
async function small(url) { // 海报缩成小图存起来，离线也看得到
  try { const b = await createImageBitmap(await (await fetch(url)).blob()), k = Math.min(1, 320 / b.width), c = h('canvas', { width: b.width * k, height: b.height * k }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8); } catch { return ''; }
}
async function download(v, part, d) {
  const id = idOf(v), m = await resolve(v.mid), title = part && d.sources[0]?.parts.length > 1 ? `${d.title} · ${part.name}` : d.title;
  const ok = await runJob({ id, title, year: d.year, dur: part?.dur || d.duration || 0, lang: m.lang }, '下载', async (job, step) => {
    const [poster, subs] = await Promise.all([d.poster ? small(dec(v.mid).k === 'ia' ? `https://archive.org/cors/${encodeURIComponent(dec(v.mid).i)}/__ia_thumb.jpg` : d.poster) : '', Promise.all((m.subs || []).slice(0, 6).map((s) => fetch(corsURL(s.url)).then(async (x) => (x.ok ? { name: s.name, text: await x.text() } : null), () => null)))]);
    await saveStream(id, async (at, signal) => {
      const r = await fetch(corsURL(m.input), { signal, headers: at ? { range: `bytes=${at}-` } : {} });
      if (!r.ok) throw Object.assign(new Error(`片源返回 ${r.status}，换一个版本试试`), { fatal: r.status < 500 });
      const len = +r.headers.get('content-length') || 0, start = r.status === 206 ? at : 0;
      return { stream: r.body, at: start, total: len ? start + len : v.size };
    }, v.size, step, job);
    return { poster, subs: subs.filter(Boolean) };
  });
  if (ok) toast(`《${title}》下载好了，没有网络也能看`);
}
const canGet = (v) => ['ia', 'wc'].includes(dec(v.mid).k);
export function titleActions(acts, d) {
  const p = d.sources[0]?.parts[0]; if (p && canGet(p.versions[0])) acts.append(dlButton(pick(p), p, d, 'button.btn'));
  if (d.kind === 'mine') { const id = d.id.slice(4); acts.append(h('button.btn', { onclick: async () => { if (confirm(`删除《${d.title}》？影片会从手机里移除。`)) { await films.remove(id); location.hash = '#/library'; } } }, '删除')); }
}
export const partActions = (part, d) => (d.sources[0]?.parts.length > 1 && canGet(part.versions[0]) ? dlButton(pick(part), part, d, 'button') : null);

// ---------- 自己的影片 ----------
const playable = (() => { const v = document.createElement('video'); return (i) => /mp4|mov|quicktime|webm/i.test(i.format) && (!i.video || v.canPlayType(`video/${/webm/i.test(i.format) ? 'webm' : 'mp4'}; codecs="${i.video.param}"`) !== '') && i.audio.every((a) => /^(aac|mp3|opus|vorbis|flac|alac|pcm.*)$/.test(a.codec)); })();
async function thumb(blob, at) {
  const v = h('video', { muted: true, playsInline: true, preload: 'auto' }), u = URL.createObjectURL(blob); v.src = u;
  try { await new Promise((ok, no) => { v.onloadeddata = () => { v.currentTime = at; }; v.onseeked = ok; v.onerror = no; setTimeout(no, 6000); v.load(); }); const c = h('canvas', { width: 480, height: 270 }), k = Math.max(480 / v.videoWidth, 270 / v.videoHeight); c.getContext('2d').drawImage(v, 240 - (v.videoWidth * k) / 2, 135 - (v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k); return c.toDataURL('image/jpeg', 0.8); } catch { return ''; } finally { v.removeAttribute('src'); URL.revokeObjectURL(u); }
}
export async function addFile(file) {
  const n = parseName(file.name), id = `f${short(file.name + file.size)}`, title = n.title + (n.episode ? ` S${n.season}E${n.episode}` : '');
  const i = await probe(file).catch(() => null);
  if (!i) throw new Error(`读不懂「${file.name}」，请换 MP4、MOV 或 MKV`);
  const ready = playable(i);
  const ok = await runJob({ id, title, year: n.year, dur: i.duration, lang: i.audio[0]?.lang }, ready ? '加入' : '转换', async (job, step) => {
    let mute = false;
    if (ready) await saveStream(id, async () => ({ stream: file.stream(), at: 0 }), file.size, step, job);
    else ({ mute } = await toMp4(file, await films.handle(id, true), step, (stop) => { job.cancel = () => { job.stopped = true; stop(); }; }));
    if (mute) toast('这部的声音格式手机读不了，只有画面');
    return { poster: await thumb(await films.file(id), i.duration * 0.12) };
  });
  if (ok) toast(`《${title}》已加入`);
}
export function libraryPage(put, card) {
  const inp = h('input', { type: 'file', multiple: true, hidden: true, accept: 'video/*,.mkv,.mp4,.mov,.m4v,.webm', onchange: async () => { for (const f of inp.files) await addFile(f).catch((e) => toast(e.message)); inp.value = ''; } });
  const box = h('section.sec'), draw = () => {
    const own = films.all().filter((f) => f.done).map((f) => ({ id: `lib:${f.id}`, kind: 'mine', title: f.title, year: f.year, poster: f.poster }));
    box.replaceChildren(h('div.top', {}, h('h2', {}, `我的影片${own.length ? `（${own.length}）` : ''}`), h('button.btn.main', { onclick: () => inp.click() }, '加入手机里的影片')), inp,
      ...[...jobs.values()].map((j) => h('div.job', {}, h('div', {}, `${j.note || `${j.verb}中`}：${j.title}`, h('div.prog', {}, h('i', { style: `width:${j.pct}%` }))), h('button.btn', { onclick: () => j.cancel() }, '取消'))),
      jobs.size ? h('p.m', { style: 'padding:0 var(--pad)' }, '完成前请让这个画面亮着，切到别的 App 可能会中断。') : '',
      own.length ? h('div.grid', { style: 'grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr))' }, own.map((i) => card(i, true))) : jobs.size ? '' : h('div.empty', {}, h('p', {}, '出门前先在 Wi-Fi 下把影片下载好，路上没有网络也能看。在影片页点「下载到手机」，或加入手机里已经有的影片。')));
  };
  draw(); put(box); const off = onJobs(() => (box.isConnected ? draw() : off()));
}
export function storageInfo() {
  const p = h('p', {}, '计算中…');
  navigator.storage?.estimate?.().then((e) => { p.textContent = `已用 ${gb(e.usage || 0)}，还可以用约 ${gb((e.quota || 0) - (e.usage || 0))}。影片和字幕模型都存在这台手机里。`; });
  return [h('h2', {}, '手机空间'), p];
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
