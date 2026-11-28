const scope = new URL(self.registration.scope);
const cachePrefix = `pm-master:${scope.pathname}:`;
const cacheName = `${cachePrefix}v7`;
const appEntry = new URL('index.html', scope);
const assets = new Set([
  './',
  './index.html',
  './styles.css',
  './app.mjs',
  './study.mjs',
  './afternoon.css',
  './afternoon.mjs',
  './afternoon-core.mjs',
  './data/afternoon-archive/index.json',
  './data/questions.json',
  './data/am2-archive/questions.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
].map((path) => new URL(path, scope).href));

function isExamAsset(url) {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return false;
  const path = url.pathname.slice(scope.pathname.length);
  return /^data\/afternoon-b[12](\.json|\/[A-Za-z0-9_-]+\.png)$/.test(path) ||
    /^data\/afternoon-archive\/20\d{2}-b[12](\.json|-q[1-4]\.webp)$/.test(path) ||
    /^data\/am2-archive\/20\d{2}-p[1-9]\.webp$/.test(path);
}

async function cacheAfternoonPack(cache, section) {
  const url = new URL(`data/afternoon-${section}.json`, scope);
  const request = new Request(url, { cache: 'reload' });
  const response = await fetch(request);
  if (!response.ok) return;
  const pack = await response.clone().json();
  const figures = pack.questions.flatMap(({ blocks }) => blocks.filter(({ type }) => type === 'image'))
    .map(({ src }) => new URL(src, scope)).filter(isExamAsset);
  await cache.addAll(figures.map((figure) => new Request(figure, { cache: 'reload' })));
  await cache.put(url.href, response);
}

async function cacheAm2Papers(cache) {
  const response = await cache.match(new URL('data/am2-archive/questions.json', scope).href);
  const { editions } = await response.json();
  const images = new Set(editions.flatMap(({ questions }) => questions.map(({ paper }) => paper.src)));
  const urls = [...images].map((src) => new URL(src, scope)).filter(isExamAsset);
  await cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets].map((url) => new Request(url, { cache: 'reload' })));
    await Promise.allSettled([cacheAm2Papers(cache), ...['b1', 'b2'].map((section) => cacheAfternoonPack(cache, section))]);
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
  const examAsset = isExamAsset(url);
  if (!assets.has(cacheKey) && !examAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
    const response = await fetch(request);
    if (examAsset && response.ok) {
      await cache.put(cacheKey, response.clone()).catch(() => {});
    }
    return response;
  })());
});
