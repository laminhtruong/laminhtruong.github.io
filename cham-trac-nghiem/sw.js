// Lưu sẵn giao diện app để mở được khi mất mạng. Đổi VERSION khi cập nhật app.
const VERSION = 'v4';
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/omr.js', 'js/grading.js',
  'js/store.js', 'js/export.js', 'js/template.js', 'manifest.webmanifest', 'icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// no-cache: luôn hỏi lại máy chủ. GitHub Pages cho trình duyệt giữ file 10 phút, dễ chạy lẫn HTML mới với JS cũ.
// Mạng trước, mất mạng thì dùng bản lưu (chỉ cho file của app, không đụng tới Apps Script).
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    const copy = r.clone();
    caches.open(VERSION).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
