// 测试板块：体态与动作测试引擎（复用跑步板块的关键点管线）
import { mean, median, stdev, clamp, percentile } from './geom.js';
import { preprocess, SIDES, SIDE_IDX, LM } from './landmarks.js';
import { frameAngles } from './kinematics.js';

export const TESTS = [
  {
    id: 'posture',
    name: '站立体态',
    desc: '自然站立 5 秒，看头前引、骨盆与躯干对位',
    view: 'sagittal',
    duration: 5,
    icon: 'stand',
    cue: '侧身自然站立，双脚与髋同宽，目视前方，手臂放松。',
  },
  {
    id: 'squat',
    name: '过头深蹲',
    desc: '双臂上举下蹲 3 次，看膝内扣与下蹲对称',
    view: 'frontal',
    duration: 8,
    icon: 'squat',
    cue: '正面拍摄，双臂上举，下蹲到大腿接近水平，做 3 次。',
  },
  {
    id: 'balance',
    name: '单腿站立',
    desc: '单脚站立 10 秒，看骨盆水平与身体晃动',
    view: 'frontal',
    duration: 10,
    icon: 'balance',
    cue: '正面拍摄，双手叉腰，单脚离地站立 10 秒，左右各一次。',
  },
  {
    id: 'calf',
    name: '提踵测试',
    desc: '连续提踵 10 次，看左右发力是否一致',
    view: 'sagittal',
    duration: 8,
    icon: 'calf',
    cue: '侧面拍摄，双脚并拢连续提踵，尽量提到最高再缓慢落下。',
  },
];

const LEVEL = (v) => (v === 'good' ? '正常' : v === 'warn' ? '留意' : '需改善');

function mkMetric(key, label, value, unit, level, note, ref) {
  return { key, label, value, unit, level, note, ref };
}

/** 静态体态：侧面视角，取中位数帧 */
function analyzePosture(pre, angles) {
  const n = frames2Idx(pre, 0.15, 0.85);
  const trunk = median(n.map((i) => angles[i].trunkLean));
  const forwardSign = pre.travelSign;

  const headFwd = median(n.map((i) => {
    const ear = { x: (pre.loc[i][LM.lEar].x + pre.loc[i][LM.rEar].x) / 2, y: (pre.loc[i][LM.lEar].y + pre.loc[i][LM.rEar].y) / 2 };
    const sh = pre.loc[i].shMid;
    const dx = (ear.x - sh.x) * forwardSign;
    const dy = Math.abs(ear.y - sh.y) || 1e-6;
    return Math.atan2(dx, dy) * (180 / Math.PI);
  }));
  const relHead = headFwd - trunk;

  const kneeMin = Math.min(
    median(n.map((i) => angles[i].sides.left.kneeFlex)),
    median(n.map((i) => angles[i].sides.right.kneeFlex)),
  );
  const ankleOffset = median(n.map((i) => {
    const ank = (pre.loc[i][LM.lAnkle].x + pre.loc[i][LM.rAnkle].x) / 2;
    return (pre.loc[i].hipMid.x - ank) * forwardSign;
  })) * 100;

  const metrics = [
    mkMetric('head', '头前引', relHead, '°', relHead > 12 ? 'bad' : relHead > 8 ? 'warn' : 'good',
      '耳朵相对肩膀越靠前，颈部与上背的负担越大', '≤ 8°'),
    mkMetric('trunk', '躯干前倾', Math.abs(trunk), '°', Math.abs(trunk) > 8 ? 'bad' : Math.abs(trunk) > 5 ? 'warn' : 'good',
      '自然站立时躯干应基本竖直', '≤ 5°'),
    mkMetric('knee', '站立膝角', kneeMin, '°', kneeMin < 1.5 ? 'warn' : kneeMin > 8 ? 'warn' : 'good',
      '自然站立时膝盖应留一点余量，完全锁死会少一层缓冲', '2–8°'),
    mkMetric('com', '重心位置', ankleOffset, '% 腿长', Math.abs(ankleOffset) > 6 ? 'warn' : 'good',
      '重心应大致落在脚掌中部', '±6%'),
  ];
  const score = scoreOf(metrics);
  return {
    metrics,
    score,
    summary: relHead > 8 && Math.abs(trunk) > 5
      ? '上背与颈部偏前，站立时重心略靠前，长时间可能带来颈肩与下背酸胀。'
      : relHead > 8
        ? '头相对肩膀偏前，颈部深层肌肉需要持续发力，久坐后容易发紧。'
        : Math.abs(trunk) > 5
          ? '躯干没有完全立直，腹部与臀部参与不足。'
          : '站立体态整体对位良好，继续保持。',
    cause: relHead > 8 ? '长时间低头看屏幕、胸椎活动度下降，会让头前引成为默认姿势。' : '日常活动量足够，未见明显代偿模式。',
  };
}

