import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ffmpegStatic from 'ffmpeg-static';
import { DATA } from './config.js';
import { UA } from './net.js';

export const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';
const isURL = (s) => /^https?:\/\//i.test(s);

/** 輸入參數：網路片源不準再去讀本機檔案 */
export function inputArgs(input) {
  return isURL(input)
    ? ['-protocol_whitelist', 'http,https,tcp,tls,crypto,httpproxy', '-user_agent', UA, '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-i', input]
    : ['-protocol_whitelist', 'file,crypto,data', '-i', input];
}

export function run(args, { timeout = 60000, maxBuffer = 64 << 20 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = []; let size = 0, err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (d) => { size += d.length; if (size > maxBuffer) p.kill('SIGKILL'); else out.push(d); });
    p.stderr.on('data', (d) => { if (err.length < 200_000) err += d; });
    p.on('error', reject);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out: Buffer.concat(out), err }); });
  });
}

// ---------- 分析影片 ----------
export function parseProbe(text) {
  const dur = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const info = {
    format: (text.match(/Input #0, (.+?), from/) || [])[1] || '',
    duration: dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0,
    video: null, audio: [], subs: [],
  };
  const lines = text.split(/\r?\n/);
  let last = null;
  for (const l of lines) {
    const m = l.match(/^\s*Stream #0:(\d+)(?:\[0x[\da-f]+\])?(?:\((\w+)\))?: (Video|Audio|Subtitle): (.*)$/);
    if (m) {
      const [, index, lang, type, rest] = m;
      const codec = rest.match(/^([\w]+)/)[1];
      last = { index: +index, lang: lang && lang !== 'und' ? lang : '', codec, isDefault: /\(default\)/.test(rest) };
      if (type === 'Video') {
        if (/attached pic/.test(rest)) { last = null; continue; }
        const dim = rest.match(/, (\d{2,5})x(\d{2,5})/);
        Object.assign(last, {
          w: dim ? +dim[1] : 0, h: dim ? +dim[2] : 0,
          pix: (rest.match(/\b(yuvj?\d{3}p(?:\d+le)?|p010le|nv12|gbrp\w*)/) || [])[1] || '',
          fps: +(rest.match(/([\d.]+) fps/) || [])[1] || 0,
          hdr: /smpte2084/.test(rest) ? 'HDR10' : /arib-std-b67/.test(rest) ? 'HLG' : '',
          interlaced: /top first|bottom first|top coded|bottom coded/.test(rest),
        });
        if (!info.video) info.video = last;
      } else if (type === 'Audio') {
        const layout = (rest.match(/Hz, ([^,]+)/) || [])[1] || '';
        Object.assign(last, {
          layout, atmos: /Atmos/.test(rest), profile: (rest.match(/^\w+ \(([^)]+)\)/) || [])[1] || '',
          channels: /mono/.test(layout) ? 1 : /7\.1/.test(layout) ? 8 : /6\.1/.test(layout) ? 7 : /5\.1/.test(layout) ? 6 : /5\.0/.test(layout) ? 5 : /quad|4\.0/.test(layout) ? 4 : +(layout.match(/^(\d+) channels/) || [])[1] || 2,
        });
        info.audio.push(last);
      } else {
        last.text = /^(subrip|ass|ssa|mov_text|webvtt|text)$/.test(codec);
        info.subs.push(last);
      }
      continue;
    }
    const t = l.match(/^\s+title\s*: (.+)$/);
    if (t && last && !last.title) last.title = t[1].trim();
    if (/DOVI configuration record/.test(l) && info.video) info.video.hdr = 'Dolby Vision';
  }
  return info;
}

const probes = new Map();
export async function probe(input) {
  let key = input;
  if (!isURL(input)) key += fs.statSync(input).mtimeMs;
  if (probes.has(key)) return probes.get(key);
  const { err } = await run(['-probesize', '20M', '-analyzeduration', '20M', ...inputArgs(input)], { timeout: 45000 });
  const info = parseProbe(err);
  if (!info.video && !info.audio.length) {
    throw Object.assign(new Error(isURL(input) ? '打不開這個片源（連結失效、需要登入，或網路不通）' : '這個檔案打不開，可能已損壞'), { status: 502 });
  }
  if (probes.size > 300) probes.clear();
  probes.set(key, info);
  return info;
}

// ---------- 決定怎麼播 ----------
/** direct = 原檔直送；remux = 畫面原樣、只換包裝/聲音；transcode = 瀏覽器不支援的畫面才重新編碼 */
export function plan(info, caps, audioIdx = 0) {
  const v = info.video, a = info.audio[audioIdx];
  const has = (c) => caps.includes(c);
  const eightBit = !v || !/(10|12)le|422|444|gbr/.test(v.pix);
  const videoOK = !v || (v.codec === 'h264' ? eightBit && !v.interlaced : v.codec === 'hevc' ? has('hevc') : v.codec === 'av1' ? has('av1') : v.codec === 'vp9' ? has('vp9') : v.codec === 'vp8');
  const audioCopy = !a || ['aac', 'mp3'].includes(a.codec) || (a.codec === 'ac3' && has('ac3')) || (a.codec === 'eac3' && has('eac3')) || (a.codec === 'flac' && has('flac')) || (a.codec === 'opus' && has('opus'));
  const mp4 = /mp4|mov/.test(info.format), webm = /webm/.test(info.format) && v && /^(vp8|vp9|av1)$/.test(v.codec) && (!a || /^(opus|vorbis)$/.test(a.codec));
  const direct = videoOK && audioIdx === 0 && has(webm ? 'webm' : 'mp4') && ((mp4 && audioCopy && v?.codec !== 'vp8') || webm);
  // VP8 不能裝進 fMP4；原片源不是 direct 時必須重編碼
  const mode = direct ? 'direct' : videoOK && v?.codec !== 'vp8' ? 'remux' : 'transcode';
  return { mode, audioCopy };
}

let encoder;
async function pickEncoder() {
  if (encoder) return encoder;
  const candidates = process.platform === 'darwin' ? ['h264_videotoolbox'] : process.platform === 'win32' ? ['h264_nvenc', 'h264_qsv', 'h264_amf'] : ['h264_nvenc'];
  for (const c of candidates) {
    const r = await run(['-v', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:d=0.2', '-c:v', c, '-f', 'null', '-'], { timeout: 8000 });
    if (r.code === 0) return (encoder = c);
  }
  return (encoder = 'libx264');
}

function encodeArgs(v, enc) {
  const h = Math.min(v.h || 1080, enc === 'libx264' ? 1080 : 2160);
  const f = [];
  if (v.interlaced) f.push('yadif');
  if (v.h > h) f.push(`scale=-2:${h}:flags=lanczos`);
  if (v.hdr && v.hdr !== 'Dolby Vision') f.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
  f.push('format=yuv420p');
  const mbps = h > 1080 ? 40 : h > 720 ? 16 : 8;
  return ['-vf', f.join(','), '-c:v', enc,
    ...(enc === 'libx264' ? ['-preset', 'veryfast', '-crf', '18', '-maxrate', `${mbps}M`, '-bufsize', `${mbps * 2}M`] : ['-b:v', `${mbps}M`]),
    '-profile:v', 'high', '-force_key_frames', 'expr:gte(t,n_forced*4)'];
}

/** 不重新編碼時只能從關鍵幀開始，先問出真正的起點，字幕和進度才對得準 */
export async function keyframeBefore(input, t) {
  if (t < 0.5) return 0;
  const { out } = await run(['-v', 'error', '-ss', t.toFixed(3), '-noaccurate_seek', '-copyts', ...inputArgs(input), '-map', '0:v:0', '-c', 'copy', '-frames:v', '1', '-f', 'framecrc', '-'], { timeout: 30000 });
  const s = out.toString();
  const tb = s.match(/#tb 0: (\d+)\/(\d+)/), p = s.match(/^0,\s*-?\d+,\s*(-?\d+)/m);
  if (!tb || !p) return t;
  const at = (+p[1] * +tb[1]) / +tb[2];
  return at >= 0 && at <= t + 1 ? at : t;
}

// ---------- HLS 會話 ----------
// 不能一口氣把整部 4K 片轉完，會塞滿硬碟。Mac / Linux：領先太多就暫停 ffmpeg，看近了再繼續。
// Windows 不能暫停程序，改用 ffmpeg 自己的限速（Mac 版 ffmpeg 6.0 沒有起步加速，所以不能全用這招）
const PAUSABLE = process.platform !== 'win32';
const LEAD = 150;
let burst;
async function pace(speed) {
  if (PAUSABLE) return [];
  burst ??= (await run(['-h', 'long'])).out.includes('readrate_initial_burst');
  return burst ? ['-readrate', String(Math.max(1.3, speed * 1.2)), '-readrate_initial_burst', '120'] : [];
}
function produced(s) {
  try { return [...fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8').matchAll(/#EXTINF:([\d.]+)/g)].reduce((n, m) => n + +m[1], 0); } catch { return 0; }
}
function throttle(s) {
  if (!PAUSABLE || s.done) return;
  const lead = produced(s) - s.t;
  if (!s.held && lead > LEAD) { s.held = true; s.proc.kill('SIGSTOP'); }
  else if (s.held && lead < LEAD * 0.6) { s.held = false; s.proc.kill('SIGCONT'); }
}
const sessions = new Map();
fs.rmSync(path.join(DATA, 'hls'), { recursive: true, force: true });
fs.mkdirSync(path.join(DATA, 'hls'), { recursive: true });

export async function startHLS(input, info, { audio = 0, start = 0, caps = [], speed = 1, client = '' }) {
  for (const s of sessions.values()) if (client && s.client === client) stopHLS(s.id); // 一台裝置只留一條
  const { mode, audioCopy } = plan(info, caps, audio);
  const transcode = mode === 'transcode';
  start = Math.max(0, start);
  const offset = transcode ? start : await keyframeBefore(input, start);
  const id = crypto.randomBytes(9).toString('base64url');
  const dir = path.join(DATA, 'hls', id);
  fs.mkdirSync(dir, { recursive: true });
  const a = info.audio[audio];
  const args = ['-v', 'error', ...(await pace(speed))];
  // 必須和 keyframeBefore 用同一個 -ss：若改傳關鍵幀時間，舍入誤差會再往前退一格
  if (offset > 0) args.push('-ss', start.toFixed(3));
  if (!transcode) args.push('-noaccurate_seek');
  args.push(...inputArgs(input));
  if (info.video) args.push('-map', `0:${info.video.index}`);
  if (a) args.push('-map', `0:${a.index}`);
  if (info.video) args.push(...(transcode ? encodeArgs(info.video, await pickEncoder()) : ['-c:v', 'copy', ...(info.video.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]));
  if (a) {
    const surround = a.channels >= 6;
    args.push(...(audioCopy && a.codec !== 'mp3' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-ac', surround ? '6' : a.channels === 1 ? '1' : '2', '-b:a', surround ? '640k' : '256k', '-ar', '48000']));
  }
  args.push('-sn', '-dn', '-map_chapters', '-1', '-max_muxing_queue_size', '4096', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event',
    '-hls_segment_type', 'fmp4', '-hls_flags', 'independent_segments+temp_file', '-hls_segment_filename', path.join(dir, 's%05d.m4s'), path.join(dir, 'index.m3u8'));
  const proc = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  const s = { id, dir, proc, client, seen: Date.now(), err: '', done: false, from: 0, mode, t: 0, held: false };
  s.timer = setInterval(() => throttle(s), 250);
  proc.stderr.on('data', (d) => { s.err = (s.err + d).slice(-4000); });
  proc.on('error', (e) => { s.err = e.message; s.done = true; });
  proc.on('close', () => { s.done = true; clearInterval(s.timer); });
  sessions.set(id, s);
  const t0 = Date.now();
  const list = path.join(dir, 'index.m3u8');
  // 先備好幾段再交給播放器：只有一段時，瀏覽器會等好幾秒才回來看有沒有新的
  const segments = () => { try { const x = fs.readFileSync(list, 'utf8'); return x.includes('#EXT-X-ENDLIST') ? 99 : (x.match(/#EXTINF/g) || []).length; } catch { return 0; } };
  let first = 0;
  for (let n = 0; n < 3; n = segments()) {
    if (n && !first) first = Date.now();
    if (first && Date.now() - first > 6000) break;
    if (s.done && !fs.existsSync(list)) { stopHLS(id); console.error('[hls]', s.err); throw Object.assign(new Error('這個片源無法轉換播放'), { status: 502 }); }
    if (Date.now() - t0 > 45000) { stopHLS(id); throw Object.assign(new Error('片源響應太慢，請換一個版本試試'), { status: 504 }); }
    await new Promise((r) => setTimeout(r, 80));
  }
  return { sid: id, offset, mode };
}

export function hlsFile(id, name) {
  const s = sessions.get(id);
  if (!s || !/^(index\.m3u8|init\.mp4|s\d{5}\.m4s)$/.test(name)) return null;
  s.seen = Date.now();
  return path.join(s.dir, name);
}

/** 客戶端定期報告位置：順手刪掉早就看過的片段，避免 4K 片塞滿硬碟 */
export function pingHLS(id, t) {
  const s = sessions.get(id);
  if (!s) return { gone: true };
  s.seen = Date.now();
  s.t = t;
  let at = 0, end = 0;
  try {
    const txt = fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8');
    for (const m of txt.matchAll(/#EXTINF:([\d.]+),[^\n]*\n(s\d{5}\.m4s)/g)) {
      const next = end + +m[1];
      if (next < t - 120) { fs.rmSync(path.join(s.dir, m[2]), { force: true }); at = next; }
      end = next;
    }
  } catch { /* 播放列表正在寫入，下次再看 */ }
  s.from = Math.max(s.from, at);
  return { from: s.from, to: end, done: s.done };
}
export function stopHLS(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  const rm = () => fs.rm(s.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
  if (s.done) rm(); else { s.proc.once('close', rm); s.proc.kill('SIGKILL'); }
}
setInterval(() => { for (const s of sessions.values()) if (Date.now() - s.seen > 180_000) stopHLS(s.id); }, 30_000).unref();
export function stopAll() { for (const id of [...sessions.keys()]) stopHLS(id); }

// ---------- 取聲音給語音辨識 ----------
export async function pcm(input, info, audioIdx, start, dur) {
  const a = info.audio[audioIdx];
  if (!a) throw Object.assign(new Error('這部影片沒有聲音，無法辨識字幕'), { status: 400 });
  // 環繞聲的對白集中在中置聲道，加重它能明顯提高辨識率
  const pan = a.channels >= 6 ? ['-af', 'pan=mono|c0=0.8*FC+0.2*FL+0.2*FR'] : ['-ac', '1'];
  const { out, code, err } = await run(['-v', 'error', '-ss', start.toFixed(3), '-t', dur.toFixed(3), ...inputArgs(input), '-map', `0:${a.index}`, ...pan, '-ar', '16000', '-f', 'f32le', '-'], { timeout: 60000 });
  if (code !== 0 && !out.length) throw new Error(`讀取聲音失敗：${err.slice(-200)}`);
  const n = out.length >> 2;
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + n * 4));
}

export async function thumbnail(input, at, file) {
  await run(['-v', 'error', '-ss', String(at), ...inputArgs(input), '-map', '0:v:0', '-frames:v', '1', '-vf', 'thumbnail=24,scale=640:-2', '-q:v', '4', '-y', file], { timeout: 30000 });
  return fs.existsSync(file);
}
