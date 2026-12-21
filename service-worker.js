/**
 * SheSafe Route – Service Worker (service-worker.js)
 * --------------------------------------------------
 * Handles offline app-shell caching, fault-tolerant icon caching,
 * capped OpenStreetMap tile caching, and strict network-only handling
 * for live GPS, routing, Overpass POI, Firebase, and Gemini API requests.
 */

const CACHE_VERSION = "v2";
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

// Cached individually so SW install succeeds even before custom PNG icons are placed
const OPTIONAL_ICON_ASSETS = [
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      await cache.addAll(APP_SHELL_ASSETS);
      await Promise.allSettled(OPTIONAL_ICON_ASSETS.map((url) => cache.add(url)));
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  const keep = new Set([STATIC_CACHE, RUNTIME_CACHE, TILE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("shesafe-") && !keep.has(k))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxItems) {
    const excess = keys.length - maxItems;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  }
}

function isLiveApi(url) {
  return (
    url.hostname.includes("firestore.googleapis.com") ||
    url.hostname.includes("identitytoolkit.googleapis.com") ||
    url.hostname.includes("securetoken.googleapis.com") ||
    url.hostname.includes("generativelanguage.googleapis.com") ||
    url.hostname.includes("nominatim.openstreetmap.org") ||
    url.hostname.includes("routing.openstreetmap.de") ||
    url.hostname.includes("router.project-osrm.org") ||
    url.hostname.includes("overpass-api.de") ||
    url.pathname.startsWith("/api/")
  );
}

function isMapTile(url) {
  return url.hostname.endsWith("tile.openstreetmap.org");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!url.protocol.startsWith("http")) return;

  // Never cache live user location, routing, POI, Firebase, or Gemini responses
  if (isLiveApi(url)) return;

  // HTML navigations: network-first, fallback to cached app shell or offline page
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then((c) => c.put("./index.html", copy));
          return res;
        })
        .catch(async () => (await caches.match("./index.html")) || caches.match("./offline.html"))
    );
    return;
  }

  // OpenStreetMap raster tiles: cache-first with capped storage
  if (isMapTile(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request);
          if (res.ok || res.type === "opaque") {
            cache.put(request, res.clone());
            trimCache(TILE_CACHE, MAX_TILE_ENTRIES);
          }
          return res;
        } catch (_err) {
          return new Response("", { status: 503, statusText: "Offline" });
        }
      })
    );
    return;
  }

  // Static app files & Leaflet/Google Font assets: stale-while-revalidate
  const isSameOrigin = url.origin === self.location.origin;
  const isStaticCdn =
    url.hostname.includes("unpkg.com") ||
    url.hostname.includes("fonts.googleapis.com") ||
    url.hostname.includes("fonts.gstatic.com");

  if (isSameOrigin || isStaticCdn) {
    event.respondWith(
      caches.open(isSameOrigin ? STATIC_CACHE : RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkFetch = fetch(request)
          .then((res) => {
            if (res && (res.ok || res.type === "opaque")) {
              cache.put(request, res.clone());
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
