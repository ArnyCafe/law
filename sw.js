/* 離線快取：首次開啟後在背景下載全部法規，之後即可離線使用；有網路時背景更新 */
importScripts('data/laws/catalog.js'); // self.LAW_CATALOG
const CACHE = 'six-codes-v2';
const CORE = ['./', 'index.html', 'app.css', 'app.js', 'data/laws/catalog.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const LAWS = self.LAW_CATALOG.cats.flatMap((c) => c.laws.flatMap((l) => [`data/laws/${l.id}.js`, ...(l.hist ? [`data/laws/${l.id}.hist.js`] : [])]));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(CORE);
    // laws one by one so a single failure does not abort the install
    await Promise.all(LAWS.map((u) => c.add(u).catch(() => {})));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// stale-while-revalidate for same-origin GET
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res && res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