/** 过头深蹲：正视视角。深度用髋部下降衡量（投影安全），内扣看额状面膝角 */
function analyzeSquat(pre, angles) {
  const hips = pre.hipY;
  let bottom = 0;
  let top = 0;
  for (let i = 0; i < hips.length; i++) {
    if (hips[i] < hips[bottom]) bottom = i;
    if (hips[i] > hips[top]) top = i;
  }
  const depthPct = (hips[top] - hips[bottom]) * 100;
  const a = angles[bottom];
  const vL = a.sides.left.valgus;
  const vR = a.sides.right.valgus;
  const valgus = Math.max(vL, vR);
  const diff = Math.abs(vL - vR);
  const drop = Math.abs(a.pelvicTilt);
  const trunk = Math.abs(a.trunkLean);

  const metrics = [
    mkMetric('depth', '下蹲深度', depthPct, '% 腿长', depthPct < 22 ? 'bad' : depthPct < 30 ? 'warn' : 'good',
      '蹲得越深，对髋、膝、踝的活动度要求越高', '≥ 30%'),
    mkMetric('valgus', '膝内扣', valgus, '°', valgus > 14 ? 'bad' : valgus > 8 ? 'warn' : 'good',
      '下蹲时膝盖向内塌陷，会加大膝关节内侧压力', '≤ 8°'),
    mkMetric('sym', '左右对称', diff, '°', diff > 10 ? 'bad' : diff > 6 ? 'warn' : 'good',
      '两侧膝角差异反映发力是否均衡', '≤ 6°'),
    mkMetric('pelvis', '骨盆水平', drop, '°', drop > 8 ? 'bad' : drop > 4 ? 'warn' : 'good',
      '下蹲过程中骨盆应保持水平', '≤ 4°'),
    mkMetric('trunk', '躯干前倾', trunk, '°', trunk > 21 ? 'bad' : trunk > 14 ? 'warn' : 'good',
      '过度前倾说明踝关节背屈或核心控制不足', '≤ 14°'),
  ];
  const score = scoreOf(metrics);
  return {
    metrics,
    score,
    summary: valgus > 8
      ? '下蹲时膝盖有内扣倾向，臀部外侧与足弓的稳定控制偏弱。'
      : depthPct < 30
        ? '下蹲深度不足，踝关节背屈或髋关节活动度可能受限。'
        : '下蹲动作完成质量良好，左右发力基本均衡。',
    cause: valgus > 8
      ? '臀中肌力量不足、足弓支撑下降，会让膝盖在下蹲时向内倒。'
      : depthPct < 30
        ? '踝关节背屈受限或小腿后侧紧张，会让身体提前停住。'
        : '下肢力量与关节活动度匹配良好。',
  };
}

