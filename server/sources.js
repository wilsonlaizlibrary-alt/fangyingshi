import { getJSON, qs } from './net.js';
import { settings } from './config.js';
import { searchLibrary, scan } from './library.js';
import { norm, enc, dec } from './names.js';
import { iaImg, urlImg, libImg } from './img.js';
export { dec };
import { toHans, toHant } from './ai.js';

const WD = 'https://www.wikidata.org/w/api.php?';
const IA = 'https://archive.org';
const zhText = (s) => (settings.lang === 'zh-Hant' ? toHant(s) : toHans(s));

// ---------- 可以放心直接播的 archive.org 館藏（不碰使用者隨手上傳的區域） ----------
const OPEN = 'collection:(feature_films OR silent_films OR SciFi_Horror OR Film_Noir OR Comedy_Films OR short_films OR classic_cartoons OR prelinger)';
const esc = (s) => s.replace(/["\\]/g, ' ').trim();
const one = (v) => (Array.isArray(v) ? v[0] : v);
const iaCard = (d) => ({ id: `ia:${d.identifier}`, kind: 'open', title: one(d.title), year: +String(one(d.year) || one(d.date) || '').slice(0, 4) || undefined, poster: iaImg(d.identifier), downloads: +d.downloads || 0, playable: true });

async function iaQuery(q, rows = 24, sort = 'downloads desc') {
  const f = ['identifier', 'title', 'year', 'date', 'downloads'].map((x) => `fl[]=${x}`).join('&');
  const r = await getJSON(`${IA}/advancedsearch.php?q=${encodeURIComponent(q)}&${f}&rows=${rows}&page=1&output=json&sort[]=${encodeURIComponent(sort)}`);
  return (r.response?.docs || []).map(iaCard);
}

// 公認的經典，逐部挑過；只按下載量排會混進不少雜片
const CLASSICS = [['His Girl Friday', 1940], ['Charade', 1963], ['Nosferatu', 1922], ['Metropolis', 1927], ['Night of the Living Dead', 1968], ['The General', 1926], ['The Stranger', 1946], ['Carnival of Souls', 1962], ['Detour', 1945], ['The Cabinet of Dr. Caligari', 1920], ['Das Kabinett des Doktor Caligari', 1919], ['Battleship Potemkin', 1925], ['Scarlet Street', 1945], ['Sita Sings the Blues', 2008], ['Kansas City Confidential', 1952], ['The Phantom of the Opera', 1925], ['My Man Godfrey', 1936], ['House on Haunted Hill', 1959], ['D.O.A.', 1950], ['Meet John Doe', 1941], ['Royal Wedding', 1951], ['The Lost World', 1925], ['The Last Man on Earth', 1964], ['The Hitch-Hiker', 1953], ['Penny Serenade', 1941], ['Suddenly', 1954], ['Le voyage dans la lune', 1902], ['Fantastic Planet', 1973]];
async function classics() {
  const got = await iaQuery(`title:(${CLASSICS.map(([t]) => `"${t}"`).join(' OR ')}) AND mediatype:movies AND ${OPEN}`, 300);
  return CLASSICS.map(([t, y]) => got.find((c) => { const n = norm(c.title.replace(/[([]?\b(19|20)\d\d\b.*$/, '')); return n === norm(t) && (!c.year || Math.abs(c.year - y) <= 1); })).filter(Boolean);
}
const ROWS = [
  ['科幻與恐怖', 'collection:SciFi_Horror'],
  ['黑色電影', 'collection:Film_Noir'],
  ['默片時代', 'collection:silent_films'],
  ['喜劇', 'collection:Comedy_Films'],
  ['老動畫', 'collection:classic_cartoons'],
];
export async function homeRows() {
  const seen = new Set();
  const out = [];
  const res = await Promise.allSettled([commonsSearch('Blender Foundation film', 14, true), classics(), ...ROWS.map(([, q]) => iaQuery(`${q} AND mediatype:movies AND year:[1900 TO 1990] AND NOT title:(sex OR nazi OR nude OR molester)`, 30))]);
  res.forEach((r, i) => {
    const title = i > 1 ? ROWS[i - 2][0] : ['4K 開源電影', '鎮館之寶'][i];
    if (r.status !== 'fulfilled') { out.push({ title, items: [], error: r.reason.message }); return; }
    const items = r.value.filter((x) => !seen.has(x.id) && seen.add(x.id)).slice(0, 18);
    if (items.length) out.push({ title, items });
  });
  return out;
}

// ---------- 維基共享資源：授權清楚，常有 1080p / 4K ----------
async function commonsSearch(q, limit = 8, long = false) {
  const r = await getJSON(`https://commons.wikimedia.org/w/api.php?${qs({ action: 'query', generator: 'search', gsrnamespace: 6, gsrsearch: `filetype:video ${q}`, gsrlimit: limit, prop: 'videoinfo', viprop: 'url|size|mime|derivatives|extmetadata', viurlwidth: 640, format: 'json' })}`);
  return Object.values(r.query?.pages || {}).sort((a, b) => a.index - b.index).map(commonsCard).filter((c) => c && c.duration > (long ? 240 : 60));
}
function commonsCard(p) {
  const v = p.videoinfo?.[0];
  if (!v?.url) return null;
  const name = p.title.replace(/^File:/, '').replace(/\.\w+$/, '');
  return { id: `wc:${p.title.replace(/^File:/, '')}`, kind: 'open', title: name.replace(/_/g, ' '), poster: v.thumburl ? urlImg(v.thumburl) : '', duration: v.duration || 0, h: v.height, w: v.width, url: v.url, alt: (v.derivatives || []).filter((x) => x.transcodekey && +x.height >= 480 && +x.height < v.height && /webm|mp4/.test(x.type || '')).map((x) => ({ u: x.src, h: +x.height })), license: v.extmetadata?.LicenseShortName?.value, playable: true };
}
async function commonsFile(name) {
  const r = await getJSON(`https://commons.wikimedia.org/w/api.php?${qs({ action: 'query', titles: `File:${name}`, prop: 'videoinfo', viprop: 'url|size|mime|derivatives|extmetadata', viurlwidth: 640, format: 'json' })}`);
  return commonsCard(Object.values(r.query?.pages || {})[0] || {});
}

// ---------- 維基資料：不用金鑰，認得各種語言的片名 ----------
const FILMS = 'Q11424 Q24869 Q24862 Q226730 Q202866 Q20650540 Q506240 Q229390 Q93204 Q18011172'.split(' ');
const TV = 'Q5398426 Q1259759 Q581714 Q63952888 Q526877 Q117467246 Q15416'.split(' ');
const val = (e, p) => (e.claims?.[p] || []).filter((c) => c.rank !== 'deprecated').map((c) => c.mainsnak?.datavalue?.value).filter((v) => v !== undefined);
const label = (e, ...ls) => ls.map((l) => e.labels?.[l]?.value).find(Boolean);

function wdEntity(e) {
  const types = val(e, 'P31').map((v) => v.id);
  const years = val(e, 'P577').concat(val(e, 'P580')).map((v) => +String(v.time).slice(1, 5)).filter(Boolean);
  const zh = settings.lang === 'zh-Hant' ? label(e, 'zh-tw', 'zh-hant', 'zh-hk', 'zh') : label(e, 'zh-cn', 'zh-hans', 'zh', 'zh-tw');
  const orig = val(e, 'P1476')[0]?.text;
  const en = label(e, 'en');
  return {
    id: `wd:${e.id}`, kind: types.some((t) => TV.includes(t)) ? 'tv' : 'movie',
    title: (zh && zhText(zh)) || en || orig || Object.values(e.labels || {})[0]?.value || e.id,
    original: orig || en, year: years.length ? Math.min(...years) : undefined,
    names: [...new Set([en, orig, zh, ...(e.aliases?.en || []).map((a) => a.value)].filter(Boolean))],
    wiki: { zh: e.sitelinks?.zhwiki?.title, en: e.sitelinks?.enwiki?.title },
    rank: Object.keys(e.sitelinks || {}).length,
    ext: { imdb: val(e, 'P345')[0], netflix: val(e, 'P1874')[0], apple: val(e, 'P9586')[0], appletv: val(e, 'P9751')[0], prime: val(e, 'P8055')[0], ia: val(e, 'P724'), commons: val(e, 'P10'), youtube: val(e, 'P1651') },
  };
}
async function wdGet(ids) {
  if (!ids.length) return [];
  const r = await getJSON(`${WD}${qs({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|claims|sitelinks', languages: 'zh|zh-hans|zh-cn|zh-hant|zh-tw|zh-hk|en|ja|ko|fr|de|es|it|ru', format: 'json' })}`);
  return ids.map((i) => r.entities?.[i]).filter((e) => e && !('missing' in e)).map(wdEntity);
}
/** 從維基百科補上海報和簡介 */
async function enrich(items) {
  await Promise.all(['zh', 'en'].map(async (l) => {
    const want = items.filter((i) => i.wiki?.[l]).slice(0, 20);
    if (!want.length) return;
    try {
      const r = await getJSON(`https://${l}.wikipedia.org/w/api.php?${qs({ action: 'query', prop: 'pageimages|extracts', piprop: 'thumbnail', pithumbsize: 500, pilicense: 'any', pilimit: 20, exintro: 1, explaintext: 1, exlimit: 20, titles: want.map((i) => i.wiki[l]).join('|'), format: 'json', formatversion: 2 })}`);
      const by = new Map((r.query?.pages || []).map((p) => [p.title, p]));
      const alias = new Map((r.query?.normalized || []).map((n) => [n.from, n.to]));
      for (const i of want) {
        const p = by.get(alias.get(i.wiki[l]) || i.wiki[l]);
        if (!p) continue;
        i[`img_${l}`] = p.thumbnail?.source; i[`txt_${l}`] = p.extract;
      }
    } catch { /* 沒海報也能用，會顯示文字片名卡 */ }
  }));
  for (const i of items) {
    const img = i.img_en || i.img_zh;
    if (!i.poster && img) i.poster = urlImg(img);
    if (!i.overview) { i.overview = i.txt_zh ? zhText(i.txt_zh) : i.txt_en || ''; i.overview = i.overview.split('\n').filter(Boolean).slice(0, 2).join('\n').slice(0, 600); }
    for (const k of ['img_en', 'img_zh', 'txt_en', 'txt_zh']) delete i[k];
  }
  return items;
}
async function wdSearch(q) {
  const types = [...FILMS, ...TV].map((t) => `P31=${t}`).join('|');
  const find = (s) => getJSON(`${WD}${qs({ action: 'query', list: 'search', srsearch: `${s} haswbstatement:${types}`, srlimit: 24, srprop: '', format: 'json' })}`).then((r) => (r.query?.search || []).map((x) => x.title));
  // 簡體輸入也要找得到繁體片名，反過來也一樣
  const forms = [...new Set([q, toHant(q), toHans(q)])];
  const ids = [...new Set((await Promise.all(forms.map(find))).flat())].slice(0, 45);
  const items = await wdGet(ids);
  const n = norm(q), alt = norm(toHant(q)), alt2 = norm(toHans(q));
  const score = (i) => { const ns = i.names.map(norm); const ex = ns.some((x) => x === n || x === alt || x === alt2); const st = ns.some((x) => x.startsWith(n) || x.startsWith(alt) || x.startsWith(alt2)); return (ex ? 300 : st ? 100 : 0) + i.rank; };
  return enrich(items.sort((a, b) => score(b) - score(a)).slice(0, 20));
}

// ---------- TMDB（可選金鑰）：海報更漂亮，還能查各地區哪裡能看 ----------
const TM = 'https://api.themoviedb.org/3';
const tmdb = (p, o = {}) => {
  const v4 = settings.tmdbKey.startsWith('eyJ');
  return getJSON(`${TM}${p}?${qs({ ...o, language: settings.lang === 'zh-Hant' ? 'zh-TW' : settings.lang.startsWith('zh') ? 'zh-CN' : settings.lang, ...(v4 ? {} : { api_key: settings.tmdbKey }) })}`, { headers: v4 ? { authorization: `Bearer ${settings.tmdbKey}` } : {} });
};
const tmImg = (p, w = 500) => (p ? urlImg(`https://image.tmdb.org/t/p/w${w}${p}`) : '');
const tmCard = (r, type) => ({ id: `tm:${type}:${r.id}`, kind: type === 'tv' ? 'tv' : 'movie', title: r.title || r.name, original: r.original_title || r.original_name, year: +(r.release_date || r.first_air_date || '').slice(0, 4) || undefined, poster: tmImg(r.poster_path), backdrop: tmImg(r.backdrop_path, 1280), overview: r.overview, score: r.vote_average || undefined, names: [r.title || r.name, r.original_title || r.original_name].filter(Boolean) });

// ---------- 總搜尋 ----------
export const libCard = (i) => ({ id: `lib:${i.id}`, kind: 'mine', title: i.title + (i.episode ? ` S${String(i.season).padStart(2, '0')}E${String(i.episode).padStart(2, '0')}` : ''), year: i.year, poster: libImg(i.id), playable: true });

export async function search(q) {
  q = q.trim().slice(0, 120);
  const errors = [];
  const soft = (p) => p.catch((e) => { if (!errors.includes(e.message)) errors.push(e.message); return []; });
  const titles = await soft(settings.tmdbKey
    ? tmdb('/search/multi', { query: q, include_adult: false }).then((r) => r.results.filter((x) => x.media_type !== 'person').map((x) => tmCard(x, x.media_type)))
    : wdSearch(q));
  const names = [...new Set([q, toHans(q), toHant(q), ...titles.slice(0, 4).flatMap((t) => t.names.slice(0, 3))])];
  const latin = names.filter((n) => /[a-z]/i.test(n)).slice(0, 5);
  const [ia, wc] = await Promise.all([
    latin.length ? soft(iaQuery(`title:(${latin.map((n) => `"${esc(n)}"`).join(' OR ')}) AND mediatype:movies AND ${OPEN}`, 12)) : [],
    soft(commonsSearch(`intitle:"${esc(latin[0] || q)}"`, 8)),
  ]);
  return { q, titles, open: [...wc, ...ia], mine: searchLibrary(names).slice(0, 24).map(libCard), errors };
}

// ---------- 影片詳情 ----------
const secs = (x) => (/:/.test(x || '') ? String(x).split(':').reduce((a, b) => a * 60 + +b, 0) : +x || 0);
/** archive.org 一個條目裡有很多檔案：分成「集」，每集再列出各種畫質 */
export function iaParts(id, meta) {
  const files = meta.files || [];
  const vids = files.filter((f) => /\.(mp4|m4v|mkv|webm|mov|avi|mpe?g|ogv|m2ts|ts)$/i.test(f.name) && !/_edit\.|trailer|sample/i.test(f.name) && f.private !== 'true');
  const groups = new Map();
  for (const f of vids) {
    const root = (f.source === 'derivative' && one(f.original)) || f.name;
    const k = root.replace(/\.\w+$/, '').replace(/_(512kb|archive|hd|h264)$/i, '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ name: f.name, h: +f.height || 0, w: +f.width || 0, size: +f.size || 0, dur: secs(f.length), mp4: /\.(mp4|m4v|webm)$/i.test(f.name), original: f.source === 'original' });
  }
  const parts = [...groups].map(([k, v]) => {
    // 先比清晰度；一樣清楚時優先瀏覽器能直接播的，再比位元速率
    v.sort((a, b) => b.h - a.h || b.mp4 - a.mp4 || b.size - a.size);
    const dur = Math.max(...v.map((x) => x.dur));
    const subs = files.filter((f) => /\.(srt|vtt|ass)$/i.test(f.name) && (groups.size === 1 || f.name.startsWith(k))).map((f) => f.name);
    return { name: k.split('/').pop().replace(/[_]+/g, ' '), dur, versions: v.map((x) => ({ mid: enc({ k: 'ia', i: id, f: x.name }), label: x.h ? `${x.h}p${x.original && v.length > 1 ? ' 原始檔' : ''}` : x.original ? '原始檔' : '標準', note: `${x.name.split('.').pop().toUpperCase()}${x.size ? ` · ${(x.size / 1e9).toFixed(2)} GB` : ''}${x.original ? ' · 原始檔' : ''}`, h: x.h, size: x.size })), subs };
  });
  const longest = Math.max(0, ...parts.map((p) => p.dur));
  if (parts.length === 1 && meta.metadata?.title) parts[0].name = one(meta.metadata.title);
  return parts.filter((p) => p.dur >= longest * 0.15).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const iaMeta = (id) => getJSON(`${IA}/metadata/${encodeURIComponent(id)}`);
async function iaSource(id) {
  const m = await iaMeta(id);
  const parts = m.metadata ? iaParts(id, m) : [];
  if (!parts.length) return null;
  return { from: '網際網路檔案館', name: one(m.metadata.title), parts, meta: m.metadata, h: Math.max(...parts.flatMap((p) => p.versions.map((v) => v.h))) };
}
const wcSource = (c) => c && { from: '維基共享資源', name: c.title, h: c.h, parts: [{ name: c.title, dur: c.duration, subs: [], versions: [{ u: c.url, h: c.h }, ...(c.alt || [])].filter((x, i, l) => l.findIndex((y) => y.h === x.h) === i).sort((a, b) => b.h - a.h).map((x) => ({ mid: enc({ k: 'wc', u: x.u, t: c.title, d: c.duration }), label: x.h >= 2000 ? '4K' : `${x.h}p`, note: c.license || '', h: x.h })) }] };
const libSource = (i) => ({ from: '我的影片', name: i.path.split(/[\\/]/).pop(), parts: [{ name: i.title, versions: [{ mid: enc({ k: 'lib', i: i.id }), label: '原始檔', note: `${(i.size / 1e9).toFixed(2)} GB` }], subs: [] }], mine: true, season: i.season, episode: i.episode });

const plain = (h) => String(one(h) || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();

export function watchLinks(names, ext = {}) {
  const q = encodeURIComponent(names[0]), r = settings.region.toLowerCase();
  const L = [];
  if (ext.netflix) L.push({ n: 'Netflix', u: `https://www.netflix.com/title/${ext.netflix}`, exact: true });
  if (ext.apple) L.push({ n: 'Apple TV', u: `https://tv.apple.com/movie/${ext.apple}`, exact: true });
  if (ext.appletv) L.push({ n: 'Apple TV', u: `https://tv.apple.com/show/${ext.appletv}`, exact: true });
  if (ext.prime) L.push({ n: 'Prime Video', u: `https://www.primevideo.com/detail/${ext.prime}`, exact: true });
  L.push({ n: 'JustWatch 查全部平台', u: `https://www.justwatch.com/${r}/search?q=${q}` });
  if (!ext.netflix) L.push({ n: '在 Netflix 搜尋', u: `https://www.netflix.com/search?q=${q}` });
  L.push({ n: '在 YouTube 搜尋', u: `https://www.youtube.com/results?search_query=${q}` });
  return L;
}

export async function detail(id) {
  const [k, ...rest] = id.split(':'); const v = rest.join(':');
  if (k === 'lib') {
    const it = scan().find((x) => x.id === v);
    if (!it) throw Object.assign(new Error('這部影片已經不在了'), { status: 404 });
    return { ...libCard(it), backdrop: libImg(it.id), sources: [libSource(it)], links: [] };
  }
  if (k === 'ia') {
    const s = await iaSource(v);
    if (!s) throw Object.assign(new Error('這個條目裡沒有可播放的影片'), { status: 404 });
    return { id, kind: 'open', title: s.name, year: +String(one(s.meta.year) || one(s.meta.date) || '').slice(0, 4) || undefined, poster: iaImg(v), overview: plain(s.meta.description).slice(0, 700), sources: [s], links: [] };
  }
  if (k === 'wc') {
    const c = await commonsFile(v);
    if (!c) throw Object.assign(new Error('找不到這部影片'), { status: 404 });
    return { ...c, sources: [wcSource(c)], links: [] };
  }
  let it, providers = [], trailer, cast;
  if (k === 'tm') {
    const [type, n] = v.split(':');
    if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(n)) throw Object.assign(new Error('無效的影片'), { status: 400 });
    const d = await tmdb(`/${type}/${n}`, { append_to_response: 'watch/providers,videos,external_ids,credits', include_video_language: 'zh,en,null' });
    it = { ...tmCard(d, type), runtime: d.runtime, genres: d.genres?.map((g) => g.name), ext: {} };
    cast = d.credits?.cast?.slice(0, 8).map((c) => c.name);
    const p = d['watch/providers']?.results?.[settings.region];
    providers = [['flatrate', '訂閱'], ['free', '免費'], ['ads', '免費含廣告'], ['rent', '租借'], ['buy', '購買']].flatMap(([t, l]) => (p?.[t] || []).map((x) => ({ n: x.provider_name, t: l, logo: tmImg(x.logo_path, 92), u: p.link })));
    trailer = d.videos?.results?.filter((x) => x.site === 'YouTube').sort((a, b) => (b.type === 'Trailer') - (a.type === 'Trailer'))[0]?.key;
    const wid = d.external_ids?.wikidata_id;
    if (wid) try { const [w] = await wdGet([wid]); if (w) { it.ext = w.ext; it.names = [...new Set([...it.names, ...w.names])]; } } catch { /* 只是少幾個直達連結 */ }
  } else if (k === 'wd' && /^Q\d+$/.test(v)) {
    [it] = await enrich(await wdGet([v]));
    if (!it) throw Object.assign(new Error('找不到這部影片'), { status: 404 });
  } else throw Object.assign(new Error('無效的影片'), { status: 400 });

  const errors = [];
  const soft = (p) => p.catch((e) => { if (!errors.includes(e.message)) errors.push(e.message); return null; });
  // 維基資料人工標註的片源最可靠；較新的影片只認這種，不去猜
  const linked = await Promise.all([...(it.ext.ia || []).slice(0, 4).map((x) => soft(iaSource(x))), ...(it.ext.commons || []).slice(0, 2).map((x) => soft(commonsFile(x).then(wcSource)))]);
  let guessed = [];
  if (it.kind === 'movie' && it.year && it.year < 1978) {
    const latin = it.names.filter((n) => /[a-z]/i.test(n)).slice(0, 4);
    if (latin.length) {
      const cards = (await soft(iaQuery(`title:(${latin.map((n) => `"${esc(n)}"`).join(' OR ')}) AND mediatype:movies AND ${OPEN}`, 10))) || [];
      const ns = latin.map(norm);
      const ok = cards.filter((c) => { const y = c.year || +(c.title.match(/\b(19\d\d)\b/) || [])[1]; const t = norm(c.title.replace(/[([]?\b(19|20)\d\d\b[)\]]?.*$/, '')); return ns.includes(t) && (!y || Math.abs(y - it.year) <= 1); }).filter((c) => !(it.ext.ia || []).includes(c.id.slice(3)));
      const [a, w] = await Promise.all([Promise.all(ok.slice(0, 3).map((c) => soft(iaSource(c.id.slice(3))))), soft(commonsSearch(`intitle:"${esc(latin[0])}"`, 10))]);
      const long = it.year < 1915 ? 180 : 2400; // 太短的多半是預告或片段
      guessed = [...a, ...(w || []).filter((c) => norm(c.title).startsWith(ns[0]) && c.duration > long && !(it.ext.commons || []).some((x) => c.id.endsWith(x))).slice(0, 2).map(wcSource)];
    }
  }
  const mine = searchLibrary(it.names, it.year ?? 0).map(libSource).sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
  const open = [...linked, ...guessed].filter(Boolean).sort((a, b) => (b.h || 0) - (a.h || 0));
  for (const s of open) delete s.meta;
  return { ...it, trailer: trailer || undefined, cast, providers, sources: [...mine, ...open], links: watchLinks([it.title, ...it.names], it.ext), youtube: it.ext.youtube?.[0], errors };
}

/** 片源編號 → 真正的地址 */
export async function resolve(mid) {
  const m = dec(mid);
  if (m.k === 'lib') {
    const it = scan().find((x) => x.id === m.i);
    if (!it) throw Object.assign(new Error('這部影片已經不在了'), { status: 404 });
    return { input: it.path, title: it.title, local: it, key: `lib:${it.path}:${it.size}` };
  }
  if (m.k === 'ia' && /^[\w.\-]+$/.test(m.i)) {
    const url = (f) => `${IA}/download/${m.i}/${f.split('/').map(encodeURIComponent).join('/')}`;
    let subs = [], lang = '';
    try { const meta = await iaMeta(m.i); const part = iaParts(m.i, meta).find((p) => p.versions.some((v) => dec(v.mid).f === m.f)); subs = (part?.subs || []).map((f) => ({ name: f, url: url(f) })); lang = one(meta.metadata?.language) || ''; } catch { /* 沒有字幕列表也能播 */ }
    return { input: url(m.f), title: m.f, subs, lang, key: `ia:${m.i}/${m.f}` };
  }
  if ((m.k === 'wc' || m.k === 'url') && /^https?:\/\//i.test(m.u)) return { input: m.u, title: m.t || decodeURIComponent(new URL(m.u).pathname.split('/').pop() || m.u), key: `url:${m.u}` };
  throw Object.assign(new Error('無效的片源'), { status: 400 });
}
