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
  lang: 'zh-Hans',
  region: 'TW',
  paired: false,         // 有手机连过了吗
};
export const settings = { ...DEFAULTS, ...readJSON(FILE, {}) };
writeJSON(FILE, settings);

const ENUMS = {
  claudeModel: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
  engine: ['local', 'localfast', 'claude'],
  asrModel: ['base', 'small', 'turbo'],
  lang: ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'],
};
// 会暴露电脑文件、或涉及密钥的设置，只允许在电脑本机上改
const LOCAL_ONLY = ['libraryDirs', 'tmdbKey', 'anthropicKey'];

export function updateSettings(patch, isLocal) {
  for (const [k, v] of Object.entries(patch)) {
    if (LOCAL_ONLY.includes(k) && !isLocal) throw Object.assign(new Error('这项设置只能在电脑上修改'), { status: 403 });
    if (ENUMS[k]) {
      if (!ENUMS[k].includes(v)) throw Object.assign(new Error(`无效的设置：${k}`), { status: 400 });
      settings[k] = v;
    } else if (k === 'region' && /^[A-Z]{2}$/.test(v)) settings.region = v;
    else if ((k === 'tmdbKey' || k === 'anthropicKey') && typeof v === 'string') settings[k] = v.trim();
    else if (k === 'libraryDirs' && Array.isArray(v)) {
      const dirs = v.map((d) => String(d).trim()).filter(Boolean).map((d) => path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir())));
      const bad = dirs.find((d) => !fs.existsSync(d) || !fs.statSync(d).isDirectory());
      if (bad) throw Object.assign(new Error(`找不到文件夹：${bad}`), { status: 400 });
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
