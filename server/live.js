import crypto from 'node:crypto';
import path from 'node:path';
import { DATA, readJSON, writeJSON, settings } from './config.js';
import { pcm } from './media.js';
import { local, translate, progress } from './ai.js';
import { splitCue } from './subs.js';

const AHEAD = 240;      // 提前準備多少秒
const WINDOW = 29;      // Whisper 一次最多聽 30 秒
const jobs = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 合併已辨識的時間段 */
export function addCover(list, a, b) {
  const out = [...list, [a, b]].sort((x, y) => x[0] - y[0]), m = [];
  for (const r of out) { const l = m.at(-1); if (l && r[0] <= l[1] + 0.05) l[1] = Math.max(l[1], r[1]); else m.push([...r]); }
  return m;
}
export function nextGap(list, t, dur) {
  let at = Math.max(0, t);
  for (const [a, b] of list) { if (a > at + 0.3) return [at, a]; if (b > at) at = b; }
  return at < dur - 0.5 ? [at, dur] : null;
}

const GHOST = /^(thanks? (you )?for watching.*|(please )?(like and )?subscribe.*|thank you\.?|you|字幕.*(提供|製作|製作|組|組).*|.*amara\.org.*|ご視聴ありがとうございました.*|請不吝點贊.*|\W*|[♪♫\s]+)$/i;
/** 去掉 Whisper 在音樂和靜音處憑空編出來的句子 */
export function cleanSegments(chunks, len, loudAt) {
  const out = []; let rep = 0;
  for (const c of chunks) {
    const s = c.timestamp?.[0] ?? 0, e = Math.min(c.timestamp?.[1] ?? len, len), t = (c.text || '').trim();
    if (!t || e - s < 0.1 || !loudAt(s, e)) continue;
    if (GHOST.test(t) && (e - s > 4 || t.length > 12 || /^\W*$/.test(t))) continue;
    rep = out.length && out.at(-1).t === t ? rep + 1 : 0;
    if (rep >= 2) continue;
    out.push({ s, e, t });
  }
  return out;
}

class Job {
  constructor(o) {
    Object.assign(this, o);
    this.file = path.join(DATA, 'subs', `${o.id}.json`);
    const saved = o.cues ? null : readJSON(this.file, null);
    this.cues = o.cues || saved?.cues || [];
    this.cover = saved?.cover || [];
    this.lang = o.srcLang || saved?.lang || '';
    this.votes = {};
    this.trFile = path.join(DATA, 'subs', `${o.id}.${o.to}.${settings.engine}.json`);
    this.tr = readJSON(this.trFile, {});
    this.err = {};
    this.t = 0; this.seen = 0;
  }
  key(c) { return `${Math.round(c.s * 1000)}`; }
  alive() { return Date.now() - this.seen < 20_000; }

  poke(t) {
    this.t = t; this.seen = Date.now();
    if (this.ai && !this.asrOn) { this.asrOn = true; this.asrLoop().finally(() => { this.asrOn = false; }); }
    if (!this.mtOn) { this.mtOn = true; this.mtLoop().finally(() => { this.mtOn = false; }); }
  }

