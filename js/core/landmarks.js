// MediaPipe BlazePose 33 关键点定义（与 freeMoCap 使用的姿态骨干一致）
import { dist, median, percentile, smoothArray, clamp } from './geom.js';

export const LM = {
  nose: 0,
  lEar: 7,
  rEar: 8,
  lShoulder: 11,
  rShoulder: 12,
  lElbow: 13,
  rElbow: 14,
  lWrist: 15,
  rWrist: 16,
  lHip: 23,
  rHip: 24,
  lKnee: 25,
  rKnee: 26,
  lAnkle: 27,
  rAnkle: 28,
  lHeel: 29,
  rHeel: 30,
  lToe: 31,
  rToe: 32,
};

export const LM_COUNT = 33;

export const EDGES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 29], [27, 31], [29, 31],
  [24, 26], [26, 28], [28, 30], [28, 32], [30, 32],
];

export const SIDES = ['left', 'right'];

/** 单侧关键点索引表 */
export const SIDE_IDX = {
  left: { hip: LM.lHip, knee: LM.lKnee, ankle: LM.lAnkle, heel: LM.lHeel, toe: LM.lToe, shoulder: LM.lShoulder, elbow: LM.lElbow, wrist: LM.lWrist },
  right: { hip: LM.rHip, knee: LM.rKnee, ankle: LM.rAnkle, heel: LM.rHeel, toe: LM.rToe, shoulder: LM.rShoulder, elbow: LM.rElbow, wrist: LM.rWrist },
};

/**
 * 统一帧结构：{ t: 毫秒, lm: Array(33) of {x, y, z, v} }
 * 输入允许来自：
 *  - MediaPipe 原生结果（normalized landmark 对象）
 *  - 导入 JSON（[x,y,z,visibility] 四元数组）
 */
export function normalizeFrames(raw) {
  const frames = [];
  for (const f of raw || []) {
    const lm = [];
    const src = f.lm || f.landmarks || [];
    for (let i = 0; i < LM_COUNT; i++) {
      const p = src[i];
      if (!p) {
        lm.push({ x: NaN, y: NaN, z: 0, v: 0 });
        continue;
      }
      if (Array.isArray(p)) {
        lm.push({ x: p[0]==null?NaN:+p[0], y: p[1]==null?NaN:+p[1], z: +(p[2] ?? 0), v: p[3] == null ? 1 : +p[3] });
      } else {
        lm.push({ x: +p.x, y: +p.y, z: +(p.z ?? 0), v: Number(p.visibility ?? p.v ?? 1) });
      }
    }
    frames.push({ t: f.t ?? f.timestamp ?? 0, lm });
  }
  return frames;
}

/**
 * 关键点平滑 + 跳变修复
 *
 * 两件事分开做，因为它们的代价不一样：
 *  1) 跳变修复：某一帧把膝盖认到别处 → 用前后均值替换。只有明显错误才动，安全。
 *  2) 时间滤波：
 *     - 分析用「中值 3」：能去掉单帧毛刺，又不会削掉触地瞬间那种尖锐的峰谷，
 *       触地时刻与触地膝角都跟原始数据对得上（EMA 会把 8° 削成 24°，不能用于指标）。
 *     - 绘制用「中值 3 + 轻 EMA」：骨架更稳，看起来不抖。
 */
