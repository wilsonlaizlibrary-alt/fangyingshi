import Anthropic from '@anthropic-ai/sdk';
import * as OpenCC from 'opencc-js';
import { settings } from './config.js';
import { claudeTranslate } from '../../server/claude.js';

let worker, busy = null, seq = 0; const queue = [];
export let progress = null;
function start() {
  if (worker) return worker;
  worker = new Worker('./ai-worker.js', { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    if ('progress' in m) { progress = m.progress; return; }
    if (!busy || m.id !== busy.id) return;
    const j = busy; busy = null; if (m.err) j.reject(new Error(friendly(m.err))); else j.resolve(m.ok); pump();
  };
  worker.onerror = (e) => { e.preventDefault(); worker.terminate(); worker = null; progress = null; if (busy) { busy.reject(new Error('字幕引擎中斷，可能是手機記憶體不足；可到設定換成「快速」')); busy = null; } pump(); };
  return worker;
}
const friendly = (e) => (/fetch|network|load failed|locate/i.test(e) ? '字幕模型還沒下載好，請連上網路再試' : e.slice(0, 160));
function pump() { if (busy || !queue.length) return; queue.sort((a, b) => a.prio - b.prio || a.id - b.id); busy = queue.shift(); start().postMessage({ id: busy.id, op: busy.op, args: busy.args }); }
export function local(op, args, prio = 5) {
  // 手機上只有「英→中」的小翻譯模型；其他語言讓聽寫模型直接寫成英文
  if (op === 'asr') args = { ...args, viaEnglish: settings.engine === 'local' };
  return new Promise((resolve, reject) => { queue.push({ id: ++seq, op, args, prio, resolve, reject }); pump(); });
}
const s2t = OpenCC.Converter({ from: 'cn', to: 'twp' }), t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
export const toHant = (s) => s2t(s), toHans = (s) => t2s(s);

export async function translate(texts, { from, to, context = [], title = '', prio = 5, heard = false }) {
  const zh = from === 'zh' || from === 'yue';
  if (zh && to === 'zh-Hant') return texts.map(toHant);
  if (zh && to === 'zh-Hans') return texts.map(toHans);
  if (from === to) return texts;
  if (settings.engine === 'claude') {
    if (!settings.anthropicKey) throw new Error('還沒有設定 Claude 金鑰');
    return claudeTranslate(Anthropic, new Anthropic({ apiKey: settings.anthropicKey, dangerouslyAllowBrowser: true }), texts, { to, context, title, model: settings.claudeModel });
  }
  if (heard && !zh) { from = 'en'; if (to === 'en') return texts; }
  if (from !== 'en') throw new Error('手機上只能翻譯英文字幕；這種語言請到設定改用 Claude');
  const out = [];
  for (const t of texts) out.push(await local('mt', { text: t.replace(/\n/g, ' ') }, prio));
  return to === 'zh-Hant' ? out.map(toHant) : out;
}
