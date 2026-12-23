/** 字幕解析：SRT / VTT / ASS → [{s, e, t}]（秒） */
const ts = (x) => { const p = x.trim().replace(',', '.').split(':').map(Number); return p.reduce((a, b) => a * 60 + b, 0); };
const clean = (t) => t.replace(/\{\\[^}]*\}/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

export function parseSubs(text) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues = [];
  if (/^\[Events\]/m.test(text)) {
    let order = null;
    for (const l of text.split('\n')) {
      if (/^Format:/.test(l) && /Start/.test(l)) order = l.slice(7).split(',').map((x) => x.trim());
      if (!/^Dialogue:/.test(l) || !order) continue;
      const parts = l.slice(9).split(',');
      const get = (k) => parts[order.indexOf(k)];
      const body = parts.slice(order.indexOf('Text')).join(',');
      if (/\\p[1-9]/.test(body)) continue; // 向量圖形不是台詞
      const t = clean(body.replace(/\\N/gi, '\n').replace(/\\h/g, ' '));
      if (t) cues.push({ s: ts(get('Start')), e: ts(get('End')), t });
    }
  } else {
    const re = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|$(?![\s\S]))/g;
    for (const m of text.matchAll(re)) { const t = clean(m[3]); if (t) cues.push({ s: ts(m[1]), e: ts(m[2]), t }); }
  }
  return cues.filter((c) => c.e > c.s).sort((a, b) => a.s - b.s);
}

/** 字幕檔案常見 GBK / Big5 / UTF-16，猜錯就是滿屏亂碼 */
export function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* 繼續猜 */ }
  const score = (enc) => { const s = new TextDecoder(enc).decode(buf); const common = (s.match(/[的是我你不了在有人这這個个們们就说說会會]/g) || []).length; return [common - 5 * (s.match(/\uFFFD/g) || []).length, s]; };
  const best = ['gb18030', 'big5', 'shift_jis', 'euc-kr'].map(score).sort((a, b) => b[0] - a[0])[0];
  return best[0] > 0 ? best[1] : new TextDecoder('windows-1252').decode(buf);
}

const TAGS = { chi: 'zh', zho: 'zh', chs: 'zh', cht: 'zh', sc: 'zh', tc: 'zh', eng: 'en', jpn: 'ja', kor: 'ko', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', rus: 'ru', por: 'pt', tha: 'th', vie: 'vi', ara: 'ar', hin: 'hi', dut: 'nl', nld: 'nl', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', pol: 'pl', tur: 'tr' };
export const lang2 = (t) => { const x = String(t || '').toLowerCase().split(/[-_.]/)[0]; return TAGS[x] || (/^[a-z]{2}$/.test(x) ? x : ''); };

export function guessLang(cues, tag = '') {
  const s = cues.slice(0, 200).map((c) => c.t).join(' ');
  const n = (re) => (s.match(re) || []).length;
  const kana = n(/[\u3040-\u30ff]/g), han = n(/[\u4e00-\u9fff]/g), hangul = n(/[\uac00-\ud7af]/g), letters = n(/\p{L}/gu) || 1;
  if (kana / letters > 0.1) return 'ja';
  if (hangul / letters > 0.3) return 'ko';
  if (han / letters > 0.3) return 'zh';
  const cyr = n(/[\u0400-\u04ff]/g), ara = n(/[\u0600-\u06ff]/g), thai = n(/[\u0e00-\u0e7f]/g);
  if (cyr / letters > 0.3) return lang2(tag) || 'ru';
  if (ara / letters > 0.3) return 'ar';
  if (thai / letters > 0.3) return 'th';
  if (lang2(tag) && !['zh', 'ja', 'ko'].includes(lang2(tag))) return lang2(tag);
  const w = { en: /\b(the|you|and|is|that|what|it's|i'm)\b/gi, es: /\b(que|de|no|es|los|por|una|qué)\b/gi, fr: /\b(je|vous|est|les|pas|une|c'est|des)\b/gi, de: /\b(ich|und|nicht|das|ist|sie|der|ein)\b/gi, it: /\b(che|non|di|sono|una|è|il|per)\b/gi, pt: /\b(que|não|uma|você|com|para|é)\b/gi };
  return Object.entries(w).map(([k, r]) => [k, n(r)]).sort((a, b) => b[1] - a[1])[0][0];
}

/** 簡體還是繁體：看只在其中一種出現的常用字 */
export const isTraditional = (s) => (s.match(/[這個們說會來時為對學過還沒麼嗎]/g) || []).length > (s.match(/[这个们说会来时为对学过还没么吗]/g) || []).length;

/** 語音辨識的長句拆成一屏放得下的字幕 */
export function splitCue(c) {
  const cjk = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(c.t);
  const max = cjk ? 30 : 84;
  if (c.t.length <= max) return [c];
  const parts = c.t.match(cjk ? /[^。！？、，,.!?]+[。！？、，,.!?]*/g : /[^.!?,;:—]+[.!?,;:—]*\s*/g) || [c.t];
  const lines = []; let cur = '';
  for (let p of parts) {
    if (cur && (cur + p).length > max) { lines.push(cur); cur = ''; }
    while (p.length > max) { let i = cjk ? max : p.lastIndexOf(' ', max); if (i <= 0) i = max; lines.push(cur + p.slice(0, i)); cur = ''; p = p.slice(i); }
    cur += p;
  }
  if (cur.trim()) lines.push(cur);
  const total = lines.reduce((n, l) => n + l.length, 0); let at = c.s;
  return lines.map((l) => { const d = ((c.e - c.s) * l.length) / total; const r = { s: +at.toFixed(3), e: +(at + d).toFixed(3), t: l.trim() }; at += d; return r; });
}
