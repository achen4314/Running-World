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
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    audio: false,
  });
  videoEl.srcObject = stream;
  videoEl.classList.add('visible');
  await videoEl.play();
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
export function recordFromVideo(videoEl, kitRef, { durationMs = 10000, onProgress = () => {} } = {}) {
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
      if (videoEl.readyState >= 2) {
        try {
          const res = kitRef.landmarker.detectForVideo(videoEl, Math.max(1, Math.round(now)));
          const arr = res && res.landmarks && res.landmarks[0];
          if (arr && arr.length >= 33) {
            frames.push({ t: Math.round(elapsed), lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z || 0, v: p.visibility == null ? 1 : p.visibility })) });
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
export async function analyzeVideoFile(file, videoEl, kitRef, { onProgress = () => {}, maxSeconds = 10, stepFps = 30, rate = 1.5 } = {}) {
  const url = URL.createObjectURL(file);
  videoEl.srcObject = null;
  videoEl.src = url;
  videoEl.muted = true;
  videoEl.playsInline = true;
  videoEl.loop = false;
  videoEl.classList.add('visible');

  await new Promise((res, rej) => {
    videoEl.onloadedmetadata = res;
    videoEl.onerror = () => rej(new Error('这个视频无法解码，换一段 mp4（H.264）试试'));
  });
  for (let i = 0; i < 24 && !Number.isFinite(videoEl.duration); i++) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 50));
  }

  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) throw new Error('视频尺寸异常，换一段试试');

  const scale = Math.min(1, 640 / Math.max(vw, vh));
  const cv = document.createElement('canvas');
  cv.width = Math.max(2, Math.round(vw * scale));
  cv.height = Math.max(2, Math.round(vh * scale));
  const cx = cv.getContext('2d');

  const duration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
  const dur = Math.min(duration, maxSeconds);
  if (!dur || dur < 0.5) throw new Error('视频太短，至少需要 2 秒');

  const frames = [];
  const minGap = 1 / stepFps - 0.004;
  let lastT = -1;
  let ts = 1000;

  videoEl.currentTime = 0;
  try { videoEl.playbackRate = rate; } catch (e) { /* 某些浏览器不支持变速 */ }

  // 自动播放可能被策略拦下（页面在后台、或没有用户手势）。
  // 连续重试几次，仍失败就退回「逐帧定位」采样：慢一些，但不需要播放。
  let played = false;
  for (let attempt = 0; attempt < 3 && !played; attempt++) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await videoEl.play();
      played = true;
    } catch (e) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  if (!played) {
    return sampleBySeek(videoEl, kitRef, { cv, cx, dur, stepFps: Math.min(12, stepFps), onProgress });
  }

  await new Promise((done) => {
    let stopped = false;
    const end = () => { if (!stopped) { stopped = true; done(); } };
    const watchdog = setTimeout(end, (dur / Math.min(rate, 1)) * 1000 + 9000);

    const tick = () => {
      if (stopped) return;
      const t = videoEl.currentTime;
      if (t - lastT >= minGap) {
        lastT = t;
        try {
          cx.drawImage(videoEl, 0, 0, cv.width, cv.height);
          ts += 33;
          const res = kitRef.landmarker.detectForVideo(cv, ts);
          const arr = res && res.landmarks && res.landmarks[0];
          if (arr && arr.length >= 33) {
            frames.push({
              t: Math.round(t * 1000),
              lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z || 0, v: p.visibility == null ? 1 : p.visibility })),
            });
          }
        } catch (e) { /* 单帧失败忽略 */ }
        onProgress(Math.min(1, t / dur), frames.length);
      }
      if (videoEl.ended || t >= dur - 0.02) { clearTimeout(watchdog); end(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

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
    durationMs: Math.round(dur * 1000),
    videoDurationMs: Math.round(duration * 1000),
    sampledFps,
    delegate: kitRef.landmarker.__delegate || 'unknown',
  };
}

/** 兜底路径：逐个时间点定位取帧。不需要播放，但每个定位点都要重新解码，较慢。 */
async function sampleBySeek(videoEl, kitRef, { cv, cx, dur, stepFps, onProgress }) {
  const frames = [];
  const step = 1 / stepFps;
  const total = Math.max(1, Math.floor(dur / step));
  let ts = 2000;

  const seek = (t) => new Promise((res) => {
    let done = false;
    const fin = () => { if (done) return; done = true; videoEl.removeEventListener('seeked', fin); clearTimeout(tm); res(); };
    const tm = setTimeout(fin, 700);
    videoEl.addEventListener('seeked', fin);
    try { videoEl.currentTime = Math.min(t, Math.max(0, dur - 0.03)); } catch (e) { fin(); }
  });

  onProgress(0, 0);
  for (let i = 0; i < total; i++) {
    const t = i * step;
    // eslint-disable-next-line no-await-in-loop
    await seek(t);
    cx.drawImage(videoEl, 0, 0, cv.width, cv.height);
    ts += 33;
    try {
      const res = kitRef.landmarker.detectForVideo(cv, ts);
      const arr = res && res.landmarks && res.landmarks[0];
      if (arr && arr.length >= 33) {
        frames.push({
          t: Math.round(t * 1000),
          lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z || 0, v: p.visibility == null ? 1 : p.visibility })),
        });
      }
    } catch (e) { /* 单帧失败忽略 */ }
    onProgress((i + 1) / total, frames.length);
  }

  let sampledFps = 0;
  if (frames.length > 2) {
    const span = (frames[frames.length - 1].t - frames[0].t) / 1000;
    if (span > 0.1) sampledFps = (frames.length - 1) / span;
  }
  return {
    frames,
    url: videoEl.src,
    durationMs: Math.round(dur * 1000),
    videoDurationMs: Math.round(dur * 1000),
    sampledFps,
    delegate: kitRef.landmarker.__delegate || 'unknown',
    viaSeek: true,
  };
}

export function releaseVideo(videoEl) {
  if (videoEl.src && videoEl.src.startsWith('blob:')) URL.revokeObjectURL(videoEl.src);
  videoEl.removeAttribute('src');
  videoEl.classList.remove('visible');
}