  async asrLoop() {
    while (this.alive()) {
      const gap = nextGap(this.cover, this.t - 1, this.info.duration || 6 * 3600);
      if (!gap || gap[0] > this.t + AHEAD) { await sleep(700); continue; }
      try { await this.listen(gap); this.err.asr = ''; } catch (e) { this.err.asr = e.message; await sleep(8000); }
    }
  }
  async listen([at, limit]) {
    const len = Math.min(WINDOW, limit - at);
    const audio = await pcm(this.input, this.info, this.audio, at, len);
    if (audio.length < 1600) { this.cover = addCover(this.cover, at, at + len); this.save(); return; }
    const rms = []; // 每 0.25 秒的音量
    for (let i = 0; i < audio.length; i += 4000) { let s = 0; const end = Math.min(i + 4000, audio.length); for (let j = i; j < end; j++) s += audio[j] * audio[j]; rms.push(Math.sqrt(s / (end - i))); }
    const loud = (a, b) => rms.slice(Math.floor(a * 4), Math.max(Math.ceil(b * 4), Math.floor(a * 4) + 1)).some((x) => x > 0.004);
    let end = at + len;
    if (loud(0, len)) {
      const r = await local('asr', { audio, lang: this.lang, model: settings.asrModel }, 3);
      let segs = cleanSegments(r.chunks, len, loud);
      // 語言先投票：片頭音樂常被誤判，累計夠了才定下來
      if (!this.lang && segs.length) { this.votes[r.lang] = (this.votes[r.lang] || 0) + r.conf * segs.length; if (this.votes[r.lang] > 4) this.lang = r.lang; }
      this.heard = r.lang;
      // 最後一句可能被切斷：留給下一段重新聽
      const last = segs.at(-1);
      if (last && segs.length > 1 && last.e > len - 1 && last.s > 5 && limit - at > len) { segs = segs.slice(0, -1); end = at + last.s; }
      this.cues = this.cues.filter((c) => c.e <= at || c.s >= end).concat(segs.map((c) => ({ s: +(at + c.s).toFixed(3), e: +(at + c.e).toFixed(3), t: c.t, l: r.lang })).flatMap((c) => splitCue(c).map((x) => ({ ...x, l: c.l })))).sort((a, b) => a.s - b.s);
    }
    this.cover = addCover(this.cover, at, end);
    this.save();
  }

  async mtLoop() {
    while (this.alive()) {
      const todo = this.cues.filter((c) => c.e >= this.t - 1 && c.s < this.t + AHEAD * 1.5 && this.tr[this.key(c)] === undefined);
      if (!todo.length) { await sleep(400); continue; }
      const from = this.lang || todo[0].l || 'en';
      const cloud = settings.engine === 'claude';
      const urgent = todo[0].s < this.t + 25;
      const batch = todo.filter((c) => (this.lang || c.l || 'en') === from).slice(0, cloud ? (urgent ? 20 : 50) : 1);
      const i = this.cues.indexOf(batch[0]);
      try {
        const out = await translate(batch.map((c) => c.t), { heard: this.ai, from, to: this.to, title: this.title, prio: urgent ? 1 : 4, context: this.cues.slice(Math.max(0, i - 6), i).map((c) => ({ source: c.t, translation: this.tr[this.key(c)] })) });
        batch.forEach((c, k) => { this.tr[this.key(c)] = (out[k] ?? '').trim() || c.t; });
        this.err.mt = '';
        writeJSON(this.trFile, this.tr);
      } catch (e) { this.err.mt = e.message; await sleep(8000); }
    }
  }
  save() { if (this.ai) writeJSON(this.file, { cues: this.cues, cover: this.cover, lang: this.lang }); }

  state(t) {
    const cues = this.cues.filter((c) => c.e > t - 60 && c.s < t + AHEAD * 1.5).map((c) => ({ s: c.s, e: c.e, t: c.t, x: this.tr[this.key(c)] }));
    const gap = this.ai ? nextGap(this.cover, t, this.info.duration || 6 * 3600) : null;
    const ready = this.ai ? (gap ? gap[0] : Infinity) : Infinity;
    const untr = this.cues.find((c) => c.e >= t && this.tr[this.key(c)] === undefined);
    const until = Math.min(ready, untr ? untr.s : Infinity);
    return { cues, lang: this.lang || this.heard || '', ahead: until === Infinity ? null : Math.max(0, Math.round(until - t)), progress, error: this.err.asr || this.err.mt || '' };
  }
}

export function liveJob({ mediaKey, track, audio, srcLang, forced, to, ...rest }) {
  const ai = track === 'ai';
  const base = [mediaKey, ai ? `ai:${audio}:${settings.asrModel}:${forced ? srcLang : 'auto'}` : `t:${crypto.createHash('sha1').update(JSON.stringify(rest.cues || [])).digest('hex')}`].join('|');
  const id = crypto.createHash('sha1').update(base).digest('hex').slice(0, 20);
  const key = `${id}:${to}:${settings.engine}`;
  if (!jobs.has(key)) {
    for (const [k, j] of jobs) if (!j.alive() && !j.asrOn && !j.mtOn) jobs.delete(k);
    jobs.set(key, new Job({ id, ai, audio, srcLang, to, ...rest }));
  }
  return jobs.get(key);
}
export const hasJob = (key) => jobs.has(key);
