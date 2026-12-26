const CACHE = "krikbuzz-offline-v1";
const ASSETS = ["/offline.html", "/offline.js", "/icon-192.png", "/icon-512.png"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("krikbuzz-offline-") && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match("/offline.html")));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
  }
});
self.addEventListener("message", (event) => {
  if (event.data?.type !== "scorecard_snapshot" || typeof event.data.matchId !== "string" ||
    !event.data.snapshot || typeof event.data.snapshot !== "object") return;
  event.waitUntil(caches.open(CACHE).then((cache) => cache.put(
    `/offline-data/${encodeURIComponent(event.data.matchId)}`, new Response(JSON.stringify(event.data.snapshot),
      { headers: { "Content-Type": "application/json" } }),
  )));
});
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* use safe default */ }
  event.waitUntil(self.registration.showNotification("Krikbuzz Live · Wicket!", {
    body: typeof data.body === "string" ? data.body.slice(0, 200) : "A wicket has fallen.",
    icon: "/icon-192.png", badge: "/icon-192.png", tag: typeof data.tag === "string" ? data.tag : "wicket",
    data: { url: "/" },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
    const client = clients.find((item) => new URL(item.url).origin === self.location.origin);
    if (client) return client.focus();
    return self.clients.openWindow("/");
  }));
});
