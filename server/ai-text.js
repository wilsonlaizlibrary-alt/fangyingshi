// 語音與翻譯的小工具：電腦版與手機獨立版共用
/** 庫裡沒有語言檢測（不指定就一律當英語），所以自己看第一個 token 的機率 */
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

/** 小模型偶爾會在句尾打轉；半形標點也換成中文的 */
export function tidy(t, zh) {
  t = t.replace(/(.{1,12}?)\1{3,}/gu, '$1').trim();
  if (!zh) return t;
  const H = '\\p{Script=Han}';
  return t.replace(/^["'`\s]+|["'`\s]+$/g, '').replace(new RegExp(`(?<=${H})\\s*,\\s*`, 'gu'), '，').replace(new RegExp(`(?<=${H})\\?`, 'gu'), '？').replace(new RegExp(`(?<=${H})!`, 'gu'), '！').replace(new RegExp(`(?<=${H})\\.$`, 'gu'), '。').replace(new RegExp(`(?<=${H})\\s+(?=${H})`, 'gu'), '');
}

