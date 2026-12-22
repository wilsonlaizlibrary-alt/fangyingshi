// 手机独立版的设置：全部只存在这台设备上
import { kv } from '../store.js';
export const DATA = 'sr';
export const readJSON = (k, d) => kv.get(k) ?? d;
export const writeJSON = (k, v) => kv.set(k, v);
const DEFAULTS = { tmdbKey: '', anthropicKey: '', claudeModel: 'claude-opus-5-6', engine: 'local', asrModel: 'base', lang: /^zh-(tw|hk|mo|hant)/i.test(navigator.language) ? 'zh-Hant' : 'zh-Hans', region: (navigator.language.match(/-(TW|HK|CN|SG|MY|US|CA|AU|GB|JP)$/i)?.[1] || 'TW').toUpperCase() };
let saved = {}; try { saved = JSON.parse(localStorage.getItem('sr-settings')) || {}; } catch { /* 第一次使用 */ }
export const settings = { ...DEFAULTS, ...saved };
export function updateSettings(p) { for (const k of Object.keys(DEFAULTS)) if (typeof p[k] === 'string') settings[k] = p[k].trim(); localStorage.setItem('sr-settings', JSON.stringify(settings)); }
export function publicSettings() {
  const { tmdbKey, anthropicKey, ...rest } = settings;
  return { ...rest, web: true, isLocal: true, paired: true, langs: settings.engine === 'claude' ? undefined : ['zh-Hans', 'zh-Hant', 'en'], hasTmdb: !!tmdbKey, hasClaude: !!anthropicKey, libraryDirs: [] };
}
