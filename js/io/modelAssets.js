// The bytes consumed by the runtime are the exact bytes we verified. A missed
// Cache API write (private browsing, storage pressure) must not trigger a refetch.
const root = new URL('../../vendor/', import.meta.url);
const cacheName = 'running-world-vision-1';
export const resources = {
  bundle: ['mediapipe/vision_bundle.mjs', 136870, 'e77f281f9619150d937023c355bae170e9120e3b9e43f1e23a2a7bee07197669'],
  glue: ['mediapipe/wasm/vision_wasm_internal.js', 209826, '9440cf0cc0cea21800e31581ec32aeedcc5fbf9df4509796bbc7d3f99e52ab9c'],
  wasm: ['mediapipe/wasm/vision_wasm_internal.wasm', 9423986, 'f82a8e6c05e08a44cc9f9e7ec5f845935bcbb1b1500ebe8c2f4812fb4e2917dc'],
  full: ['mediapipe/pose_landmarker_full.task', 9398198, '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'],
  lite: ['mediapipe/pose_landmarker_lite.task', 5777746, '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'],
  person: ['vision-cpu/person.onnx', 11963540, '29edcfaf7fdda9e12559b4c0e5c003efad6c576cde9f7f77d77184549688e643'],
  pose: ['vision-cpu/pose.onnx', 5024183, '03e98847db1ebfad3ddb0254174ef48d8f32115a9a66d953bb699a3a11594872'],
  simd: ['vision-cpu/simd.wasm', 4594, '92629d555cc4ebdbf2ad7fee1693998ae65ebfa6684952f46c972f56e34705ff'],
  scalar: ['vision-cpu/scalar.wasm', 4896, '87145b56c97af7ea6d408a8090327955e77c210860532cfd8791556f35f7db64'],
};

export function abortCheck(signal) {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
}

// Waiters can cancel independently of the shared warm-up.
export function bounded(promise, ms, signal, reason = '读取画面超时') {
  return new Promise((resolve, reject) => {
    const finish = (callback, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      callback(value);
    };
    const stop = () => finish(reject, new DOMException('已取消', 'AbortError'));
    const timer = ms && setTimeout(() => finish(reject, Error(reason)), ms);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    promise.then((v) => finish(resolve, v), (e) => finish(reject, e));
  });
}

export async function matches(bytes, key) {
  const [, length, expected] = resources[key];
  if (bytes.byteLength !== length) return false;
  // crypto.subtle is available on HTTPS and localhost. Plain LAN HTTP can
  // still use the browser's built-in decoder, but cannot trust executable blobs.
  if (!globalThis.crypto?.subtle) throw Error('请用 HTTPS 打开 Running World');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (v) => v.toString(16).padStart(2, '0')).join('') === expected;
}

async function fromNetwork(url, key, progress, attempt) {
  const size = resources[key][1];
  const controller = new AbortController();
  let timer;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 20000);
  }
  try {
    reset();
    const res = await fetch(url, { credentials: 'omit', cache: attempt ? 'reload' : 'default', signal: controller.signal });
    if (res.status !== 200) throw Error('HTTP ' + res.status);
    // Content-Length often describes the compressed stream, not the asset.
    const reader = res.body?.getReader?.();
    let bytes;
    if (reader) {
      bytes = new Uint8Array(size);
      let pos = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        reset();
        if (pos + part.value.length > size) {
          controller.abort();
          throw Error('资源长度异常');
        }
        bytes.set(part.value, pos);
        pos += part.value.length;
        progress(pos, false);
      }
      if (pos !== size) throw Error('资源不完整');
    } else bytes = new Uint8Array(await res.arrayBuffer());
    if (!(await matches(bytes, key))) throw Error('资源校验失败');
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

async function read(key, progress) {
  if (!globalThis.crypto?.subtle) throw Error('请用 HTTPS 打开 Running World');
  const [path, size, sha] = resources[key];
  const url = new URL(path, root);
  const id = url.href + '?sha=' + sha;
  let cache;
  try {
    cache = await bounded(caches.open(cacheName), 2000);
    const hit = await bounded(cache.match(id), 2000);
    if (hit?.ok) {
      const bytes = new Uint8Array(await bounded(hit.arrayBuffer(), 5000));
      if (await matches(bytes, key)) {
        progress(size, true);
        return { bytes, cached: true };
      }
      await bounded(cache.delete(id), 2000);
    }
  } catch { /* Storage unavailable, keep the verified bytes in memory. */ }
  let error;
  for (let i = 0; i < 2; i++) {
    try {
      if (i) {
        url.searchParams.set('repair', sha.slice(0, 12));
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      const bytes = await fromNetwork(url, key, progress, i);
      progress(size, false);
      let saved = false;
      if (cache) {
        try {
          await bounded(cache.put(id, new Response(bytes)), 4500);
          saved = true;
        } catch { /* a full disk does not prevent capture */ }
      }
      return { bytes, cached: false, saved };
    } catch (e) {
      error = e;
      if (globalThis.navigator?.onLine === false || !globalThis.crypto?.subtle) break;
    }
  }
  throw error;
}

// One pending request per asset, shared by recovery and startup.
const pending = new Map();
export function asset(key, progress = () => {}) {
  if (!pending.has(key)) pending.set(key, read(key, progress).finally(() => pending.delete(key)));
  return pending.get(key);
}

// Reuse both successes and failures while switching runtimes during a single
// start. A failed common binary must not stall every subsequent fallback.
export function assetSession() {
  const batch = new Map();
  return (key, progress) => {
    if (!batch.has(key)) batch.set(key, asset(key, progress));
    return batch.get(key);
  };
}

export async function group(keys, notify = () => {}, readAsset = asset) {
  const total = keys.reduce((s,k) => s + resources[k][1], 0);
  const received = {};
  let listening = true;
  const result = await Promise.all(keys.map(async (key) => {
    const item = await readAsset(key, (n) => {
      if (!listening) return;
      received[key] = n;
      notify(Math.min(1, Object.values(received).reduce((a,b) => a+b, 0) / total));
    });
    received[key] = resources[key][1];
    return [key, item];
  })).finally(() => { listening=false; });
  return {
    bytes: Object.fromEntries(result.map(([key, r]) => [key, r.bytes])),
    cached: result.every(([,r]) => r.cached),
    offline: result.every(([,r]) => r.cached || r.saved),
  };
}

// Explicit opt-in for a second model and the CPU-only path. Never persist video.
export async function prepareOffline(notify) {
  let ready = true;
  const list = Object.keys(resources);
  for (let i=0;i<list.length;i++) {
    const key=list[i];
    const item=await asset(key,(n)=>notify(Math.floor(100*(i+n/resources[key][1])/list.length)));
    ready = ready && (item.cached || !!item.saved);
    notify(Math.floor(100*(i+1)/list.length));
  }
  return ready;
}
