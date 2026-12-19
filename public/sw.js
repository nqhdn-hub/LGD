const CACHE_NAME = 'lgd-hung-v3';
const NAV_NETWORK_TIMEOUT_MS = 2200;
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/logo.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

function isCacheableStaticResponse(response) {
  return Boolean(response && response.ok && response.status === 200 && response.type === 'basic');
}

async function handleNavigationRequest(request) {
  const cache = await caches.open(CACHE_NAME);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        const copy = response.clone();
        cache.put('/', copy.clone()).catch(() => {});
        cache.put(request, copy).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  const cachedFallback = async () =>
    (await cache.match(request)) || (await cache.match('/')) || (await caches.match('/'));

  // Fast fallback to cached App Shell if mobile network stalls on resume ("lie-fi")
  const timeoutPromise = new Promise((resolve) => {
    setTimeout(async () => {
      const cached = await cachedFallback();
      resolve(cached || null);
    }, NAV_NETWORK_TIMEOUT_MS);
  });

  const winner = await Promise.race([networkPromise, timeoutPromise]);
  if (winner) {
    return winner;
  }

  const networkRes = await networkPromise;
  if (networkRes) {
    return networkRes;
  }

  const cached = await cachedFallback();
  return cached || Response.error();
}

async function handleStaticAssetRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const revalidatePromise = fetch(request)
    .then((response) => {
      if (isCacheableStaticResponse(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }

  const fresh = await revalidatePromise;
  return fresh || Response.error();
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.headers.has('range')) return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/__') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(event.request));
    return;
  }

  event.respondWith(handleStaticAssetRequest(event.request));
});
