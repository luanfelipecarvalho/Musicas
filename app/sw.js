/* Service worker do Repertório: guarda o app e TODAS as músicas para uso 100% offline.
   Mudou algum arquivo do app? Aumente VERSION para os aparelhos pegarem a versão nova. */
const VERSION = "v16";
const CACHE = "repertorio-" + VERSION;
const SHELL = [
  "./", "index.html", "manifest.webmanifest",
  "css/app.css", "js/app.js", "js/store.js", "js/transpose.js", "js/karaoke.js", "js/sync.js",
  "fonts/inter.woff", "fonts/jetbrains-mono.woff",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

const url = (p) => new URL(p, self.registration.scope).href;

async function precacheSongs(cache) {
  const res = await fetch(url("data/index.json"), { cache: "no-store" });
  if (!res.ok) throw new Error("index.json " + res.status);
  await cache.put(url("data/index.json"), res.clone());
  const index = await res.json();
  await Promise.all(index.songs.map(async (s) => {
    const r = await fetch(url("data/" + s.file), { cache: "no-store" });
    if (r.ok) await cache.put(url("data/" + s.file), r);
    const sync = await fetch(url("data/sync/" + s.id + ".json"), { cache: "no-store" });
    if (sync.ok) await cache.put(url("data/sync/" + s.id + ".json"), sync);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (p) => {
      const r = await fetch(url(p), { cache: "reload" });
      if (!r.ok) throw new Error(p + " " + r.status);
      await cache.put(url(p), r);
    }));
    await precacheSongs(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("repertorio-") && k !== CACHE) await caches.delete(k);
      if (k.startsWith("vosk-")) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "precache") {
    event.waitUntil(caches.open(CACHE).then(precacheSongs).catch(() => {}));
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (u.pathname.includes("/data/")) { event.respondWith(networkFirst(req)); return; }
  event.respondWith(staleWhileRevalidate(req));
});

// Dados: rede primeiro (músicas novas aparecem na hora); sem rede, usa o cache.
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
    ]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return new Response("offline", { status: 503 });
  }
}

// App: cache primeiro e atualiza em segundo plano.
async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const fresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  if (hit) return hit;
  const res = await fresh;
  if (res) return res;
  if (req.mode === "navigate") { const shell = await cache.match(url("index.html")); if (shell) return shell; }
  return new Response("offline", { status: 503 });
}
