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
    const lm = await PoseLandmarker.createFromOptions(fileset, opts('GPU'));
    lm.__delegate = 'GPU';
    return lm;
  } catch (e) {
    // 部分设备 / 无 GPU 环境下退回 CPU，速度会明显变慢
    const lm = await PoseLandmarker.createFromOptions(fileset, opts('CPU'));
    lm.__delegate = 'CPU';
    return lm;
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
        poseKitState.delegate = landmarker.__delegate || 'unknown';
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
 * 视频文件解析：播放 + 采样推理
 *
 * 为什么不用逐帧 seek：seek 每帧都要从关键帧重新解码，实测 10 秒视频要 90 秒以上，
 * 且 'seeked' 偶发不触发。改成以 1.4× 播放、按时间间隔采样，耗时 ≈ 视频时长 / 1.4。
 *
 * 另一个坑：暂停状态下把 <video> 直接交给 detectForVideo 会拿到空帧（实测 0 关键点），
 * 所以统一先 drawImage 到 canvas 再推理，并把长边限制在 640px 提速。
 */
export async function analyzeVideoFile(file, videoEl, kitRef, { onProgress = () => {}, maxSeconds = 10, stepFps = 30, rate = 1.4 } = {}) {
  const url = URL.createObjectURL(file);
  videoEl.srcObject = null;
  videoEl.src = url;
  videoEl.classList.add('visible');
  videoEl.muted = true;
  videoEl.playsInline = true;

  await new Promise((res, rej) => {
    videoEl.onloadedmetadata = res;
    videoEl.onerror = () => rej(new Error('视频无法解码，换一段 mp4（H.264）试试'));
  });
  for (let i = 0; i < 20 && !Number.isFinite(videoEl.duration); i++) {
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

  const dur = Math.min(Number.isFinite(videoEl.duration) ? videoEl.duration : 0, maxSeconds);
  if (!dur || dur < 0.5) throw new Error('视频太短，至少需要 2 秒');

  const frames = [];
  const minGap = 1 / stepFps - 0.004;
  let lastT = -1;
  let ts = 1000;

  videoEl.currentTime = 0;
  try { videoEl.playbackRate = rate; } catch (e) { /* 某些浏览器不支持 */ }
  try {
    await videoEl.play();
  } catch (e) {
    // 后台标签页会被浏览器暂停视频，这时只能提示用户留在本页
    throw new Error('解析需要保持页面在前台，切回来后重试一次');
  }

  await new Promise((done) => {
    let stopped = false;
    const end = () => { if (!stopped) { stopped = true; done(); } };
    // 兜底：播放异常时不至于卡死
    const watchdog = setTimeout(end, (dur / Math.min(rate, 1)) * 1000 + 8000);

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

  // 实际采样帧率：设备算力不足时会远低于 stepFps，直接影响步频/触地时间精度
  let sampledFps = 0;
  if (frames.length > 2) {
    const span = (frames[frames.length - 1].t - frames[0].t) / 1000;
    if (span > 0.1) sampledFps = (frames.length - 1) / span;
  }
  return {
    frames, fps: stepFps, duration: dur, url, sampledFps,
    delegate: kitRef.landmarker.__delegate || 'unknown',
  };
}

export function releaseVideo(videoEl) {
  if (videoEl.src && videoEl.src.startsWith('blob:')) URL.revokeObjectURL(videoEl.src);
  videoEl.removeAttribute('src');
  videoEl.classList.remove('visible');
}
