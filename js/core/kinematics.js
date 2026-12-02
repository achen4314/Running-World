// 逐帧关节学计算
import { interiorAngle, angleOf, sub, mean, clamp } from './geom.js';
import { LM, SIDE_IDX, SIDES } from './landmarks.js';

/**
 * 计算一帧的关节角度。
 * 说明：单目视频只能得到二维投影，因此「矢状面角度」与「额状面角度」互斥，
 * 由采集视角（view）决定哪一组有效。函数本身都算，使用方按视角取舍。
 */
export function frameAngles(loc, travelSign) {
  const out = { sides: {} };

  for (const s of SIDES) {
    const idx = SIDE_IDX[s];
    const hip = loc[idx.hip];
    const knee = loc[idx.knee];
    const ankle = loc[idx.ankle];
    const toe = loc[idx.toe];
    const heel = loc[idx.heel];
    const sh = loc[idx.shoulder];

    const kneeInterior = interiorAngle(hip, knee, ankle);
    const hipInterior = interiorAngle(sh, hip, knee);
    const ankleInterior = interiorAngle(knee, ankle, toe);

    // 足部相对水平面的倾角：正值 = 趾尖高于脚跟（背屈 / 足跟着地倾向）
    const footVec = sub(toe, heel);
    const footAngle = Math.atan2(footVec.y, Math.abs(footVec.x) || 1e-6) * (180 / Math.PI);

    // 额状面：膝相对髋-踝连线的偏移，朝身体中线为正（膝内扣）
    const chordMidX = (hip.x + ankle.x) / 2;
    const offset = knee.x - chordMidX;
    const inwardDir = Math.sign(loc.hipMid.x - chordMidX) || -1;
    const valgusMag = 180 - kneeInterior;
    const valgus = valgusMag * (Math.sign(offset) === inwardDir ? 1 : -1);

    out.sides[s] = {
      kneeFlex: 180 - kneeInterior,
      hipFlex: 180 - hipInterior,
      ankleDorsi: ankleInterior - 90,
      footAngle,
      valgus,
      ankleX: ankle.x,
      ankleY: ankle.y,
      kneeX: knee.x,
      kneeY: knee.y,
      hipX: hip.x,
      hipY: hip.y,
    };
  }

  // 躯干前倾（矢状面）：正值 = 向前倾
  const trunk = sub(loc.shMid, loc.hipMid);
  out.trunkLean = Math.atan2(trunk.x * travelSign, Math.abs(trunk.y) || 1e-6) * (180 / Math.PI);

  // 骨盆侧倾（额状面）：正值 = 右侧髋低于左侧
  const lh = loc[LM.lHip];
  const rh = loc[LM.rHip];
  const width = Math.abs(rh.x - lh.x) || 1e-6;
  out.pelvicTilt = Math.atan2(lh.y - rh.y, width) * (180 / Math.PI);

  out.hipMidY = loc.hipMid.y;
  out.hipMidX = loc.hipMid.x;
  return out;
}

export function computeFrameAngles(pre) {
  return pre.loc.map((loc) => frameAngles(loc, pre.travelSign));
}

/** 示例：理想跑姿的参考区间（用于评分与对比） */
export const REFERENCE = {
  cadence: { target: 172, good: [164, 182], warn: [154, 192] },
  contactTimeMs: { target: 245, good: [210, 280], warn: [180, 320] },
  flightTimeMs: { target: 115, good: [80, 160], warn: [50, 200] },
  dutyFactor: { target: 0.68, good: [0.6, 0.75], warn: [0.5, 0.85] },
  overstridePct: { target: 2, good: [-2, 8], warn: [-6, 13] }, // % 腿长
  kneeFlexTD: { target: 19, good: [14, 26], warn: [8, 34] },
  kneeFlexPeakStance: { target: 43, good: [38, 50], warn: [30, 58] },
  trunkLeanTD: { target: 7, good: [3, 12], warn: [-2, 18] },
  vertOscCm: { target: 7.5, good: [5.5, 9.5], warn: [0, 12], oneSided: 'upper' },
  footStrikeAngle: { target: 4, good: [-12, 12], warn: [-20, 20], oneSided: 'upper' },
  valgusDeg: { target: 3, good: [0, 7], warn: [0, 12] },
  pelvicDropDeg: { target: 2, good: [0, 5], warn: [0, 9] },
  asymPct: { target: 3, good: [0, 7], warn: [0, 12] },
  hipExtensionTO: { target: -12, good: [-20, -4], warn: [-28, 2] },
};

/** 归一化评分：落在 good 区间 = 100，warn 边界 = 55，超出更多按线性衰减到 0 */
export function bandScore(value, band, opts = {}) {
  if (!Number.isFinite(value)) return NaN;
  const { good, warn } = band;
  const oneSided = opts.oneSided || band.oneSided;
  const v = value;
  const gLo = Math.min(...good);
  const gHi = Math.max(...good);
  const wLo = Math.min(...warn);
  const wHi = Math.max(...warn);
  if (v >= gLo && v <= gHi) return 100;
  // 单侧：低于下限即为理想（例如垂直振幅、足部倾角偏小不算问题）
  if (oneSided === 'upper' && v < gLo) return 100;
  if (v > gHi) {
    if (v <= wHi) return 100 - ((v - gHi) / (wHi - gHi || 1)) * 45;
    const over = (v - wHi) / ((wHi - gHi) || 1);
    return clamp(55 - over * 55, 0, 55);
  }
  if (v >= wLo) {
    return 100 - ((gLo - v) / (gLo - wLo || 1)) * 45;
  }
  const under = (wLo - v) / ((gLo - wLo) || 1);
  return clamp(55 - under * 55, 0, 55);
}

export { mean };
