/**
 * 膝关节负荷代理模型（Knee Load Proxy Model）
 *
 * 重要声明：
 * 本模型不是逆动力学解算，也不是经过验证的回归方程。
 * 它把「已被文献报告的、与膝关节负荷相关的运动学因素」以可审阅的乘性系数组合起来，
 * 输出一个相对指数（100 = 参考理想跑姿），用于同一受试者不同跑姿之间的相对比较。
 * 绝对数值（Nm/kg、BW）由该指数按人群参考值线性映射得到，仅供量级参考。
 *
 * 每个系数的方向与量级都可在此文件中逐条审阅，并在 App「方法与局限」页展示。
 */

import { clamp } from './geom.js';
import { REFERENCE } from './kinematics.js';

export const COEFFS = {
  // 步频：文献报告步频 +5% 时峰值膝伸展力矩约下降 14%（Lenhart 2014），
  // 换算斜率 ≈ -2.8% / 1% 相对步频。膝伸展力矩取较轻的 -2.0。
  cadenceToKLI: -2.0,
  cadenceToPFI: -2.8,
  cadenceToIMP: -1.8,

  // 过度跨步：每多 1% 腿长的触地前置距离，膝伸展力矩约 +1.8%
  overstrideToKLI: 1.8,
  overstrideToIMP: 1.0,
  overstrideBehindGain: 0.8,

  // 躯干前倾：超过 12° 后每度 +1.2%
  trunkToKLI: 1.2,
  trunkBackToKLI: 0.9,
  trunkToPFI: 0.5,

  // 触地膝屈曲：过直（<14°）冲击更高，过深（>32°）髌股压力更高
  stiffKneeToKLI: 2.0,
  deepKneeToKLI: 0.6,
  stiffKneeToIMP: 2.5,
  deepKneeToPFI: 1.5,
  shallowKneeToPFI: 1.2,

  // 膝内扣：非线性，对髌股关节影响强于对伸展力矩影响
  valgusToKLI: 1.4,
  valgusToPFI: 2.0,
  valgusExp: 1.15,
  valgusThreshold: 7,

  // 足跟着地：足部倾角越大，冲击瞬态越明显
  heelStrikeToIMP: 1.2,
  heelStrikeThreshold: 12,

  // 垂直振幅
  vertOscToIMP: 4.5,

  // 支撑期时长：越短（刚度越高）峰值力越大
  contactTimeToIMP: 0.12,

  // 左右不对称
  asymToKLI: 0.5,
  asymThreshold: 8,
};

/** 参考值：用于把指数换算为绝对量纲（成年业余跑者、3.2–3.6 m/s） */
export const ANCHORS = {
  peakKneeExtMomentNmPerKg: 2.9, // 指数 100 对应
  peakVerticalGRFBW: 2.5,
  pfContactForceBW: 3.2,
};

