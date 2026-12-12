// 학원비 정리 (휴대폰) - Service Worker
// 앱 파일(화면·디자인·코드)을 휴대폰에 보관해서 인터넷이 없어도 앱이 켜지게 한다.
// 기록은 여기가 아니라 IndexedDB에 저장된다.
// 앱 파일을 고치면 VERSION 숫자를 올린다 → 다음에 앱을 열 때 새 파일로 바뀐다.
const VERSION = 'v1';
const CACHE = `academy-fee-${VERSION}`;
const FILES = [
  './', './index.html', './style.css', './store.js', './app.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('academy-fee-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 보관해 둔 파일을 먼저 쓰고, 없으면 인터넷에서 받는다
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)),
  );
});
