import { group, bounded, abortCheck, assetSession, cachedAsset, engines, cachedKeys, hasAssets } from './modelAssets.js';

export const poseKitState = {
  ready: false, loading: false, source: '', model: '', delegate: '',
  error: null, pct: 0, phase: 'idle', detail:'', fromCache: false, offline: false,
};

let active, loading;
const listeners = new Set();
const failed = new Set();
const now = () => performance.now();

export function observePoseKit(callback) {
  listeners.add(callback);
  callback({ ...poseKitState });
  return () => listeners.delete(callback);
}
function report(next) {
  Object.assign(poseKitState, next);
  for (const listener of listeners) {
    try { listener({ ...poseKitState }); } catch { /* the caller may have left the page */ }
  }
}

function loadingPhase(phase, pct=0, transfer) {
  const value=Math.round(pct);
  const mb=n=>(n/1e6).toFixed(1);
  const detail=transfer && transfer.done<transfer.total ?
    (transfer.resuming?'续传中 · ':'')+mb(transfer.done)+' / '+mb(transfer.total)+' MB' : '';
  if (poseKitState.phase!==phase || poseKitState.pct!==value || poseKitState.detail!==detail)
    report({ phase,pct:value,detail });
}
const makeCanvas=()=>typeof document==='undefined' ? new OffscreenCanvas(128,128) : document.createElement('canvas');
function graphicsAvailable() {
  try {
    const canvas = makeCanvas();
    const context = canvas.getContext('webgl2');
    const ok = context && !context.isContextLost();
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(ok);
  } catch { return false; }
}
function checked(result) {
  const poses = result?.landmarks;
  if (!Array.isArray(poses) || poses.some((p) => p?.length !== 33 ||
      !p.every((j) => j && [j.x, j.y, j.z ?? 0, j.visibility ?? 1].every(Number.isFinite))))
    throw Error('关节坐标无效');
  return result;
}

const blank = () => {
  const canvas = makeCanvas();
  canvas.width = canvas.height = 128;
  canvas.getContext('2d').fillRect(0,0,128,128);
  return canvas;
};