export const EVIDENCE = [
  {
    id: 'wille2014',
    claim: '矢状面运动学（触地时足部倾角、膝屈曲）可以较好地估计跑步地面反作用力与膝关节动力学。',
    source: 'Wille CM, Lenhart RL, Wang S, Thelen DG, Heiderscheit BC. Ability of sagittal kinematic variables to estimate ground reaction forces and joint kinetics in running. J Orthop Sports Phys Ther. 2014;44(10):825-830.',
    strength: '中等（n 较小，回归模型，非个体化标定）',
    usedFor: '支撑本 App 采用「运动学代理」而非直接测量的整体思路',
  },
  {
    id: 'lenhart2014',
    claim: '步频提高约 5%，峰值髌股关节接触力下降约 14%，冲量下降约 16%。',
    source: 'Lenhart RL, Thelen DG, Wille CM, Chumanov ES, Heiderscheit BC. Increasing running step rate reduces patellofemoral joint forces. Med Sci Sports Exerc. 2014;46(3):557-564.',
    strength: '较高（实验室对照，受试者内比较）',
    usedFor: '步频→PFI 斜率（-2.8%/1%）',
  },
  {
    id: 'heiderscheit2011',
    claim: '步频 +5%~+10% 可减小触地时膝屈曲角、髋内收与膝关节负功；步频过高亦会改变负荷分布。',
    source: 'Heiderscheit BC, Chumanov ES, Michalski MP, Wille CM, Ryan MB. Effects of step rate manipulation on joint mechanics during running. Med Sci Sports Exerc. 2011;43(2):296-302.',
    strength: '较高',
    usedFor: '步频双向调节与「过犹不及」的非线性处理',
  },
  {
    id: 'lieberman2010',
    claim: '习惯后跟着地者的碰撞力瞬态与加载率显著高于前掌着地者。',
    source: 'Lieberman DE, Venkadesan M, Werbel WA, et al. Foot strike patterns and collision forces in habitually barefoot versus shod runners. Nature. 2010;463(7280):531-535.',
    strength: '较高（但为横断面比较，且着地方式本身不必然导致损伤）',
    usedFor: '足部倾角→IMP 斜率',
  },
  {
    id: 'bramah2018',
    claim: '对侧骨盆下沉、过度躯干前倾、膝屈曲不足等矢状/额状面特征与常见跑步损伤存在关联。',
    source: 'Bramah C, Preece SJ, Gill N, Herrington L. Is there a pathological gait associated with common soft tissue running injuries? Am J Sports Med. 2018;46(12):3023-3031.',
    strength: '中等（病例对照，关联非因果）',
    usedFor: '错误跑姿清单与严重度分级',
  },
  {
    id: 'neal2019',
    claim: '动态膝外翻增大髌股关节应力与髌股疼痛风险。',
    source: 'Neal BS, Barton CJ, Birn-Jeffery A, Morrissey D. Neuromuscular and biomechanical risk factors for patellofemoral pain: a systematic review. (见 Br J Sports Med / JOSPT 相关系统综述)',
    strength: '中等（多为横断面与队列混合证据）',
    usedFor: '膝内扣→PFI 非线性系数',
  },
  {
    id: 'opencap2023',
    claim: 'OpenCap 等无标记动捕系统可在多机位条件下逼近实验室逆动力学精度（膝力矩误差约 10–20%）。',
    source: 'Uhlrich SD, Falisse A, Kidziński Ł, et al. OpenCap: Human movement dynamics from smartphone videos. PLoS Comput Biol. 2023;19(10):e1011462.',
    strength: '较高（但需 ≥2 台同步相机 + 云端 OpenSim 建模）',
    usedFor: '说明单机位与多机位方案的精度差距',
  },
];

const pct = (v) => v; // 语义标记：数值单位为 %

function factor(id, label, deltaPct, note, active = true) {
  return { id, label, deltaPct, note, active };
}

/**
 * @param {object} m 指标集合（含 cadence, overstridePct, trunkLeanTD, kneeFlexTD,
 *   kneeFlexPeakStance, valgusDeg, asymPct, vertOscCm, footStrikeAngle, contactTimeMs）
 * @param {object} opt { view, hasValgus }
 */
