// 缓存 vendor/ 下的推理引擎与模型文件（内容不变，可长期缓存）。
//
// 与 js/io/poseSource.js 共用同一个 Cache（achen-pose-v3）：
// 那边负责下载并写入，这边负责在后续访问（含 MediaPipe 自己发起的 wasm 请求）时直接命中。
// 这样模型只用存一份，二次打开不再走网络。其余请求一律放行。
const CACHE = 'achen-pose-v3';
const SCOPE_PATH = new URL('./', self.location).pathname;

self.addEventListener('install', () => { self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('achen-')).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(`${SCOPE_PATH}vendor/`)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (e) {
      return hit || Response.error();
    }
  })());
});
