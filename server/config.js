import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.SR_DATA || path.join(ROOT, 'data');
for (const d of ['', 'subs', 'thumbs', 'models', 'hls', 'cache']) fs.mkdirSync(path.join(DATA, d), { recursive: true });

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJSON(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const FILE = path.join(DATA, 'settings.json');
const DEFAULTS = {
  token: crypto.randomBytes(18).toString('base64url'),
  libraryDirs: [path.join(os.homedir(), process.platform === 'darwin' ? 'Movies' : 'Videos')].filter((d) => fs.existsSync(d)),
  tmdbKey: '',
  anthropicKey: '',
  claudeModel: 'claude-opus-5-6',
  engine: 'local',       // local | localfast | claude
  asrModel: 'small',     // base | small | turbo
  lang: 'zh-Hant',
  hant: false,
  region: 'TW',
  paired: false,         // 有手機連過了嗎
};
export const settings = { ...DEFAULTS, ...readJSON(FILE, {}) };
// 舊版會把預設的簡體一起存下來，分不出是不是自己選的：改成繁體一次，之後再選簡體就照選的
if (!settings.hant) { if (settings.lang === 'zh-Hans') settings.lang = 'zh-Hant'; settings.hant = true; }
writeJSON(FILE, settings);

const ENUMS = {
  claudeModel: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
  engine: ['local', 'localfast', 'claude'],
  asrModel: ['base', 'small', 'turbo'],
  lang: ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'],
};
// 會暴露電腦檔案、或涉及金鑰的設定，只允許在電腦本機上改
const LOCAL_ONLY = ['libraryDirs', 'tmdbKey', 'anthropicKey'];

export function updateSettings(patch, isLocal) {
  for (const [k, v] of Object.entries(patch)) {
    if (LOCAL_ONLY.includes(k) && !isLocal) throw Object.assign(new Error('這項設定只能在電腦上修改'), { status: 403 });
    if (ENUMS[k]) {
      if (!ENUMS[k].includes(v)) throw Object.assign(new Error(`無效的設定：${k}`), { status: 400 });
      settings[k] = v;
    } else if (k === 'region' && /^[A-Z]{2}$/.test(v)) settings.region = v;
    else if ((k === 'tmdbKey' || k === 'anthropicKey') && typeof v === 'string') settings[k] = v.trim();
    else if (k === 'libraryDirs' && Array.isArray(v)) {
      const dirs = v.map((d) => String(d).trim()).filter(Boolean).map((d) => path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir())));
      const bad = dirs.find((d) => !fs.existsSync(d) || !fs.statSync(d).isDirectory());
      if (bad) throw Object.assign(new Error(`找不到資料夾：${bad}`), { status: 400 });
      settings.libraryDirs = [...new Set(dirs)];
    }
  }
  writeJSON(FILE, settings);
}

export function markPaired() { settings.paired = true; writeJSON(FILE, settings); }

export function publicSettings(isLocal) {
  const { token, tmdbKey, anthropicKey, libraryDirs, ...rest } = settings;
  return {
    ...rest,
    hasTmdb: !!tmdbKey,
    hasClaude: !!(anthropicKey || process.env.ANTHROPIC_API_KEY),
    libraryDirs: isLocal ? libraryDirs : libraryDirs.map((d) => path.basename(d)),
    isLocal,
  };
}
