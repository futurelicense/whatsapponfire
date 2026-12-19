// Makes the app installable and shows a friendly page when offline. Pages and data always come from the network,
// so nobody sees an old price, balance or message. Only build files, whose names change with their content, are kept.
const CACHE = "wof-1", OFFLINE = "/offline.html", KEEP = 150;
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/icon-192.png"])).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

async function asset(request) {
  const cache = await caches.open(CACHE), known = await cache.match(request);
  if (known) return known;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    const built = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith("/assets/"));
    await Promise.all(built.slice(0, Math.max(0, built.length - KEEP)).map((r) => cache.delete(r)));
  }
  return response;
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (e.request.mode === "navigate") e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
  else if (url.pathname.startsWith("/assets/")) e.respondWith(asset(e.request));
  else if (url.pathname === "/icon-192.png") e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
