// 姿态来源：MediaPipe BlazePose（浏览器内推理）+ 摄像头 / 视频文件
//
// 加载策略（这三点决定了“要不要等很久”）：
//   1) 用 lite 模型（5.5MB）而不是 full（9MB）：下载更快、推理更快，全身姿态精度足够；
//   2) 推理引擎与模型都先带进度下载到 Cache API，二次打开直接读盘，不再走网络；
//   3) 首屏渲染完成后在空闲时预热，用户点「拍摄 / 导入视频」时模型通常已经就绪。

const VENDOR = new URL('../../vendor/mediapipe/', import.meta.url).href;
const URL_BUNDLE = `${VENDOR}vision_bundle.mjs`;
const URL_WASM_JS = `${VENDOR}wasm/vision_wasm_internal.js`;
const URL_WASM_BIN = `${VENDOR}wasm/vision_wasm_internal.wasm`;
const URL_MODEL = `${VENDOR}pose_landmarker_lite.task`; // 5.5MB，全身体态足够

// 仅用于估算进度百分比（实际以 content-length 为准）
const SIZE_HINT = { wasm: 8.9e6, model: 5.5e6 };

const CACHE_NAME = 'achen-pose-v3';

let kit = null;
let loading = null;

export const poseKitState = {
  ready: false,
  loading: false,
  error: null,
  source: null,
  delegate: null,
  pct: 0,
  phase: 'idle',
  fromCache: false,
};

const trim = (s) => s.replace(/\/+$/, '');

async function cacheGet(url) {
  if (!('caches' in self)) return null;
  try {
    const c = await caches.open(CACHE_NAME);
    const r = await c.match(url);
    if (!r || !r.ok) return null;
    const b = await r.arrayBuffer();
    return b.byteLength ? new Uint8Array(b) : null;
  } catch (e) {
    return null;
  }
}

async function cachePut(url, bytes, type) {
  if (!('caches' in self)) return;
  try {
    const c = await caches.open(CACHE_NAME);
    await c.put(url, new Response(bytes, {
      headers: {
        'Content-Type': type || 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
      },
    }));
  } catch (e) { /* 配额不足等情况直接忽略，不影响主流程 */ }
}

/** 带进度的单文件下载；命中本地缓存时立刻返回 */
async function fetchBytes(url, { onBytes, type } = {}) {
  const hit = await cacheGet(url);
  if (hit) {
    if (onBytes) onBytes(hit.byteLength, hit.byteLength, true);
    return hit;
  }
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`资源加载失败（${res.status}）：${url.split('/').pop()}`);
  const total = Number(res.headers.get('content-length')) || 0;

  if (!res.body || !res.body.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (onBytes) onBytes(buf.byteLength, buf.byteLength, false);
    await cachePut(url, buf, type);
    return buf;
  }

  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.byteLength;
    if (onBytes) onBytes(loaded, total, false);
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.byteLength; }
  await cachePut(url, out, type);
  return out;
}

