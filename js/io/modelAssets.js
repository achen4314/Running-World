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
  formats: ['formats/reader.wasm', 3933296, '4100125a306351c0eabec581f85041b5db98813d808fecf580faac8aac63f065'],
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

const partSize = 512*1024;
// HTTP ranges refer to identity-encoded bytes. The browser may decompress
// the first whole response. All offsets below count decoded bytes.
async function transfer(url, target, start, end, progress, {range=false,repair=false,probe=false}={}) {
  const controller = new AbortController();
  let timer;
  function reset(ms=22000) {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(),ms);
  }
  try {
    reset(range ? 18000 : 15000);
    const headers = range ? { Range:'bytes='+start+'-'+(end-1) } : {};
    const res = await fetch(url, { credentials:'omit', cache:repair?'reload':'default',
      headers, signal:controller.signal, priority:'high' });
    if (res.status===206 && range) {
      if (res.headers.get('Content-Range')!=='bytes '+start+'-'+(end-1)+'/'+target.length)
        throw Error('资源位置不匹配');
    } else if (res.status===200 && (!range || probe)) {
      // A host without range support may answer the probe with the full file.
      start=0;
      end=target.length;
    } else throw Error('HTTP '+res.status);
    let pos=start;
    const append=chunk=>{
      reset();
      if (pos+chunk.length>end) throw Error('资源长度异常');
      target.set(chunk,pos);
      pos+=chunk.length;
      progress(pos);
    };
    const reader=res.body?.getReader?.();
    if (reader) {
      for (;;) {
        const part=await reader.read();
        if (part.done) break;
        append(part.value);
      }
    } else append(new Uint8Array(await res.arrayBuffer()));
    if (pos!==end) throw Error('资源不完整');
    return end;
  } catch(e) {
    controller.abort();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// A failed whole-file request on a weak connection must not mean another
// whole download. Probe range support before starting parallel requests.
async function resume(url, bytes, offset, progress) {
  const len=bytes.length, first=Math.min(len,offset+partSize);
  let next=await transfer(url,bytes,offset,first,progress,{range:true,repair:true,probe:true});
  if (next===len) return;
  let received=first;
  let stopped=false;
  const worker=async()=>{
    while(!stopped && next<len) {
      const start=next, end=Math.min(len,next+partSize);
      next=end;
      for(let i=0;i<2;i++) {
        try {
          await transfer(url,bytes,start,end,()=>{},{range:true,repair:true});
          received+=end-start;
          if(!stopped) progress(received);
          break;
        } catch(e) {
          if (i || globalThis.navigator?.onLine===false) {stopped=true;throw e;}
        }
      }
    }
  };
  // Settle all writers before a whole-file retry reuses the same buffer.
  const all=await Promise.allSettled([worker(),worker(),worker()]);
  const failure=all.find(r=>r.status==='rejected');
  if(failure) throw failure.reason;
}

async function read(key, progress, localOnly=false) {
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
  if(localOnly) throw Error('本机未缓存此资源');
  let error, offset=0;
  const bytes=new Uint8Array(size);
  const received=pos=>{offset=pos;progress(pos,false);};
  for (let i = 0; i < 2; i++) {
    try {
      if (i) {
        url.searchParams.set('repair', sha.slice(0, 12));
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      if(i && size>partSize && offset<size) {
        try {
          await resume(url,bytes,offset,n=>progress(n,false));
          if (!(await matches(bytes,key))) throw Error('分段资源校验失败');
        }
        catch(e) {
          if(globalThis.navigator?.onLine===false)throw e;
          // Certain proxies reject all ranged requests.
          await transfer(url,bytes,0,size,received,{repair:true});
        }
      } else await transfer(url,bytes,0,size,received,{repair:!!i});
      if (!(await matches(bytes,key))) {
        // Never trust an unverified prefix on an integrity error.
        offset=size;
        throw Error('资源校验失败');
      }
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

// A camera worker is an optional accelerator. Never fetch a second model
// over the network to start one.
export const cachedAsset=(key,progress=()=>{})=>read(key,progress,true);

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
