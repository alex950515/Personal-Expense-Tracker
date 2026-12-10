// 自動產生，請勿手動修改
const CACHE = 'warm-tracker-1693f99a62';
const FILES = ["./","./index.html","./manifest.json","./voice.js","./icon.png","./icon-512.png","./vendor/react.js","./vendor/react-dom.js","./vendor/firebase-app.js","./vendor/firebase-app-check.js","./vendor/firebase-auth.js","./vendor/firebase-firestore.js"];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase 等外部請求交給瀏覽器與 Firestore 自己的離線機制
  if (req.mode === 'navigate') {
    // 只處理主頁；admin.html 等其他頁面一律直接走網路
    const scopePath = new URL('./', self.registration.scope).pathname;
    if (url.pathname !== scopePath && url.pathname !== scopePath + 'index.html') return;
    // 頁面：先試網路（拿新版），失敗就用快取
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put('./index.html', c)); return r; }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
