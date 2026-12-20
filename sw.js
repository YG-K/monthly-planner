// 인터넷이 끊겨도 앱이 열리도록 앱 파일을 기기에 담아 둔다.
const CACHE = 'monthly-planner-v10';
const FILES = ['./', 'index.html', 'style.css', 'dates.js', 'store.js', 'app.js', 'manifest.webmanifest', 'icon.svg', 'holidays.js', 'firebase-config.js', 'sync-core.js', 'sync.js', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 먼저 인터넷에서 새 파일을 받고(브라우저 기억은 건너뜀), 안 되면 담아 둔 파일을 쓴다.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
