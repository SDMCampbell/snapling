/* Snapling service worker (registered in production builds only).
 *  - App shell: hashed build assets are cache-first (immutable); the page itself and other static
 *    files are served from cache instantly and refreshed in the background (stale-while-revalidate),
 *    so the game opens offline and still picks up new deploys on the next launch.
 *  - /versions/ (timeline snapshots of earlier builds): never touched, straight to the network.
 *  - Google Fonts: cache-first.
 *  - Everything else cross-origin (Hugging Face model files, ONNX runtime from CDNs) is NOT touched:
 *    transformers.js caches models itself.
 */
const VERSION = 'snapling-v5';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/apple-touch-icon.png'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(SHELL))
      .catch(() => { /* offline install: runtime caching fills in later */ })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('snapling-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function cacheable(res) {
  return res && (res.ok || res.type === 'opaque');
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (cacheable(res)) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(event, req, fallbackKey) {
  const cache = await caches.open(VERSION);
  const hit = (await cache.match(req)) || (fallbackKey ? await cache.match(fallbackKey) : undefined);
  const refresh = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(fallbackKey || req, res.clone());
      return res;
    })
    .catch(() => undefined);
  if (hit) {
    event.waitUntil(refresh);
    return hit;
  }
  const res = await refresh;
  return res || new Response('Offline', { status: 503, statusText: 'Offline' });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // Old version snapshots on the timeline always come straight from the network.
    if (url.pathname.startsWith('/versions/')) return;
    if (req.mode === 'navigate') {
      event.respondWith(staleWhileRevalidate(event, req, '/'));
    } else if (url.pathname.startsWith('/assets/')) {
      event.respondWith(cacheFirst(req));
    } else if (!url.pathname.endsWith('/sw.js')) {
      event.respondWith(staleWhileRevalidate(event, req));
    }
    return;
  }

  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req));
  }
  // All other origins (huggingface.co, cdn.jsdelivr.net, ...) go straight to the network.
});
