// 基础几何工具：全部角度以「度」为单位，坐标约定 x 向右、y 向上（已做翻转变换后）
export const RAD2DEG = 180 / Math.PI;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const lerp = (a, b, t) => a + (b - a) * t;

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 向量 B->A */
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });

export function angleOf(v) {
  return Math.atan2(v.y, v.x) * RAD2DEG;
}

/** 以 B 为顶点，A-B-C 的夹角（0~180） */
export function interiorAngle(a, b, c) {
  const v1 = sub(a, b);
  const v2 = sub(c, b);
  const n1 = Math.hypot(v1.x, v1.y);
  const n2 = Math.hypot(v2.x, v2.y);
  if (n1 < 1e-9 || n2 < 1e-9) return NaN;
  const cos = clamp((v1.x * v2.x + v1.y * v2.y) / (n1 * n2), -1, 1);
  return Math.acos(cos) * RAD2DEG;
}

/** 向量(v)相对于参考方向 ref 的夹角，带符号（逆时针为正） */
export function signedAngle(ref, v) {
  return Math.atan2(ref.x * v.y - ref.y * v.x, ref.x * v.x + ref.y * v.y) * RAD2DEG;
}

export function mean(arr) {
  const a = arr.filter((v) => Number.isFinite(v));
  if (!a.length) return NaN;
  return a.reduce((s, v) => s + v, 0) / a.length;
}

export function median(arr) {
  const a = arr.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function percentile(arr, p) {
  const a = arr.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const idx = clamp((a.length - 1) * p, 0, a.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lerp(a[lo], a[hi], idx - lo);
}

export function stdev(arr) {
  const a = arr.filter((v) => Number.isFinite(v));
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

/** 简单滑动平均，窗口为奇数 */
export function smoothArray(arr, win = 5) {
  if (win <= 1) return arr.slice();
  const half = Math.floor(win / 2);
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0;
    let n = 0;
    for (let k = -half; k <= half; k++) {
      const j = i + k;
      if (j < 0 || j >= arr.length) continue;
      if (!Number.isFinite(arr[j])) continue;
      s += arr[j];
      n++;
    }
    out[i] = n ? s / n : NaN;
  }
  return out;
}

/** 线性插值取样 */
export function sampleAt(xs, ys, x) {
  if (!xs.length) return NaN;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= x) lo = m;
    else hi = m;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return lerp(ys[lo], ys[hi], t);
}

export const fmt = (v, d = 0) =>
  Number.isFinite(v) ? v.toFixed(d) : '—';