/** 单腿站立：取抬脚稳定后的区间，算晃动与骨盆控制 */
function analyzeBalance(pre, angles) {
  const footL = pre.smooth.footHeight_left;
  const footR = pre.smooth.footHeight_right;
  const stanceIsLeft = mean(footL) < mean(footR);
  const stance = stanceIsLeft ? 'left' : 'right';
  const swingFoot = stanceIsLeft ? footR : footL;
  const liftIdx = swingFoot.map((v, i) => (v > 0.08 ? i : -1)).filter((i) => i >= 0);
  const from = liftIdx.length ? liftIdx[Math.floor(liftIdx.length * 0.15)] : 0;
  const to = liftIdx.length ? liftIdx[Math.floor(liftIdx.length * 0.9)] : angles.length - 1;

  const hipX = [];
  const trunk = [];
  const drop = [];
  for (let i = from; i <= to; i++) {
    hipX.push(pre.hipX[i]);
    trunk.push(angles[i].trunkLean);
    drop.push(stanceIsLeft ? angles[i].pelvicTilt : -angles[i].pelvicTilt);
  }
  const sway = stdev(hipX) * 100; // % 腿长
  const maxDrop = Math.max(...drop.map(Math.abs));
  const trunkLean = median(trunk.map(Math.abs));

  const metrics = [
    mkMetric('sway', '重心摆幅', sway, '% 腿长', sway > 2.5 ? 'bad' : sway > 1.5 ? 'warn' : 'good',
      '站立期间身体左右晃动的幅度，越小越稳', '≤ 1.5%'),
    mkMetric('pelvis', '骨盆下沉', maxDrop, '°', maxDrop > 10 ? 'bad' : maxDrop > 6 ? 'warn' : 'good',
      '抬起一侧的骨盆不应明显下沉', '≤ 6°'),
    mkMetric('trunk', '躯干侧倾', trunkLean, '°', trunkLean > 6 ? 'bad' : trunkLean > 3.5 ? 'warn' : 'good',
      '靠身体歪斜来维持平衡，说明髋部控制不足', '≤ 3.5°'),
  ];
  const score = scoreOf(metrics);
  return {
    metrics,
    score,
    summary: maxDrop > 6
      ? '单腿支撑时骨盆控制不足，支撑侧臀部发力偏弱，跑步中容易出现膝内扣。'
      : sway > 1.5
        ? '平衡能力中等，踝关节与核心的协同还可以继续加强。'
        : '单腿支撑稳定，骨盆与躯干控制良好。',
    cause: maxDrop > 6
      ? '臀中肌力量不足是最常见原因，其次是足踝稳定性。'
      : '本体感觉与下肢力量匹配良好。',
  };
}

/** 提踵：数左右脚抬起的次数与高度 */
function analyzeCalf(pre, angles) {
  const countPeaks = (arr) => {
    let count = 0;
    let armed = true;
    for (let i = 2; i < arr.length - 1; i++) {
      if (armed && arr[i] > 0.05 && arr[i] >= arr[i - 1] && arr[i] >= arr[i + 1]) {
        count++;
        armed = false;
      }
      if (!armed && arr[i] < 0.02) armed = true;
    }
    return count;
  };
  const cL = countPeaks(pre.smooth.footHeight_left);
  const cR = countPeaks(pre.smooth.footHeight_right);
  const peak = (arr) => percentile(arr, 0.95);
  const hL = peak(pre.smooth.footHeight_left) * 100;
  const hR = peak(pre.smooth.footHeight_right) * 100;
  const diff = Math.abs(hL - hR);
  const cntDiff = Math.abs(cL - cR);

  const metrics = [
    mkMetric('height', '抬升高度', (hL + hR) / 2, '% 腿长', (hL + hR) / 2 < 3 ? 'bad' : (hL + hR) / 2 < 4.5 ? 'warn' : 'good',
      '提踵高度反映小腿三头肌力量', '≥ 4.5%'),
    mkMetric('sym', '左右高度差', diff, '% 腿长', diff > 1.5 ? 'bad' : diff > 0.8 ? 'warn' : 'good',
      '两侧高度差越大，力量越不均衡', '≤ 0.8%'),
    mkMetric('count', '次数差', cntDiff, '次', cntDiff > 2 ? 'bad' : cntDiff > 1 ? 'warn' : 'good',
      '同样时间内两侧完成次数应一致', '≤ 1 次'),
  ];
  const score = scoreOf(metrics);
  return {
    metrics,
    score,
    summary: diff > 0.8 || cntDiff > 1
      ? '左右小腿力量存在差异，较弱一侧崴脚与跟腱劳损的风险相对更高。'
      : '两侧提踵能力接近，小腿力量均衡。',
    cause: diff > 0.8
      ? '日常发力习惯（惯用腿）或既往扭伤史，会造成两侧力量差距。'
      : '双侧训练负荷均衡。',
  };
}

