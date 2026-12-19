/* Datts service worker — plain JS, no build step.
 * Designed so a stale cache can never brick the app:
 *  - index.html / navigations: network-first (4 s timeout), cache fallback.
 *  - /assets/ (content-hashed by Vite): cache-first.
 *  - non-hashed static files (worklet, icons, manifest): stale-while-revalidate.
 *  - server/ and cross-origin requests are never touched.
 */
const CACHE = 'datts-v1';
const SCOPE = new URL(self.registration ? self.registration.scope : './', self.location.href);
const NAV_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(['./', './index.html'].map((u) => cache.add(u).catch(() => {}))))
      .catch(() => {}),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function cacheable(res) {
  return res && res.ok && res.type === 'basic' && !res.redirected;
}

function put(req, res) {
  if (!cacheable(res)) return;
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
}

function networkFirst(req) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fallback = () =>
      caches.match(req).then((hit) => hit || caches.match('./index.html', { ignoreSearch: true }));
    const timer = setTimeout(() => {
      fallback().then((hit) => {
        if (hit && !settled) {
          settled = true;
          resolve(hit);
        }
      });
    }, NAV_TIMEOUT_MS);
    fetch(req)
      .then((res) => {
        clearTimeout(timer);
        put(req, res);
        if (!settled) {
          settled = true;
          resolve(res);
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        if (settled) return;
        fallback().then((hit) => {
          settled = true;
          hit ? resolve(hit) : reject(err);
        });
      });
  });
}

function cacheFirst(req) {
  return caches.match(req).then(
    (hit) =>
      hit ||
      fetch(req).then((res) => {
        put(req, res);
        return res;
      }),
  );
}

function staleWhileRevalidate(event, req) {
  const network = fetch(req).then((res) => {
    put(req, res);
    return res;
  });
  event.waitUntil(network.then(() => {}, () => {}));
  return caches.match(req).then((hit) => hit || network);
}

function networkFallingBackToCache(req) {
  return fetch(req).catch((err) => caches.match(req).then((hit) => hit || Promise.reject(err)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // speech server, api.anthropic.com, ...
  if (!url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length); // relative to the app root
  if (path.startsWith('server/')) return; // must always be fresh, never cached

  if (req.mode === 'navigate' || path === '' || path === 'index.html') {
    event.respondWith(networkFirst(req));
  } else if (path.startsWith('assets/')) {
    event.respondWith(cacheFirst(req));
  } else if (
    path === 'recorder-worklet.js' ||
    path === 'manifest.webmanifest' ||
    /^icon[\w-]*\.(png|svg)$/.test(path) ||
    /\.(woff2?|ttf|otf)$/.test(path)
  ) {
    event.respondWith(staleWhileRevalidate(event, req));
  } else {
    event.respondWith(networkFallingBackToCache(req));
  }
});
