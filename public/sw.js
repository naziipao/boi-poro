/* Boi Pori app-cache worker: lets the app open with no connection.
 *  - /_next/static/*  -> cache first (files never change, names carry a hash)
 *  - pages            -> network first, last good copy when offline
 *  - pdf engine files -> instant from cache, refreshed in the background
 * PDFs, the book list and annotations are stored by the app itself (IndexedDB).
 */
const VERSION = "v1";
const STATIC = "bp-static-" + VERSION;
const PAGES = "bp-pages-" + VERSION;
const SHELL = [
  "/manifest.json",
  "/pdf.worker.min.mjs",
  "/pdf.renderer.min.mjs",
  "/icon.svg",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/icon-192.png",
];
const MAX_STATIC_ENTRIES = 500;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(STATIC).then((c) =>
      Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith("bp-") && n !== STATIC && n !== PAGES)
          .map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

function pageKey(url) {
  const u = new URL(url, self.location.origin);
  return new Request(u.origin + u.pathname);
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    cache.put(req, res.clone()).then(() => trim(STATIC, MAX_STATIC_ENTRIES));
  }
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);
  if (hit) {
    network; // refresh in the background
    return hit;
  }
  const res = await network;
  return res || new Response("", { status: 504 });
}

const OFFLINE_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline · Boi Pori</title>
<body style="font-family:system-ui,sans-serif;background:#f6f5f1;color:#1c1b19;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center">
<div style="max-width:380px"><h1 style="font-size:22px;margin:0 0 8px">You're offline</h1>
<p style="margin:0 0 18px;line-height:1.5;color:#5b5850">This page hasn't been saved on this device yet. Books you saved for offline are in your library.</p>
<a href="/" style="display:inline-block;background:#1f7a5c;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600">Open library</a></div></body>`;

async function navigate(req) {
  const cache = await caches.open(PAGES);
  const key = pageKey(req.url);
  const cached = await cache.match(key);
  try {
    const net = fetch(req);
    // With a saved copy, don't make someone wait on a dead connection
    const res = cached
      ? await Promise.race([
          net,
          new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 4500)),
        ])
      : await net;
    if (res.ok && !res.redirected && res.type === "basic") {
      cache.put(key, res.clone());
    }
    return res;
  } catch (err) {
    if (cached) return cached;
    const home = await cache.match(pageKey("/"));
    if (home && new URL(req.url).pathname === "/") return home;
    return new Response(OFFLINE_PAGE, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (req.mode === "navigate") {
    event.respondWith(navigate(req));
    return;
  }
  // Client-side page data requests: let the network answer (the app falls back to a normal page load)
  if (req.headers.get("rsc") || url.searchParams.has("_rsc")) return;
  if (/\.(?:js|mjs|css|png|jpe?g|svg|ico|webp|woff2?|json)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(req));
  }
});

async function cachePages(urls) {
  const pages = await caches.open(PAGES);
  const statics = await caches.open(STATIC);
  for (const u of urls) {
    try {
      const res = await fetch(u, { credentials: "same-origin" });
      if (!res.ok || res.redirected) continue;
      const html = await res.clone().text();
      await pages.put(pageKey(u), res);
      const found = new Set();
      for (const m of html.matchAll(/\/_next\/static\/[^"'\\\s)]+?\.(?:js|css|woff2?)/g)) found.add(m[0]);
      for (const m of html.matchAll(/["'](static\/(?:chunks|css|media)\/[^"'\\\s)]+?\.(?:js|css|woff2?))/g)) {
        found.add("/_next/" + m[1]);
      }
      // Scripts load other scripts on demand (like the PDF engine). Follow those links too,
      // so everything the reader needs is on the device before the connection drops.
      const queue = [...found];
      const seen = new Set(queue);
      let fetched = 0;
      while (queue.length && fetched < 300) {
        const a = queue.shift();
        fetched++;
        try {
          let r = await statics.match(a, { ignoreSearch: true });
          if (!r) {
            r = await fetch(a);
            if (!r.ok) continue;
            await statics.put(a, r.clone());
          }
          if (!/\.m?js$/.test(a)) continue;
          const js = await r.clone().text();
          for (const m of js.matchAll(/static\/(?:chunks|css|media)\/[^"'`\\\s)]+?\.(?:js|css|woff2?)/g)) {
            const next = "/_next/" + m[0];
            if (!seen.has(next)) {
              seen.add(next);
              queue.push(next);
            }
          }
        } catch (e) {}
      }
    } catch (e) {}
  }
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "cache-pages" && Array.isArray(data.urls)) {
    event.waitUntil(cachePages(data.urls));
  }
});
