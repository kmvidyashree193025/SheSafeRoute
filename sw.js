/**
 * SheSafe Route – Service Worker (PWA Offline Caching)
 * -----------------------------------------------------
 * Strategies:
 *  - App shell files: Pre-cached during install so SheSafe opens offline.
 *  - Navigation requests: Network-first, falling back to cached index.html / offline.html.
 *  - Static assets (CSS/JS/icons/manifest/fonts/Leaflet CDN): Stale-while-revalidate.
 *  - OpenStreetMap tiles: Cache-first (capped at 120 tiles to save Android storage).
 *  - Live APIs (Firebase, Gemini): Network-only (never cache private/live responses).
 */

const CACHE_VERSION = "v1";
const STATIC_CACHE = `shesafe-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `shesafe-runtime-${CACHE_VERSION}`;
const TILE_CACHE = `shesafe-tiles-${CACHE_VERSION}`;
const MAX_TILE_ENTRIES = 120;

const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./firebase.js",
  "./gemini.js",
  "./map.js",
  "./script.js",
  "./manifest.json",
  "./offline.html",
  "./icons/icon.svg",
  "./icons/icon-maskable.svg"
];

// Optional PNG icons cached gracefully so install never fails if generated later
const OPTIONAL_ICON_ASSETS = [
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png"
];

// Install: pre-cache core app shell assets + PNG icons if present
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      await cache.addAll(APP_SHELL_ASSETS);
      await Promise.allSettled(
        OPTIONAL_ICON_ASSETS.map((asset) => cache.add(asset))
      );
    })
  );
  // Activate updated service worker immediately when no blocking work remains
  self.skipWaiting();
});

// Activate: remove outdated caches from older versions
self.addEventListener("activate", (event) => {
  const expectedCaches = new Set([STATIC_CACHE, RUNTIME_CACHE, TILE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("shesafe-") && !expectedCaches.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Allow the web page to trigger immediate activation when a new update is ready
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Helper: cap cache size so map tiles don't consume excessive mobile storage
async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxItems) {
    const deleteCount = keys.length - maxItems;
    for (let i = 0; i < deleteCount; i++) {
      await cache.delete(keys[i]);
    }
  }
}

// Helper: check if URL belongs to live/mutable APIs that must never be cached
function isUncacheableApi(url) {
  return (
    url.hostname.includes("firestore.googleapis.com") ||
    url.hostname.includes("identitytoolkit.googleapis.com") ||
    url.hostname.includes("securetoken.googleapis.com") ||
    url.hostname.includes("generativelanguage.googleapis.com") ||
    url.pathname.startsWith("/api/")
  );
}

// Helper: identify OpenStreetMap tile requests
function isMapTile(url) {
  return url.hostname.endsWith("tile.openstreetmap.org");
}

// Fetch: route requests to the safest appropriate caching strategy
self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only handle HTTP(S) GET requests
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!url.protocol.startsWith("http")) return;

  // 1. Live Firebase / Gemini / proxy APIs -> always network
  if (isUncacheableApi(url)) return;

  // 2. HTML page navigations -> network-first, fallback to cached index / offline page
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put("./index.html", clone));
          return response;
        })
        .catch(async () => {
          const cachedIndex = await caches.match("./index.html");
          return cachedIndex || caches.match("./offline.html");
        })
    );
    return;
  }

  // 3. OpenStreetMap map tiles -> cache-first with capped storage
  if (isMapTile(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response.ok || response.type === "opaque") {
            cache.put(request, response.clone());
            trimCache(TILE_CACHE, MAX_TILE_ENTRIES);
          }
          return response;
        } catch (_err) {
          return new Response("", { status: 503, statusText: "Offline" });
        }
      })
    );
    return;
  }

  // 4. Same-origin app files & trusted static CDNs (Leaflet, Fonts) -> stale-while-revalidate
  const isSameOrigin = url.origin === self.location.origin;
  const isTrustedCdn =
    url.hostname.includes("unpkg.com") ||
    url.hostname.includes("fonts.googleapis.com") ||
    url.hostname.includes("fonts.gstatic.com");

  if (isSameOrigin || isTrustedCdn) {
    event.respondWith(
      caches.open(isSameOrigin ? STATIC_CACHE : RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && (response.ok || response.type === "opaque")) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkPromise;
      })
    );
  }
});
