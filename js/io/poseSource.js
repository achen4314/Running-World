// 姿态来源：MediaPipe BlazePose（浏览器内推理）+ 摄像头 / 视频文件
import { estimateFps } from '../core/landmarks.js';

// 模型与推理引擎已内置在 vendor/ 下，断网也能用；
// 若静态资源缺失再回退 CDN。
const LOCAL_BASE = new URL('../../vendor/mediapipe/', import.meta.url).href;
const CDN_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/';
const LOCAL_MODEL = new URL('../../vendor/mediapipe/pose_landmarker.task', import.meta.url).href;
const CDN_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

let kit = null;
let loading = null;

export const poseKitState = { ready: false, error: null, source: null };

const trim = (s) => s.replace(/\/+$/, '');

async function build(base, modelUrl) {
  const mod = await import(/* @vite-ignore */ `${trim(base)}/vision_bundle.mjs`);
  const { FilesetResolver, PoseLandmarker } = mod;
  if (!PoseLandmarker) throw new Error('推理引擎缺少 PoseLandmarker');
  const fileset = await FilesetResolver.forVisionTasks(`${trim(base)}/wasm`);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: modelUrl, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    return await PoseLandmarker.createFromOptions(fileset, opts('GPU'));
  } catch (e) {
    // 部分设备 / 无 GPU 环境下退回 CPU
    return PoseLandmarker.createFromOptions(fileset, opts('CPU'));
  }
}

/**
 * 延迟加载姿态模型：先本地，失败再走 CDN。
 * 两个都失败时给出可操作提示，而不是白屏。
 */
export async function loadPoseKit(onStatus = () => {}) {
  if (kit) return kit;
  if (loading) return loading;
  onStatus('正在加载姿态模型…');

  loading = (async () => {
    const attempts = [
      { base: LOCAL_BASE, model: LOCAL_MODEL, tag: 'local' },
      { base: CDN_BASE, model: CDN_MODEL, tag: 'cdn' },
    ];
    let lastErr = null;
    for (const a of attempts) {
      try {
        const landmarker = await build(a.base, a.model);
        kit = { landmarker, modelUrl: a.model };
        poseKitState.ready = true;
        poseKitState.source = a.tag;
        onStatus(a.tag === 'local' ? '姿态模型已就绪' : '已切换到在线模型');
        return kit;
      } catch (e) {
        lastErr = e;
      }
    }
    poseKitState.error = String(lastErr && lastErr.message ? lastErr.message : lastErr);
    throw new Error('姿态模型没能加载。可以先试试「示例」或「导入文件」，这两项不需要模型。');
  })();

  loading.catch(() => { loading = null; });
  return loading;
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

/**
 * 实时采集若干秒：每帧推理并回调
 * @returns {{frames:Array, stop:Function}}
 */
export function recordFromVideo(videoEl, kitRef, { durationMs = 10000, onProgress = () => {} } = {}) {
  const frames = [];
  let raf = 0;
  let stopped = false;
  const t0 = performance.now();
  let lastTs = -1;

  const tick = () => {
    if (stopped) return;
    const now = performance.now();
    const elapsed = now - t0;
    const ts = Math.max(1, Math.round(now));
    if (ts > lastTs && videoEl.readyState >= 2) {
      lastTs = ts;
      try {
        const res = kitRef.landmarker.detectForVideo(videoEl, ts);
        const arr = res?.landmarks?.[0];
        if (arr && arr.length >= 33) {
          frames.push({ t: elapsed, lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 1 })) });
          onProgress(Math.min(1, elapsed / durationMs), frames.length);
        }
      } catch (e) { /* 单帧失败忽略 */ }
    }
    if (elapsed >= durationMs) {
      stopped = true;
      onProgress(1, frames.length);
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    frames,
    stop() { stopped = true; cancelAnimationFrame(raf); },
  };
}

/**
 * 视频文件离线解析：逐帧 seek + 推理
 */
export async function analyzeVideoFile(file, videoEl, kitRef, { onProgress = () => {}, maxSeconds = 12, stepFps = 30 } = {}) {
  const url = URL.createObjectURL(file);
  videoEl.srcObject = null;
  videoEl.src = url;
  videoEl.classList.add('visible');
  videoEl.muted = true;
  await new Promise((res, rej) => {
    videoEl.onloadedmetadata = res;
    videoEl.onerror = () => rej(new Error('视频无法解码，请换用 H.264 编码的 mp4'));
  });
  await videoEl.play().then(() => videoEl.pause()).catch(() => {});

  const dur = Math.min(videoEl.duration || 0, maxSeconds);
  const step = 1 / stepFps;
  const total = Math.max(1, Math.floor(dur / step));
  const frames = [];

  const seek = (t) => new Promise((res) => {
    const h = () => { videoEl.removeEventListener('seeked', h); res(); };
    videoEl.addEventListener('seeked', h);
    videoEl.currentTime = Math.min(t, (videoEl.duration || t) - 0.01);
  });

  for (let i = 0; i < total; i++) {
    const t = i * step;
    // eslint-disable-next-line no-await-in-loop
    await seek(t);
    try {
      const res = kitRef.landmarker.detectForVideo(videoEl, Math.round(performance.now()));
      const arr = res?.landmarks?.[0];
      if (arr && arr.length >= 33) {
        frames.push({ t: t * 1000, lm: arr.map((p) => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 1 })) });
      }
    } catch (e) { /* 忽略单帧 */ }
    if (i % 5 === 0) onProgress((i + 1) / total, frames.length);
  }
  onProgress(1, frames.length);
  return { frames, fps: stepFps, duration: dur, url };
}

export function releaseVideo(videoEl) {
  if (videoEl.src && videoEl.src.startsWith('blob:')) URL.revokeObjectURL(videoEl.src);
  videoEl.removeAttribute('src');
  videoEl.classList.remove('visible');
}