export function estimateLoad(m, opt = {}) {
  const { view = 'sagittal' } = opt;
  const hasValgus = Number.isFinite(m.valgusDeg) && view === 'frontal';
  const kliF = [];
  const pfiF = [];
  const impF = [];

  // ---- 步频 ----
  const cad = m.cadence;
  if (Number.isFinite(cad)) {
    const rel = clamp((cad - REFERENCE.cadence.target) / REFERENCE.cadence.target, -0.15, 0.15);
    kliF.push(factor('cadence', '步频', COEFFS.cadenceToKLI * rel * 100,
      `${cad.toFixed(0)} spm，相对参考 ${REFERENCE.cadence.target} spm 偏差 ${(rel * 100).toFixed(1)}%`));
    pfiF.push(factor('cadence', '步频', COEFFS.cadenceToPFI * rel * 100,
      `步频 +5% 时髌股接触力约 −14%（Lenhart 2014）`));
    impF.push(factor('cadence', '步频', COEFFS.cadenceToIMP * rel * 100, ''));
  }

  // ---- 过度跨步 ----
  const over = m.overstridePct;
  if (Number.isFinite(over)) {
    const d = over > 8 ? COEFFS.overstrideToKLI * (over - 8)
      : over < 0 ? COEFFS.overstrideBehindGain * over : 0;
    kliF.push(factor('overstride', '触地前置距离（过度跨步）', d,
      `触地时踝在髋前 ${over.toFixed(1)}% 腿长；阈值 8%`));
    impF.push(factor('overstride', '触地前置距离', over > 8 ? COEFFS.overstrideToIMP * (over - 8) : 0, ''));
  }

  // ---- 躯干前倾 ----
  const lean = m.trunkLeanTD;
  if (Number.isFinite(lean)) {
    const d = lean > 12 ? COEFFS.trunkToKLI * (lean - 12)
      : lean < 0 ? COEFFS.trunkBackToKLI * -lean : 0;
    kliF.push(factor('trunk', '躯干前倾角', d, `触地时 ${lean.toFixed(1)}°；理想 3–12°`));
    pfiF.push(factor('trunk', '躯干前倾角', lean > 12 ? COEFFS.trunkToPFI * (lean - 12) : 0, ''));
  }

  // ---- 触地膝屈曲 ----
  const kf = m.kneeFlexTD;
  if (Number.isFinite(kf)) {
    const stiff = kf < 14 ? COEFFS.stiffKneeToKLI * (14 - kf) : 0;
    const deep = kf > 32 ? COEFFS.deepKneeToKLI * (kf - 32) : 0;
    kliF.push(factor('kneeFlexTD', '触地膝屈曲角', stiff + deep,
      `触地膝屈曲 ${kf.toFixed(1)}°；理想 14–26°`));
    impF.push(factor('kneeFlexTD', '触地膝屈曲角', kf < 15 ? COEFFS.stiffKneeToIMP * (15 - kf) : 0,
      '触地膝越直，冲击瞬态越明显'));
  }

  const peak = m.kneeFlexPeakStance;
  if (Number.isFinite(peak)) {
    const d = peak > 50 ? COEFFS.deepKneeToPFI * (peak - 50)
      : peak < 33 ? COEFFS.shallowKneeToPFI * (33 - peak) : 0;
    pfiF.push(factor('kneeFlexPeak', '支撑期峰值膝屈曲', d,
      `峰值 ${peak.toFixed(1)}°；理想 38–50°`));
  }

  // ---- 膝内扣（仅正面视角）----
  if (hasValgus) {
    const ex = Math.max(0, m.valgusDeg - COEFFS.valgusThreshold);
    const v = Math.pow(ex, COEFFS.valgusExp);
    kliF.push(factor('valgus', '动态膝内扣', COEFFS.valgusToKLI * v,
      `额状面投影 ${m.valgusDeg.toFixed(1)}°；阈值 ${COEFFS.valgusThreshold}°`));
    pfiF.push(factor('valgus', '动态膝内扣', COEFFS.valgusToPFI * v,
      '膝内扣对髌股关节的放大效应强于对伸展力矩'));
  } else {
    kliF.push(factor('valgus', '动态膝内扣', 0, '未采集正面视角，未计入（可能低估内侧负荷）', false));
    pfiF.push(factor('valgus', '动态膝内扣', 0, '未采集正面视角，未计入（可能低估）', false));
  }

  // ---- 冲击相关 ----
  const vo = m.vertOscCm;
  if (Number.isFinite(vo)) {
    impF.push(factor('vertOsc', '垂直振幅', vo > 9.5 ? COEFFS.vertOscToIMP * (vo - 9.5) : 0,
      `${vo.toFixed(1)} cm；参考 5.5–9.5 cm`));
  }
  const fs = m.footStrikeAngle;
  if (Number.isFinite(fs)) {
    impF.push(factor('footStrike', '足部触地倾角', fs > COEFFS.heelStrikeThreshold
      ? COEFFS.heelStrikeToIMP * (fs - COEFFS.heelStrikeThreshold) : 0,
      `${fs.toFixed(1)}°（正值=足跟先着地倾向）`));
  }
  const ct = m.contactTimeMs;
  if (Number.isFinite(ct)) {
    impF.push(factor('contactTime', '支撑期时长', COEFFS.contactTimeToIMP * Math.max(0, 240 - ct),
      `${ct.toFixed(0)} ms；支撑越短、刚度越高，峰值力越大`));
  }

  // ---- 不对称（全局）----
  if (Number.isFinite(m.asymPct)) {
    kliF.push(factor('asym', '左右不对称', COEFFS.asymToKLI * Math.max(0, m.asymPct - COEFFS.asymThreshold),
      `不对称指数 ${m.asymPct.toFixed(1)}%；阈值 8%`));
  }

  const compose = (list) => {
    let v = 100;
    for (const f of list) v *= 1 + f.deltaPct / 100;
    return clamp(v, 55, 210);
  };

  const kli = compose(kliF);
  const pfi = compose(pfiF);
  const imp = compose(impF);

  const bodyMassKg = opt.bodyMassKg;
  // 指数 → 绝对量纲：用亚线性映射（指数越极端，线性外推越不可靠），
  // 并按生理合理范围截断，避免出现 4.3 BW 这类不现实的数字。
  const momentNmPerKg = clamp(ANCHORS.peakKneeExtMomentNmPerKg * Math.pow(kli / 100, 0.85), 1.6, 3.9);
  const grfBW = clamp(ANCHORS.peakVerticalGRFBW * Math.pow(imp / 100, 0.7), 1.7, 3.6);
  const pfBW = clamp(ANCHORS.pfContactForceBW * Math.pow(pfi / 100, 0.8), 2.0, 5.2);

  return {
    kli,
    pfi,
    imp,
    grfBW,
    pfBW,
    momentNmPerKg,
    momentNm: Number.isFinite(bodyMassKg) ? momentNmPerKg * bodyMassKg : NaN,
    factors: { kli: kliF, pfi: pfiF, imp: impF },
    coverage: {
      valgus: hasValgus,
      missing: hasValgus ? [] : ['动态膝内扣（需正面视角）'],
    },
  };
}

