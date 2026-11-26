const scope = new URL(self.registration.scope);
const cachePrefix = `pm-master:${scope.pathname}:`;
const cacheName = `${cachePrefix}v2`;
const appEntry = new URL('index.html', scope);
const assets = new Set([
  './',
  './index.html',
  './styles.css',
  './app.mjs',
  './study.mjs',
  './data/questions.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
].map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets].map((url) => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope.origin) return;

  let cacheKey = url.href;
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === appEntry.pathname)) {
    cacheKey = appEntry.href;
  }
  if (!assets.has(cacheKey)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(cacheKey)) ?? fetch(request);
  })());
});
