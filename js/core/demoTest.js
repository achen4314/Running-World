// 测试板块的示例数据生成器（与跑步板块同一套关键点格式）
const D2R = Math.PI / 180;

function blank() {
  return new Array(33).fill(null).map(() => ({ x: NaN, y: NaN, z: 0, v: 0 }));
}

function project(scale = 0.30, cx = 0.5, cy = 0.86) {
  return (p) => ({ x: cx + p.x * scale, y: cy - p.y * scale, v: 1 });
}

function limbFromKnee(hip, ankle, kneeSide) {
  // 由髋、踝位置反解膝位置（两段等长 0.5），kneeSide=+1 取朝前解
  const dx = ankle.x - hip.x;
  const dy = ankle.y - hip.y;
  const d = Math.min(0.998, Math.hypot(dx, dy)) || 0.5;
  const half = Math.sqrt(Math.max(1e-6, 0.25 - (d / 2) ** 2));
  const mx = (hip.x + ankle.x) / 2;
  const my = (hip.y + ankle.y) / 2;
  const ux = -dy / d;
  const uy = dx / d;
  let knee = { x: mx + ux * half * kneeSide, y: my + uy * half * kneeSide };
  return knee;
}

/** 侧面：躯干前倾、头前引、膝角、重心偏移 */
export function genPosture({ seconds = 5, fps = 30, lean = 6, head = 14, knee = 4, com = 0 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.5, 0.86);
    const breathe = Math.sin(i / fps * 1.2) * 0.004;
    const hipY = 0.06 + Math.cos((knee / 2) * D2R) + breathe;
    const hip = { x: 0, y: hipY };
    const leanR = lean * D2R;
    const sh = { x: 0.78 * Math.sin(leanR), y: hipY + 0.78 * Math.cos(leanR) };
    const headP = { x: sh.x + 0.26 * Math.sin(leanR) + 0.26 * Math.sin(head * D2R), y: sh.y + 0.26 * Math.cos(leanR) };

    const ankle = { x: com / 100, y: 0.06 };
    const kneeP = limbFromKnee(hip, ankle, 1);
    const fa = 0;
    const toe = { x: ankle.x + 0.24, y: ankle.y + 0.02 };
    const heel = { x: ankle.x - 0.07, y: ankle.y - 0.02 };

    lm[23] = { ...toImg({ x: 0, y: hipY }), v: 0.97 };
    lm[24] = { ...toImg({ x: 0.01, y: hipY }), v: 0.97 };
    lm[11] = { ...toImg(sh), v: 0.95 };
    lm[12] = { ...toImg({ x: sh.x + 0.01, y: sh.y }), v: 0.95 };
    lm[0] = { ...toImg({ x: headP.x + 0.06, y: headP.y }), v: 0.9 };
    lm[7] = { ...toImg(headP), v: 0.6 };
    lm[8] = { ...toImg({ x: headP.x + 0.01, y: headP.y }), v: 0.6 };
    for (const [s, dx] of [['l', -0.006], ['r', 0.006]]) {
      const off = { x: dx, y: 0 };
      lm[s === 'l' ? 25 : 26] = { ...toImg({ x: kneeP.x + off.x, y: kneeP.y }), v: 0.96 };
      lm[s === 'l' ? 27 : 28] = { ...toImg({ x: ankle.x + off.x, y: ankle.y }), v: 0.96 };
      lm[s === 'l' ? 29 : 30] = { ...toImg({ x: heel.x + off.x, y: heel.y }), v: 0.9 };
      lm[s === 'l' ? 31 : 32] = { ...toImg({ x: toe.x + off.x, y: toe.y }), v: 0.9 };
    }
    lm[13] = { ...toImg({ x: sh.x - 0.05, y: sh.y - 0.3 }), v: 0.8 };
    lm[14] = { ...toImg({ x: sh.x + 0.05, y: sh.y - 0.3 }), v: 0.8 };
    lm[15] = { ...toImg({ x: sh.x - 0.04, y: sh.y - 0.55 }), v: 0.7 };
    lm[16] = { ...toImg({ x: sh.x + 0.04, y: sh.y - 0.55 }), v: 0.7 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

/** 正面：深蹲，膝内扣、下蹲深度、左右差 */
export function genSquat({ seconds = 8, fps = 30, valgus = 12, dropPct = 34, asym = 4 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.5, 0.94);
    const u = i / n;
    const cycle = Math.abs(Math.sin(u * Math.PI * 3));
    const hipW = 0.28;
    const hipY = 0.985 - (dropPct / 100) * cycle;

    for (const [s, sgn] of [['left', -1], ['right', 1]]) {
      // 正视投影：屈膝主要发生在矢状面，投影后表现为大腿/小腿变短；
      // 额状面角度只由膝相对髋-踝连线的内外偏移决定。
      const hip = { x: sgn * hipW * 0.5, y: hipY };
      const ankle = { x: sgn * (hipW * 0.5 + 0.015), y: 0.06 };
      const dx = ankle.x - hip.x;
      const dy = ankle.y - hip.y;
      const dd = Math.hypot(dx, dy) || 1e-6;
      const mx = (hip.x + ankle.x) / 2;
      const my = (hip.y + ankle.y) / 2;
      const v = valgus + (sgn > 0 ? asym / 2 : -asym / 2);
      const delta = (dd / 2) * Math.tan((v / 2) * D2R) * (0.35 + 0.65 * cycle);
      const knee = { x: mx - sgn * delta, y: my + 0.008 };
      lm[s === 'left' ? 23 : 24] = { ...toImg(hip), v: 0.97 };
      lm[s === 'left' ? 25 : 26] = { ...toImg(knee), v: 0.96 };
      lm[s === 'left' ? 27 : 28] = { ...toImg(ankle), v: 0.96 };
      lm[s === 'left' ? 29 : 30] = { ...toImg({ x: ankle.x, y: ankle.y + 0.05 }), v: 0.88 };
      lm[s === 'left' ? 31 : 32] = { ...toImg({ x: ankle.x + sgn * 0.05, y: ankle.y - 0.1 }), v: 0.88 };
    }
    const shY = hipY + 0.72 - 0.05 * cycle;
    lm[11] = { ...toImg({ x: -0.17, y: shY }), v: 0.95 };
    lm[12] = { ...toImg({ x: 0.17, y: shY }), v: 0.95 };
    lm[0] = { ...toImg({ x: 0, y: shY + 0.28 }), v: 0.9 };
    lm[7] = { ...toImg({ x: -0.05, y: shY + 0.28 }), v: 0.6 };
    lm[8] = { ...toImg({ x: 0.05, y: shY + 0.28 }), v: 0.6 };
    lm[13] = { ...toImg({ x: -0.30, y: shY + 0.34 }), v: 0.8 };
    lm[14] = { ...toImg({ x: 0.30, y: shY + 0.34 }), v: 0.8 };
    lm[15] = { ...toImg({ x: -0.30, y: shY + 0.62 }), v: 0.7 };
    lm[16] = { ...toImg({ x: 0.30, y: shY + 0.62 }), v: 0.7 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

/** 正面：单腿站立，另一脚抬起，身体晃动 */
export function genBalance({ seconds = 10, fps = 30, swayAmp = 0.012, drop = 7 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.32, 0.5, 0.9);
    const t = i / fps;
    const sway = Math.sin(t * 1.7) * swayAmp + Math.sin(t * 3.1) * swayAmp * 0.4;
    const up = t > 0.6;
    const hipW = 0.28;
    const hipY = 0.985;
    const tilt = drop * D2R;

    const hipL = { x: -hipW * 0.5 + sway, y: hipY + Math.sin(tilt) * hipW * 0.5 };
    const hipR = { x: hipW * 0.5 + sway, y: hipY - Math.sin(tilt) * hipW * 0.5 };
    const ankL = { x: -hipW * 0.5 + sway * 0.6, y: 0.06 };
    const ankR = { x: hipW * 0.5 + sway * 0.6 + (up ? 0.03 : 0), y: up ? 0.34 : 0.06 };
    const kneeL = limbFromKnee(hipL, ankL, -1);
    const kneeR = limbFromKnee(hipR, ankR, 1);
    lm[23] = { ...toImg(hipL), v: 0.97 };
    lm[24] = { ...toImg(hipR), v: 0.97 };
    lm[25] = { ...toImg(kneeL), v: 0.96 };
    lm[26] = { ...toImg(kneeR), v: 0.96 };
    lm[27] = { ...toImg(ankL), v: 0.96 };
    lm[28] = { ...toImg(ankR), v: 0.96 };
    lm[29] = { ...toImg({ x: ankL.x, y: ankL.y + 0.05 }), v: 0.88 };
    lm[30] = { ...toImg({ x: ankR.x, y: ankR.y + 0.05 }), v: 0.88 };
    lm[31] = { ...toImg({ x: ankL.x - 0.05, y: ankL.y - 0.1 }), v: 0.88 };
    lm[32] = { ...toImg({ x: ankR.x + 0.05, y: ankR.y - 0.1 }), v: 0.88 };
    const shY = hipY + 0.72;
    const leanX = sway * 2.4;
    lm[11] = { ...toImg({ x: -0.17 + sway + leanX, y: shY }), v: 0.95 };
    lm[12] = { ...toImg({ x: 0.17 + sway + leanX, y: shY }), v: 0.95 };
    lm[0] = { ...toImg({ x: sway + leanX, y: shY + 0.26 }), v: 0.9 };
    lm[7] = { ...toImg({ x: sway - 0.05, y: shY + 0.26 }), v: 0.6 };
    lm[8] = { ...toImg({ x: sway + 0.05, y: shY + 0.26 }), v: 0.6 };
    lm[13] = { ...toImg({ x: -0.28 + sway, y: shY - 0.26 }), v: 0.8 };
    lm[14] = { ...toImg({ x: 0.28 + sway, y: shY - 0.26 }), v: 0.8 };
    lm[15] = { ...toImg({ x: -0.12 + sway, y: shY - 0.1 }), v: 0.7 };
    lm[16] = { ...toImg({ x: 0.12 + sway, y: shY - 0.1 }), v: 0.7 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

/** 侧面：连续提踵 */
export function genCalf({ seconds = 8, fps = 30, count = 10, upL = 0.075, upR = 0.062 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.48, 0.88);
    const t = i / n;
    const ph = (t * count) % 1;
    const rise = Math.sin(ph * Math.PI);
    const hipY = 0.985 + rise * 0.03;
    lm[23] = { ...toImg({ x: 0, y: hipY }), v: 0.97 };
    lm[24] = { ...toImg({ x: 0.01, y: hipY }), v: 0.97 };
    const shY = hipY + 0.78;
    lm[11] = { ...toImg({ x: 0.06, y: shY }), v: 0.95 };
    lm[12] = { ...toImg({ x: 0.07, y: shY }), v: 0.95 };
    lm[0] = { ...toImg({ x: 0.14, y: shY + 0.26 }), v: 0.9 };
    lm[7] = { ...toImg({ x: 0.1, y: shY + 0.26 }), v: 0.6 };
    lm[8] = { ...toImg({ x: 0.11, y: shY + 0.26 }), v: 0.6 };
    for (const [s, off, up] of [['left', -0.006, upL], ['right', 0.006, upR]]) {
      const ankleY = 0.06 + rise * up;
      const knee = { x: 0.012 * rise, y: (hipY + ankleY) / 2 };
      lm[s === 'left' ? 25 : 26] = { ...toImg({ x: knee.x + off, y: knee.y }), v: 0.96 };
      lm[s === 'left' ? 27 : 28] = { ...toImg({ x: 0.02 + off, y: ankleY }), v: 0.96 };
      lm[s === 'left' ? 29 : 30] = { ...toImg({ x: -0.03 + off, y: ankleY + 0.05 + rise * 0.02 }), v: 0.88 };
      lm[s === 'left' ? 31 : 32] = { ...toImg({ x: 0.18 + off, y: ankleY - 0.1 + rise * up * 0.7 }), v: 0.88 };
    }
    lm[13] = { ...toImg({ x: 0.02, y: shY - 0.3 }), v: 0.8 };
    lm[14] = { ...toImg({ x: 0.11, y: shY - 0.3 }), v: 0.8 };
    lm[15] = { ...toImg({ x: 0.03, y: shY - 0.55 }), v: 0.7 };
    lm[16] = { ...toImg({ x: 0.12, y: shY - 0.55 }), v: 0.7 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

import {liftDemo} from './strength.js';
import {moves,demoMotion} from './moves.js';
export const TEST_DEMOS = {
  ...Object.fromEntries(moves.map(d=>[d.id,()=>demoMotion(d.view==='frontal'?genSquat({seconds:10,dropPct:0}):genPosture({seconds:10}),d)])),
  press:()=>liftDemo(genSquat({seconds:10,dropPct:0,valgus:0,asym:0}),'press'),
  curl:()=>liftDemo(genPosture({seconds:10}),'curl'),
  row:()=>liftDemo(genPosture({seconds:10,lean:50}),'row'),
  posture: (opts) => genPosture({ seconds: 5, ...opts }),
  squat: (opts) => genSquat({ seconds: 8, ...opts }),
  balance: (opts) => genBalance({ seconds: 10, ...opts }),
  calf: (opts) => genCalf({ seconds: 8, ...opts }),
  pushup: (opts) => genPushup({ seconds: 12, ...opts }),
  pullup: (opts) => genPullup({ seconds: 14, ...opts }),
  situp: (opts) => genSitup({ seconds: 14, ...opts }),
};

// ---------------- 力量动作（计次类）----------------

/** 侧视俯卧撑：手脚固定，身体整体升降，肘角决定肩高 */
export function genPushup({ seconds = 12, fps = 30, count = 10, depth = 82, sag = 0.055 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  const L = 0.26;
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.50, 0.82);
    const u = (i / n) * count;
    const ph = u % 1;
    const k = 12 + (depth - 12) * (0.5 - 0.5 * Math.cos(ph * 2 * Math.PI));
    const d = Math.min(2 * L * 0.999, 2 * L * Math.cos((k / 2) * D2R));
    const wrist = { x: 0.40, y: 0.06 };
    const shY = 0.06 + Math.sqrt(Math.max(0.0004, d * d - 0.0004));
    const shoulder = { x: 0.42, y: shY };
    // 肘向后（朝脚）弯
    const mx = (shoulder.x + wrist.x) / 2;
    const my = (shoulder.y + wrist.y) / 2;
    const half = Math.sqrt(Math.max(1e-6, L * L - (d / 2) ** 2));
    const elbow = { x: mx - half * 0.9, y: my + half * 0.35 };

    const ankle = { x: -0.60, y: 0.06 };
    // 髋部落在「肩—踝」连线上，sag 表示刻意塌腰
    const hipX = -0.10;
    const hipOnLine = shoulder.y + (ankle.y - shoulder.y) * ((shoulder.x - hipX) / (shoulder.x - ankle.x));
    const hip = { x: hipX, y: hipOnLine - sag };

    lm[11] = { ...toImg(shoulder), v: 0.96 };
    lm[12] = { ...toImg({ x: shoulder.x - 0.01, y: shoulder.y }), v: 0.96 };
    lm[13] = { ...toImg(elbow), v: 0.92 };
    lm[14] = { ...toImg({ x: elbow.x - 0.01, y: elbow.y }), v: 0.92 };
    lm[15] = { ...toImg(wrist), v: 0.9 };
    lm[16] = { ...toImg({ x: wrist.x - 0.01, y: wrist.y }), v: 0.9 };
    lm[23] = { ...toImg(hip), v: 0.96 };
    lm[24] = { ...toImg({ x: hip.x + 0.01, y: hip.y }), v: 0.96 };
    lm[25] = { ...toImg({ x: hip.x - 0.28, y: hip.y - 0.01 }), v: 0.94 };
    lm[26] = { ...toImg({ x: hip.x - 0.29, y: hip.y - 0.01 }), v: 0.94 };
    lm[27] = { ...toImg(ankle), v: 0.92 };
    lm[28] = { ...toImg({ x: ankle.x + 0.01, y: ankle.y }), v: 0.92 };
    lm[29] = { ...toImg({ x: ankle.x - 0.04, y: ankle.y + 0.04 }), v: 0.85 };
    lm[30] = { ...toImg({ x: ankle.x - 0.03, y: ankle.y + 0.04 }), v: 0.85 };
    lm[31] = { ...toImg({ x: ankle.x + 0.12, y: ankle.y - 0.04 }), v: 0.85 };
    lm[32] = { ...toImg({ x: ankle.x + 0.13, y: ankle.y - 0.04 }), v: 0.85 };
    lm[0] = { ...toImg({ x: shoulder.x + 0.20, y: shoulder.y + 0.06 }), v: 0.9 };
    lm[7] = { ...toImg({ x: shoulder.x + 0.16, y: shoulder.y + 0.08 }), v: 0.6 };
    lm[8] = { ...toImg({ x: shoulder.x + 0.17, y: shoulder.y + 0.07 }), v: 0.6 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

/** 正视引体向上：双手固定于单杠，身体整体上移 */
export function genPullup({ seconds = 14, fps = 30, count = 8, rom = 132, swing = 0.008 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  const L = 0.26;
  const barY = 1.70;
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.50, 0.90);
    const u = (i / n) * count;
    const ph = u % 1;
    const s = 0.5 - 0.5 * Math.cos(ph * 2 * Math.PI);
    const k = 72 + (rom - 72) * s;
    const d = Math.min(2 * L * 0.999, 2 * L * Math.cos((k / 2) * D2R));
    const sway = Math.sin((i / fps) * 2.4) * swing * (1 - s * 0.6);
    const shY = barY - d;
    const shoulder = { x: sway, y: shY };
    const hip = { x: sway * 1.2, y: shY - 0.78 };
    const half = Math.sqrt(Math.max(1e-6, L * L - (d / 2) ** 2));
    lm[11] = { ...toImg({ x: -0.17 + sway, y: shY }), v: 0.96 };
    lm[12] = { ...toImg({ x: 0.17 + sway, y: shY }), v: 0.96 };
    lm[13] = { ...toImg({ x: -0.17 - half + sway, y: shY + d / 2 }), v: 0.93 };
    lm[14] = { ...toImg({ x: 0.17 + half + sway, y: shY + d / 2 }), v: 0.93 };
    lm[15] = { ...toImg({ x: -0.17 + sway, y: barY }), v: 0.9 };
    lm[16] = { ...toImg({ x: 0.17 + sway, y: barY }), v: 0.9 };
    lm[23] = { ...toImg({ x: -0.14 + sway, y: hip.y }), v: 0.96 };
    lm[24] = { ...toImg({ x: 0.14 + sway, y: hip.y }), v: 0.96 };
    lm[25] = { ...toImg({ x: -0.15 + sway, y: hip.y - 0.40 }), v: 0.94 };
    lm[26] = { ...toImg({ x: 0.15 + sway, y: hip.y - 0.40 }), v: 0.94 };
    lm[27] = { ...toImg({ x: -0.14 + sway, y: hip.y - 0.80 }), v: 0.92 };
    lm[28] = { ...toImg({ x: 0.14 + sway, y: hip.y - 0.80 }), v: 0.92 };
    lm[29] = { ...toImg({ x: -0.13 + sway, y: hip.y - 0.86 }), v: 0.85 };
    lm[30] = { ...toImg({ x: 0.15 + sway, y: hip.y - 0.86 }), v: 0.85 };
    lm[31] = { ...toImg({ x: -0.10 + sway, y: hip.y - 0.92 }), v: 0.85 };
    lm[32] = { ...toImg({ x: 0.18 + sway, y: hip.y - 0.92 }), v: 0.85 };
    lm[0] = { ...toImg({ x: sway, y: shY + 0.26 }), v: 0.9 };
    lm[7] = { ...toImg({ x: sway - 0.05, y: shY + 0.26 }), v: 0.6 };
    lm[8] = { ...toImg({ x: sway + 0.05, y: shY + 0.26 }), v: 0.6 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}

/** 侧视仰卧起坐：髋固定，躯干从平躺转到坐起 */
export function genSitup({ seconds = 14, fps = 30, count = 10, top = 78, bottom = 8 } = {}) {
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    const lm = blank();
    const toImg = project(0.30, 0.46, 0.80);
    const u = (i / n) * count;
    const ph = u % 1;
    const s = 0.5 - 0.5 * Math.cos(ph * 2 * Math.PI);
    const ang = (bottom + (top - bottom) * s) * D2R;
    const hip = { x: 0, y: 0.10 };
    const trunk = 0.62;
    const shoulder = { x: hip.x - trunk * Math.cos(ang), y: hip.y + trunk * Math.sin(ang) };
    const knee = { x: 0.34, y: 0.36 };
    const ankle = { x: 0.52, y: 0.06 };
    const head = {
      x: shoulder.x - 0.16 * Math.cos(ang),
      y: shoulder.y + 0.16 * Math.sin(ang),
    };

    lm[23] = { ...toImg(hip), v: 0.96 };
    lm[24] = { ...toImg({ x: hip.x + 0.01, y: hip.y }), v: 0.96 };
    lm[11] = { ...toImg(shoulder), v: 0.96 };
    lm[12] = { ...toImg({ x: shoulder.x + 0.01, y: shoulder.y }), v: 0.96 };
    lm[25] = { ...toImg(knee), v: 0.94 };
    lm[26] = { ...toImg({ x: knee.x + 0.01, y: knee.y }), v: 0.94 };
    lm[27] = { ...toImg(ankle), v: 0.92 };
    lm[28] = { ...toImg({ x: ankle.x + 0.01, y: ankle.y }), v: 0.92 };
    lm[29] = { ...toImg({ x: ankle.x - 0.04, y: ankle.y + 0.04 }), v: 0.85 };
    lm[30] = { ...toImg({ x: ankle.x - 0.03, y: ankle.y + 0.04 }), v: 0.85 };
    lm[31] = { ...toImg({ x: ankle.x + 0.12, y: ankle.y - 0.04 }), v: 0.9 };
    lm[32] = { ...toImg({ x: ankle.x + 0.13, y: ankle.y - 0.04 }), v: 0.9 };
    lm[0] = { ...toImg(head), v: 0.9 };
    lm[7] = { ...toImg({ x: head.x + 0.02, y: head.y - 0.02 }), v: 0.6 };
    lm[8] = { ...toImg({ x: head.x + 0.03, y: head.y - 0.01 }), v: 0.6 };
    // 双手抱胸
    lm[13] = { ...toImg({ x: shoulder.x + 0.14, y: shoulder.y - 0.06 }), v: 0.85 };
    lm[14] = { ...toImg({ x: shoulder.x + 0.15, y: shoulder.y - 0.05 }), v: 0.85 };
    lm[15] = { ...toImg({ x: shoulder.x + 0.06, y: shoulder.y - 0.18 }), v: 0.8 };
    lm[16] = { ...toImg({ x: shoulder.x + 0.07, y: shoulder.y - 0.17 }), v: 0.8 };
    frames.push({ t: (i / fps) * 1000, lm });
  }
  return frames;
}