export function smoothFrames(frames, opts = {}) {
  const n = frames.length;
  const aligned = opts.trackLegs ? continuousLegs(frames,opts.aspect,opts.legacyTiming) : { frames };
  frames = aligned.frames;
  const emaAlpha = opts.ema == null ? 0 : opts.ema; // 0 = 不做 EMA（分析用）
  if (n < 3) return { frames, jumps: 0, rate: 0 };

  // 用腿长做尺度参考，阈值不随拍摄距离变化
  const seg = [];
  for (const f of frames) {
    for (const s of SIDES) {
      const idx = SIDE_IDX[s];
      const hp = f.lm[idx.hip];
      const kn = f.lm[idx.knee];
      const an = f.lm[idx.ankle];
      if (!hp || !kn || !an || hp.v < 0.3 || kn.v < 0.3 || an.v < 0.3) continue;
      const v = dist(hp, kn) + dist(kn, an);
      if (Number.isFinite(v) && v > 0) seg.push(v);
    }
  }
  const legLen = percentile(seg, 0.9) || 0.2;
  const tol = legLen * (opts.jumpTol || 0.45);

  const work = frames.map((f) => ({ t: f.t, lm: f.lm.map((p) => ({ x: p.x, y: p.y, z: p.z, v: p.v })) }));

  // ---- 1) 跳变修复 ----
  let jumps = 0;
  for (let i = 1; i < n - 1; i++) {
    for (let k = 0; k < LM_COUNT; k++) {
      const cur = frames[i].lm[k];
      const prev = frames[i - 1].lm[k];
      const next = frames[i + 1].lm[k];
      if (!cur || !prev || !next) continue;
      if (![cur.x, prev.x, next.x, cur.y, prev.y, next.y].every(Number.isFinite)) continue;
      const dPrev = dist(cur, prev);
      const dNext = dist(cur, next);
      const dPN = dist(prev, next);
      if (dPrev > tol && dNext > tol && dPN < tol * 0.8) {
        work[i].lm[k] = {
          x: (prev.x + next.x) / 2,
          y: (prev.y + next.y) / 2,
          z: cur.z || 0,
          v: Math.min(cur.v == null ? 1 : cur.v, 0.35),
        };
        jumps++;
      }
    }
  }

  // ---- 2) 中值 3（保形） ----
  const med = work.map((f) => ({ t: f.t, lm: f.lm.map((p) => ({ ...p })) }));
  for (let i = 1; i < n - 1; i++) {
    for (let k = 0; k < LM_COUNT; k++) {
      const a = work[i - 1].lm[k];
      const b = work[i].lm[k];
      const c = work[i + 1].lm[k];
      if (!a || !b || !c) continue;
      if (![a.x, b.x, c.x].every(Number.isFinite)) continue;
      const xs = [a.x, b.x, c.x].sort((p, q) => p - q);
      const ys = [a.y, b.y, c.y].sort((p, q) => p - q);
      med[i].lm[k] = { x: xs[1], y: ys[1], z: b.z, v: b.v };
    }
  }

  // ---- 3) 可选轻 EMA（只给绘制用，不加相位补偿也不影响指标） ----
  if (!emaAlpha) {
    return { switches:aligned.switches, reassigned:aligned.reassigned, frames: med, jumps, rate: n ? jumps / (n * LM_COUNT) : 0 };
  }
  const out = med.map((f) => ({ t: f.t, lm: f.lm.map((p) => ({ ...p })) }));
  for (let i = 1; i < n; i++) {
    for (let k = 0; k < LM_COUNT; k++) {
      const cur = med[i].lm[k];
      const prev = out[i - 1].lm[k];
      if (!cur || !prev) continue;
      if (!Number.isFinite(cur.x) || !Number.isFinite(prev.x)) continue;
      if ((cur.v ?? 1) < 0.25) continue;
      out[i].lm[k] = {
        x: prev.x * (1 - emaAlpha) + cur.x * emaAlpha,
        y: prev.y * (1 - emaAlpha) + cur.y * emaAlpha,
        z: cur.z,
        v: cur.v,
      };
    }
  }
  return { frames: out, jumps, rate: n ? jumps / (n * LM_COUNT) : 0 };
}

/**
 * 预处理：尺度归一化 + 坐标系翻转 + 地面参考
 * 输出坐标单位 = 「腿长」（thigh + shank），原点在髋中点正下方地面，y 向上。
 * 这样角度与长度指标都不受相机距离影响。
 */
