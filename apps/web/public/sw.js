const CACHE = "poster-shell-v3";
const SHELL = ["/login", "/pos", "/manifest.webmanifest"];

self.addEventListener("install", event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});

self.addEventListener("activate", event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key.startsWith("poster-shell-") && key !== CACHE)
        .map(key => caches.delete(key))
    ))
  ]));
});

function cacheResponse(event, response) {
  if (!response.ok || new URL(event.request.url).origin !== self.location.origin) return;
  // Clone before returning the original response to the browser.
  const copy = response.clone();
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.put(event.request, copy))
      .catch(() => {})
  );
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      url.pathname.startsWith("/api/") || request.headers.has("range")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        cacheResponse(event, response);
        return response;
      }).catch(async () =>
        (await caches.match(request)) ||
        (await caches.match("/pos")) ||
        new Response("Нет подключения к интернету", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        })
      )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(hit => hit || fetch(request).then(response => {
      cacheResponse(event, response);
      return response;
    }))
  );
});
