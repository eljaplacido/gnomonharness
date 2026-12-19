// Gnomon Mobile PWA Service Worker — zero dependencies, offline-first cache
// for the mobile shell so policy checks, conformal routing, and audit hash
// verification work even in Airplane Mode.
const CACHE = "gnomon-mobile-v6";
const ASSETS = ["/mobile.html", "/manifest.webmanifest", "/icon-mobile.svg", "/icon-mobile-180.png", "/icon-mobile-512.png"];
const ASSET_SET = new Set(ASSETS);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Scope interception strictly to mobile PWA assets so index.html,
  // augur-synergy.html, whitepaper PDFs, and llms.txt are never hijacked.
  if (!ASSET_SET.has(url.pathname)) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((c) => c || caches.match("/mobile.html")))
  );
});