export function preprocess(frames, opts = {}) {
  const { fps } = opts;
  const n = frames.length;
  // 斜向机位下，水平方向被 cos(夹角) 压缩：把 x 拉伸回去，
  // 矢状面角度与跨步距离才接近真实值。正面/侧面不需要校正（xk = 1）。
  const xk = Number.isFinite(opts.xScale) && opts.xScale > 0 ? opts.xScale : 1;
  const seg = (a, b) => Math.hypot((b.x - a.x) * xk, b.y - a.y);

  // 段长在投影后会缩短（正视看矢状动作时尤其明显），
  // 因此用「最大观测段长」而不是中位数估计腿长。
  const segSum = [];
  for (const f of frames) {
    for (const s of SIDES) {
      const idx = SIDE_IDX[s];
      const hp = f.lm[idx.hip];
      const kn = f.lm[idx.knee];
      const an = f.lm[idx.ankle];
      if (hp.v < 0.3 || kn.v < 0.3 || an.v < 0.3) continue;
      const v = seg(hp, kn) + seg(kn, an);
      if (Number.isFinite(v)) segSum.push(v);
    }
  }
  let legLenPx = percentile(segSum, 0.9);
  if (!Number.isFinite(legLenPx) || legLenPx < 1e-6) {
    // 退化情况：用髋-踝直线距离估计
    const d = [];
    for (const f of frames) {
      d.push(seg(f.lm[LM.lHip], f.lm[LM.lAnkle]), seg(f.lm[LM.rHip], f.lm[LM.rAnkle]));
    }
    legLenPx = median(d) || 1;
  }

  // 逐帧局部坐标（单位腿长，y 向上）
  const loc = frames.map((f) => {
    const hipMid = {
      x: (f.lm[LM.lHip].x + f.lm[LM.rHip].x) / 2,
      y: (f.lm[LM.lHip].y + f.lm[LM.rHip].y) / 2,
    };
    const shMid = {
      x: (f.lm[LM.lShoulder].x + f.lm[LM.rShoulder].x) / 2,
      y: (f.lm[LM.lShoulder].y + f.lm[LM.rShoulder].y) / 2,
    };
    const conv = (p) => ({
      x: ((p.x - hipMid.x) * xk) / legLenPx,
      y: -(p.y - hipMid.y) / legLenPx,
    });
    const out = { t: f.t };
    for (let i = 0; i < LM_COUNT; i++) out[i] = conv(f.lm[i]);
    out.hipMid = conv({ x: hipMid.x, y: hipMid.y });
    out.shMid = conv(shMid);
    out._rawHipMid = hipMid;
    out._vis = (s) => Math.min(f.lm[SIDE_IDX[s].hip].v, f.lm[SIDE_IDX[s].knee].v, f.lm[SIDE_IDX[s].ankle].v);
    return out;
  });

  // 地面参考：用踝关节在图像中的最高像素值（y 向下）作为触地基准线
  // 注意必须用绝对图像坐标——髋部起伏会污染「相对髋部」的高度
  const rawAnkle = {};
  for (const s of SIDES) {
    rawAnkle[s] = frames.map((f) => f.lm[SIDE_IDX[s].ankle].y);
  }
  const ground = {};
  for (const s of SIDES) {
    ground[s] = percentile(rawAnkle[s], 0.95);
  }

  // 前进方向：膝关节在解剖上恒位于「髋-踝连线」的前方（屈膝只会把膝推向前），
  // 因此膝相对髋踝中点的偏移方向即为行进方向。比「足部速度最快方向」更稳健，
  // 后者在低步频、大跨步时会被更快的支撑期后拉动作误导。
  const kneeLead = [];
  for (const s of SIDES) {
    for (const l of loc) {
      const kx = l[SIDE_IDX[s].knee].x;
      const mx = (l[SIDE_IDX[s].hip].x + l[SIDE_IDX[s].ankle].x) / 2;
      if (Number.isFinite(kx) && Number.isFinite(mx)) kneeLead.push(kx - mx);
    }
  }
  const kl = median(kneeLead);
  let travelSign = Number.isFinite(kl) && Math.abs(kl) > 1e-4 ? Math.sign(kl) : 1;

  if (!Number.isFinite(kl) || Math.abs(kl) < 1e-4) {
    const vel = [];
    for (const s of SIDES) {
      for (let i = 1; i < loc.length; i++) {
        const dx = loc[i][SIDE_IDX[s].ankle].x - loc[i - 1][SIDE_IDX[s].ankle].x;
        const dt = (loc[i].t - loc[i - 1].t) / 1000;
        if (dt > 0.001) vel.push(dx / dt);
      }
    }
    if (vel.length > 8) {
      const abs = vel.map(Math.abs).sort((a, b) => a - b);
      const thresh = abs[Math.floor(abs.length * 0.85)];
      const fast = vel.filter((v) => Math.abs(v) >= thresh);
      const m = median(fast);
      if (Number.isFinite(m) && Math.abs(m) > 1e-6) travelSign = Math.sign(m);
    }
  }

  // 平滑：足高（相对地面）、髋部高度等序列
  const smooth = {};
  for (const s of SIDES) {
    const fh = rawAnkle[s].map((y) => (ground[s] - y) / legLenPx);
    smooth[`footHeight_${s}`] = smoothArray(fh, 3);
  }

  // 髋部绝对位置（逐帧居中会把髋中点归零，这里保留真实起伏与摆动）
  const refHipY = median(loc.map((l) => l._rawHipMid.y));
  const refHipX = median(loc.map((l) => l._rawHipMid.x));
  const hipAbsY = loc.map((l) => (refHipY - l._rawHipMid.y) / legLenPx);
  const hipAbsX = loc.map((l) => (l._rawHipMid.x - refHipX) / legLenPx);
  const hipY = smoothArray(hipAbsY, 5);
  const hipX = smoothArray(hipAbsX, 5);

  return {
    frames,
    loc,
    legLenPx,
    ground,
    travelSign,
    smooth,
    hipY,
    hipX,
    hipAbsY,
    hipAbsX,
    fps: fps || estimateFps(frames),
    durationSec: frames.length > 1 ? (frames[frames.length - 1].t - frames[0].t) / 1000 : 0,
  };
}

