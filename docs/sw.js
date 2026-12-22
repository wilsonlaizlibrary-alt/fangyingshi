// 让 App 没有网络也能打开；影片和模型另外存，不归这里管
const V = 'sr-96525bb288', SHELL = ["./","./index.html","./app.js","./ai-worker.js","./style.css","./vendor/font.css","./manifest.webmanifest","./icon.png","./icon.svg"];
self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('sr-') && k !== V && k !== 'sr-big').map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const big = /\/(ort|vendor\/files)\//.test(u.pathname);
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => { if (big && r.ok) { const c = r.clone(); caches.open('sr-big').then((s) => s.put(e.request, c)); } return r; }).catch(() => (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