async function build(modelBytes) {
  const mod = await import(/* @vite-ignore */ URL_BUNDLE);
  if (!mod || !mod.PoseLandmarker) throw new Error('推理引擎未能加载（vision_bundle.mjs）');
  const { FilesetResolver, PoseLandmarker } = mod;
  if (!PoseLandmarker) throw new Error('推理引擎缺少 PoseLandmarker');
  const fileset = await FilesetResolver.forVisionTasks(`${trim(VENDOR)}/wasm`);

  const opts = (delegate) => ({
    baseOptions: { modelAssetBuffer: modelBytes, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });

  try {
    const lm = await PoseLandmarker.createFromOptions(fileset, opts('GPU'));
    lm.__delegate = 'GPU';
    return lm;
  } catch (e) {
    // 无 GPU / WebGL 上下文不可用时退回 CPU，速度会慢不少但能正常出结果
    const lm = await PoseLandmarker.createFromOptions(fileset, opts('CPU'));
    lm.__delegate = 'CPU';
    return lm;
  }
}

/**
 * 加载姿态模型。
 * @param {(s:{pct:number, phase:string, fromCache:boolean})=>void} onProgress
 */
export async function loadPoseKit(onProgress = () => {}) {
  if (kit) return kit;
  if (loading) return loading;

  poseKitState.loading = true;
  const t0 = performance.now();
  let wasmLoaded = 0;
  let modelLoaded = 0;
  let fromCache = false;

  const emit = (phase) => {
    const total = SIZE_HINT.wasm + SIZE_HINT.model;
    const raw = (Math.min(wasmLoaded, SIZE_HINT.wasm) + Math.min(modelLoaded, SIZE_HINT.model)) / total;
    poseKitState.pct = Math.round(Math.min(0.97, raw) * 100);
    poseKitState.phase = phase;
    try { onProgress({ pct: poseKitState.pct, phase, fromCache }); } catch (e) { /* ignore */ }
  };

  loading = (async () => {
    try {
      emit('准备推理引擎');
      // wasm 二进制：先取下来（带进度并落缓存），随后 MediaPipe 再取时会命中本地缓存
      wasmLoaded = 0;
      await fetchBytes(URL_WASM_BIN, {
        type: 'application/wasm',
        onBytes: (l, t, hit) => {
          if (hit) fromCache = true;
          wasmLoaded = t ? Math.min(l, SIZE_HINT.wasm) : l;
          emit('准备推理引擎');
        },
      }).catch(() => { /* wasm 预取失败不致命，交给引擎自己取 */ });
      await fetchBytes(URL_WASM_JS, { type: 'text/javascript' }).catch(() => {});

      emit('下载姿态模型');
      const modelBytes = await fetchBytes(URL_MODEL, {
        type: 'application/octet-stream',
        onBytes: (l, t, hit) => {
          if (hit) fromCache = true;
          modelLoaded = t ? Math.min(l, SIZE_HINT.model) : l;
          emit('下载姿态模型');
        },
      });

      emit('初始化推理');
      const landmarker = await build(modelBytes);

      kit = { landmarker };
      poseKitState.ready = true;
      poseKitState.loading = false;
      poseKitState.source = fromCache ? 'cache' : 'net';
      poseKitState.delegate = landmarker.__delegate || 'unknown';
      poseKitState.pct = 100;
      poseKitState.phase = 'ready';
      poseKitState.fromCache = fromCache;
      poseKitState.ms = Math.round(performance.now() - t0);
      emit('就绪');
      return kit;
    } catch (e) {
      poseKitState.error = String(e && e.message ? e.message : e);
      poseKitState.loading = false;
      throw new Error(`姿态模型加载失败：${poseKitState.error}。可以先看「示例」，或改用「导入文件」。`);
    }
  })();

  loading.catch(() => { loading = null; });
  return loading;
}

/** 空闲时预热，不阻塞首屏 */
export function preloadPoseKit(onProgress) {
  if (kit || loading) return;
  const start = () => { loadPoseKit(onProgress).catch(() => {}); };
  if ('requestIdleCallback' in window) {
    requestIdleCallback(start, { timeout: 2200 });
  } else {
    setTimeout(start, 1400);
  }
}

/** 摄像头：返回 stop() */
export async function startCamera(videoEl) {
  if(!navigator.mediaDevices?.getUserMedia)throw Error('摄像头不可用，请用系统浏览器通过 HTTPS 或本机地址打开，或直接导入视频。');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    audio: false,
  });
  videoEl.srcObject = stream;
  videoEl.classList.add('visible');
  try {await videoEl.play();} catch(error){stopCamera(videoEl);throw error;}
  return {
    stream,
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      videoEl.srcObject = null;
      videoEl.classList.remove('visible');
    },
  };
}

export function stopCamera(videoEl) {
  const s = videoEl.srcObject;
  if (s && s.getTracks) s.getTracks().forEach((t) => t.stop());
  videoEl.srcObject = null;
  videoEl.classList.remove('visible');
}

function pickMime() {
  const list = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const m of list) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

/**
 * 录制摄像头画面并同时做姿态推理。
 * 同时用 MediaRecorder 录一份视频，方便录完回放（否则只有骨架，看不到自己）。
 * @returns {Promise<{frames:Array, blob:Blob|null, durationMs:number}>}
 */
