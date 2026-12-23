// 直接在手機上讀影片：取聲音給聽寫、分析格式、把 MKV 換成手機能播的 MP4
import { Input, BlobSource, UrlSource, ALL_FORMATS, AudioBufferSink, Output, Mp4OutputFormat, StreamTarget, Conversion, canEncodeAudio } from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { registerAc3Decoder } from '@mediabunny/ac3';
registerAc3Decoder();
let aac;
const inputs = new Map();
export function openInput(src) {
  if (!inputs.has(src)) { if (inputs.size > 2) { const [k, v] = inputs.entries().next().value; v.dispose?.(); inputs.delete(k); } inputs.set(src, new Input({ source: typeof src === 'string' ? new UrlSource(src) : new BlobSource(src), formats: ALL_FORMATS })); }
  return inputs.get(src);
}
export async function probe(src) {
  const inp = openInput(src), v = await inp.getPrimaryVideoTrack(), audio = await inp.getAudioTracks();
  return {
    format: (await inp.getFormat())?.name || '', duration: await inp.computeDuration(),
    video: v && { w: v.displayWidth, h: v.displayHeight, codec: v.codec || '?', hdr: '', param: await v.getCodecParameterString().catch(() => '') },
    audio: audio.map((a) => ({ codec: a.codec || '?', channels: a.numberOfChannels, lang: a.languageCode === 'und' ? '' : a.languageCode })), subs: [],
  };
}
export async function pcm(src, info, idx, start, dur) {
  const t = (await openInput(src).getAudioTracks())[idx];
  if (!t) throw new Error('這部影片沒有聲音，無法辨識字幕');
  if (!(await t.canDecode())) throw new Error('這台手機讀不了這種聲音格式，請更新系統後再試');
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(dur * 16000)), 16000);
  for await (const { buffer, timestamp } of new AudioBufferSink(t).buffers(start, start + dur)) {
    const n = ctx.createBufferSource(); n.buffer = buffer; n.connect(ctx.destination);
    const at = timestamp - start; if (at >= 0) n.start(at); else n.start(0, -at);
  }
  return (await ctx.startRendering()).getChannelData(0);
}
/** 畫面原樣搬過去，只在需要時重做聲音 */
export async function toMp4(blob, handle, onProgress, onStart) {
  // 有些手機瀏覽器沒有內建 AAC 編碼；沒有就用自帶的，5.1 聲道才留得住
  aac ??= canEncodeAudio('aac', { numberOfChannels: 6, sampleRate: 48000, quality: undefined }).catch(() => false).then((ok) => { if (!ok) registerAacEncoder(); });
  await aac;
  const w = await handle.createWritable();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(w, { chunked: true }) });
  try {
    const c = await Conversion.init({ input, output, showWarnings: false, audio: { codec: 'aac' } });
    if (!c.isValid || c.discardedTracks.some((d) => d.track.type === 'video')) throw new Error('這台手機處理不了這個影片格式');
    c.onProgress = onProgress; onStart?.(() => c.cancel());
    await c.execute();
    return { mute: c.discardedTracks.some((d) => d.track.type === 'audio') && !c.utilizedTracks.some((t) => t.type === 'audio') };
  } catch (e) { await w.abort().catch(() => {}); throw e; } finally { input.dispose?.(); }
}
