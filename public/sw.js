/* Snapling service worker (registered in production builds only).
 *  - The page itself (navigations) is network-first: every launch gets the current deploy's
 *    index.html, whose hashed asset names exist on the server. The cached copy is only used offline.
 *    (A cached page served first pointed at the previous deploy's assets, which no longer exist, so
 *    the first launch after every deploy failed.)
 *  - Hashed build assets (/assets/) are cache-first, but only real JS/CSS/WASM responses are cached,
 *    never an HTML error page.
 *  - Other static files are served from cache and refreshed in the background (stale-while-revalidate).
 *  - /versions/ (timeline snapshots of earlier builds): never touched, straight to the network.
 *  - Google Fonts: cache-first.
 *  - Everything else cross-origin (Hugging Face model files, ONNX runtime from CDNs) is NOT touched:
 *    transformers.js caches models itself.
 */
const VERSION = 'snapling-v6';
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

function isHtml(res) {
  return (res.headers.get('content-type') || '').includes('text/html');
}

async function cacheFirstAsset(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit && !isHtml(hit)) return hit;
  const res = await fetch(req);
  if (isHtml(res)) {
    // A hashed asset never is HTML: this is a "not found" page for a file from another deploy.
    return new Response('Not found', { status: 404, statusText: 'Not Found' });
  }
  if (cacheable(res)) cache.put(req, res.clone());
  return res;
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (cacheable(res)) cache.put(req, res.clone());
  return res;
}

async function networkFirstPage(req) {
  const cache = await caches.open(VERSION);
  try {
    // No RequestInit here: a navigate-mode Request can't be re-made with one (that would throw
    // and fall through to the stale copy). The page is sent with Cache-Control: no-cache anyway.
    const res = await fetch(req);
    if (res.ok) cache.put('/', res.clone());
    return res;
  } catch {
    const hit = (await cache.match(req)) || (await cache.match('/'));
    return hit || new Response('Offline', { status: 503, statusText: 'Offline' });
  }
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
      event.respondWith(networkFirstPage(req));
    } else if (url.pathname.startsWith('/assets/')) {
      event.respondWith(cacheFirstAsset(req));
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