async function mediaPipe(model, delegate, common) {
  const { bytes, cached, offline } = common;
  const urls = [];
  const blob = (data, type) => {
    const url = URL.createObjectURL(new Blob([data], { type }));
    urls.push(url);
    return url;
  };
  let runtime;
  try {
    const { PoseLandmarker } = await import(blob(bytes.bundle, 'text/javascript'));
    const files = {
      wasmLoaderPath: blob(bytes.glue, 'text/javascript'),
      wasmBinaryPath: blob(bytes.wasm, 'application/wasm'),
    };
    const target = makeCanvas();
    let lost = false;
    target.addEventListener('webglcontextlost', () => { lost = true; });
    const init = PoseLandmarker.createFromOptions(files, {
      canvas: target, baseOptions: { modelAssetBuffer: bytes[model], delegate },
      runningMode: 'VIDEO', numPoses: 2,
      minPoseDetectionConfidence: 0.45, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try {
      runtime = await bounded(init, 18000, null, '本机引擎启动超时');
    } catch (e) {
      init.then((v) => v.close()).catch(() => {});
      throw e;
    }
    const empty = blank();
    let ticks = 0, prior = 0;
    function detectForVideo(input, ts) {
      if (lost) throw Error('图形上下文已中断');
      // This clock belongs to the runtime. The source PTS, not this offset,
      // is saved with the joints and used for all timing measurements.
      ticks += Math.max(1, Math.round(ts - prior) || 1);
      prior = ts;
      const result = checked(runtime.detectForVideo(input, ticks));
      if (lost) throw Error('图形上下文已中断');
      return result;
    }
    checked(detectForVideo(empty, 0));
    return {
      name: model, delegate, cached, offline, detectForVideo,
      reset() { detectForVideo(empty, 0); },
      close() { runtime.close(); },
    };
  } catch (e) {
    try { runtime?.close(); } catch {}
    throw e;
  } finally {
    urls.forEach((url) => URL.revokeObjectURL(url));
  }
}

export async function openCameraModel(model) {
  if(!['full','lite'].includes(model)||!graphicsAvailable())throw Error('此设备不支持后台取景');
  const verified=await group(engines[model],()=>{},cachedAsset);
  return mediaPipe(model,'CPU',verified);
}

function downloadable(name, read) {
  const phase = name === 'full' ? '准备全身识别' : '准备轻量识别';
  loadingPhase(phase);
  return group(engines[name], (p,info)=>loadingPhase(phase,94*p,info), read);
}
async function createEngine() {
  if (typeof WebAssembly === 'undefined') throw Error('请使用新版 Safari 或 Chrome 打开网页');
  const read = assetSession();
  const present=await cachedKeys();
  const media=graphicsAvailable() ? (navigator.connection?.saveData ? ['lite','full'] : ['full','lite']) : [];
  const names=[...media,'cpu'];
  const cached=names.filter(name=>name==='cpu'
    ? hasAssets(present,'simd')||hasAssets(present,'scalar') : hasAssets(present,name));

  // Try complete local engines before even starting a missing download.
  // A stale key or failed integrity check leaves the network path available.
  for(const local of [true,false]) {
    const reader=local?cachedAsset:read;
    for(const name of local?cached:names) {
      if(name==='cpu'){
        if (failed.has('scalar/WASM'))continue;
        loadingPhase('准备独立识别');
        try {
          const { cpuPose }=await import('./cpuPose.js');
          return await cpuPose((p,info)=>loadingPhase('准备独立识别',p*97,info),
            failed.has('simd/WASM') || local && !hasAssets(present,'simd'),reader);
        } catch(e) {
          if(!local)throw e;
          continue;
        }
      }
      const delegates=['CPU','GPU'].filter(d=>!failed.has(name+'/'+d));
      if (failed.has(name) || !delegates.length)continue;
      let payload;
      try { payload=await downloadable(name,reader); }
      catch {
        if(!local)failed.add(name);
        continue;
      }
      for(const delegate of delegates){
        try {
          loadingPhase('检查识别能力',96);
          return await mediaPipe(name,delegate,payload);
        } catch {failed.add(name+'/'+delegate);}
      }
    }
  }
  throw Error('设备无法启动视频识别，请关闭占用内存的页面后重试');
}

function start() {
  if (loading) return loading;
  const since = now();
  report({ loading:true, ready:false, error:null, pct:0, phase:'检查本机资源', detail:'', offline:false });
  loading = createEngine().then((engine) => {
    active = engine;
    report({ ready: true, loading:false, model:engine.name, delegate:engine.delegate, error:null,
      source:engine.cached ? 'cache' : 'net', fromCache:engine.cached, offline:engine.offline,
      pct:100, phase:'就绪', detail:'', ms:Math.round(now()-since) });
    return kit;
  }).catch((e) => {
    const offline = navigator.onLine === false;
    const retryable = !/HTTPS|新版 Safari|占用内存/.test(e.message);
    const msg = !retryable ? e.message : offline ? '网络已断开，联网后可继续分析原片' :
      '下载中断，检查网络后可继续分析原片';
    report({ loading:false, ready:false, phase:'等待重试', detail:'', error:msg, pct:0 });
    throw Object.assign(Error(msg), { code:'MODEL_UNAVAILABLE', retryable, cause:e });
  }).finally(() => { loading = null; });
  return loading;
}

function drop() {
  if (!active) return;
  failed.add(active.name + '/' + active.delegate);
  try { active.close?.(); } catch {}
  active = null;
}

// Keep the synchronous surface for compatibility. File and live callers use
// infer() so an exception can rebuild the engine and rerun the same pixels.
const kit = {
  landmarker: {
    get __delegate() { return active?.delegate; },
    detectForVideo(input, ts) { return checked(active.detectForVideo(input, ts)); },
  },
  async reset(signal) {
    abortCheck(signal);
    if (!active) await bounded(start(),0,signal);
    try { active.reset?.(); } catch { drop(); await bounded(start(),0,signal); }
  },
  async infer(input, ts, signal) {
    for (;;) {
      abortCheck(signal);
      if (!active) await bounded(start(),0,signal);
      try {
        return kit.landmarker.detectForVideo(input, ts);
      } catch {
        drop();
        await bounded(start(),0,signal);
      }
    }
  },
};

export async function loadPoseKit(onProgress, signal) {
  abortCheck(signal);
  if (active) return kit;
  if (!loading) failed.clear();
  const off = onProgress && observePoseKit(onProgress);
  try {
    return await bounded(start(), 0, signal);
  } finally { off?.(); }
}

// Wait only for the current import. Leaving the page removes the online
// listener so an old selection can never write into a later session.
function reconnect(signal) {
  abortCheck(signal);
  const offline = navigator.onLine === false;
  return new Promise((resolve,reject)=>{
    const finish=(fn,value)=>{
      clearTimeout(timer);
      window.removeEventListener('online',online);
      window.removeEventListener('rw-models-ready',online);
      signal?.removeEventListener('abort',cancel);
      fn(value);
    };
    const online=()=>finish(resolve,true);
    const cancel=()=>finish(reject,new DOMException('已取消','AbortError'));
    const timer=setTimeout(()=>finish(resolve,navigator.onLine!==false),offline?35000:1200);
    signal?.addEventListener('abort',cancel,{once:true});
    window.addEventListener('online',online,{once:true});
    window.addEventListener('rw-models-ready',online,{once:true});
  });
}

export async function loadVideoKit(signal,waiting) {
  try {
    return await loadPoseKit(null,signal);
  } catch (e) {
    if (e.code!=='MODEL_UNAVAILABLE' || !e.retryable) throw e;
    abortCheck(signal);
    waiting?.(navigator.onLine===false?'等待联网':'正在重新连接');
    if (!await reconnect(signal)) throw e;
    return loadPoseKit(null,signal);
  }
}

export function preloadPoseKit(onProgress) {
  if (active || loading) return;
  const run = () => loadPoseKit(onProgress).catch(() => {});
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1200 });
  else setTimeout(run, 350);
}
