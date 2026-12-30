const VERSION = "9450626cbe", FILES = ["2838067c68be.woff2", "34af753a0ef1.woff2", "48bd9ef24853.woff2", "app.webmanifest", "ee1ff04eb646.woff2", "fonts.css", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "local.js"];
const SHELL = "cinetrain-shell-" + VERSION, IMAGES = "cinetrain-images";
const SIZES = ["w185", "w154", "w92"];
self.addEventListener("install", e => e.waitUntil((async () => {
  const c = await caches.open(SHELL);
  await Promise.all(FILES.map(async f => {
    const r = await fetch(f, { cache: "reload" });
    if (!r.ok) throw new Error(f + " " + r.status);
    await c.put(f, r);
  }));
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("cinetrain-shell-") && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
async function fetchImage(url) {
  try { return await fetch(url, { mode: "cors", credentials: "omit" }); }
  catch { return fetch(url + "?cors=1", { mode: "cors", credentials: "omit" }); }
}
async function image(req) {
  const c = await caches.open(IMAGES);
  const m = req.url.match(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(\w+)(\/.+)$/);
  const at = m ? SIZES.indexOf(m[2]) : -1;
  for (const s of at < 0 ? [] : SIZES.slice(0, at + 1).reverse()) {
    const hit = await c.match(m[1] + s + m[3]);
    if (hit) return hit;
  }
  try {
    const r = await fetchImage(req.url);
    if (r.ok) c.put(req.url, r.clone()).catch(() => {});
    return r;
  } catch {
    for (const s of m ? SIZES : []) { const hit = await c.match(m[1] + s + m[3]); if (hit) return hit; }
    return fetch(req);
  }
}
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.hostname === "image.tmdb.org") return e.respondWith(image(e.request));
  const scope = self.registration.scope;
  if (!url.href.startsWith(scope)) return;
  const file = url.pathname.slice(new URL(scope).pathname.length) || "index.html";
  if (!FILES.includes(file)) return;
  e.respondWith((async () => (await (await caches.open(SHELL)).match(new URL(file, scope).href)) || fetch(e.request))());
});