/**
 * 判断拍摄视角：正面时髋/肩在画面里是「张开」的，侧面时几乎重合。
 * 用腿长归一化后，这个比值与拍摄距离无关，可以稳定区分两者。
 *
 * 投影宽度 ∝ cos(镜头与正面的夹角)：正面 0° 最宽、纯侧面 90° 最窄。
 * 因此不只看两个宽度阈值，而是反推出角度——斜 45° 这种中间地带也能给出
 * 「斜向 + 约 XX°」，让分析层决定要不要做投影校正，而不是默默当成侧面。
 */
const FRONTAL_WIDTH = 0.3; // 正对镜头时髋(或肩)的投影宽 ≈ 0.30 腿长（经验值）

export function detectView(pre) {
  const hip = [];
  const sh = [];
  for (const l of pre.loc) {
    const hw = Math.abs(l[LM.rHip].x - l[LM.lHip].x);
    const sw = Math.abs(l[LM.rShoulder].x - l[LM.lShoulder].x);
    if (Number.isFinite(hw)) hip.push(hw);
    if (Number.isFinite(sw)) sh.push(sw);
  }
  const w = Math.max(median(hip) || 0, median(sh) || 0);
  const yawDeg = Math.round((Math.acos(clamp(w / FRONTAL_WIDTH, 0, 1)) * 180) / Math.PI);
  let view;
  if (yawDeg <= 26) view = 'frontal';
  else if (yawDeg >= 64) view = 'sagittal';
  else view = 'oblique';
  return { view, width: w, yawDeg };
}