function frames2Idx(pre, from, to) {
  const a = Math.floor(pre.loc.length * from);
  const b = Math.floor(pre.loc.length * to);
  const out = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

function scoreOf(metrics) {
  let s = 100;
  for (const m of metrics) {
    if (m.level === 'bad') s -= 22;
    else if (m.level === 'warn') s -= 10;
  }
  return clamp(s, 0, 100);
}

function buildTestChart(type, pre, angles) {
  const col = { l: '#2f6df0', r: '#8a5cf0', m: '#0e8a68' };
  if (type === 'posture') {
    return { title: '躯干倾角', unit: '°', series: [{ label: '躯干', color: col.m, values: angles.map((a) => a.trunkLean) }] };
  }
  if (type === 'squat') {
    return {
      title: '膝内扣角', unit: '°', band: [0, 8],
      series: [
        { label: '左腿', color: col.l, values: angles.map((a) => a.sides.left.valgus) },
        { label: '右腿', color: col.r, values: angles.map((a) => a.sides.right.valgus) },
      ],
    };
  }
  if (type === 'balance') {
    return { title: '身体左右晃动', unit: '% 腿长', series: [{ label: '髋部', color: col.m, values: pre.hipX.map((v) => v * 100) }] };
  }
  return {
    title: '脚离地高度', unit: '% 腿长',
    series: [
      { label: '左脚', color: col.l, values: pre.smooth.footHeight_left.map((v) => v * 100) },
      { label: '右脚', color: col.r, values: pre.smooth.footHeight_right.map((v) => v * 100) },
    ],
  };
}

export function analyzeTest(frames, { type, view, heightCm = 172 }) {
  const def = TESTS.find((t) => t.id === type) || TESTS[0];
  const pre = preprocess(frames, { fps: 30 });
  // 静态/准静态测试不做行进方向推断，统一以「鼻尖相对肩膀」判断朝向，
  // 必须先定方向再算角度，否则躯干前倾会被乘成 0。
  const noseFwd = median(pre.loc.map((l) => l[LM.nose].x - l.shMid.x));
  const sign = Math.abs(noseFwd) > 1e-3 ? Math.sign(noseFwd) : 1;
  pre.travelSign = sign;
  const angles = pre.loc.map((l) => frameAngles(l, sign));

  const base = { type, name: def.name, view, createdAt: Date.now(), frames: pre.loc.length };
  let body;
  if (type === 'posture') body = analyzePosture(pre, angles);
  else if (type === 'squat') body = analyzeSquat(pre, angles);
  else if (type === 'balance') body = analyzeBalance(pre, angles);
  else body = analyzeCalf(pre, angles);

  // 等级不能只看总分：只要有一项明显异常，就不该给「状态良好」
  const bads = body.metrics.filter((m) => m.level === 'bad').length;
  const warns = body.metrics.filter((m) => m.level === 'warn').length;
  let level = 'good';
  if (bads >= 1 || body.score < 72) level = bads >= 2 ? 'bad' : 'warn';
  else if (warns >= 1 || body.score < 88) level = 'warn';
  else level = 'good';

  return {
    ...base,
    chart: buildTestChart(type, pre, angles),
    ...body,
    level,
    levelText: level === 'good' ? '状态良好' : level === 'warn' ? '需要留意' : '建议改善',
  };
}

export { LEVEL };
