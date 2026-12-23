// 打开打包好的手机版，确认几个主要页面能显示、没有程序错误。用法：node smoke.mjs docs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(process.argv[2] || 'docs');
let chromium;
try { ({ chromium } = createRequire(path.join(process.cwd(), 'x.js'))('playwright')); } catch { console.error('没有安装 Playwright，无法自动检查'); process.exit(2); }

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  // 和 GitHub Pages 一样放在子目录下，才抓得到写死的绝对路径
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
page.on('pageerror', (e) => errors.push(`程序错误：${e.message}`));
page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) errors.push(`缺文件：${r.url().slice(origin.length)}`); });
await page.route((u) => u.origin !== origin && /^https?:$/.test(u.protocol), (r) => r.abort());

for (const [name, hash] of [['首页', '#/'], ['我的影片', '#/library'], ['设置', '#/settings']]) {
  await page.goto(base + hash);
  const ok = await page.waitForFunction(() => document.querySelector('#view')?.innerText.trim().length > 10, null, { timeout: 10000 }).then(() => true, () => false);
  if (!ok) errors.push(`${name}是空白的`);
  console.log(`${name}：${ok ? '有内容' : '空白'}`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${hash.slice(2) || 'home'}.png`) });
}
await browser.close();
server.close();
for (const e of new Set(errors)) console.log('FAIL', e);
console.log(errors.length ? '有问题' : 'OK');
process.exit(errors.length ? 1 : 0);
