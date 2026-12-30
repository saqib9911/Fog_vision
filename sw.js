/* ============================================================
   Fog Vision v7.0 — Service Worker
   - Offline-first app shell
   - Versioned caches with auto-cleanup
   - Navigation fallback to index.html
   - Cache-first for same-origin static assets
   - Network-first for cross-origin/runtime
   - SKIP_WAITING & CLEAR_CACHE message support
   ============================================================ */

const VERSION = 'fogvision-v7.0.0';
const APP_CACHE = `fv-app-${VERSION}`;
const RUNTIME_CACHE = `fv-runtime-${VERSION}`;

/* App shell files (relative to sw.js scope) */
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

/* Optional: add any other static assets you host here */
const EXTRA_STATIC = [
  // './assets/font.woff2',
  // './assets/logo.svg'
];

/* ---------------- INSTALL ---------------- */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);

    // Precache app shell individually so one miss doesn't fail install
    const urls = [...APP_SHELL, ...EXTRA_STATIC];
    await Promise.all(urls.map(async (url) => {
      try {
        const req = new Request(url, { cache: 'reload' });
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(url, res.clone());
        } else {
          console.warn('[SW] Precache non-ok:', url, res && res.status);
        }
      } catch (e) {
        console.warn('[SW] Precache miss:', url, e && e.message);
      }
    }));

    // Activate new SW immediately
    await self.skipWaiting();
  })());
});

/* ---------------- ACTIVATE ---------------- */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== APP_CACHE && k !== RUNTIME_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

/* ---------------- FETCH ---------------- */
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Only GET requests
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Ignore non-http(s) (chrome-extension, devtools, etc.)
  if (!url.protocol.startsWith('http')) return;

  // Navigation requests → serve app shell when offline
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(req));
    return;
  }

  // Same-origin static assets → cache-first (with bg refresh)
  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Cross-origin (CDN, fonts, etc.) → network-first with runtime cache
  event.respondWith(networkFirst(req));
});

/* ---------------- STRATEGIES ---------------- */

async function handleNavigation(req) {
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) {
      const cache = await caches.open(APP_CACHE);
      cache.put('./index.html', fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (e) {
    const cache = await caches.open(APP_CACHE);
    return (
      (await cache.match(req)) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response(
        '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
        '<body style="background:#0b0f14;color:#fff;font-family:sans-serif;padding:24px">' +
        '<h1 style="color:#ff9800">Fog Vision — Offline</h1>' +
        '<p>App shell cache mein nahi hai. Pehli baar internet ke saath open karein.</p></body>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )
    );
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(req, { ignoreSearch: false });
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
    const rt = await runtime.match(req);
    if (rt) return rt;

    return new Response('', { status: 504, statusText: 'Offline' });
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

/* ---------------- MESSAGES ---------------- */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (data.type === 'CLEAR_CACHE') {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      // Notify clients
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      clients.forEach((c) => c.postMessage({ type: 'CACHE_CLEARED', version: VERSION }));
    })());
  }
});

/* ---------------- OPTIONAL: PUSH / SYNC PLACEHOLDERS ---------------- */
self.addEventListener('sync', (event) => {
  if (event.tag === 'fv-sync') {
    // Hook for future background fog log sync
  }
});