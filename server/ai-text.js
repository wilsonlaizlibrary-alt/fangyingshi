// 语音与翻译的小工具：电脑版与手机独立版共用
/** 库里没有语言检测（不指定就一律当英语），所以自己看第一个 token 的概率 */
export async function detect(asr, audio, Tensor) {
  const { input_features } = await asr.processor(audio);
  const g = asr.model.generation_config;
  const out = await asr.model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(g.decoder_start_token_id)]), [1, 1]) });
  const logits = out.logits.data, base = logits.length - out.logits.dims.at(-1);
  let best = ['en', -Infinity], sum = 0; const all = [];
  for (const [tok, id] of Object.entries(g.lang_to_id)) { const v = Number(logits[base + id]); all.push(v); if (v > best[1]) best = [tok.slice(2, -2), v]; }
  for (const v of all) sum += Math.exp(v - best[1]);
  return { lang: best[0], p: 1 / sum };
}

/** 小模型偶尔会在句尾打转；半角标点也换成中文的 */
export function tidy(t, zh) {
  t = t.replace(/(.{1,12}?)\1{3,}/gu, '$1').trim();
  if (!zh) return t;
  const H = '\\p{Script=Han}';
  return t.replace(/^["'`\s]+|["'`\s]+$/g, '').replace(new RegExp(`(?<=${H})\\s*,\\s*`, 'gu'), '，').replace(new RegExp(`(?<=${H})\\?`, 'gu'), '？').replace(new RegExp(`(?<=${H})!`, 'gu'), '！').replace(new RegExp(`(?<=${H})\\.$`, 'gu'), '。').replace(new RegExp(`(?<=${H})\\s+(?=${H})`, 'gu'), '');
}

