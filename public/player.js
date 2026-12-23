import Hls from '/vendor/hls.mjs';
import { h, api, post, toast, store, clock } from './lib.js';

const root = document.getElementById('player');
const I = {
  back: '<path d="M15 5l-7 7 7 7"/>', play: '<path class="s" d="M7 4.5v15l12.5-7.5z"/>', pause: '<path class="s" d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/>',
  b10: '<path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.5M4.5 4v4.5H9"/><path class="s" d="M9.3 15V10.8l-1.1.5v-1.1l1.5-.7h1V15zm5.1.1c-1.4 0-2.2-1.1-2.2-2.9s.8-2.8 2.2-2.8 2.2 1 2.2 2.8-.8 2.9-2.2 2.9m0-1.1c.6 0 .9-.6.9-1.8s-.3-1.7-.9-1.7-.9.6-.9 1.7.3 1.8.9 1.8"/>',
  f10: '<path d="M19.500 12a7.500 7.500 0 1 1-2.600-5.700l2.600 2.200M19.500 4v4.500H15"/><path class="s" d="M8.3 15V10.8l-1.1.5v-1.1l1.500-.7h1V15zm5.100.1c-1.400 0-2.200-1.100-2.200-2.900s.8-2.800 2.200-2.800 2.200 1 2.200 2.800-.8 2.900-2.200 2.900m0-1.100c.6 0 .9-.6.9-1.800s-.3-1.700-.9-1.700-.9.6-.9 1.700.3 1.800.9 1.800"/>',
  vol: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  sub: '<rect x="3" y="5" width="18" height="14" rx="2.500"/><path d="M6.500 12h5M14 12h3.500M6.500 15.500H9M11.500 15.500h6"/>', aud: '<path d="M5 10v4M9 6.500v11M13 9v6M17 5v14M20.500 10.500v3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M18.400 5.600l-2.200 2.200M7.800 16.200l-2.200 2.200"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', air: '<path d="M7 17H4.500A1.500 1.500 0 0 1 3 15.500v-9A1.500 1.500 0 0 1 4.500 5h15A1.500 1.500 0 0 1 21 6.500v9a1.500 1.500 0 0 1-1.500 1.500H17"/><path class="s" d="M12 14.500l5 5.500H7z"/>', pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><path class="s" d="M12 12h6.500v4.500H12z"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const btn = (n, label, fn, cls = '') => h(`button.ib${cls}`, { 'aria-label': label, title: label, onclick: fn, svg: icon(n) });

const safari = 'WebKitPlaybackTargetAvailabilityEvent' in window;
const nativeHLS = safari && document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
const iPhone = /iPhone|iPod/.test(navigator.userAgent);
function caps() {
  const v = document.createElement('video'), MS = window.ManagedMediaSource || window.MediaSource;
  const ok = (t) => v.canPlayType(t) !== '' && (nativeHLS || !MS || MS.isTypeSupported(t));
  return Object.entries({ mp4: 'video/mp4; codecs="avc1.640028"', webm: 'video/webm; codecs="vp9"', hevc: 'video/mp4; codecs="hvc1.2.4.L153.B0"', av1: 'video/mp4; codecs="av01.0.08M.08"', vp9: 'video/mp4; codecs="vp09.00.40.08"', ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"', flac: 'audio/mp4; codecs="flac"', opus: 'audio/mp4; codecs="opus"' }).filter(([, t]) => ok(t)).map(([k]) => k);
}
const CAPS = caps();
const CLIENT = Math.random().toString(36).slice(2);
const LANG = { 'zh-Hans': '簡體中文', 'zh-Hant': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' };
const SPOKEN = [['', '自動判斷'], ['en', '英語'], ['ja', '日語'], ['ko', '韓語'], ['zh', '中文'], ['yue', '粵語'], ['fr', '法語'], ['de', '德語'], ['es', '西班牙語'], ['it', '義大利語'], ['pt', '葡萄牙語'], ['ru', '俄語'], ['th', '泰語'], ['vi', '越南語'], ['hi', '印地語'], ['ar', '阿拉伯語'], ['tr', '土耳其語'], ['sv', '瑞典語'], ['pl', '波蘭語']];

let P = null; // 正在播放的這一場
export const closePlayer = (silent) => P?.close(silent);

export async function play(item) {
  P?.close(true);
  P = new Player(item);
  P.v.load(); // iPhone 只認手指點下的那一刻；先在這裡碰一下，稍後才能自動出聲播放
  await P.load();
}

class Player {
  constructor(item) {
    this.item = item; this.offset = 0; this.sid = null; this.dead = false; this.cues = []; this.audio = 0; this.speed = 1; this.window = { from: 0, to: Infinity };
    this.pref = { mode: 'x', size: 1, y: 7, box: false, sound: 'raw', ...store.get('sr-pref', {}) };
    this.delay = 0; this.src = '';
    this.build();
    history.pushState({ player: 1 }, '');
    this.onpop = () => this.close(false, true); addEventListener('popstate', this.onpop);
  }
  save() { store.set('sr-pref', this.pref); }

  // ---------- 介面 ----------
  build() {
    const v = this.v = h('video', { playsInline: true, preload: 'auto' });
    v.setAttribute('playsinline', ''); v.setAttribute('x-webkit-airplay', 'allow');
    v.volume = store.get('sr-vol', 1);
    this.cap = h('div.cap');
    this.spin = h('div.spin');
    this.stat = h('div.stat', { hidden: true });
    this.title = h('h2', {}, this.item.title || '');
    this.qual = h('div.q');
    this.fillA = h('i'); this.fillB = h('b'); this.knob = h('div.kn'); this.tip = h('div.tip');
    this.seekbar = h('div.seek', { role: 'slider', tabIndex: 0, 'aria-label': '播放進度', 'aria-valuemin': 0 }, h('div.tr', {}, this.fillA, this.fillB), this.knob, this.tip);
    this.time = h('div.t');
    const toggle = () => this.toggle();
    this.pp = [btn('play', '播放', toggle), btn('play', '播放', toggle, '.pp')];
    this.mute = btn('vol', '靜音 (M)', () => { v.muted = !v.muted; }, '.desk');
    const vol = h('input.vol.desk', { type: 'range', min: 0, max: 1, step: 0.02, value: v.volume, 'aria-label': '音量', oninput: () => { v.volume = +vol.value; v.muted = false; store.set('sr-vol', v.volume); } });
    this.bSub = btn('sub', '字幕 (C)', () => this.panel('sub')); this.bAud = btn('aud', '聲音', () => this.panel('aud')); this.bSet = btn('gear', '畫質與速度', () => this.panel('set'));
    const air = v.webkitShowPlaybackTargetPicker ? btn('air', '投放到電視', () => v.webkitShowPlaybackTargetPicker()) : null;
    const pip = document.pictureInPictureEnabled ? btn('pip', '子母畫面', () => (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => {}), '.desk') : null;
    this.ui = h('div.ui', {}, h('div.bar', {}, btn('back', '返回', () => history.back()), this.title, this.qual),
      h('div.mid', {}, btn('b10', '後退 10 秒', () => this.skip(-10)), this.pp[1], btn('f10', '前進 10 秒', () => this.skip(10))),
      h('div.low', {}, this.seekbar, h('div.ctl', {}, this.pp[0], btn('b10', '後退 10 秒 (←)', () => this.skip(-10), '.desk'), btn('f10', '前進 10 秒 (→)', () => this.skip(10), '.desk'), this.mute, vol, this.time, h('div.sp'), this.bSub, this.bAud, this.bSet, air, pip, btn('full', '全螢幕 (F)', () => this.full()))));
    root.replaceChildren(v, this.cap, this.ui, this.spin, this.stat);
    root.hidden = false; root.className = ''; document.body.classList.add('playing');
    this.style();

    const on = (t, e, f, o) => { t.addEventListener(e, f, o); (this.offs ||= []).push(() => t.removeEventListener(e, f, o)); };
    on(v, 'play', () => this.icons()); on(v, 'pause', () => { this.icons(); this.remember(); this.wake(); });
    on(v, 'waiting', () => { this.spin.hidden = false; }); on(v, 'playing', () => { this.spin.hidden = true; this.wake(); }); on(v, 'canplay', () => { this.spin.hidden = true; });
    on(v, 'seeking', () => { this.spin.hidden = false; }); on(v, 'seeked', () => { this.spin.hidden = true; });
    on(v, 'volumechange', () => { this.mute.innerHTML = icon(v.muted || !v.volume ? 'mute' : 'vol'); vol.value = v.muted ? 0 : v.volume; });
    on(v, 'ended', () => { this.remember(); this.wake(); }); on(v, 'error', () => { if (v.src && !this.hls && !this.dead) this.mediaError(); });
    on(v, 'webkitbeginfullscreen', () => { if (this.tt) this.tt.mode = 'showing'; }); on(v, 'webkitendfullscreen', () => { if (this.tt) this.tt.mode = 'hidden'; });
    on(root, 'pointermove', (e) => { if (e.pointerType === 'mouse') this.wake(); });
    on(root, 'click', (e) => this.tap(e)); // 掛在最外層：控制欄隱藏時它自己收不到點選
    on(root, 'keydown', () => this.wake());
    on(document, 'keydown', (e) => this.keys(e));
    on(document, 'visibilitychange', () => { if (document.hidden) this.remember(); });
    on(window, 'pagehide', () => this.remember());
    const at = (e) => { const r = this.seekbar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
    const tip = (e) => { const p = at(e); this.tip.style.left = `${p * 100}%`; this.tip.textContent = clock(p * this.dur); return p; };
    on(this.seekbar, 'pointerdown', (e) => { this.seekbar.setPointerCapture(e.pointerId); this.drag = tip(e); this.seekbar.classList.add('drag'); this.paint(); });
    on(this.seekbar, 'pointermove', (e) => { const p = tip(e); if (this.drag !== undefined) { this.drag = p; this.paint(); this.wake(); } });
    const drop = (e) => { if (this.drag === undefined) return; const p = this.drag; this.drag = undefined; this.seekbar.classList.remove('drag'); this.seekbar.blur(); if (e.type !== 'pointercancel') this.seek(p * this.dur); };
    on(this.seekbar, 'pointerup', drop); on(this.seekbar, 'pointercancel', drop);
    this.tick = setInterval(() => this.loop(), 100);
    this.slow = setInterval(() => this.heartbeat(), 5000);
    this.wake();
  }
  get now() { return this.offset + (this.pendingT ?? this.v.currentTime); }
  get dur() { return this.info?.duration || (isFinite(this.v.duration) ? this.v.duration : 0); }
  icons() { for (const b of this.pp) { b.innerHTML = icon(this.v.paused ? 'play' : 'pause'); b.setAttribute('aria-label', this.v.paused ? '播放' : '暫停'); } }
  style() { root.style.setProperty('--sub', this.pref.size); root.style.setProperty('--sub-y', `${this.pref.y}%`); this.cap.classList.toggle('box', this.pref.box); }
  wake() { root.classList.remove('idle'); clearTimeout(this.idle); this.idle = setTimeout(() => { if (!this.v.paused && !this.pan && this.drag === undefined) root.classList.add('idle'); }, 3000); }
  paint() {
    const d = this.dur || 1, t = this.drag !== undefined ? this.drag * d : this.now, pc = `${Math.min(100, (t / d) * 100)}%`;
    this.fillB.style.width = pc; this.knob.style.left = pc;
    const b = this.v.buffered; let end = 0; for (let i = 0; i < b.length; i++) if (b.start(i) <= this.v.currentTime + 0.5) end = b.end(i);
    this.fillA.style.width = `${Math.min(100, ((this.offset + end) / d) * 100)}%`;
    this.time.textContent = `${clock(t)} / ${clock(this.dur)}`;
    this.seekbar.setAttribute('aria-valuemax', Math.round(d)); this.seekbar.setAttribute('aria-valuenow', Math.round(t)); this.seekbar.setAttribute('aria-valuetext', clock(t));
  }
  loop() { if (!root.classList.contains('idle')) this.paint(); this.caption(); }

  tap(e) {
    if (!e.target.isConnected || e.target.closest('button,input,select,label,.seek,.pan,.msg')) return;
    if (this.pan) return this.panel(null);
    if (e.pointerType === 'mouse' || (!e.pointerType && matchMedia('(hover:hover)').matches)) { if (e.detail === 2) { this.toggle(); this.full(); } else this.toggle(); return; }
    // 手機：點一下顯示/收起，連點左右兩側倒轉快轉
    const side = e.clientX / innerWidth, now = Date.now();
    if (now - (this.lastTap || 0) < 320 && (side < 0.36 || side > 0.64)) {
      const d = side < 0.5 ? -10 : 10; this.skip(d); clearTimeout(this.tapT);
      const f = h('div.flash', { style: d < 0 ? 'left:0' : 'right:0' }, d < 0 ? '− 10 秒' : '+ 10 秒'); root.append(f); setTimeout(() => f.remove(), 560);
    } else { const hidden = root.classList.contains('idle'), paused = this.v.paused; if (hidden) this.wake(); else this.tapT = setTimeout(() => { if (!paused) root.classList.add('idle'); }, 330); }
    this.lastTap = now;
  }
  keys(e) {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return;
    const k = { ' ': () => this.toggle(), k: () => this.toggle(), ArrowLeft: () => this.skip(-10), ArrowRight: () => this.skip(10), ArrowUp: () => { this.v.volume = Math.min(1, this.v.volume + 0.05); }, ArrowDown: () => { this.v.volume = Math.max(0, this.v.volume - 0.05); }, m: () => { this.v.muted = !this.v.muted; }, f: () => this.full(), c: () => this.panel('sub'), Escape: () => (this.pan ? this.panel(null) : history.back()) }[e.key];
    if (k) { e.preventDefault(); this.wake(); k(); }
  }
  toggle() { this.initSound(); if (this.v.paused) { if (this.stale) this.begin(this.now); else this.v.play().catch(() => {}); } else this.v.pause(); }
  skip(d) { this.seek(Math.max(0, Math.min(this.dur - 1, this.now + d))); this.wake(); }
  full() {
    const d = document;
    if (d.fullscreenElement || d.webkitFullscreenElement) return (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    const f = root.requestFullscreen || root.webkitRequestFullscreen;
    if (f) { const p = f.call(root); p?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {}); } else if (this.v.webkitEnterFullscreen) this.v.webkitEnterFullscreen();
  }
  message(text, ...acts) { this.msg?.remove(); this.spin.hidden = true; if (text) root.append(this.msg = h('div.msg', {}, h('p', {}, text), h('div.acts', {}, acts, h('button.btn', { onclick: () => history.back() }, '返回')))); }

  // ---------- 載入與跳轉 ----------
  async load(at) {
    try {
      const [info, pos] = await Promise.all([api('play', { mid: this.item.mid, caps: CAPS }), at === undefined ? api('position', { mid: this.item.mid }) : { t: at }]);
      if (this.dead) return;
      this.info = info; this.badge();
      await this.begin(this.want ?? at ?? (pos.t > 30 && pos.t < pos.d * 0.95 ? pos.t : 0));
      if (!this.dead && this.track === undefined) this.autoSub();
    } catch (e) { if (!this.dead) this.message(e.message, h('button.btn.main', { onclick: () => { this.message(); this.spin.hidden = false; this.load(at); } }, '再試一次')); }
  }
  badge() {
    const v = this.info.video, a = this.info.audio[this.audio];
    const res = v ? (v.w >= 3800 || v.h >= 2000 ? '4K' : v.w >= 1900 || v.h >= 1000 ? '1080p' : v.w >= 1270 || v.h >= 700 ? '720p' : `${v.h}p`) : '';
    this.qual.textContent = [res, v?.hdr, a?.atmos ? '杜比全景聲' : a?.channels >= 8 ? '7.1 聲道' : a?.channels >= 6 ? '5.1 聲道' : ''].filter(Boolean).join('　');
  }
  async begin(t) {
    const me = this.gen = (this.gen || 0) + 1; this.stale = false;
    this.spin.hidden = false; this.pendingT = 0; this.offset = t;
    this.hls?.destroy(); this.hls = null;
    if (this.info.mode === 'direct' && this.audio === 0) {
      this.sid = null; this.offset = 0; this.v.crossOrigin = this.info.cors === false ? null : 'anonymous'; this.v.src = this.info.url; return this.starting(t);
    }
    const s = await post('hls', { mid: this.item.mid, audio: this.audio, start: t, caps: CAPS, speed: this.speed, client: CLIENT });
    if (this.dead || me !== this.gen) return post('stop', { sid: s.sid }).catch(() => {});
    this.sid = s.sid; this.offset = s.offset; this.window = { from: 0, to: 0 };
    const local = Math.max(0, t - s.offset);
    if (nativeHLS) { this.v.src = s.url; return this.starting(local); }
    if (!Hls.isSupported()) throw new Error('這個瀏覽器太舊，請更新或改用 Chrome、Safari、Edge');
    const x = this.hls = new Hls({ startPosition: local, maxBufferLength: 40, maxMaxBufferLength: 90, backBufferLength: 60, liveDurationInfinity: false, workerPath: '/vendor/hls.worker.js' });
    let fix = 0;
    x.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal || this.dead || x !== this.hls) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && fix++ < 2) return x.recoverMediaError();
      if (d.response?.code === 404 && fix++ < 3) return this.begin(this.now);
      this.mediaError();
    });
    x.loadSource(s.url); x.attachMedia(this.v);
    return this.starting(local);
  }
  starting(local) {
    const v = this.v;
    this.pendingT = local;
    const ready = () => { if (Math.abs(v.currentTime - local) > 0.4) v.currentTime = local; this.pendingT = undefined; v.playbackRate = this.speed; v.play().then(() => this.initSound()).catch(() => { this.icons(); this.spin.hidden = true; this.wake(); }); this.icons(); };
    v.addEventListener('loadedmetadata', ready, { once: true });
  }
  async mediaError() {
    // 瀏覽器說能播、實際播不了：改由電腦轉碼再試一次
    if (!this.forced) { this.forced = true; for (const c of ['hevc', 'av1', 'eac3', 'ac3', 'mp4']) { const i = CAPS.indexOf(c); if (i >= 0) CAPS.splice(i, 1); } const t = this.now; toast('換一種方式播放…'); return this.load(t); }
    this.message('這個版本播不了，可以換一個畫質或片源試試。');
  }
  seek(t) {
    this.pokeSub(t);
    if (!this.info) { this.want = t; return; }
    if (this.info.mode === 'direct' && this.audio === 0) { this.v.currentTime = t; return; }
    const l = t - this.offset;
    const b = this.v.buffered; let inBuf = false; for (let i = 0; i < b.length; i++) if (l >= b.start(i) && l <= b.end(i)) inBuf = true;
    if (this.sid && this.pendingT === undefined && (inBuf || (l >= this.window.from && l < this.window.to - 1))) { this.v.currentTime = l; return; }
    clearTimeout(this.seekT); this.offset = t; this.pendingT = 0; this.spin.hidden = false; this.v.pause(); this.paint();
    this.seekT = setTimeout(() => this.begin(t).catch((e) => this.message(e.message)), 180); // 連按快轉只重開一次
  }
  async heartbeat() {
    if (this.dead || !this.info) return;
    if (!this.v.paused) { this.pausedAt = 0; this.remember(); } else this.pausedAt ||= Date.now();
    if (this.sid) {
      if (this.pausedAt && Date.now() - this.pausedAt > 600_000) { post('stop', { sid: this.sid }).catch(() => {}); this.stale = true; return; }
      const sid = this.sid;
      try { const r = await post('ping', { sid, t: this.v.currentTime }); if (sid !== this.sid) return; if (r.gone) this.stale = true; else this.window = r; } catch { /* 網路抖動 */ }
    }
  }
  remember() { if (this.info && this.dur && this.now > 5 && this.pendingT === undefined) post('position', { mid: this.item.mid, t: this.now, d: this.dur, title: this.item.title, poster: this.item.poster, id: this.item.id }, { keepalive: true }).catch(() => {}); }

  // ---------- 字幕 ----------
  async autoSub() {
    this.settings = await api('settings').catch(() => ({}));
    this.to = store.get('sr-to', null) || this.settings.lang || 'zh-Hant';
    const base = this.to.slice(0, 2), ok = this.info.subs.filter((s) => !s.disabled);
    const pick = ok.find((s) => s.lang === base) || ok.find((s) => s.lang === 'en') || ok[0];
    if (!pick && this.info.listen === false) this.status('這部沒有現成字幕。先下載到手機，就能即時聽寫翻譯', 7000);
    this.useSub(pick ? pick.id : this.info.audio.length && this.info.listen !== false ? 'ai' : null);
  }
  async useSub(id) {
    this.track = id; this.cues = []; this.live = false; this.status(''); clearTimeout(this.poll); const me = this.subGen = (this.subGen || 0) + 1;
    this.sync(); this.redraw(); this.bSub.classList.toggle('on', !!id);
    if (!id) return;
    if (id !== 'ai') {
      try {
        this.status('正在讀取字幕…');
        const r = await api('cues', { mid: this.item.mid, track: id });
        if (me !== this.subGen) return;
        this.status('');
        if (!r.cues.length) { if (this.info.listen === false) { toast('這條字幕是空的'); return this.useSub(null); } toast('這條字幕是空的，改用即時翻譯'); return this.useSub('ai'); }
        if (r.lang === this.to) { this.cues = r.cues.map((c) => ({ ...c, x: c.t })); this.sync(); return; }
      } catch (e) { if (me === this.subGen) this.status(e.message, 5000); return; }
    }
    this.live = true; this.pokeSub(this.now);
  }
  pokeSub(t) { if (this.live) { clearTimeout(this.poll); this.pull(t); } }
  async pull(t = this.now) {
    const me = this.subGen; let wait = 1500;
    try {
      const r = await api('live', { mid: this.item.mid, track: this.track, to: this.to, t: t.toFixed(1), audio: this.audio, src: this.src });
      if (me !== this.subGen || this.dead) return;
      const sig = r.cues.length + r.cues.filter((c) => c.x).length + (r.cues[0]?.s || 0);
      this.cues = r.cues; if (sig !== this.sig) { this.sig = sig; this.sync(); }
      this.heard = r.lang;
      if (r.error) this.status(r.error);
      else if (r.progress?.cached) this.status(`正在載入${r.progress.label}…`);
      else if (r.progress) this.status(r.progress.pct >= 100 ? `正在啟動${r.progress.label}…` : `首次使用，正在下載${r.progress.label} ${r.progress.pct}%（約 ${r.progress.mb} MB）`);
      else if (r.ahead !== null && r.ahead < 1) { this.status(this.track === 'ai' ? '正在聽寫並翻譯…' : '正在翻譯…'); wait = 700; }
      else this.status('');
    } catch (e) { if (me === this.subGen) this.status(e.message); wait = 4000; }
    if (me === this.subGen && !this.dead) { clearTimeout(this.poll); this.poll = setTimeout(() => this.pull(), this.v.paused && !this.stat.textContent ? 5000 : wait); }
  }
  status(m, ms) { clearTimeout(this.statT); this.stat.hidden = !m; this.stat.textContent = m; if (ms) this.statT = setTimeout(() => this.status(''), ms); }
  caption() {
    const t = this.now - this.delay, on = [];
    for (const c of this.cues) { if (c.s > t) break; if (c.e > t) on.push(c); }
    const show = on.slice(-3), key = show.map((c) => c.s + (c.x || '')).join() + this.pref.mode;
    if (key === this.capKey) return; this.capKey = key;
    this.cap.replaceChildren(...show.map((c) => { const m = this.pref.mode, x = c.x; if (m === 'o') return h('div', {}, h('span', {}, c.t)); if (!x) return h('div', {}, h('small', {}, h('span', {}, c.t))); return h('div', {}, h('span', {}, x), m === 'b' && x !== c.t ? h('small', {}, h('span', {}, c.t.replace(/\n/g, ' '))) : null); }));
  }
  redraw() { this.capKey = null; this.caption(); }
  /** iPhone 的系統全螢幕只認內建字幕軌，所以同步一份過去 */
  sync() {
    if (!iPhone && !document.pictureInPictureEnabled) return;
    if (!this.tt) { this.tt = this.v.addTextTrack('subtitles', '字幕', 'zh-Hant'); this.tt.mode = 'hidden'; }
    for (const c of [...(this.tt.cues || [])]) this.tt.removeCue(c);
    for (const c of this.cues.slice(0, 3000)) { const a = c.s - this.offset + this.delay; if (a + c.e - c.s > 0) this.tt.addCue(new VTTCue(Math.max(0, a), a + c.e - c.s, this.pref.mode === 'o' ? c.t : c.x || c.t)); }
  }

  // ---------- 聲音 ----------
  /** Safari 的 HLS、以及片庫不開放讀取聲音的片源，只能用原音（硬接會變成沒聲音） */
  fixedSound() { return (nativeHLS && this.sid) || this.info?.cors === false; }
  initSound() {
    if (this.pref.sound === 'raw' && !this.ctx) return; // 原音不經過任何處理
    if (this.fixedSound()) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC(); c.destination.channelCount = Math.max(2, Math.min(c.destination.maxChannelCount, this.info?.audio[this.audio]?.channels || 2)); c.destination.channelInterpretation = 'speakers';
      this.node = c.createMediaElementSource(this.v);
      const f = (type, freq, q = 0.8) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = q; return n; };
      this.fx = { low: f('lowshelf', 110), mud: f('peaking', 320), voice: f('peaking', 2600), air: f('highshelf', 9000), comp: c.createDynamicsCompressor(), gain: c.createGain() };
      const all = Object.values(this.fx); [this.node, ...all].reduce((a, b) => (a.connect(b), b)); this.fx.gain.connect(c.destination);
    }
    this.ctx.resume();
    const S = { raw: [0, 0, 0, 0, 0, 1, 1], voice: [-3, -2, 5.5, 1, -26, 2.2, 1.15], night: [-7, -1, 4, 0, -42, 6, 1.5], hall: [4.5, -1.5, 1.5, 3, -16, 1.6, 1] }[this.pref.sound];
    const { low, mud, voice, air, comp, gain } = this.fx, set = (p, x) => p.setTargetAtTime(x, this.ctx.currentTime, 0.06);
    set(low.gain, S[0]); set(mud.gain, S[1]); set(voice.gain, S[2]); set(air.gain, S[3]); set(comp.threshold, S[4]); set(comp.ratio, S[5]); set(gain.gain, S[6]);
  }

  // ---------- 面板 ----------
  panel(name) {
    const same = this.panName === name && this.pan; this.pan?.remove(); this.pan = null; this.panName = name;
    if (!name || same || !this.info) return this.wake();
    const re = () => { this.panName = null; const y = this.pan?.scrollTop; this.panel(name); if (this.pan) this.pan.scrollTop = y; };
    const opt = (label, on, fn, note, dis) => h(on ? 'button.o.on' : 'button.o', { onclick: () => { fn(); re(); }, disabled: dis, 'aria-pressed': String(!!on) }, h('span', {}, label), note ? h('small', {}, note) : null);
    const seg = (opts, cur, fn) => h('div.seg', {}, opts.map(([v, t]) => h(v === cur ? 'button.on' : 'button', { onclick: () => { fn(v); re(); }, 'aria-pressed': String(v === cur) }, t)));
    const step = (label, val, fn) => h('div.ln', {}, h('span', {}, label), h('div', {}, h('button', { 'aria-label': `${label}減少`, onclick: () => { fn(-1); re(); } }, '−'), h('output', {}, val), h('button', { 'aria-label': `${label}增加`, onclick: () => { fn(1); re(); } }, '+')));
    const pick = (label, opts, cur, fn) => h('div.ln', {}, h('label', {}, label), h('select', { 'aria-label': label, onchange: (e) => { fn(e.target.value); re(); } }, opts.map(([v, t]) => h('option', { value: v, selected: v === cur }, t))));
    const k = [], pref = (o) => { Object.assign(this.pref, o); this.save(); this.style(); this.redraw(); this.sync(); };
    if (name === 'sub') {
      const file = h('input', { type: 'file', accept: '.srt,.vtt,.ass,.ssa', hidden: true, onchange: () => this.upload(file.files[0]) });
      k.push(h('h3', {}, '字幕來源'), opt('關閉', !this.track, () => this.useSub(null)), ...this.info.subs.map((s) => opt(s.label, this.track === s.id, () => this.useSub(s.id), s.note || s.from, s.disabled)),
        opt('即時聽寫 + 翻譯', this.track === 'ai', () => this.useSub('ai'), this.track === 'ai' && this.heard ? `聽到${(SPOKEN.find((x) => x[0] === this.heard) || [0, this.heard])[1]}` : this.info.listen === false ? '下載後才能用' : '沒字幕也能看', !this.info.audio.length || this.info.listen === false),
        file, h('button.o', { onclick: () => file.click() }, h('span', {}, '新增字幕檔案…')));
      if (this.track) k.push(h('h3', {}, '顯示'), seg([['x', '譯文'], ['b', '雙語'], ['o', '原文']], this.pref.mode, (v) => pref({ mode: v })),
        pick('翻譯成', Object.entries(LANG).filter(([k]) => !this.settings?.langs || this.settings.langs.includes(k)), this.to, (v) => { this.to = v; store.set('sr-to', v); this.useSub(this.track); }),
        this.track === 'ai' ? pick('影片說的是', SPOKEN, this.src, (v) => { this.src = v; this.useSub('ai'); }) : null,
        step('大小', `${Math.round(this.pref.size * 100)}%`, (d) => pref({ size: Math.min(2, Math.max(0.6, +(this.pref.size + d * 0.1).toFixed(1))) })),
        step('高度', `${this.pref.y}%`, (d) => pref({ y: Math.min(40, Math.max(1, this.pref.y + d * 3)) })),
        step('時間', `${this.delay > 0 ? '+' : ''}${this.delay.toFixed(1)} 秒`, (d) => { this.delay = +(this.delay + d * 0.2).toFixed(1); this.redraw(); this.sync(); }),
        opt('黑色底框', this.pref.box, () => pref({ box: !this.pref.box })));
    } else if (name === 'aud') {
      const CH = (a) => (a.atmos ? '杜比全景聲' : a.channels >= 8 ? '7.1' : a.channels >= 6 ? '5.1' : a.channels === 1 ? '單聲道' : '立體聲');
      if (this.info.audio.length) k.push(h('h3', {}, '音軌'), ...this.info.audio.map((a, i) => opt(a.title || (SPOKEN.find((x) => x[0] && x[0] === ({ eng: 'en', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', rus: 'ru' })[a.lang]) || [0, a.lang || `音軌 ${i + 1}`])[1], this.audio === i, () => { if (this.audio === i) return; const t = this.now; this.audio = i; this.badge(); this.begin(t).catch((e) => this.message(e.message)); if (this.track === 'ai') this.useSub('ai'); }, `${CH(a)} ${a.codec.toUpperCase()}`)));
      const no = this.fixedSound();
      k.push(h('h3', {}, '聲音效果'), ...[['raw', '原音', '不做任何處理'], ['voice', '對白清晰', '人聲更突出'], ['night', '夜間', '爆炸聲變小，說話變大'], ['hall', '影院感', '低音與臨場感']].map(([v, t, n]) => opt(t, this.pref.sound === v, () => { this.pref.sound = v; this.save(); this.initSound(); }, n, no && v !== 'raw')));
      if (no) k.push(h('p.m', { style: 'padding:0 12px' }, '這個片源只能用原音。'));
    } else {
      if (this.item.versions?.length > 1) k.push(h('h3', {}, '畫質'), ...this.item.versions.map((v) => opt(v.label, v.mid === this.item.mid, () => { if (v.mid === this.item.mid) return; const t = this.now; this.item.mid = v.mid; this.audio = 0; this.track = undefined; this.message(); this.load(t); }, v.note)));
      k.push(h('h3', {}, '速度'), seg([[0.75, '0.75'], [1, '1'], [1.25, '1.25'], [1.5, '1.5'], [2, '2']], this.speed, (v) => { this.speed = v; this.v.playbackRate = v; this.v.preservesPitch = true; }), h('h3', {}, '畫面'), opt('填滿螢幕', root.classList.contains('fill'), () => root.classList.toggle('fill'), '裁掉黑邊'));
      const v = this.info.video, how = { direct: '原畫質播放', remux: '畫面原樣，未重新壓縮', transcode: '由電腦轉碼' }[this.info.mode];
      if (v) k.push(h('p.m', { style: 'padding:4px 12px 8px;margin:0' }, `${v.w}×${v.h} ${v.codec.toUpperCase()} · ${how}`));
    }
    root.append(this.pan = h('div.pan', {}, k)); this.wake();
  }
  async upload(f) {
    if (!f) return;
    try { const { id } = await api('upload', { mid: this.item.mid, name: f.name.replace(/\.\w+$/, '') }, f); this.info.subs.unshift({ id, label: f.name.replace(/\.\w+$/, ''), from: '你新增的' }); this.panel(null); this.useSub(id); toast('字幕已新增'); } catch (e) { toast(e.message); }
  }

  close(silent, popped) {
    if (this.dead) return;
    this.remember(); this.dead = true; this.subGen = -1; P = null;
    clearInterval(this.tick); clearInterval(this.slow); clearTimeout(this.poll); clearTimeout(this.idle); clearTimeout(this.seekT);
    this.offs.forEach((f) => f()); removeEventListener('popstate', this.onpop);
    if (this.sid) post('stop', { sid: this.sid }).catch(() => {});
    this.hls?.destroy(); this.v.pause(); this.v.removeAttribute('src'); this.v.load(); this.ctx?.close();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.body.append(document.getElementById('toast'));
    root.replaceChildren(); root.hidden = true; document.body.classList.remove('playing');
  }
}