export function recordFromVideo(videoEl, kitRef, { durationMs = 10000, onProgress = () => {}, onFrames = null } = {}) {
  return new Promise((resolve) => {
    const frames = [];
    const t0 = performance.now();
    let raf = 0;
    let finished = false;
    let recorder = null;
    const chunks = [];

    const stream = videoEl.srcObject;
    if (stream && window.MediaRecorder) {
      try {
        const mime = pickMime();
        recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 3_000_000 } : undefined);
        recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
        recorder.start(250);
      } catch (e) { recorder = null; }
    }

    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      const done = () => {
        const blob = chunks.length ? new Blob(chunks, { type: recorder ? recorder.mimeType : 'video/webm' }) : null;
        onProgress(1, frames.length);
        resolve({ frames, blob, durationMs: Math.round(performance.now() - t0) });
      };
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = done;
        try { recorder.stop(); } catch (e) { done(); }
      } else {
        done();
      }
    };

    const tick = () => {
      if (finished) return;
      const now = performance.now();
      const elapsed = now - t0;
      if(stream && videoEl.srcObject!==stream){finish();return;}
      if (videoEl.readyState >= 2) {
        try {
          const res = kitRef.landmarker.detectForVideo(videoEl, Math.max(1, Math.round(now)));
          const arr = res && res.landmarks && res.landmarks[0];
          if (arr && arr.length >= 33) {
            frames.push({ t: Math.round(elapsed), lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z || 0, v: p.visibility == null ? 1 : p.visibility })) });
            if(onFrames && frames.length%8===0)onFrames(frames);
            onProgress(Math.min(1, elapsed / durationMs), frames.length);
          }
        } catch (e) { /* 单帧失败忽略 */ }
      }
      if (elapsed >= durationMs) { finish(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    // 对外暴露一个手动停止
    recordFromVideo._active = { stop: finish };
  });
}

/**
 * 视频文件解析：播放采样 + 逐帧推理。
 *
 * 经验教训（都踩过）：
 *  - 逐帧 seek 每帧都要从关键帧重解码，10 秒素材要 90 秒以上，且 'seeked' 偶发不触发会卡死；
 *  - 暂停状态下把 <video> 直接交给 detectForVideo 会拿到空帧，必须先 drawImage 到 canvas；
 *  - 后台标签页 rAF 会被挂起，所以必须有定时器兜底。
 */
/** 带超时的 Promise 包装 */
function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function inputSize(videoEl) {
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  const scale = Math.min(1, 640 / Math.max(vw, vh));
  const cv = document.createElement('canvas');
  cv.width = Math.max(2, Math.round(vw * scale));
  cv.height = Math.max(2, Math.round(vh * scale));
  return { cv, cx: cv.getContext('2d') };
}

/** 单帧推理：把 canvas 交给模型，成功则入队 */
function detectOn(canvas, kitRef, ts) {
  try {
    const res = kitRef.landmarker.detectForVideo(canvas, ts);
    const arr = res && res.landmarks && res.landmarks[0];
    if (arr && arr.length >= 33) {
      return arr.map((p) => ({ x: p.x, y: p.y, z: p.z || 0, v: p.visibility == null ? 1 : p.visibility }));
    }
  } catch (e) { /* 单帧失败忽略 */ }
  return null;
}

/** 彻底清空 <video>：iOS 上媒体元素偶发进入不可恢复状态，重设前必须清干净 */
function hardResetVideo(el) {
  try { el.pause(); } catch (e) { /* ignore */ }
  try { el.removeAttribute('src'); } catch (e) { /* ignore */ }
  try { el.srcObject = null; } catch (e) { /* ignore */ }
  try { el.load(); } catch (e) { /* ignore */ }
}

/** 设置视频源，同时回收上一个 blob URL（反复导入时不会越积越多） */
function assignSource(el, url) {
  const prev = el.dataset ? el.dataset.blobUrl : null;
  hardResetVideo(el);
  if (prev && prev !== url) {
    try { URL.revokeObjectURL(prev); } catch (e) { /* ignore */ }
  }
  el.src = url;
  if (el.dataset) el.dataset.blobUrl = url;
}

