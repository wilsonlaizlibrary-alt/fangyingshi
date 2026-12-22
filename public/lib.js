export const $ = (s, r = document) => r.querySelector(s);
/** 建元素：文字一律走 textContent，外部数据不会变成 HTML */
export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'svg') e.innerHTML = v;
    else if (k in e && k !== 'list' && k !== 'form') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
export async function api(name, params, post, opt = {}) {
  const u = `/api/${name}${params ? `?${new URLSearchParams(params)}` : ''}`;
  let r;
  try { r = await fetch(u, post !== undefined ? { ...opt, method: 'POST', headers: { 'x-sr': '1', 'content-type': 'application/json' }, body: post instanceof Blob ? post : JSON.stringify(post) } : {}); }
  catch { throw new Error('连不上电脑，请确认放映室还开着，且在同一个 Wi-Fi'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '出了点问题，请再试一次');
  return j;
}
export const post = (name, b = {}, opt) => api(name, null, b, opt);
let tt;
export function toast(m, ms = 4200) { const t = $('#toast'); ($('#player').hidden ? document.body : $('#player')).append(t); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }
export const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 无痕模式 */ } } };
export const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const a = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]; return (a[0] ? [a[0], String(a[1]).padStart(2, '0')] : [a[1]]).concat(String(a[2]).padStart(2, '0')).join(':'); };
