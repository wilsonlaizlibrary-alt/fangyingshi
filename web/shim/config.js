// 手機獨立版的設定：全部只存在這台裝置上
import { kv } from '../store.js';
export const DATA = 'sr';
export const readJSON = (k, d) => kv.get(k) ?? d;
export const writeJSON = (k, v) => kv.set(k, v);
const DEFAULTS = { tmdbKey: '', anthropicKey: '', claudeModel: 'claude-opus-5-6', engine: 'local', asrModel: 'base', lang: 'zh-Hant', hant: '', region: (navigator.language.match(/-(TW|HK|CN|SG|MY|US|CA|AU|GB|JP)$/i)?.[1] || 'TW').toUpperCase() };
let saved = {}; try { saved = JSON.parse(localStorage.getItem('sr-settings')) || {}; } catch { /* 第一次使用 */ }
export const settings = { ...DEFAULTS, ...saved };
// 舊版會把預設的簡體一起存下來，分不出是不是自己選的：改成繁體一次，之後再選簡體就照選的
if (!settings.hant) { if (settings.lang === 'zh-Hans') settings.lang = 'zh-Hant'; settings.hant = '1'; }
export function updateSettings(p) { for (const k of Object.keys(DEFAULTS)) if (typeof p[k] === 'string') settings[k] = p[k].trim(); localStorage.setItem('sr-settings', JSON.stringify(settings)); }
export function publicSettings() {
  const { tmdbKey, anthropicKey, ...rest } = settings;
  return { ...rest, web: true, isLocal: true, paired: true, langs: settings.engine === 'claude' ? undefined : ['zh-Hans', 'zh-Hant', 'en'], hasTmdb: !!tmdbKey, hasClaude: !!anthropicKey, libraryDirs: [] };
}
