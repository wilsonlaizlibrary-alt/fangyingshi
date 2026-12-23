import { pipeline, env, Tensor } from '@huggingface/transformers';
import { detect, tidy } from '../server/ai-text.js';
env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('./ort/', self.location.href).href;
env.backends.onnx.wasm.numThreads = 1; // 靜態網站開不了多執行緒；有顯示卡加速時影響不大
const ASR = { tiny: 'onnx-community/whisper-tiny', base: 'onnx-community/whisper-base', small: 'onnx-community/whisper-small' };
let gpu; const hasGPU = async () => (gpu ??= !!(await navigator.gpu?.requestAdapter().catch(() => null)));
const loaded = new Map();
function load(key, task, model, opts, label) {
  if (!loaded.has(key)) {
    const files = {}; let sent = -1;
    const p = pipeline(task, model, { ...opts, progress_callback: (e) => {
      if (e.status !== 'progress' || !e.total) return;
      files[e.file] = [e.loaded, e.total];
      const s = Object.values(files).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]), pct = Math.floor((s[0] / s[1]) * 100);
      if (pct !== sent) { sent = pct; postMessage({ progress: { label, pct, mb: Math.round(s[1] / 1e6) } }); }
    } });
    loaded.set(key, p);
    p.then(() => postMessage({ progress: null }), () => { loaded.delete(key); postMessage({ progress: null }); });
  }
  return loaded.get(key);
}
async function asrPipe(m) {
  const id = ASR[m] || ASR.base;
  if (await hasGPU()) { try { return await load(`asr:${m}:gpu`, 'automatic-speech-recognition', id, { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }, '語音辨識模型'); } catch (e) { if (/fetch|network/i.test(e.message)) throw e; gpu = false; } }
  return load(`asr:${m}`, 'automatic-speech-recognition', id, { device: 'wasm', dtype: 'q8' }, '語音辨識模型');
}
const ops = {
  async asr({ audio, lang, model, viaEnglish }) {
    const run = async () => {
      const asr = await asrPipe(model); let conf = 1, l = lang;
      if (!l) ({ lang: l, p: conf } = await detect(asr, audio, Tensor));
      const r = await asr(audio, { return_timestamps: true, language: l, task: viaEnglish && !['en', 'zh', 'yue'].includes(l) ? 'translate' : 'transcribe' });
      return { lang: l, conf, chunks: r.chunks || [] };
    };
    try { return await run(); } catch (e) { if (!gpu || /fetch|network/i.test(e.message)) throw e; gpu = false; return run(); } // 顯示卡出錯就退回一般運算
  },
  async mt({ text }) {
    const mt = await load('mt', 'translation', 'Xenova/opus-mt-en-zh', { device: 'wasm', dtype: 'q8' }, '翻譯模型');
    return tidy((await mt(text, { max_new_tokens: 120 }))[0].translation_text, true);
  },
};
onmessage = async ({ data: { id, op, args } }) => { try { postMessage({ id, ok: await ops[op](args) }); } catch (e) { postMessage({ id, err: String(e?.message || e) }); } };
