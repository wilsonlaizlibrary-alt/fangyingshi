// 開啟打包好的手機版，確認幾個主要頁面能顯示、沒有程式錯誤。用法：node smoke.mjs docs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(process.argv[2] || 'docs');
let chromium;
try { ({ chromium } = createRequire(path.join(process.cwd(), 'x.js'))('playwright')); } catch { console.error('沒有安裝 Playwright，無法自動檢查'); process.exit(2); }

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  // 和 GitHub Pages 一樣放在子目錄下，才抓得到寫死的絕對路徑
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(root, p.replace(/^\/fangyingshi\//, '/').replace(/\/$/, '/index.html'));
  if (!p.startsWith('/fangyingshi/') || !file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`, base = `${origin}/fangyingshi/`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push(`程式錯誤：${e.message}`));
page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) errors.push(`缺檔案：${r.url().slice(origin.length)}`); });
await page.route((u) => u.origin !== origin && /^https?:$/.test(u.protocol), (r) => r.abort());

for (const [name, hash] of [['首頁', '#/'], ['我的影片', '#/library'], ['設定', '#/settings']]) {
  await page.goto(base + hash);
  const ok = await page.waitForFunction(() => document.querySelector('#view')?.innerText.trim().length > 10, null, { timeout: 10000 }).then(() => true, () => false);
  if (!ok) errors.push(`${name}是空白的`);
  console.log(`${name}：${ok ? '有內容' : '空白'}`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${hash.slice(2) || 'home'}.png`) });
}
await browser.close();
server.close();
for (const e of new Set(errors)) console.log('FAIL', e);
console.log(errors.length ? '有問題' : 'OK');
process.exit(errors.length ? 1 : 0);
