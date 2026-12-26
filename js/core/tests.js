import {sampleRate} from './capture.js';
// 测试板块：体态与动作测试引擎（复用跑步板块的关键点管线）
import { mean, median, stdev, clamp, percentile, interiorAngle } from './geom.js';
import { preprocess, detectView, SIDES, SIDE_IDX, LM } from './landmarks.js';
import { frameAngles } from './kinematics.js';

import {moves,motion} from './moves.js';
import {lifts,analyzeLift} from './strength.js';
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
  {
    id: 'pushup',
    name: '俯卧撑',
    desc: '侧面拍 10 个，看下压深度与身体是否成一条直线',
    view: 'sagittal',
    duration: 15,
    icon: 'pushup',
    cue: '侧面对准，双手撑地与肩同宽，做 10 个标准俯卧撑，身体保持一条直线。',
  },
  {
    id: 'pullup',
    name: '引体向上',
    desc: '正面拍 8 个，看拉起幅度与身体是否晃动',
    view: 'frontal',
    duration: 20,
    icon: 'pullup',
    cue: '正面或背面拍摄，双手和单杠入镜。',
  },
  {
    id: 'situp',
    name: '仰卧起坐',
    desc: '侧面拍 10 个，看起身幅度与回落控制',
    view: 'sagittal',
    duration: 20,
    icon: 'situp',
    cue: '侧面对准，屈膝仰卧双手抱胸，起身到肘触膝后缓慢回落。',
  },
  ...lifts,...moves,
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
  // Ignore a single bad frame when selecting depth. Require a return to
  // standing so walking into the frame cannot be scored as a squat.
  const low = percentile(hips,.05), high = percentile(hips,.95);
  const depthPct = (high-low)*100;
  let top=-1,bottom=-1,completed=false;
  for (let i=0;i<hips.length;i++) {
    if (hips[i]>low+.65*(high-low)) {
      if (bottom!==-1 && pre.frames[i].t-pre.frames[top].t>=400) {completed=true;break;}
      top=i;
    } else if (top!==-1 && hips[i]<=low+.1*(high-low) &&
        (bottom===-1 || Math.abs(low-hips[i])<Math.abs(low-hips[bottom]))) bottom=i;
  }
  if (!(depthPct>=8) || !completed) return partial('未找到完整的下蹲和站起','从站立开始，拍到再次站稳，保持髋、膝和脚踝可见。');
  if (![23,24,25,26,27,28].every(i=>pre.frames[bottom].lm[i].v>.30))
    return partial('下蹲低点被遮挡','使双膝和脚踝在最低点都完整入镜。');
  const a = angles[bottom];
  const vL = a.sides.left.valgus;
  const vR = a.sides.right.valgus;
  const valgus = Math.max(vL, vR);
  const diff = Math.abs(vL - vR);
  if (Math.abs(vL)>60 || Math.abs(vR)>60) return partial('低点膝关节投影不稳定','正对镜头，确认双膝未被手臂或器械遮挡。');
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
  // Compare ankles in the same frame. A leg that was already raised
  // before frame one cannot supply its own ground reference.
  let start=0, side=0, longest=0, span;
  for (let i=0;i<pre.loc.length;i++) {
    const row=pre.loc[i], dy=row[LM.rAnkle].y-row[LM.lAnkle].y;
    const next=Math.abs(dy)>.08 && [27,28].every(k=>pre.frames[i].lm[k].v>.3)?Math.sign(dy):0;
    if (next!==side || (i && row.t-pre.loc[i-1].t>180)) start=i;
    side=next;
    const elapsed=row.t-pre.loc[start].t;
    if (side && elapsed>longest) {longest=elapsed;span={start,end:i,side};}
  }
  if (longest<2000) return partial('未检测到连续的单腿支撑','拍下至少 2 秒的稳定单脚站立，两只脚都要入镜。');
  const stanceIsLeft = span.side>0;
  const from = span.start+Math.floor((span.end-span.start)*.15);
  const to = span.start+Math.floor((span.end-span.start)*.9);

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
  if (!cL || !cR) return partial('未检测到双侧脚踝完整抬起','固定镜头，保留脚跟抬起、落下的完整过程。');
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

