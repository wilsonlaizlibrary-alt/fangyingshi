// 片名處理：服務端與手機獨立版共用
const basename = (p) => p.split(/[\\/]/).pop();
const extname = (p) => (basename(p).match(/.(\.[^.]*)$/) || [])[1] || '';
const stem = (p) => { const b = basename(p), e = extname(p); return e ? b.slice(0, -e.length) : b; };

const JUNK = /\b(2160p|1440p|1080[pi]|720p|480p|4k|uhd|hdr10?\+?|dv|dolby|vision|atmos|blu-?ray|bdrip|brrip|web-?dl|webrip|hdtv|dvdrip|remux|x26[45]|h\.?26[45]|hevc|avc|av1|aac[\d.]*|ac3|eac3|ddp?[\d.]*|dts(-hd)?|truehd|flac|10bit|proper|repack|extended|unrated|multi)\b.*$/i;

export function parseName(file) {
  let s = stem(file).replace(/[._]+/g, ' ').replace(/\[[^\]]*\]|【[^】]*】/g, ' ');
  let season, episode, year;
  const ep = s.match(/\bS(\d{1,2})\s?E(\d{1,3})\b/i) || s.match(/\b(\d{1,2})x(\d{2,3})\b/);
  if (ep) { season = +ep[1]; episode = +ep[2]; s = s.slice(0, ep.index) || s; }
  const ys = [...s.matchAll(/(?<!\d)(19\d{2}|20\d{2})(?!\d|p)/g)];
  const y = ys.at(-1);
  if (y && s.slice(0, y.index).replace(/[\s(（-]+/g, '')) { year = +y[1]; s = s.slice(0, y.index); }
  s = s.replace(JUNK, '').replace(/[(\[（【\-–\s]+$/, '').replace(/\s+/g, ' ').trim();
  return { title: s || stem(file), year, season, episode };
}

export const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/^(the|a|an)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** year 為 undefined 時寬鬆比對（搜尋），給年份時片名要完全一致（影片頁） */
export function matchNames(items, names, year) {
  const ns = names.map(norm).filter((n) => n.length > 1 || /\p{Script=Han}/u.test(n));
  return items.filter((it) => {
    const t = norm(it.title);
    const hit = year === undefined ? ns.some((n) => t.includes(n) || norm(basename(it.path || '')).includes(n)) : ns.some((n) => t === n);
    return hit && !(year && it.year && Math.abs(it.year - year) > 1);
  });
}
const utf8 = (s) => String.fromCharCode(...new TextEncoder().encode(s));
export const enc = (o) => btoa(utf8(JSON.stringify(o))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const dec = (s) => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))); } catch { throw Object.assign(new Error('無效的片源'), { status: 400 }); } };
