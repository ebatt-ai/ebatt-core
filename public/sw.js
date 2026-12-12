// eBatt.ai Service Worker
// Answers only an explicit allow-list: hashed /_next/static/ assets (cache-first),
// navigations (network, offline page fallback, never stored) and same-origin GETs for a
// precached path, /manifest.json or a static-asset extension (stale-while-revalidate).
// Every other request gets no respondWith, so the browser fetches it as if no worker
// were installed (#1161). /api/*, RSC (?_rsc= or an RSC: 1 header) and /_next/data/
// requests are per-user and never answered (EBATT-538, D7, #1139). Bumping CACHE_VERSION
// makes activate delete every older cache, including whatever the ebatt-v2 catch-all
// stored.

const CACHE_VERSION = 'ebatt-v3';
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const OFFLINE_FALLBACK = '/offline';

// Static assets to precache on install
const PRECACHE_URLS = [
  '/',
  '/offline',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
];

// Static assets the worker may store: the precache list, the manifest, and files with a
// static-asset extension. Matched against the pathname, so a query string cannot widen it.
const STATIC_ASSET_PATTERN = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|css|js|map|webmanifest)$/i;

function isAllowListedAsset(url) {
  return (
    PRECACHE_URLS.includes(url.pathname) ||
    url.pathname === '/manifest.json' ||
    STATIC_ASSET_PATTERN.test(url.pathname)
  );
}

// Install: precache core assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return cache.addAll(PRECACHE_URLS);
    })
  );
  self.skipWaiting();
});

// Activate: delete every cache but the current static one (older versions included)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== STATIC_CACHE)
          .map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// Per-user responses: API routes, RSC payloads (Next 15 sets both the _rsc query
// and the RSC: 1 header) and Pages Router data. The worker neither answers nor stores them.
function isPerUserRequest(request, url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/data/') ||
    url.searchParams.has('_rsc') ||
    request.headers.get('RSC') === '1'
  );
}

// Fetch: answer only the allow-list; everything else goes to the browser
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Per-user requests: no respondWith, so the browser fetches them as if no worker
  // were installed and a network failure surfaces as a failure, not a cached answer
  if (isPerUserRequest(request, url)) return;

  // Static assets (_next/static): cache-first (immutable, hashed filenames)
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirstWithNetwork(request, STATIC_CACHE));
    return;
  }

  // Navigation requests: network, with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(navigationHandler(request));
    return;
  }

  // Allow-listed static assets (icons, fonts, CSS/JS, precached pages): stale-while-revalidate
  if (isAllowListedAsset(url)) {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
  }
  // Anything else: no respondWith, so the browser handles it as if no worker existed (#1161)
});

// Cache-first: try cache, fall back to network, cache the response
async function cacheFirstWithNetwork(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

// Stale-while-revalidate: serve from cache, update in background
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkFetch = fetch(request).then((response) => {
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => null);

  return cached || (await networkFetch) || new Response('Offline', { status: 503 });
}

// Navigation handler: network, falling back to a precached page ('/', '/offline'),
// then the offline page. The response is never stored: a signed-in page's HTML is
// per-user (EBATT-538).
async function navigationHandler(request) {
  try {
    return await fetch(request);
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;

    // Serve offline fallback page
    const fallback = await caches.match(OFFLINE_FALLBACK);
    if (fallback) return fallback;

    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}