/** 等视频可读：先挂监听再设源，另加 readyState 兜底（同一文件重试不会等不到事件） */
function waitReady(el, ms) {
  return withTimeout(new Promise((res, rej) => {
    let done = false;
    let poll = 0;
    const ok = () => { if (done) return; done = true; cleanup(); res(); };
    const bad = () => { if (done) return; done = true; cleanup(); rej(new Error('decode')); };
    const cleanup = () => {
      el.removeEventListener('loadedmetadata', ok);
      el.removeEventListener('loadeddata', ok);
      el.removeEventListener('canplay', ok);
      el.removeEventListener('canplaythrough', ok);
      el.removeEventListener('error', bad);
      if (poll) clearInterval(poll);
    };
    el.addEventListener('loadedmetadata', ok);
    el.addEventListener('loadeddata', ok);
    el.addEventListener('canplay', ok);
    el.addEventListener('canplaythrough', ok);
    el.addEventListener('error', bad);
    // 部分 WebView（微信/QQ）在 blob 源上不派发 loadedmetadata，只更新 readyState。
    // 轮询比「只查一次」稳，也不会多花时间。
    poll = setInterval(() => {
      if (el.readyState >= 1 && el.videoWidth) ok();
    }, 120);
  }), ms, 'timeout');
}

/**
 * 播放采样：画面一边播放一边按时间间隔取帧。
 * 若 1.2 秒内画面没有前进（自动播放被拦、解码卡住），立即返回 stalled，改走定位采样。
 */
async function sampleByPlayback(videoEl, kitRef, { cv, cx, startSec, dur, stepFps, rate, onProgress, signal }) {
  const frames = [];
  const minGap = 1 / stepFps - 0.004;
  let lastT = -1;
  let ts = 1000;
  let stalled = false;

  const endT = startSec + dur;
  try { videoEl.currentTime = startSec; } catch (e) { /* ignore */ }
  try { videoEl.playbackRate = rate; } catch (e) { /* 某些浏览器不支持变速 */ }
  try { await Promise.race([videoEl.play(), sleep(2500)]); } catch (e) { /* 交给下面的探测判断 */ }

  // 探测：播放是否真的开始了
  const probeStart = videoEl.currentTime;
  await sleep(1200);
  if (!(videoEl.currentTime > probeStart + 0.05) && frames.length === 0) {
    try { videoEl.pause(); } catch (e) { /* ignore */ }
    return { frames, stalled: true };
  }

  // 探测期间已经播掉一小段，回到起点再采，避免丢掉开头几帧
  try { videoEl.currentTime = startSec; } catch (e) { /* ignore */ }

  await new Promise((done) => {
    let stopped = false;
    const end = () => { if (!stopped) { stopped = true; done(); } };
    const watchdog = setTimeout(end, (dur / Math.min(rate, 1)) * 1000 + 9000);
    let lastMove = performance.now();
    let lastCt = videoEl.currentTime;

    const schedule = () => {
      let fired = false;
      const go = () => { if (!fired) { fired = true; tick(); } };
      requestAnimationFrame(go);
      setTimeout(go, 100);
    };

    const tick = () => {
      if (stopped) return;
      if (signal && signal.aborted) { clearTimeout(watchdog); end(); return; }
      const t = videoEl.currentTime;

      // 卡住判定：2.5 秒画面没有前进
      if (Math.abs(t - lastCt) > 0.005) { lastCt = t; lastMove = performance.now(); }
      else if (performance.now() - lastMove > 2500 && t < endT - 0.1) {
        stalled = true;
        clearTimeout(watchdog);
        end();
        return;
      }

      if (t - lastT >= minGap) {
        lastT = t;
        cx.drawImage(videoEl, 0, 0, cv.width, cv.height);
        ts += 33;
        const lm = detectOn(cv, kitRef, ts);
        if (lm) frames.push({ t: Math.round(t * 1000), lm });
        onProgress(Math.min(0.98, (t - startSec) / dur), frames.length);
      }
      if (videoEl.ended || t >= endT - 0.02) { clearTimeout(watchdog); end(); return; }
      schedule();
    };
    schedule();
  });

  try { videoEl.pause(); } catch (e) { /* ignore */ }
  videoEl.playbackRate = 1;
  return { frames, stalled };
}

