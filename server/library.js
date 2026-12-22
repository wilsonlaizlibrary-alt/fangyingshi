import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { settings } from './config.js';
import { parseName, norm, matchNames } from './names.js';
export { parseName, norm };

const VIDEO = /\.(mp4|m4v|mkv|webm|mov|avi|ts|m2ts|mts|wmv|flv|mpg|mpeg|ogv|3gp|vob)$/i;
export const SUBS = /\.(srt|vtt|ass|ssa)$/i;
let index = new Map();
let scannedAt = 0;

function walk(dir, depth, out) {
  if (depth > 6 || out.length > 20000) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth + 1, out);
    else if (e.isFile() && VIDEO.test(e.name)) out.push(p);
  }
}

export function scan(force = false) {
  if (!force && Date.now() - scannedAt < 30_000) return [...index.values()];
  const files = [];
  for (const d of settings.libraryDirs) walk(d, 0, files);
  const next = new Map();
  for (const p of files) {
    const id = crypto.createHash('sha1').update(p).digest('base64url').slice(0, 16);
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (st.size < 20_000) continue;
    next.set(id, { id, path: p, size: st.size, mtime: st.mtimeMs, ...parseName(p) });
  }
  index = next; scannedAt = Date.now();
  return [...index.values()];
}
export function getItem(id) { if (!index.has(id)) scan(true); return index.get(id); }

/** 同文件夹、同名开头的外挂字幕 */
export function sidecars(file) {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file)).toLowerCase();
  const out = [];
  for (const d of [dir, path.join(dir, 'Subs'), path.join(dir, 'subs')]) {
    let names; try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) if (SUBS.test(n) && (d !== dir || n.toLowerCase().startsWith(base))) {
      const p = path.join(d, n);
      if (!out.some((o) => o.path.toLowerCase() === p.toLowerCase())) out.push({ path: p, name: n, tag: n.slice(0, -path.extname(n).length).slice(d === dir ? base.length : 0).replace(/^[._\- ]+/, '') });
    }
  }
  return out;
}

export function posterFile(file) {
  const dir = path.dirname(file), base = path.basename(file, path.extname(file));
  for (const n of [`${base}.jpg`, `${base}.png`, `${base}-poster.jpg`, 'poster.jpg', 'folder.jpg', 'cover.jpg']) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export const searchLibrary = (names, year) => matchNames(scan(), names, year);
