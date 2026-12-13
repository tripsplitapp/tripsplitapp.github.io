// TripSplit service worker: makes the app installable and lets it open without a connection.
// Trip data always comes live from the database; it is never cached here, so balances are never stale.
const CACHE = "tripsplit-shell-v1";
const SHELL = ["./", "./manifest.webmanifest", "./logo-192.png", "./logo.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // database, maps, weather: always live

  // Pages: try the network first so updates show right away; fall back to the saved app shell offline.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("./", copy)); } return res; })
        .catch(() => caches.match("./").then((r) => r || Response.error())),
    );
    return;
  }

  // Built files have a content hash in their name, so a saved copy is always correct.
  if (url.pathname.includes("/assets/")) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});