export function estimateFps(frames) {
  const dts = [];
  for (let i = 1; i < frames.length; i++) {
    const d = (frames[i].t - frames[i - 1].t) / 1000;
    if (d > 0.001 && d < 1) dts.push(d);
  }
  const m = median(dts);
  return m ? clamp(Math.round(1 / m), 5, 240) : 30;
}

/** 输出用于绘制的图像坐标（0~1） */
export function toImageCoords(frame, legLenPx) {
  return frame.lm.map((p) => ({ x: p.x, y: p.y, v: p.v }));
}

// For running footage only. Minimize discontinuities in the two lower-leg
// trajectories as a pair. Distances are in image-height units. A short-lived
// side swap must explain more than a small amount of ordinary leg motion.
export function continuousLegs(frames, aspect = 1, legacyTiming = false) {
  if (frames.length < 3) return { frames, switches:0, reassigned:0 };
  const n = frames.length, back = new Uint8Array(2*n);
  // During a dropped frame a leg can move farther without a side swap.
  // Compare squared displacement over the typical observed interval. A
  // shorter-than-usual step must not amplify sub-pixel tracking jitter.
  const typical=legacyTiming?Infinity:median(frames.slice(1).map((f,i)=>f.t-frames[i].t).filter(dt=>dt>0))||Infinity;
  let prev = [0,0.06];
  for (let i=1; i<n; i++) {
    const a = frames[i-1], b = frames[i], dt = b.t-a.t;
    const cost = [0,0];
    let weight = 0, scale = 0;
    for (const side of [0,1]) {
      const shoulder = a.lm[11+side], hip = a.lm[23+side];
      scale += Math.hypot((shoulder.x-hip.x)*aspect,shoulder.y-hip.y)/2;
      for (const j of [25,27,29,31]) {
        const p = a.lm[j+side], q = b.lm[j+side], alt = b.lm[j+1-side];
        const w = Math.min(p.v,q.v,alt.v) * (j<29 ? 2 : 0.5);
        if (!(w>0.1) || ![p.x,p.y,q.x,q.y,alt.x,alt.y].every(Number.isFinite)) continue;
        weight += w;
        const dist2 = z => ((z.x-p.x)*aspect)**2+(z.y-p.y)**2;
        cost[0] += w*dist2(q);
        cost[1] += w*dist2(alt);
      }
    }
    const valid = dt>0 && dt<125 && weight>=2 && scale>0.025;
    if (!legacyTiming && (!valid || Math.round(dt/typical)>2)) {
      // More than one missing observation or an invisible limb breaks
      // correspondence. End the previous chain on its own best state.
      // The next segment must not relabel everything before the gap.
      back[2*i]=back[2*i+1]=Number(prev[1]<prev[0]);
      prev=[0,0.06];
      continue;
    }
    const next = [];
    for (let side=0; side<2; side++) {
      const unit = weight*scale*scale*Math.max(1,dt/typical)**2 || 1;
      const stay = valid ? prev[side]+cost[0]/unit : 0;
      const flip = valid ? prev[1-side]+cost[1]/unit+0.055 : Infinity;
      back[i*2+side] = flip<stay ? 1-side : side;
      next[side] = Math.min(stay,flip) + side*0.022;
    }
    prev=next;
  }
  let side = Number(prev[1]<prev[0]), switches=0, reassigned=0;
  const out = frames.slice();
  for (let i=n-1; i>=0; i--) {
    if (side) {
      const lm = frames[i].lm.slice();
      for (let k=23; k<=31; k+=2) [lm[k],lm[k+1]]=[lm[k+1],lm[k]];
      out[i] = { t:frames[i].t, lm };
      reassigned++;
    }
    if (!i) break;
    const prior=back[2*i+side];
    if (prior!==side) switches++;
    side=prior;
  }
  return { frames:out, switches, reassigned };
}