/** 单侧负荷：把全局指标替换为单侧值后重算 */
export function estimatePerSide(m, opt) {
  const out = {};
  const sides = ['left', 'right'];
  for (const s of sides) {
    const ps = m.perSide?.[s];
    if (!ps) continue;
    const merged = {
      ...m,
      overstridePct: ps.overstridePct ?? m.overstridePct,
      kneeFlexTD: ps.kneeFlexTD ?? m.kneeFlexTD,
      kneeFlexPeakStance: ps.kneeFlexPeakStance ?? m.kneeFlexPeakStance,
      valgusDeg: ps.valgusDeg ?? m.valgusDeg,
      contactTimeMs: ps.contactTimeMs ?? m.contactTimeMs,
      footStrikeAngle: ps.footStrikeAngle ?? m.footStrikeAngle,
      trunkLeanTD: ps.trunkLeanTD ?? m.trunkLeanTD,
      asymPct: 0,
    };
    const r = estimateLoad(merged, { ...opt, bodyMassKg: undefined });
    out[s] = { kli: r.kli, pfi: r.pfi, imp: r.imp, grfBW: r.grfBW, pfBW: r.pfBW, momentNmPerKg: r.momentNmPerKg };
  }
  return out;
}

/** 相对「理想跑姿」的负荷对比：把理想参数代入同一模型 */
export function idealLoad() {
  const m = {
    cadence: REFERENCE.cadence.target,
    overstridePct: REFERENCE.overstridePct.target,
    trunkLeanTD: REFERENCE.trunkLeanTD.target,
    kneeFlexTD: REFERENCE.kneeFlexTD.target,
    kneeFlexPeakStance: REFERENCE.kneeFlexPeakStance.target,
    valgusDeg: REFERENCE.valgusDeg.target,
    asymPct: 0,
    vertOscCm: REFERENCE.vertOscCm.target,
    footStrikeAngle: REFERENCE.footStrikeAngle.target,
    contactTimeMs: REFERENCE.contactTimeMs.target,
  };
  return estimateLoad(m, { view: 'frontal' });
}
