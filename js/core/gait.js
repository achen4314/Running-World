// 步态事件检测与周期归一化
import { median, mean, sampleAt, smoothArray, stdev } from './geom.js';
import { SIDES, SIDE_IDX } from './landmarks.js';

export const CYCLE_POINTS = 101;

/**
 * 触地检测：以踝关节相对地面的高度做迟滞阈值判定。
 * 支撑期踝高接近基线（≈0），腾空期显著抬升。
 */
export function detectContacts(pre, side) {
  const h = pre.smooth[`footHeight_${side}`];
  const loc = pre.loc;
  const n = h.length;
  const minGap = Math.max(1, Math.round((0.06 / (1 / pre.fps)) || 2));
  const dt = 1 / pre.fps;

  const run = (thEnter, thExit) => {
    const raw = [];
    let inside = false;
    let start = -1;
    for (let i = 0; i < n; i++) {
      const v = h[i];
      if (!Number.isFinite(v)) {
        if (inside) { raw.push([start, i - 1]); inside = false; }
        continue;
      }
      if (!inside && v < thEnter) { inside = true; start = i; }
      else if (inside && v > thExit) { raw.push([start, i - 1]); inside = false; }
    }
    if (inside) raw.push([start, n - 1]);

    const merged = [];
    for (const c of raw) {
      const last = merged[merged.length - 1];
      if (last && c[0] - last[1] <= minGap) last[1] = c[1];
      else merged.push([...c]);
    }
    return merged
      .map(([a, b]) => ({
        side, tdIdx: a, toIdx: b, tdT: loc[a].t, toT: loc[b].t, durMs: (b - a) * dt * 1000,
      }))
      .filter((c) => c.durMs >= 70 && c.durMs <= 700);
  };

  // 默认阈值基于「脚离地高度」，适合镜头固定的常见场景
  let out = run(0.03, 0.045);
  if (out.length >= 2) return out;

  // 镜头移动、拍摄距离远、脚部偶尔出画时，绝对阈值会失效。
  // 改用该段信号自身的分位数定阈值，只要脚有周期性抬起落下就能分出来。
  const vals = h.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (vals.length < 10) return out;
  const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.round((vals.length - 1) * p)))];
  const lo = q(0.08);
  const hi = q(0.72);
  const span = hi - lo;
  if (!(span > 0.008)) return out;

  out = run(lo + span * 0.2, lo + span * 0.34);
  return out;
}

/** 用同侧相邻触地构建步态周期（TD→下一 TD） */
export function buildCycles(pre, contacts) {
  const cycles = [];
  for (const side of SIDES) {
    const cs = contacts.filter((c) => c.side === side);
    for (let i = 0; i < cs.length - 1; i++) {
      const a = cs[i];
      const b = cs[i + 1];
      const strideMs = b.tdT - a.tdT;
      if (strideMs < 300 || strideMs > 1800) continue;
      cycles.push({
        side,
        startIdx: a.tdIdx,
        endIdx: b.tdIdx,
        tdIdx: a.tdIdx,
        toIdx: a.toIdx,
        startT: a.tdT,
        endT: b.tdT,
        strideMs,
        contactMs: a.durMs,
        flightMs: strideMs - a.durMs,
      });
    }
  }
  return cycles;
}

/** 周期归一化：把一段周期内某序列插值到 0~100% */
export function resampleCycle(pre, angles, cycle) {
  const { startIdx, endIdx } = cycle;
  const t0 = pre.loc[startIdx].t;
  const t1 = pre.loc[endIdx].t;
  const span = t1 - t0 || 1;
  const xs = [];
  for (let i = startIdx; i <= endIdx; i++) xs.push((pre.loc[i].t - t0) / span);

  const series = {};
  const keys = ['kneeFlex', 'hipFlex', 'footAngle', 'ankleDorsi'];
  for (const k of keys) {
    series[k] = angles.slice(startIdx, endIdx + 1).map((a) => a.sides[cycle.side][k]);
  }
  series.hipMidY = pre.loc.slice(startIdx, endIdx + 1).map((l) => l.hipMid.y);
  series.ankleX = pre.loc.slice(startIdx, endIdx + 1).map((l) => l[ SIDE_IDX[cycle.side].ankle ].x);
  series.hipX = pre.loc.slice(startIdx, endIdx + 1).map((l) => l.hipMid.x);
  series.trunkLean = angles.slice(startIdx, endIdx + 1).map((a) => a.trunkLean);

  const out = {};
  for (const [k, ys] of Object.entries(series)) {
    const arr = [];
    for (let p = 0; p < CYCLE_POINTS; p++) arr.push(sampleAt(xs, ys, p / (CYCLE_POINTS - 1)));
    out[k] = arr;
  }
  return out;
}

/** 周期内事件帧定位：触地帧、支撑中期（膝屈曲峰值）、离地帧 */
export function cycleEvents(pre, angles, cycle) {
  const { startIdx, toIdx, endIdx } = cycle;
  let peakIdx = startIdx;
  let peak = -Infinity;
  for (let i = startIdx; i <= Math.max(startIdx, toIdx); i++) {
    const v = angles[i].sides[cycle.side].kneeFlex;
    if (v > peak) {
      peak = v;
      peakIdx = i;
    }
  }
  return { peakIdx, peakKneeFlex: peak };
}

/** 取某帧某序列统计，剔除 NaN */
export const gather = (arr) => arr.filter(Number.isFinite);

export function summarizeCycleSet(cycleSeries, key) {
  // cycleSeries: [ [101 个点] ... ]
  const out = [];
  for (let p = 0; p < CYCLE_POINTS; p++) {
    out.push(median(cycleSeries.map((s) => s[key][p])));
  }
  return out;
}

export { mean, stdev, median, smoothArray };
