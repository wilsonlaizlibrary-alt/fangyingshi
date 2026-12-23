// 獨立程序：語音辨識 + 本地翻譯。單獨跑，辨識再忙也不會讓播放卡住。
import { pipeline, env, Tensor } from '@huggingface/transformers';
import path from 'node:path';
import fs from 'node:fs';
import { DATA } from './config.js';
import { detect, tidy } from './ai-text.js';

env.cacheDir = path.join(DATA, 'models');
if (process.env.HF_ENDPOINT) env.remoteHost = process.env.HF_ENDPOINT.replace(/\/?$/, '/');

const ASR = {
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
  turbo: 'onnx-community/whisper-large-v3-turbo',
};
const loaded = new Map();

async function load(task, model, opts, label) {
  const key = `${task}:${model}`;
  if (!loaded.has(key)) {
    // 同類模型只留一個，省記憶體
    for (const [k, p] of loaded) if (k.startsWith(`${task}:`) && task === 'automatic-speech-recognition') { loaded.delete(k); p.then((x) => x.dispose()).catch(() => {}); }
    const files = {}, cached = fs.existsSync(path.join(env.cacheDir, model, 'onnx'));
    process.send({ progress: { label, cached: true } });
    const p = pipeline(task, model, {
      ...opts,
      progress_callback: (e) => {
        if (e.status !== 'progress' || !e.total) return;
        files[e.file] = [e.loaded, e.total];
        const s = Object.values(files).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
        process.send({ progress: { label, cached, pct: Math.floor((s[0] / s[1]) * 100), mb: Math.round(s[1] / 1e6) } });
      },
    });
    loaded.set(key, p);
    p.then(() => process.send({ progress: null }), () => { loaded.delete(key); process.send({ progress: null }); });
  }
  return loaded.get(key);
}

const loadASR = (m) => load('automatic-speech-recognition', ASR[m] || ASR.small, { dtype: { encoder_model: m === 'turbo' ? 'q8' : 'fp32', decoder_model_merged: 'q8' } }, '語音辨識模型');

const HY = 'onnx-community/HY-MT1.5-1.8B-ONNX';
const TO = { zh: '简体中文', en: 'English', ja: 'Japanese', ko: 'Korean' };
const ops = {
  async asr({ audio, lang, model }) {
    const asr = await loadASR(model);
    let conf = 1;
    if (!lang) ({ lang, p: conf } = await detect(asr, audio, Tensor));
    const r = await asr(audio, { return_timestamps: true, language: lang, task: 'transcribe' });
    return { lang, conf, chunks: r.chunks || [] };
  },
  // 一定要逐句翻：這個庫一次塞多句時，短句會被補白乾擾，譯文瘋狂重複
  async mt({ text, from, to, fast }) {
    if (from === 'en' && to === 'zh' && fast) {
      const mt = await load('translation', 'Xenova/opus-mt-en-zh', { dtype: 'q8' }, '翻譯模型');
      const r = await mt(text, { max_new_tokens: 120 });
      return tidy(r[0].translation_text, true);
    }
    const mt = await load('text-generation', HY, { dtype: 'q4' }, '多語言翻譯模型');
    const ask = to === 'zh' ? `将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}` : `Translate the following segment into ${TO[to]}, without additional explanation.\n\n${text}`;
    const r = await mt([{ role: 'user', content: ask }], { max_new_tokens: 120, do_sample: false });
    return tidy(r[0].generated_text.at(-1).content, to === 'zh');
  },
};

process.on('message', async ({ id, op, args }) => {
  try { process.send({ id, ok: await ops[op](args) }); } catch (e) { process.send({ id, err: String(e?.message || e) }); }
});
process.on('disconnect', () => process.exit(0));
