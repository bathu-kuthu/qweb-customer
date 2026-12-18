// Quickora Zero-Egress Service Worker (v1)
// Caches immutable static bundles/fonts and external product images (Cloudinary / R2 / Unsplash)
// so repeat customer visits consume ~0 KB of Cloudinary/CDN bandwidth.
// Never caches HTML navigations, Supabase REST/Auth/Realtime, Ola Maps, OSRM, or payment APIs.

const STATIC_CACHE = 'qkr-static-v1';
const IMAGE_CACHE = 'qkr-images-v1';
const MAX_IMAGE_ENTRIES = 400;

const IMAGE_HOSTS = new Set([
  'res.cloudinary.com',
  'images.unsplash.com',
]);

function isCacheableImageHost(hostname) {
  if (IMAGE_HOSTS.has(hostname)) return true;
  if (hostname.endsWith('.r2.dev') || hostname.endsWith('.r2.cloudflarestorage.com')) return true;
  return false;
}

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/fonts/') ||
    pathname.startsWith('/grocery-images/') ||
    pathname.startsWith('/vehicles/')
  );
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(Promise.resolve());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== IMAGE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimImageCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_IMAGE_ENTRIES) {
      const overflow = keys.length - MAX_IMAGE_ENTRIES;
      await Promise.all(keys.slice(0, overflow).map((k) => cache.delete(k)));
    }
  } catch {
    // Non-fatal
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1. Same-origin immutable assets (/assets/*, /fonts/*, /grocery-images/*, /vehicles/*)
  if (url.origin === self.location.origin && isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      })
    );
    return;
  }

  // 2. External product images (Cloudinary / R2 / Unsplash) — CacheFirst with bounded LRU
  if (isCacheableImageHost(url.hostname)) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh && (fresh.ok || fresh.type === 'opaque')) {
          cache
            .put(req, fresh.clone())
            .then(() => trimImageCache(cache))
            .catch(() => {});
        }
        return fresh;
      })
    );
  }
});
