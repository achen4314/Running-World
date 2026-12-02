/**
 * 合成跑姿数据生成器（用于示例演示与管线自检）
 *
 * 构造方式：以踝关节轨迹与膝关节屈曲曲线为输入，
 * 用「腿长不变」的几何约束反解髋高（r = cos(k/2)），
 * 因此支撑期足部真正贴地、髋部随屈膝自然下沉，参数与可测指标一一对应。
 */
import { clamp } from './geom.js';

const D2R = Math.PI / 180;
const THIGH = 0.5;
const SHANK = 0.5;
const FOOT_LEN = 0.26;
const ANKLE_GROUND = 0.06;

const legRadius = (kneeFlexDeg) => Math.cos((kneeFlexDeg / 2) * D2R);

/** 膝屈曲曲线（相位 0 = 触地） */
function kneeCurve(ph, P) {
  const sf = P.contactFrac;
  const kto = P.kneeFlexPeak * 0.72;
  if (ph <= sf) {
    const u = ph / sf;
    if (u < 0.45) return P.kneeFlexTD + (P.kneeFlexPeak - P.kneeFlexTD) * smoothstep(u / 0.45);
    return P.kneeFlexPeak + (kto - P.kneeFlexPeak) * smoothstep((u - 0.45) / 0.55);
  }
  const u = (ph - sf) / (1 - sf);
  if (u < 0.55) return kto + (P.kneeFlexSwing - kto) * smoothstep(u / 0.55);
  return P.kneeFlexSwing + (P.kneeFlexTD - P.kneeFlexSwing) * smoothstep((u - 0.55) / 0.45);
}

/** 踝相对髋的前后位置（腿长单位，正 = 在前） */
function ankleRelX(ph, P) {
  const sf = P.contactFrac;
  // 支撑期：由前向后线性推进（带轻微非线性，接近真实）
  if (ph <= sf) {
    const u = ph / sf;
    return P.overstride + (-P.pushback - P.overstride) * Math.pow(u, 1.15);
  }
  // 摆动期：先继续后移少许，再快速前摆
  const u = (ph - sf) / (1 - sf);
  if (u < 0.18) return -P.pushback + (P.pushback - 0.06) * smoothstep(u / 0.18);
  return -0.06 + (P.overstride + 0.06) * smoothstep((u - 0.18) / 0.82);
}

/** 足部倾角（正 = 趾尖高于脚跟） */
function footAngleCurve(ph, P) {
  const sf = P.contactFrac;
  if (ph <= sf) {
    const u = ph / sf;
    if (u < 0.3) return P.footStrike * (1 - u / 0.3);
    return -36 * smoothstep((u - 0.3) / 0.7);
  }
  const u = (ph - sf) / (1 - sf);
  return -36 + 44 * smoothstep(clamp(u / 0.55, 0, 1));
}

const smoothstep = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

function legPose(hipY, ph, P) {
  // 踝关节轨迹：支撑期严格贴地，摆动期按正弦抬起
  const stance = ph <= P.contactFrac;
  const a = ankleRelX(ph, P);
  let y = ANKLE_GROUND;
  if (!stance) {
    const u = (ph - P.contactFrac) / (1 - P.contactFrac);
    y = ANKLE_GROUND + Math.sin(u * Math.PI) * P.swingLift;
  }
  const ankle = { x: a, y };

  // 髋-踝距离决定膝屈曲：d = 2·0.5·cos(k/2)  =>  k = 2·acos(d)
  const d = Math.min(0.998, Math.hypot(a, y - hipY));
  const k = (2 * Math.acos(d)) * (180 / Math.PI);

  // 两圆交点求膝位置（取朝前的一侧）
  const half = Math.sqrt(Math.max(1e-6, 0.25 - (d / 2) ** 2));
  const mx = a / 2;
  const my = (y + hipY) / 2;
  const ux = -(y - hipY) / (d || 1);
  const uy = a / (d || 1);
  let knee = { x: mx + ux * half, y: my + uy * half };
  if (knee.x < mx) knee = { x: mx - ux * half, y: my - uy * half };

  const fa = footAngleCurve(ph, P) * D2R;
  const toe = { x: ankle.x + FOOT_LEN * Math.cos(fa), y: ankle.y + FOOT_LEN * Math.sin(fa) };
  const heel = { x: ankle.x - 0.085 * Math.cos(fa), y: ankle.y - 0.085 * Math.sin(fa) };
  return { knee, ankle, toe, heel, hip: { x: 0, y: hipY }, k, stance };
}

