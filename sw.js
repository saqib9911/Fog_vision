/* Fog Vision v5 Service Worker
   - Offline-first cache for app shell
   - Network-first for external resources
   - Versioned caches; old caches auto-clean
*/

const VERSION = 'fogvision-v5.0.0';
const APP_CACHE = `app-${VERSION}`;
const RUNTIME_CACHE = `runtime-${VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

/* ============ INSTALL ============ */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      // Add individually so one missing file doesn't break install
      await Promise.all(
        APP_SHELL.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: 'reload' }));
          } catch (e) {
            console.warn('[SW] Precache miss:', url);
          }
        })
      );
      // Activate immediately
      await self.skipWaiting();
    })()
  );
});

/* ============ ACTIVATE ============ */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

/* ============ FETCH ============ */
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Only handle GET
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Ignore chrome-extension, devtools, etc.
  if (!url.protocol.startsWith('http')) return;

  // Navigation requests → serve cached index.html when offline
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(req));
    return;
  }

  // Same-origin static assets → cache-first
  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Cross-origin (e.g. fonts, CDN) → network-first with fallback
  event.respondWith(networkFirst(req));
});

/* ---------- Strategies ---------- */
async function handleNavigation(req) {
  try {
    const fresh = await fetch(req);
    const cache = await caches.open(APP_CACHE);
    cache.put('./index.html', fresh.clone()).catch(() => {});
    return fresh;
  } catch (e) {
    const cache = await caches.open(APP_CACHE);
    return (
      (await cache.match(req)) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response('Offline — open once with internet to cache the app.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain' }
      })
    );
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(req);
  if (cached) {
    // Background refresh
    fetch(req)
      .then((res) => {
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
      })
      .catch(() => {});
    return cached;
  }
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) {
      cache.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (e) {
    const runtime = await caches.open(RUNTIME_CACHE);
    return (
      (await runtime.match(req)) ||
      new Response('', { status: 504, statusText: 'Offline' })
    );
  }
}

async function networkFirst(req) {
  const runtime = await caches.open(RUNTIME_CACHE);
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) runtime.put(req, fresh.clone()).catch(() => {});
    return fresh;
  } catch (e) {
    const cached = await runtime.match(req);
    if (cached) return cached;
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

/* ============ MESSAGES ============ */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});