/** 兜底路径：逐个时间点定位取帧。不需要播放，但每个点都要重新解码，较慢。 */
async function sampleBySeek(videoEl, kitRef, { cv, cx, startSec, dur, stepFps, onProgress, signal }) {
  const frames = [];
  const step = 1 / Math.max(6, Math.min(stepFps, 20));
  const total = Math.max(1, Math.floor(dur / step));
  const endT = startSec + dur;
  let ts = 5000;

  const seek = (t) => new Promise((res) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      videoEl.removeEventListener('seeked', fin);
      clearTimeout(tm);
      res();
    };
    const tm = setTimeout(fin, 900);
    videoEl.addEventListener('seeked', fin);
    try { videoEl.currentTime = Math.max(0, Math.min(t, dur - 0.03)); } catch (e) { fin(); }
  });

  onProgress(0, 0);
  let stuck = 0;      // 连续「定位后时间点不动」
  let blank = 0;      // 连续「有画面但没人」
  const budget = Date.now() + 45000;

  for (let i = 0; i < total; i++) {
    if (signal && signal.aborted) throw new Error('已取消');
    if (Date.now() > budget) throw new Error('解析太慢了，换一段更短的视频（5–10 秒）试试');

    const want = Math.min(startSec + i * step, endT - 0.03);
    const before = videoEl.currentTime;
    // eslint-disable-next-line no-await-in-loop
    await seek(want);

    if (Math.abs(videoEl.currentTime - before) < 0.004 && Math.abs(videoEl.currentTime - want) > 0.05) {
      stuck++;
    } else {
      stuck = 0;
    }
    if (stuck >= 4) {
      throw new Error('这段视频取不到画面。先确认它在手机相册里能正常播放，或改用「拍摄视频」直接录一段');
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 70); });
    cx.drawImage(videoEl, 0, 0, cv.width, cv.height);
    ts += 33;
    const lm = detectOn(cv, kitRef, ts);
    if (lm) {
      frames.push({ t: Math.round((startSec + i * step) * 1000), lm });
      blank = 0;
    } else {
      blank++;
      if (blank >= 14 && frames.length === 0) {
        throw new Error('画面里一直没识别到人。让人全身入镜、距离 4–6 米，再试一次');
      }
    }
    onProgress((i + 1) / total, frames.length);
  }
  return frames;
}

/**
 * 视频文件解析。
 *
 * 手机上踩过的坑：
 *  - 暂停状态把 <video> 直接交给推理会拿到空帧，必须先 drawImage 到 canvas；
 *  - iOS 上 play() 可能既不 resolve 也不 reject，绝不能无限 await（这就是"卡在解析中"的原因）；
 *  - 自动播放被政策拦下时，改成逐个时间点定位取帧同样能出结果。
 */
export async function analyzeVideoFile(file, videoEl, kitRef, opts = {}) {
  try {
    return await analyzeVideoFileInner(file, videoEl, kitRef, opts);
  } catch (e) {
    try { videoEl.pause(); } catch (err) { /* ignore */ }
    const cur = videoEl.dataset ? videoEl.dataset.blobUrl : null;
    if (cur) {
      try { URL.revokeObjectURL(cur); } catch (err) { /* ignore */ }
      try { delete videoEl.dataset.blobUrl; } catch (err) { /* ignore */ }
    }
    try { videoEl.classList.remove('visible'); } catch (err) { /* ignore */ }
    throw e;
  }
}