/* ---------------- 计次类动作 ---------------- */

const smooth5 = (arr, w = 5) => {
  const half = Math.floor(w / 2);
  return arr.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = -half; k <= half; k++) {
      const j = i + k;
      if (j < 0 || j >= arr.length || !Number.isFinite(arr[j])) continue;
      s += arr[j];
      n++;
    }
    return n ? s / n : NaN;
  });
};

/** 用「跨阈值滞后」计数，比找峰值更抗噪 */
function countReps(sig, { lowPct = 0.08, highPct = 0.92, thresh = 0.42, minGapMs = 380, frames } = {}) {
  const vals = sig.filter(Number.isFinite).sort((a, b) => a - b);
  if (vals.length < 10) return { count: 0, peaks: [], intervals: [] };
  const lo = vals[Math.floor(vals.length * lowPct)];
  const hi = vals[Math.floor(vals.length * highPct)];
  const span = hi - lo;
  if (span < 8) return { count: 0, peaks: [], intervals: [] };
  const up = lo + span * thresh;
  const down = lo + span * (thresh - 0.12);
  const time = i => frames[i].t;
  const peaks = [];
  let state = 'low';
  let best = -Infinity;
  let bestIdx = 0;
  for (let i = 0; i < sig.length; i++) {
    const v = sig[i];
    if (!Number.isFinite(v)) continue;
    if (state === 'low' && v > up) {
      state = 'high';
      best = v;
      bestIdx = i;
    } else if (state === 'high') {
      if (v > best) { best = v; bestIdx = i; }
      if (v < down) {
        if (!peaks.length || time(bestIdx)-time(peaks.at(-1).idx) >= minGapMs) {
          peaks.push({ idx: bestIdx, value: best });
        }
        state = 'low';
      }
    }
  }
  const intervals = peaks.slice(1).map((p, i) => (time(p.idx)-time(peaks[i].idx))/1000);
  return { count: peaks.length, peaks, intervals, lo, hi };
}

function cvPct(arr) {
  const a = arr.filter(Number.isFinite);
  if (a.length < 2) return NaN;
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  if (!m) return NaN;
  const sd = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
  return (sd / m) * 100;
}

function elbowSeries(pre, side) {
  const idx = SIDE_IDX[side];
  return pre.loc.map((l) => 180 - interiorAngle(l[idx.shoulder], l[idx.elbow], l[idx.wrist]));
}

function trunkHorizSeries(pre) {
  return pre.loc.map((l) => {
    const dx = Math.abs(l.shMid.x - l.hipMid.x);
    const dy = Math.abs(l.shMid.y - l.hipMid.y);
    return Math.atan2(dy, dx) * (180 / Math.PI);
  });
}

