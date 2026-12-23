import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { claudeTranslate } from './claude.js';
import * as OpenCC from 'opencc-js';
import { settings } from './config.js';

// ---------- 本地 AI 程序，一次只做一件事，離播放點近的先做 ----------
let child, busy = null, seq = 0;
const queue = [];
export let progress = null;

function worker() {
  if (child) return child;
  child = fork(process.env.SR_AI_WORKER || fileURLToPath(new URL('./ai-worker.js', import.meta.url)), [], { serialization: 'advanced' });
  child.on('message', (m) => {
    if ('progress' in m) { progress = m.progress; return; }
    if (!busy || m.id !== busy.id) return;
    const j = busy; busy = null;
    if (m.err) j.reject(new Error(friendly(m.err))); else j.resolve(m.ok);
    pump();
  });
  child.on('exit', () => {
    child = null; progress = null;
    if (busy) { const j = busy; busy = null; j.reject(new Error('AI 程序意外退出，可能是記憶體不足；可在設定裡換成「快速」模型')); }
    pump();
  });
  return child;
}
function friendly(e) {
  if (/fetch|ENOTFOUND|ECONN|network|Could not locate|Unauthorized|Forbidden|status/i.test(e)) return 'AI 模型下載失敗，請檢查電腦的網路（需要連上 huggingface.co）';
  return e.slice(0, 200);
}
function pump() {
  if (busy || !queue.length) return;
  queue.sort((a, b) => a.prio - b.prio || a.id - b.id);
  busy = queue.shift();
  worker().send({ id: busy.id, op: busy.op, args: busy.args });
}
export function local(op, args, prio = 5) {
  return new Promise((resolve, reject) => { queue.push({ id: ++seq, op, args, prio, resolve, reject }); pump(); });
}
export function stopAI() { child?.kill(); }

// ---------- 翻譯 ----------
const s2t = OpenCC.Converter({ from: 'cn', to: 'twp' });
const t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
export const toHant = (s) => s2t(s);
export const toHans = (s) => t2s(s);

export async function translate(texts, { from, to, context = [], title = '', prio = 5 }) {
  if (from === 'zh' || from === 'yue') {
    if (to === 'zh-Hant') return texts.map(toHant);
    if (to === 'zh-Hans') return texts.map(toHans);
  }
  if (from === to) return texts;
  if (settings.engine === 'claude') return claudeTranslate(Anthropic, settings.anthropicKey ? new Anthropic({ apiKey: settings.anthropicKey }) : new Anthropic(), texts, { to, context, title, model: settings.claudeModel });
  const out = [];
  for (const t of texts) out.push(await local('mt', { text: t.replace(/\n/g, ' '), from, to: to.slice(0, 2), fast: settings.engine === 'localfast' }, prio));
  return to === 'zh-Hant' ? out.map(toHant) : out;
}
