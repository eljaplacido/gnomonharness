// Gnomon Mobile PWA Service Worker — zero dependencies, offline-first cache
// for the mobile shell so policy checks, conformal routing, and audit hash
// verification work even in Airplane Mode.
const CACHE = "gnomon-mobile-v1";
const ASSETS = ["/mobile.html", "/manifest.webmanifest", "/icon-mobile.svg"];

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
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).catch(() => caches.match("/mobile.html")))
  );
});
