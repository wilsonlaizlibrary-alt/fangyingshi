// 产生手机独立版：纯静态档案，放到任何 https 网站就能用
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const R = path.resolve(import.meta.dirname, '..'), O = process.argv[2] || path.join(R, 'dist'), W = path.join(R, 'web');
fs.mkdirSync(path.join(O, 'ort'), { recursive: true }); fs.mkdirSync(path.join(O, 'vendor/files'), { recursive: true });
const swap = { name: 'swap', setup(b) {
  b.onResolve({ filter: /.*/ }, (a) => {
    const from = path.relative(R, a.importer).split(path.sep)[0], base = path.basename(a.path);
    if (a.path === '/vendor/hls.mjs') return { path: path.join(W, 'shim/hls.js') };
    if (/^node:(crypto|path)$/.test(a.path)) return { path: path.join(W, 'shim/node.js') };
    if (from === 'public' && /^\.\/(lib|own)\.js$/.test(a.path)) return { path: path.join(W, base) };
    if (from === 'server' && /^\.\/(config|net|img|library|ai|media)\.js$/.test(a.path)) return { path: path.join(W, 'shim', base) };
  });
} };
const opt = { bundle: true, format: 'esm', minify: true, target: ['es2022', 'safari17'], plugins: [swap], logLevel: 'warning', legalComments: 'none' };
await build({ ...opt, entryPoints: [path.join(R, 'public/app.js')], outfile: path.join(O, 'app.js') });
await build({ ...opt, entryPoints: [path.join(W, 'ai-worker.js')], outfile: path.join(O, 'ai-worker.js') });
const cp = (a, b) => fs.copyFileSync(path.join(R, a), path.join(O, b));
for (const f of fs.readdirSync(path.join(R, 'node_modules/onnxruntime-web/dist'))) if (/^ort-wasm-simd-threaded(\.asyncify)?\.(mjs|wasm)$/.test(f)) cp(`node_modules/onnxruntime-web/dist/${f}`, `ort/${f}`);
const F = 'node_modules/@fontsource/noto-serif-sc';
fs.writeFileSync(path.join(O, 'vendor/font.css'), fs.readFileSync(path.join(R, F, '700.css'), 'utf8').replace(/, url\([^)]*\.woff\) format\('woff'\)/g, ''));
for (const f of fs.readdirSync(path.join(R, F, 'files'))) if (/-700-normal\.woff2$/.test(f)) cp(`${F}/files/${f}`, `vendor/files/${f}`);
cp('public/icon.png', 'icon.png'); cp('public/icon.svg', 'icon.svg');
fs.writeFileSync(path.join(O, 'style.css'), fs.readFileSync(path.join(R, 'public/style.css'), 'utf8') + fs.readFileSync(path.join(W, 'extra.css'), 'utf8'));
fs.writeFileSync(path.join(O, 'manifest.webmanifest'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(R, 'public/manifest.webmanifest'))), id: './', start_url: './', scope: './', icons: [{ src: 'icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: 'icon.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] }));
fs.writeFileSync(path.join(O, 'index.html'), fs.readFileSync(path.join(R, 'public/index.html'), 'utf8').replace(/\s*<a href="#\/connect".*\n/, '\n').replace(/ crossorigin="use-credentials"/, '').replace(/(href|src)="\/(?!\/)/g, '$1="./'));
fs.writeFileSync(path.join(O, '.nojekyll'), '');
const shell = ['./', './index.html', './app.js', './ai-worker.js', './style.css', './vendor/font.css', './manifest.webmanifest', './icon.png', './icon.svg'];
const v = crypto.createHash('sha1'); for (const f of shell.slice(1)) v.update(fs.readFileSync(path.join(O, f)));
fs.writeFileSync(path.join(O, 'sw.js'), fs.readFileSync(path.join(W, 'sw.js'), 'utf8').replace('__VERSION__', `sr-${v.digest('hex').slice(0, 10)}`).replace('__SHELL__', JSON.stringify(shell)));
