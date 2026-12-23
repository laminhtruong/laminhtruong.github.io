// Lưu sẵn giao diện app để mở được khi mất mạng. Đổi VERSION khi cập nhật app.
const VERSION = 'v3';
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/omr.js', 'js/grading.js',
  'js/store.js', 'js/export.js', 'js/template.js', 'manifest.webmanifest', 'icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Mạng trước, mất mạng thì dùng bản lưu (chỉ cho file của app, không đụng tới Apps Script).
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(VERSION).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