/** 由支撑腿几何反解髋高；腾空段做抛物线补间 */
function computeHipTrack(nFrames, strideSec, P) {
  const ys = new Array(nFrames).fill(NaN);
  for (let i = 0; i < nFrames; i++) {
    const cyclePhase = i / P.fps / strideSec;
    for (const off of [0, 0.5]) {
      const ph = (cyclePhase + off) % 1;
      if (ph <= P.contactFrac) {
        const k = kneeCurve(ph, P);
        const r = legRadius(k);
        const a = clamp(ankleRelX(ph, P), -r * 0.96, r * 0.96);
        ys[i] = ANKLE_GROUND + Math.sqrt(Math.max(0.0004, r * r - a * a));
        break;
      }
    }
  }
  // 腾空段补间 + 轻微弹道抬升
  let i = 0;
  while (i < nFrames) {
    if (Number.isFinite(ys[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < nFrames && !Number.isFinite(ys[j])) j++;
    const prev = i > 0 ? ys[i - 1] : ys[j] ?? 1;
    const next = j < nFrames ? ys[j] : prev;
    const span = j - i + 1;
    for (let m = i; m < j; m++) {
      const u = (m - i + 1) / span;
      ys[m] = prev + (next - prev) * u + Math.sin(u * Math.PI) * P.flightRise;
    }
    i = j;
  }
  return ys.map((v) => (Number.isFinite(v) ? v : 1));
}

const DEFAULTS = {
  cadence: 172,
  overstridePct: 4,
  kneeFlexTD: 19,
  kneeFlexPeakStance: 44,
  trunkLean: 7,
  footStrikeAngle: 4,
  valgusDeg: 3,
  pelvicDropDeg: 2,
  heightCm: 172,
  fps: 30,
  seconds: 6,
  view: 'sagittal',
  contactFrac: null,
  swingLift: 0.4,
  flightRise: 0.012,
};

export function synthesizeGait(userParams = {}) {
  const p = { ...DEFAULTS, ...userParams };
  const legLenCm = p.heightCm * 0.52;
  const strideSec = 120 / p.cadence; // 一个步态周期（同一侧两次触地）
  const fps = p.fps;
  const nFrames = Math.round(p.seconds * fps);

  const contactMs = p.contactMs ?? clamp(238 + (172 - p.cadence) * 2.4, 150, 400);
  const contactFrac = p.contactFrac ?? clamp(contactMs / 1000 / strideSec, 0.22, 0.46);

  const P = {
    ...p,
    kneeFlexPeak: p.kneeFlexPeakStance,
    footStrike: p.footStrikeAngle,
    contactFrac,
    pushback: 0.26 + 0.0018 * (p.cadence - 150),
    overstride: clamp(p.overstridePct / 100, -0.12, 0.32),
  };

  const hipTrack = computeHipTrack(nFrames, strideSec, P);
  const scale = 0.30;
  const frames = [];

  for (let i = 0; i < nFrames; i++) {
    const t = (i / fps) * 1000;
    const cyclePhase = i / fps / strideSec;
    const hipY = hipTrack[i];
    const lm = new Array(33).fill(null).map(() => ({ x: NaN, y: NaN, z: 0, v: 0 }));
    const jitter = () => (Math.random() - 0.5) * 0.0012;

    if (p.view === 'sagittal') {
      const toImg = (q, jx = 0, jy = 0) => ({
        x: 0.44 + q.x * scale + jx + jitter(),
        y: 0.82 - q.y * scale + jy + jitter(),
      });

      const legs = {};
      for (const [s, off] of [['left', 0], ['right', 0.5]]) {
        const ph = (cyclePhase + off) % 1;
        legs[s] = legPose(hipY, ph, P);
      }

      const lean = p.trunkLean * D2R;
      const trunkLen = 0.78;
      const shoulder = { x: hipY * 0 + trunkLen * Math.sin(lean), y: hipY + trunkLen * Math.cos(lean) };
      const head = { x: shoulder.x + 0.26 * Math.sin(lean), y: shoulder.y + 0.26 * Math.cos(lean) };

      lm[23] = { ...toImg({ x: 0, y: hipY }), v: 0.97 };
      lm[24] = { ...toImg({ x: 0, y: hipY }), v: 0.97 };
      lm[11] = { ...toImg(shoulder), v: 0.95 };
      lm[12] = { ...toImg(shoulder), v: 0.95 };
      lm[0] = { ...toImg(head), v: 0.9 };
      lm[7] = { ...toImg({ x: head.x - 0.03, y: head.y }), v: 0.55 };
      lm[8] = { ...toImg({ x: head.x + 0.01, y: head.y }), v: 0.55 };

      const map = { left: [25, 27, 29, 31, 13, 15], right: [26, 28, 30, 32, 14, 16] };
      for (const s of ['left', 'right']) {
        const L = legs[s];
        const [ki, ai, hi, ti, ei, wi] = map[s];
        const far = s === 'right';
        const vv = far ? 0.85 : 0.97;
        const sx = far ? 0.004 : -0.002;
        const adj = (q) => toImg({ x: q.x + sx, y: q.y });
        lm[ki] = { ...adj(L.knee), v: vv };
        lm[ai] = { ...adj(L.ankle), v: vv };
        lm[hi] = { ...adj(L.heel), v: vv * 0.92 };
        lm[ti] = { ...adj(L.toe), v: vv * 0.92 };
        // 对侧手臂前摆
        const armPh = ((cyclePhase + (s === 'left' ? 0.5 : 0)) % 1) * 2 * Math.PI;
        const armAng = 30 * D2R * Math.sin(armPh);
        const elbow = {
          x: shoulder.x + 0.28 * Math.sin(lean - armAng),
          y: shoulder.y - 0.28 * Math.cos(lean - armAng),
        };
        const wrist = {
          x: elbow.x + 0.24 * Math.sin(lean + armAng * 0.5),
          y: elbow.y - 0.24 * Math.cos(lean + armAng * 0.5),
        };
        lm[ei] = { ...adj(elbow), v: vv * 0.8 };
        lm[wi] = { ...adj(wrist), v: vv * 0.7 };
      }
    } else {
      // 正面视角
      const hipW = 0.28;
      const shW = 0.34;
      const tilt = p.pelvicDropDeg * D2R;
      const leftStance = (cyclePhase % 1) <= contactFrac;
      const rightStance = ((cyclePhase + 0.5) % 1) <= contactFrac;
      const dropR = leftStance ? 1 : 0;
      const dropL = rightStance ? 1 : 0;

      const toImg = (q) => ({ x: 0.5 + q.x * scale + jitter(), y: 0.86 - q.y * scale + jitter() });

      const legs = {};
      for (const s of ['left', 'right']) {
        const sgn = s === 'left' ? -1 : 1;
        const ph = (cyclePhase + (s === 'left' ? 0 : 0.5)) % 1;
        const hip = {
          x: sgn * hipW * 0.5,
          y: hipY + (s === 'left' ? -dropL : -dropR) * Math.sin(tilt) * hipW,
        };
        const stance = ph <= contactFrac;
        const u = stance ? 0 : (ph - contactFrac) / (1 - contactFrac);
        const lift = stance ? 0 : Math.sin(u * Math.PI) * 0.18;
        const ankle = { x: sgn * (hipW * 0.5 - 0.025), y: ANKLE_GROUND + lift };
        const chordMid = { x: (hip.x + ankle.x) / 2, y: (hip.y + ankle.y) / 2 };
        const inward = -sgn;
        const knee = {
          x: chordMid.x + inward * p.valgusDeg * 0.0044,
          y: chordMid.y - 0.01 - lift * 0.45,
        };
        const toe = { x: ankle.x + sgn * 0.035, y: ankle.y - 0.13 + lift * 0.2 };
        const heel = { x: ankle.x, y: ankle.y + 0.06 + lift * 0.2 };
        legs[s] = { hip, knee, ankle, toe, heel };
      }

      lm[23] = { ...toImg(legs.left.hip), v: 0.97 };
      lm[24] = { ...toImg(legs.right.hip), v: 0.97 };
      lm[11] = { ...toImg({ x: -shW * 0.5, y: hipY + 0.78 }), v: 0.95 };
      lm[12] = { ...toImg({ x: shW * 0.5, y: hipY + 0.78 }), v: 0.95 };
      lm[0] = { ...toImg({ x: 0, y: hipY + 1.02 }), v: 0.9 };
      lm[7] = { ...toImg({ x: -0.05, y: hipY + 1.02 }), v: 0.55 };
      lm[8] = { ...toImg({ x: 0.05, y: hipY + 1.02 }), v: 0.55 };
      const map = { left: [25, 27, 29, 31], right: [26, 28, 30, 32] };
      for (const s of ['left', 'right']) {
        const L = legs[s];
        const [ki, ai, hi, ti] = map[s];
        lm[ki] = { ...toImg(L.knee), v: 0.95 };
        lm[ai] = { ...toImg(L.ankle), v: 0.95 };
        lm[hi] = { ...toImg(L.heel), v: 0.85 };
        lm[ti] = { ...toImg(L.toe), v: 0.85 };
      }
      const sgnL = -1;
      lm[13] = { ...toImg({ x: sgnL * 0.2, y: hipY + 0.6 }), v: 0.8 };
      lm[14] = { ...toImg({ x: 0.2, y: hipY + 0.6 }), v: 0.8 };
      lm[15] = { ...toImg({ x: sgnL * 0.22, y: hipY + 0.4 }), v: 0.7 };
      lm[16] = { ...toImg({ x: 0.22, y: hipY + 0.4 }), v: 0.7 };
    }

    frames.push({ t, lm });
  }

  return {
    frames,
    meta: {
      fps,
      view: p.view,
      heightCm: p.heightCm,
      synthetic: true,
      contactFrac,
      params: p,
    },
  };
}

export const DEMO_PRESETS = {
  faultySagittal: {
    key: 'faultySagittal',
    name: '典型错误跑姿（侧面）',
    desc: '步频偏低、落点远在重心前方、膝近乎伸直着地、躯干折腰、足跟重落地',
    tag: '风险较高',
    tone: 'bad',
    params: {
      view: 'sagittal', cadence: 148, overstridePct: 18, kneeFlexTD: 8,
      kneeFlexPeakStance: 34, trunkLean: 18, footStrikeAngle: 26,
    },
  },
  optimalSagittal: {
    key: 'optimalSagittal',
    name: '优化后跑姿（侧面）',
    desc: '步频提升、落点回到髋下、触地膝屈曲缓冲充分、躯干整体前倾',
    tag: '参考良好',
    tone: 'good',
    params: {
      view: 'sagittal', cadence: 176, overstridePct: 2, kneeFlexTD: 21,
      kneeFlexPeakStance: 46, trunkLean: 7, footStrikeAngle: 2,
    },
  },
  faultyFrontal: {
    key: 'faultyFrontal',
    name: '膝内扣跑姿（正面）',
    desc: '支撑期膝轨迹向中线塌陷、对侧骨盆明显下沉',
    tag: '风险较高',
    tone: 'bad',
    params: { view: 'frontal', cadence: 162, valgusDeg: 15, pelvicDropDeg: 9 },
  },
  optimalFrontal: {
    key: 'optimalFrontal',
    name: '优化后跑姿（正面）',
    desc: '膝轨迹对齐第二趾方向、骨盆保持水平',
    tag: '参考良好',
    tone: 'good',
    params: { view: 'frontal', cadence: 174, valgusDeg: 4, pelvicDropDeg: 2 },
  },
};