async function analyzeVideoFileInner(file, videoEl, kitRef, opts = {}) {
  const {
    onProgress = () => {}, maxSeconds = 10, stepFps = 30, rate = 1.5, signal,
    metadataMs = 7000,
    attempts = 3,
  } = opts;

  const deadline = Date.now() + 60000;
  const guard = () => {
    if (signal && signal.aborted) throw new Error('已取消');
    if (Date.now() > deadline) throw new Error('解析超时了，换一段更短（5–10 秒）的视频试试');
  };

  const url = URL.createObjectURL(file);

  videoEl.muted = true;
  videoEl.playsInline = true;
  videoEl.loop = false;
  videoEl.preload = 'auto';
  // 老 WebView 认这两个私有属性；不设的话内联播放可能被系统接管成全屏
  const setAttr = (k, v) => { try { videoEl.setAttribute(k, v); } catch (e) { /* 测试桩没有 setAttribute */ } };
  setAttr('playsinline', '');
  setAttr('webkit-playsinline', 'true');
  setAttr('x5-playsinline', 'true');
  videoEl.classList.add('visible');

  // 读元数据：失败时整块重置再试。手机上反复导入同一批视频后，
  // 媒体元素偶尔会进入「怎么设源都不响应」的状态，只能靠重置解开。
  assignSource(videoEl, url);
  let ready = false;
  for (let attempt = 0; attempt < attempts && !ready; attempt++) {
    if (signal && signal.aborted) {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
      throw new Error('已取消');
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      await waitReady(videoEl, attempt === 0 ? metadataMs : Math.max(1200, metadataMs - 1000));
      ready = true;
    } catch (e) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(120);
      assignSource(videoEl, url);
    }
  }
  if (!ready) {
    try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    try { videoEl.classList.remove('visible'); } catch (e) { /* ignore */ }
    const me = videoEl.error;
    const err = new Error('这段视频在这台设备上打不开。点「拍摄视频」直接录最稳；也可以把手机相机格式改成「兼容性最佳」再拍一段');
    err.code = 'MEDIA_OPEN_FAILED';
    // 把「为什么打不开」带出去：错误码、当前状态、时长、尺寸。
    // 只有一句「打不开」用户没法反馈，我们也无从判断是编码、iCloud 还是浏览器限制。
    err.detail = {
      mediaError: me ? `${me.code}${me.message ? ` ${me.message}` : ''}` : '',
      readyState: videoEl.readyState,
      networkState: videoEl.networkState,
      duration: Number.isFinite(videoEl.duration) ? videoEl.duration : null,
      size: videoEl.videoWidth ? `${videoEl.videoWidth}x${videoEl.videoHeight}` : '',
    };
    throw err;
  }

  for (let i = 0; i < 24 && !Number.isFinite(videoEl.duration); i++) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(50);
  }

  if (!videoEl.videoWidth || !videoEl.videoHeight) throw new Error('视频尺寸异常，换一段试试');

  const duration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
  const startSec = Math.max(0, Math.min(opts.startSec || 0, Math.max(0, (duration || maxSeconds) - 1.5)));
  const dur = Math.min((duration || maxSeconds) - startSec, maxSeconds);
  if (!dur || dur < 0.5) throw new Error('视频太短，至少需要 2 秒');

  const { cv, cx } = inputSize(videoEl);

  guard();
  let frames = [];
  let viaSeek = false;

  const played = await sampleByPlayback(videoEl, kitRef, { cv, cx, startSec, dur, stepFps, rate, onProgress, signal });
  frames = played.frames;

  // 播放没跑起来，或只取到零星几帧 → 用定位采样补齐
  if (played.stalled || frames.length < 5) {
    guard();
    viaSeek = true;
    if (opts.onMode) opts.onMode('seek');
    onProgress(0, frames.length);
    const bySeek = await sampleBySeek(videoEl, kitRef, { cv, cx, startSec, dur, stepFps, onProgress, signal });
    // 两次结果取更完整的
    if (bySeek.length > frames.length) frames = bySeek;
  }

  guard();
  try { videoEl.pause(); } catch (e) { /* ignore */ }
  videoEl.playbackRate = 1;
  onProgress(1, frames.length);

  let sampledFps = 0;
  if (frames.length > 2) {
    const span = (frames[frames.length - 1].t - frames[0].t) / 1000;
    if (span > 0.1) sampledFps = (frames.length - 1) / span;
  }

  return {
    frames,
    url,
    startSec,
    durationMs: Math.round(dur * 1000),
    videoDurationMs: Math.round(duration * 1000),
    sampledFps,
    delegate: kitRef.landmarker.__delegate || 'unknown',
    viaSeek,
  };
}

export function releaseVideo(videoEl) {
  if (videoEl.src && videoEl.src.startsWith('blob:')) URL.revokeObjectURL(videoEl.src);
  videoEl.removeAttribute('src');
  videoEl.classList.remove('visible');
}
