import { $, h, api, post, toast, clock } from './lib.js';
import { play, closePlayer } from './player.js';
import * as own from './own.js'; // 手机独立版才有内容：下载、加入影片

const view = $('#view');
let settings = {};
let nav = 0;
const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7);
const TINTS = [['#29463d', '#12201c'], ['#5a2f28', '#21110e'], ['#2d3b57', '#111826'], ['#4d4324', '#1c180c'], ['#47304a', '#1a111c'], ['#254a50', '#0d1c1f']];

function art(it, wide) {
  const [a, b] = TINTS[hue(it.title || '') % TINTS.length];
  const slate = h('div.slate', {}, it.title || '');
  const box = h(wide ? 'div.art.w' : 'div.art', { style: `background:linear-gradient(160deg,${a},${b})` }, slate);
  if (it.poster) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', onload: () => { img.classList.add('in'); slate.classList.add('off'); }, onerror: () => img.remove() });
    img.src = it.poster; box.append(img);
  }
  return box;
}
const meta = (it) => [it.year, it.kind === 'tv' ? '剧集' : '', it.h ? `${it.h >= 2000 ? '4K' : `${it.h}p`}` : ''].filter(Boolean).join(' · ');
function card(it, wide) {
  const a = art(it, wide);
  return h('a.card', { href: `#/title/${encodeURIComponent(it.id)}` }, a, h('div.n', {}, it.title), h('div.m', {}, meta(it)));
}
function resumeCard(p) {
  const a = art(p, true);
  a.append(h('div.prog', {}, h('i', { style: `width:${(p.t / p.d) * 100}%` })));
  return h('button.card', { onclick: () => play({ mid: p.mid, title: p.title, poster: p.poster, id: p.id }) }, a, h('div.n', {}, p.title), h('div.m', {}, `还剩 ${Math.max(1, Math.round((p.d - p.t) / 60))} 分钟`));
}
const rail = (title, kids, wide) => h('section.row', {}, h('h2', {}, title), h(wide ? 'div.rail.wide' : 'div.rail', {}, kids));
const skeleton = (n = 8) => Array.from({ length: n }, () => h('div.card.sk', {}, h('div.art')));
const go = (q) => { q = q.trim(); if (/^https?:\/\//i.test(q)) return openLink(q); if (q) location.hash = `#/search/${encodeURIComponent(q)}`; };
async function openLink(url) {
  toast('正在打开链接…');
  try { const { mid } = await post('open', { url }); play({ mid, title: decodeURIComponent(new URL(url).pathname.split('/').pop() || '影片') }); } catch (e) { toast(e.message); }
}
const problem = (errors) => errors?.length ? h('div.note', {}, h('b', {}, '有些片源暂时查不到：'), errors.join('、'), '。请检查网络，结果可能不完整。') : null;

const pages = {
  async ''(_, put) {
    const inp = h('input', { type: 'search', placeholder: '片名，中文英文都行', 'aria-label': '输入片名', enterKeyHint: 'search', autocomplete: 'off' });
    const top = h('section.stage', {}, h('h1', {}, '今晚想看什么？'),
      h('form.big', { role: 'search', onsubmit: (e) => { e.preventDefault(); go(inp.value); } }, h('span', { style: 'display:contents', svg: $('#find svg').outerHTML }), inp, h('button', { type: 'submit' }, '找片')),
      h('p', {}, '也可以直接贴上影片链接，或打开', h('button', { onclick: () => { location.hash = '#/library'; } }, '自己的影片'), '。'));
    const cont = h('div'), rows = h('div', {}, rail('正在翻找片库', skeleton()));
    put(top, own.installHint(), cont, rows);
    if (settings.isLocal && !settings.paired) api('connect').then((c) => { if (c.qr) top.append(h('div.pair', {}, h('div.qr', { svg: c.qr, role: 'img', 'aria-label': '手机连接二维码' }), h('p', {}, '用 iPhone 相机扫一下，', h('br'), '手机也能看'))); }).catch(() => {});
    if (matchMedia('(hover:hover)').matches) inp.focus({ preventScroll: true });
    api('progress').then(({ items }) => { if (items.length) cont.replaceChildren(rail('接着看', items.map(resumeCard), true)); }).catch(() => {});
    api('library').then(({ items }) => { if (items.length) cont.after(rail('我的影片', items.slice(0, 18).map((i) => card(i, true)), true)); }).catch(() => {});
    try {
      const r = await api('home');
      const good = r.rows.filter((x) => x.items.length);
      rows.replaceChildren(...good.map((x) => rail(x.title, x.items.map((i) => card(i)))), problem([...new Set(r.rows.map((x) => x.error).filter(Boolean))]) || '');
    } catch (e) { rows.replaceChildren(h('div.note', {}, e.message)); }
  },
  async search(q, put) {
    $('#q').value = q;
    put(h('section.sec', {}, h('h2', {}, `正在找「${q}」`), h('div.grid', {}, skeleton(12))));
    const r = await api('search', { q });
    const out = [];
    if (r.mine.length) out.push(rail('你已经有的', r.mine.map((i) => card(i, true)), true));
    if (r.titles.length) out.push(h('section.sec', {}, h('h2', {}, `「${q}」的结果`), h('div.grid', {}, r.titles.map((i) => card(i)))));
    if (r.open.length) out.push(rail('可以马上免费看', r.open.map((i) => card(i))));
    if (!out.length) out.push(h('div.empty', {}, h('h2', {}, `没找到「${q}」`), h('p', {}, r.errors.length ? '片库没连上，所以还不能确定有没有这部片。' : '换个译名、原文片名，或少打几个字试试。')));
    put(...[problem(r.errors), ...out].filter(Boolean));
  },
  async title(id, put) {
    put(h('div.film', {}, h('div.head', {}, h('div.art.sk'), h('div.ti', {}, h('h1', {}, '…')))));
    const d = await api('title', { id });
    document.title = `${d.title} · 放映室`;
    const start = (v, part) => play({ mid: v.mid, title: part && d.sources[0]?.parts.length > 1 ? `${d.title} · ${part.name}` : d.title, poster: d.poster, id: d.id, versions: part?.versions });
    const best = d.sources[0], bp = best?.parts[0];
    const acts = h('div.acts', {});
    if (bp) acts.append(h('button.btn.main', { onclick: () => start(bp.versions[0], bp), svg: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>' }, `播放${bp.versions[0].h ? `　${bp.versions[0].label}` : ''}`));
    const exact = d.links.filter((l) => l.exact);
    if (!bp && exact[0]) acts.append(h('a.btn.main', { href: exact[0].u, target: '_blank', rel: 'noopener' }, `到 ${exact[0].n} 观看`));
    own.titleActions(acts, d);
    if (d.trailer) acts.append(h('a.btn', { href: `https://www.youtube.com/watch?v=${d.trailer}`, target: '_blank', rel: 'noopener' }, '看预告片'));
    if (d.youtube) acts.append(h('a.btn', { href: `https://www.youtube.com/watch?v=${d.youtube}`, target: '_blank', rel: 'noopener' }, 'YouTube 官方影片'));
    const bits = [d.original && d.original !== d.title ? d.original : '', d.year, d.kind === 'tv' ? '剧集' : '', d.runtime ? `${d.runtime} 分钟` : '', d.score ? `TMDB ${d.score.toFixed(1)}` : '', d.genres?.slice(0, 3).join('、')].filter(Boolean);
    const bd = d.backdrop || d.poster;
    const page = [h('div.film', {}, bd ? h(d.backdrop ? 'div.bd.sharp' : 'div.bd', {}, h('img', { src: bd, alt: '', onerror: (e) => e.target.remove() })) : null,
      h('div.head', {}, art(d, d.kind === 'mine'), h('div.ti', {}, h('h1', {}, d.title), h('div.sub', {}, bits.join('　'))), h('div.body2', {}, d.overview ? h('p.ov', {}, d.overview) : null, acts, d.cast?.length ? h('p.m', {}, `主演：${d.cast.join('、')}`) : null)))];
    const p = problem(d.errors); if (p) page.push(p);
    if (d.sources.length) page.push(h('section.sec', {}, h('h2', {}, '直接播放'), h('div.list', {}, d.sources.flatMap((s) => s.parts.slice(0, 200).map((part) => h('div.src', {}, h('div', {}, h('strong', {}, part.name), h('div.m', {}, [s.from, part.dur ? clock(part.dur) : '', part.subs.length ? '有字幕' : ''].filter(Boolean).join(' · '))), h('div.vers', {}, part.versions.slice(0, 5).map((v) => h('button', { title: v.note, onclick: () => start(v, part) }, v.label)), own.partActions(part, d))))))));
    else if (d.kind === 'movie' || d.kind === 'tv') page.push(h('div.note', {}, h('b', {}, '这部片没有可以直接播放的免费正版片源。'), '下面的平台有授权；如果你自己有影片档案，加入「我的影片」就能在这里播，也会自动配字幕。'));
    if (d.providers?.length) page.push(h('section.sec', {}, h('h2', {}, `哪里能看（${settings.region}）`), h('div.links', {}, d.providers.map((x) => h('a.link', { href: x.u, target: '_blank', rel: 'noopener' }, x.logo ? h('img', { src: x.logo, alt: '' }) : null, x.n, h('small', {}, x.t)))), h('p.m', { style: 'padding:10px var(--pad) 0' }, '上架资料来自 JustWatch / TMDB')));
    if (d.links.length) page.push(h('section.sec', {}, h('h2', {}, '正版平台'), h('div.links', {}, d.links.map((l) => h(l.exact ? 'a.link.x' : 'a.link', { href: l.u, target: '_blank', rel: 'noopener' }, l.exact ? `在 ${l.n} 打开` : l.n)))));
    put(...page);
  },
  async library(_, put) {
    if (settings.web) return own.libraryPage(put, card);
    const { items, dirs } = await api('library');
    if (!items.length) return put(h('div.empty', {}, h('h2', {}, dirs ? '文件夹里还没有影片' : '还没有指定影片文件夹'), h('p', {}, settings.isLocal ? '选好放影片的文件夹，MKV、MP4、AVI 等格式都会出现在这里，手机也能看。' : '请在电脑上打开放映室，到「设置」指定影片文件夹。'), settings.isLocal ? h('a.btn.main', { href: '#/settings' }, '去设置文件夹') : null));
    put(h('section.sec', {}, h('h2', {}, `我的影片（${items.length}）`), h('div.grid', { style: 'grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr))' }, items.map((i) => card(i, true)))));
  },
  async connect(_, put) {
    const c = await api('connect');
    put(h('div.form', {}, h('h1', {}, '用手机看'), h('ol', {}, h('li', {}, '手机和这台电脑连同一个 Wi-Fi'), h('li', {}, '用手机相机扫下面的二维码'), h('li', {}, 'iPhone 打开后点「分享」→「添加到主屏幕」，以后像 App 一样点开')),
      c.qr ? h('div.qr', { svg: c.qr, role: 'img', 'aria-label': '手机连接二维码' }) : h('p', {}, '这台电脑没有连上网络。'),
      c.urls.length ? h('p', {}, '扫不了就手动输入：', h('br'), c.urls.map((u) => [h('code', {}, u), h('br')])) : null,
      h('p', {}, '这个地址等于钥匙，只给信任的人。手机打不开时，多半是电脑防火墙拦住了，请允许 Node.js 使用专用网络。')));
  },
  async settings(_, put) {
    settings = await api('settings');
    const W = settings.web;
    const save = async (patch, msg = '已保存') => { try { settings = await post('settings', patch); toast(msg); return true; } catch (e) { toast(e.message); return false; } };
    const sel = (key, label, opts, note) => h('div.f', {}, h('label', { htmlFor: key }, label), h('select', { id: key, onchange: (e) => save({ [key]: e.target.value }) }, opts.map(([v, t]) => h('option', { value: v, selected: settings[key] === v }, t))), note ? h('small', {}, note) : null);
    const secret = (key, has, label, note) => { const i = h('input', { id: key, type: 'password', autocomplete: 'off', placeholder: has ? '已设置，输入新的可替换' : '没有也能用', onchange: async () => { if (i.value.trim() && await save({ [key]: i.value })) { i.value = ''; i.placeholder = '已设置，输入新的可替换'; } } }); return h('div.f', {}, h('label', { htmlFor: key }, label), i, h('small', {}, note)); };
    const ext = (u, t) => h('a', { href: u, target: '_blank', rel: 'noopener' }, t);
    const dirs = h('textarea', { id: 'dirs', rows: 3, value: settings.libraryDirs.join('\n'), readOnly: !settings.isLocal, placeholder: 'D:\\电影  或  /Users/你/Movies' });
    const test = h('button.btn', { onclick: async () => { test.disabled = true; test.textContent = '翻译中，首次要下载模型…'; try { toast(`翻译正常：${(await post('testai')).out[0]}`); } catch (e) { toast(e.message); } test.disabled = false; test.textContent = '试一下翻译'; } }, '试一下翻译');
    put(h('div.form', {}, h('h1', {}, '设置'),
      W ? own.storageInfo() : [h('h2', {}, '影片文件夹'), h('div.f', {}, h('label', { htmlFor: 'dirs' }, '每行一个'), dirs, h('small', {}, settings.isLocal ? '子文件夹会一起找。同名的字幕档会自动配上。' : '只能在电脑上修改。')),
      settings.isLocal ? h('button.btn.main', { onclick: () => save({ libraryDirs: dirs.value.split('\n') }, '文件夹已更新') }, '保存文件夹') : null],
      h('h2', {}, '字幕'), h('p', {}, '有现成字幕就用现成的；没有就听声音即时识别，再翻译成你要的语言。'),
      sel('lang', '字幕语言', [['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어']].filter(([k]) => !settings.langs || settings.langs.includes(k))),
      W ? sel('asrModel', '听写准确度', [['tiny', '快速（旧手机）'], ['base', '均衡'], ['small', '最准（新手机）']], '第一次使用会下载模型，约 200–600 MB，建议在 Wi-Fi 下先用一次。') : sel('asrModel', '听写准确度', [['base', '快速（旧电脑）'], ['small', '均衡'], ['turbo', '最准（要较快的电脑）']], '第一次使用会自动下载听写和翻译模型，共约 2 GB，之后不用再下载。'),
      W ? sel('engine', '翻译方式', [['local', '手机上翻译：免费，不用联网'], ['claude', 'Claude 翻译：自然很多，按用量付费']], '手机上翻译以英语片为主；其他语言会先转成英语再翻，准确度较低。') : sel('engine', '翻译方式', [['local', '本地翻译：免费，质量优先'], ['localfast', '本地快速：免费，旧电脑看英语片用'], ['claude', 'Claude 翻译：最自然，按用量付费']], '本地翻译用腾讯混元模型，它的授权不包含欧盟、英国和韩国；在那些地区请选另外两种。'),
      settings.isLocal ? secret('anthropicKey', settings.hasClaude, 'Claude API 密钥', h('span', {}, '选 Claude 翻译才需要，在 ', ext('https://platform.claude.com/', 'Claude Console'), ' 申请。字幕文字会传给 Claude。', W ? '密钥只存在这台手机里。' : '')) : null,
      sel('claudeModel', 'Claude 模型', [['claude-opus-5-6', 'Opus：翻得最好'], ['claude-sonnet-5-6', 'Sonnet：约一半价钱'], ['claude-haiku-5-5', 'Haiku：最便宜']]), h('div.acts', {}, test),
      h('h2', {}, '找片'),
      settings.isLocal ? secret('tmdbKey', settings.hasTmdb, 'TMDB 密钥（免费）', h('span', {}, '加上后海报更完整，还能列出你所在地区哪个平台能看。在 ', ext('https://www.themoviedb.org/settings/api', 'TMDB 网站'), ' 申请。')) : null,
      sel('region', '所在地区', [['TW', '台湾'], ['HK', '香港'], ['CN', '中国大陆'], ['SG', '新加坡'], ['MY', '马来西亚'], ['US', '美国'], ['CA', '加拿大'], ['AU', '澳大利亚'], ['GB', '英国'], ['JP', '日本']]),
      h('p.m', { style: 'margin-top:36px' }, '片名资料来自 Wikidata、维基百科。本产品使用 TMDB API，但未获 TMDB 认可或认证。')));
  },
};

async function route() {
  closePlayer(true);
  const [, name = '', ...r] = location.hash.split('/');
  const arg = decodeURIComponent(r.join('/'));
  const fn = Object.hasOwn(pages, name) ? pages[name] : pages[''];
  const me = ++nav;
  document.title = '放映室';
  document.body.classList.toggle('home', fn === pages['']);
  for (const a of document.querySelectorAll('#top nav a')) a.classList.toggle('on', a.hash === `#/${name}`);
  if (name !== 'search') $('#q').value = '';
  scrollTo(0, 0);
  const put = (...k) => { if (me === nav) view.replaceChildren(...k); };
  try { await fn(arg, put); } catch (e) { put(h('div.empty', {}, h('h2', {}, '没能打开'), h('p', {}, e.message), h('button.btn.main', { onclick: route }, '再试一次'))); }
}
$('#find').addEventListener('submit', (e) => { e.preventDefault(); $('#q').blur(); go($('#q').value); });
addEventListener('hashchange', route);
settings = await api('settings').catch(() => ({}));
for (const e of document.querySelectorAll('.only-local')) e.hidden = !settings.isLocal || !!settings.web;
route();