function partial(summary, cause, metrics=[]) {
  return {valid:false,score:NaN,summary,cause,metrics};
}
function analyzeReps(pre, angles, type) {
  if (type === 'situp') {
    const sig = smooth5(trunkHorizSeries(pre));
    const reps = countReps(sig, { frames:pre.frames, minGapMs: 700 });
    if (!reps.count || reps.hi-reps.lo<15) return partial('未识别到完整的起身和回落','从侧面拍到肩部和髋部，包含完整的一次起落。');
    const cvs = cvPct(reps.intervals);
    const rom = Number.isFinite(reps.hi) ? reps.hi : Math.max(...sig);
    const back = Number.isFinite(reps.lo) ? reps.lo : Math.min(...sig);
    const metrics = [
      mkMetric('reps', '完成次数', reps.count, '次', 'good', '测试过程中的有效动作个数', '供参考'),
      mkMetric('rom', '起身幅度', rom, '°', rom >= 65 ? 'good' : rom >= 50 ? 'warn' : 'bad',
        '躯干离开地面的角度，越大说明腹肌发力越充分', '≥ 65°'),
      mkMetric('back', '回落幅度', back, '°', back <= 25 ? 'good' : back <= 38 ? 'warn' : 'bad',
        '回落时躯干应接近贴地，否则动作不完整', '≤ 25°'),
      mkMetric('tempo', '节奏稳定', cvs, '%', cvs <= 25 ? 'good' : cvs <= 38 ? 'warn' : 'bad',
        '每次动作用时越接近，说明控制越稳定', '≤ 25%'),
    ];
    metrics[0].info = true;
    return {
      metrics,
      score: scoreOf(metrics),
      summary: rom < 50
        ? '起身幅度偏小，更多是脖子和手臂在发力，腹部参与不足。'
        : back > 35
          ? '回落时没有回到起始位置，下一次动作的幅度会越来越小。'
          : '动作幅度与节奏都比较完整。',
      cause: rom < 50
        ? '核心力量不足或髋屈肌紧张时，人会本能地用脖子前引代偿。'
        : back > 35
          ? '离心控制不足，回落时直接「砸」回去，容易借力。'
          : '核心力量与控制匹配良好。',
    };
  }

  const eL = smooth5(elbowSeries(pre, 'left'));
  const eR = smooth5(elbowSeries(pre, 'right'));
  const coverage=ids=>pre.frames.filter(({lm})=>ids.every(i=>lm[i].v>.35&&lm[i].y>0&&lm[i].y<1)).length/pre.frames.length;
  const left=coverage([11,13,15]),right=coverage([12,14,16]);
  if (Math.max(left,right)<.6) return partial('手臂被遮挡','请保持同一侧的肩、肘、腕在画面内。');
  const bilateral=Math.min(left,right)>=.6;
  const both = bilateral?eL.map((v, i) => (v + eR[i]) / 2):left>=right?eL:eR;

  if (type === 'pullup') {
    const reps = countReps(both, { frames:pre.frames, minGapMs: 700 });
    if (!reps.count || reps.hi-reps.lo<20) return partial('未检测到完整的拉起和下放','正面或背面拍摄，手腕和肘部保持可见。');
    const sway = stdev(pre.hipX) * 100;
    const lr = Math.abs(
      percentile(eL, 0.95) - percentile(eR, 0.95),
    );
    const cvs = cvPct(reps.intervals);
    const metrics = [
      mkMetric('reps', '完成次数', reps.count, '次', 'good', '按屈肘周期计数', '供参考'),
      mkMetric('rom', '拉起幅度', reps.hi || 0, '°', (reps.hi || 0) >= 120 ? 'good' : (reps.hi || 0) >= 100 ? 'warn' : 'bad',
        '最高点的屈肘角度，越大说明拉得越高', '≥ 120°'),
      mkMetric('sway', '身体摆动', sway, '% 腿长', sway <= 1.5 ? 'good' : sway <= 2.5 ? 'warn' : 'bad',
        '靠晃动借力会让背部参与变少', '≤ 1.5%'),
      mkMetric('sym', '左右对称', lr, '°', lr <= 8 ? 'good' : lr <= 14 ? 'warn' : 'bad',
        '两侧手臂发力应基本一致', '≤ 8°'),
      mkMetric('tempo', '节奏稳定', cvs, '%', cvs <= 25 ? 'good' : cvs <= 40 ? 'warn' : 'bad',
        '上下速度越均匀，控制越好', '≤ 25%'),
    ];
    metrics[0].info = true;
    if (!bilateral) return partial('屈伸 '+reps.count+' 次 · 单侧手臂可见','正面或背面拍摄，双臂同时入镜再比较左右。',
      metrics.filter(m=>m.key!=='sym'));
    return {
      metrics,
      score: scoreOf(metrics),
      summary: (reps.hi || 0) < 100
        ? '拉起高度不足，背阔肌与肩胛下沉的力量还需要加强。'
        : sway > 2
          ? '身体有明显前后摆动，靠惯性完成动作会让训练效果打折。'
          : '拉起幅度与身体控制都不错。',
      cause: (reps.hi || 0) < 100
        ? '背部力量不足时，人会先耸肩再用手臂硬拉。'
        : sway > 2
          ? '核心没有收紧，或下放速度太快导致身体前后摆。'
          : '背部与核心配合良好。',
    };
  }

  // 俯卧撑
  const reps = countReps(both, { frames:pre.frames, minGapMs: 500 });
  // 身体是否成一条线：髋部相对「肩—踝连线」的下沉量
  let sag = 0;
  const sags = [];
  for (const l of pre.loc) {
    const sh = l.shMid;
    const an = { x: (l[LM.lAnkle].x + l[LM.rAnkle].x) / 2, y: (l[LM.lAnkle].y + l[LM.rAnkle].y) / 2 };
    const hp = l.hipMid;
    const dx = an.x - sh.x;
    const dy = an.y - sh.y;
    const len = Math.hypot(dx, dy) || 1e-6;
    const cross = (hp.x - sh.x) * dy - (hp.y - sh.y) * dx;
    sags.push((cross / len) * 100 * Math.sign(1));
  }
  sag = Math.abs(percentile(sags, 0.9));
  const lr = Math.abs(percentile(eL, 0.95) - percentile(eR, 0.95));
  const cvs = cvPct(reps.intervals);

  const metrics = [
    mkMetric('reps', '完成次数', reps.count, '次', 'good', '按屈肘周期计数', '供参考'),
    mkMetric('depth', '下压深度', reps.hi || 0, '°', (reps.hi || 0) >= 85 ? 'good' : (reps.hi || 0) >= 70 ? 'warn' : 'bad',
      '最低点的屈肘角度，越大说明下得越深', '≥ 85°'),
    mkMetric('line', '身体成线', sag, '% 腿长', sag <= 4 ? 'good' : sag <= 7 ? 'warn' : 'bad',
      '髋部塌下去或撅起来都会让腰部吃力', '≤ 4%'),
    mkMetric('sym', '左右对称', lr, '°', lr <= 8 ? 'good' : lr <= 14 ? 'warn' : 'bad',
      '两侧手臂应同时发力', '≤ 8°'),
    mkMetric('tempo', '节奏稳定', cvs, '%', cvs <= 25 ? 'good' : cvs <= 40 ? 'warn' : 'bad',
      '下压与撑起速度均匀，肌肉受力时间更充分', '≤ 25%'),
  ];
  metrics[0].info = true;
  const ankles=Math.max(coverage([27]),coverage([28]))>=.6;
  if (!reps.count || reps.hi-reps.lo<20) return partial('未找到完整的屈肘和撑起','侧面拍到肩肘腕和脚踝的完整动作。');
  if(!ankles||!bilateral){
    return {valid:false,metrics:metrics.filter(m=>(m.key!=='sym'||bilateral)&&(m.key!=='line'||ankles)),score:NaN,
      summary:'屈伸 '+reps.count+' 次 · '+(!ankles?'脚踝未完整入镜':!bilateral?'单侧手臂可见':'未完成完整动作'),
      cause:'保持肩、肘、腕和脚踝入镜。'};
  }
  return {
    metrics,
    score: scoreOf(metrics),
    summary: sag > 7
      ? '髋部明显下沉，腰部在代偿，时间长了容易腰酸。'
      : (reps.hi || 0) < 70
        ? '下压深度不够，胸肌与三头肌的刺激会打折扣。'
        : '动作幅度与身体控制都不错。',
    cause: sag > 7
      ? '核心收紧不足，撑不住身体时腰会先塌下去。'
      : (reps.hi || 0) < 70
        ? '力量不足或肩部稳定性不够，人会本能地减小动作幅度。'
        : '上肢与核心力量匹配良好。',
  };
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
  if (type === 'pushup' || type === 'pullup') {
    return {
      title: '肘关节屈曲角', unit: '°',
      series: [
        { label: '左臂', color: col.l, values: elbowSeries(pre, 'left') },
        { label: '右臂', color: col.r, values: elbowSeries(pre, 'right') },
      ],
    };
  }
  if (type === 'situp') {
    return {
      title: '躯干抬离地面角度', unit: '°',
      series: [{ label: '躯干', color: col.m, values: trunkHorizSeries(pre) }],
    };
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
  if(moves.includes(def))return motion(frames,def);
  if(lifts.includes(def))return analyzeLift(frames,def);
  const pre = preprocess(frames, { fps: sampleRate(frames)||30 });
  // 静态/准静态测试不做行进方向推断，统一以「鼻尖相对肩膀」判断朝向，
  // 必须先定方向再算角度，否则躯干前倾会被乘成 0。
  const noseFwd = median(pre.loc.map((l) => l[LM.nose].x - l.shMid.x));
  const sign = Math.abs(noseFwd) > 1e-3 ? Math.sign(noseFwd) : 1;
  pre.travelSign = sign;
  const angles = pre.loc.map((l) => frameAngles(l, sign));

  const base = { type, name: def.name, view, createdAt: Date.now(), frames: pre.loc.length };
  let body;
  const torsoVisible = [11,12,23,24];
  const limbVisible = ['balance','squat','calf'].includes(type) ? [25,26,27,28] : [];
  const usable=frames.filter(({lm})=>[...torsoVisible,...limbVisible].every(k=>
    lm[k].v>.30 && Number.isFinite(lm[k].x+lm[k].y))).length;
  if (usable<frames.length*.6) body=partial('动作关键点被遮挡','保持肩、髋和动作关节完整入镜。');
  else if (type==='posture' && (frames.at(-1).t-frames[0].t<1800 ||
      frames.filter(({lm})=>lm[0].v>.3 && (lm[27].v>.3 || lm[28].v>.3)).length<.6*frames.length ||
      stdev(pre.hipY)>.05 || stdev(pre.hipX)>.06 || median(trunkHorizSeries(pre))<60))
    body=partial('未检测到稳定站姿','侧面自然站立，头部和脚踝都要入镜。');
  else if (type === 'posture') body = analyzePosture(pre, angles);
  else if (type === 'squat') {
    if (detectView(pre).view!=='frontal') {
      const side=motion(frames,moves.find(m=>m.id==='airSquat'));
      return {...base,...partial('侧面或斜向画面 · '+(side.valid?'识别到 '+side.reps.length+' 次屈伸':'查看膝角曲线'),
        '此机位可以查看膝关节屈伸。测徒手深蹲可直接切换动作，比较膝内扣需正面拍摄。',side.metrics),
        chart:side.chart,level:'warn',levelText:'侧面分析',suggestion:'airSquat'};
    }
    const overhead=frames.filter(({lm})=>[15,16].every(i=>lm[i].v>.3 && lm[i].y<lm[i-4].y)).length;
    if (overhead < .5*frames.length) body=partial('双手未持续在肩部上方','过头深蹲请保持双手上举，全身正对镜头。');
    else body = analyzeSquat(pre, angles);
  }
  else if (type === 'balance') body = analyzeBalance(pre, angles);
  else if (type === 'calf') body = analyzeCalf(pre, angles);
  else body = analyzeReps(pre, angles, type);

  // 等级不能只看总分：只要有一项明显异常，就不该给「状态良好」
  // A single repetition has no between-rep variability. Omit undefined
  // observations rather than inadvertently scoring them as faults.
  body.metrics=body.metrics.filter(m=>m.key!=='tempo' || Number.isFinite(m.value));
  if (body.valid!==false) {
    if (body.metrics.some(m=>!Number.isFinite(m.value))) body=partial('部分关节没有有效读数','调整取景范围，保持动作关节可见。',body.metrics.filter(m=>Number.isFinite(m.value)));
    else body.score=scoreOf(body.metrics);
  }
  if(body.valid===false)return {...base,chart:buildTestChart(type,pre,angles),...body,level:'warn',levelText:'局部分析'};
  const graded = body.metrics.filter((m) => !m.info);
  const bads = graded.filter((m) => m.level === 'bad').length;
  const warns = graded.filter((m) => m.level === 'warn').length;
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
