// 分析管线：帧 → 指标 → 负荷 → 问题 → 方案
import { median, mean, stdev, clamp, sampleAt } from './geom.js';
import { preprocess, SIDES, SIDE_IDX, LM, smoothFrames, detectView } from './landmarks.js';
import { computeFrameAngles } from './kinematics.js';
import { detectContacts, buildCycles, resampleCycle, CYCLE_POINTS, stepRhythm, airborneTime, hasGaitMotion, observedSupports, supportTiming } from './gait.js';
import {checkSupports} from './supportReview.js';
import { estimateLoad, estimatePerSide, idealLoad } from './loadModel.js';
import { detectFaults, buildPlan, overallScore } from './faults.js';

const LEG_LEN_RATIO = 0.52; // 髋关节高度约为身高的 52%（Winter 人体测量学近似）

export function analyzeSession(frames, opts = {}) {
  const {
    heightCm = 172,
    bodyMassKg = null,
    source = 'unknown',
    label = '',
  } = opts;

  // 视角可以传 'auto'：按髋/肩在画面里的张开程度自动判断，省得用户自己选错
  const autoView = opts.view === 'auto';

  // 默认在分析前做一次关键点平滑 + 跳变修复；
  // 调用方若已自行平滑（例如需要同一份数据同时用于绘制），传 smooth:false 避免重复滤波。
  const tracked = opts.videoClock ?? (source === 'video' || source === 'camera');
  const smoothed = opts.smooth === false ? { frames, jumps: 0, rate: 0 } : smoothFrames(frames, {trackLegs:tracked});
  const useFrames = smoothed.frames;

  // 先做一遍原始预处理，用来判断机位：斜 45° 时既不能当正面，也不该硬当侧面。
  const preRaw = preprocess(useFrames, { fps: opts.fps });
  const viewInfo = detectView(preRaw);

  let view;
  let yawDeg;
  if (opts.view === 'oblique') {
    // 显式指定斜向（例如重新载入一条斜向记录）：角度仍以画面反推为准
    view = 'oblique';
    yawDeg = viewInfo.view === 'oblique' ? viewInfo.yawDeg : 45;
  } else if (autoView) {
    view = viewInfo.view;
    yawDeg = view === 'frontal' ? 0 : view === 'oblique' ? viewInfo.yawDeg : 90;
  } else {
    view = opts.view || 'sagittal';
    yawDeg = view === 'frontal' ? 0 : 90;
  }

  // 斜向机位：水平方向被 cos(夹角) 压缩，按 1/cos 拉伸回去再算角度。
  // 夹角越大校正越激进（噪声也被放大），所以上限 1.6（约 51°）。
  const xScale = view === 'oblique' && viewInfo.view === 'oblique'
    ? clamp(1 / Math.max(0.55, Math.cos((yawDeg * Math.PI) / 180)), 1, 1.6)
    : 1;
  const pre = xScale > 1.001 ? preprocess(useFrames, { fps: opts.fps, xScale }) : preRaw;
  const angles = computeFrameAngles(pre);
  const legLenCm = heightCm * LEG_LEN_RATIO;

  const gaitMotion=!tracked || hasGaitMotion(pre);
  const rhythm = tracked && gaitMotion && view === 'sagittal' ? stepRhythm(pre) : null;
  const contacts = {};
  const cycles = {};
  for (const s of SIDES) {
    contacts[s] = gaitMotion ? detectContacts(pre, s, tracked) : [];
    cycles[s] = buildCycles(pre, contacts[s]);
    if (rhythm) cycles[s] = cycles[s].filter(c=>Math.abs(c.strideMs*rhythm.rate/120000-1)<0.28);
  }
  const allCycles = [...cycles.left, ...cycles.right];

  // ---- 有效性评估 ----
  let validFrames = 0;
  for (let i = 0; i < pre.loc.length; i++) {
    const ok = SIDES.every((s) => pre.loc[i]._vis(s) > 0.3);
    if (ok) validFrames++;
  }
  const coverage = pre.loc.length ? validFrames / pre.loc.length : 0;

  const result = {
    id: `${Date.now()}`,
    label: label || `${view === 'frontal' ? '正面' : '侧面'} · ${new Date().toLocaleString('zh-CN')}`,
    createdAt: Date.now(),
    source,
    view,
    subject: { heightCm, bodyMassKg, legLenCm },
    quality: {
      frames: pre.loc.length,
      rhythm, gaitMotion,
      algorithm: tracked ? 'gait-pts-3' : 'gait-pts-2',
      frameMs: 1000 / pre.fps,
      reassigned: opts.reassigned ?? smoothed.reassigned ?? 0,
      durationSec: pre.durationSec,
      fps: pre.fps,
      coverage,
      cycles: allCycles.length,
      cyclesLeft: cycles.left.length,
      cyclesRight: cycles.right.length,
      sufficient: allCycles.length >= 2 && coverage >= 0.5 && (!tracked || pre.fps >= 12),
      limited: allCycles.length < 4 || coverage < 0.8,
      jumpRate: smoothed.rate,
      viewWidth: viewInfo.width,
      viewAuto: autoView,
      viewGuess: viewInfo.view,
      // 不管用户最终选了什么，都保留「自动判定」的原始结论，界面才能提示两者是否不一致
      detectedView: viewInfo.view,
      detectedYawDeg: viewInfo.yawDeg,
      oblique: view === 'oblique',
      viewYawDeg: yawDeg,
      warnings: [],
    },
    metrics: {},
    perSide: {},
    series: null,
    load: null,
    faults: [],
    plan: [],
    score: NaN,
  };

  const sideUncertain = tracked && (result.quality.reassigned > 0.1*pre.loc.length ||
    cycles.left.length<2 || cycles.right.length<2);
  result.quality.sideUncertain = sideUncertain;
  if (sideUncertain) {
    result.quality.limited=true;
    result.quality.warnings.push('双侧独立周期不足或左右标记不稳定，本段不判断左右差异。');
  }
  if (!gaitMotion) result.quality.warnings.push('未看到清晰的双脚交替动作，可以切换至其他动作测试。');
  if (tracked && pre.fps<12) result.quality.warnings.push('采样不足 12 帧/秒，只显示动作角度。');
  if (result.quality.reassigned) result.quality.warnings.push('双腿交叉时按轨迹修正了左右标记，分侧结果需对照原片。');
  if (coverage < 0.5) result.quality.warnings.push('关键点可见率低于 50%，请全身入镜。');
  if (allCycles.length < 2) result.quality.warnings.push('步态周期不足 2 个。');
  if (view === 'oblique') {
    result.quality.warnings.push(`斜向约 ${yawDeg}° · 已校正跨步与膝角。`);
    result.quality.warnings.push('膝内扣与骨盆下沉需正面拍摄。');
  } else if (view === 'sagittal') result.quality.warnings.push('评估膝内扣需正面拍摄。');
  else result.quality.warnings.push('评估跨步与触地角需侧面拍摄。');

  const verified=[];
  const timingBySide={};
  const pooled = { overstridePct:[], kneeFlexTD:[], kneeFlexPeakStance:[], trunkLeanTD:[], footStrikeAngle:[], hipExtensionTO:[] };
  // ---- 逐侧指标 ----
  const sideMetrics = {};
  for (const s of SIDES) {
    const cs = cycles[s];
    const sideContacts = contacts[s];
    if (!cs.length) {
      sideMetrics[s] = null;
      continue;
    }
    const over = [];
    const kfTD = [];
    const kfPeak = [];
    const trunk = [];
    const foot = [];
    const valgus = [];
    const hipExt = [];
    const ct = [];

    const observed=tracked ? observedSupports(sideContacts,cs) : cs;
    if(tracked){
      timingBySide[s]=supportTiming(observed);
      for(const c of observed){
        c.measured=true;
        verified.push(c);
      }
    }
    // Evaluate touchdown and take-off at the same bracketing midpoint
    // used for time. Keep original observations and PTS unmodified.
    const at=(frame,step,value)=>{
      const a=value(frame);
      if(!tracked)return a;
      const b=value(frame+step);
      return Number.isFinite(b)?(a+b)/2:a;
    };
    for (const c of observed) {
      const idx = SIDE_IDX[s];
      over.push(at(c.tdIdx,-1,i=>pre.loc[i][idx.ankle].x-pre.loc[i].hipMid.x)*pre.travelSign*100);
      kfTD.push(at(c.tdIdx,-1,i=>angles[i].sides[s].kneeFlex));
      trunk.push(at(c.tdIdx,-1,i=>angles[i].trunkLean));
      foot.push(at(c.tdIdx,-1,i=>angles[i].sides[s].footAngle));
      let peak = -Infinity;
      let peakValgus = -Infinity;
      for (let i = c.tdIdx; i <= c.toIdx; i++) {
        peak = Math.max(peak, angles[i].sides[s].kneeFlex);
        peakValgus = Math.max(peakValgus, angles[i].sides[s].valgus);
      }
      kfPeak.push(peak);
      valgus.push(peakValgus);
      hipExt.push(at(c.toIdx,1,i=>angles[i].sides[s].hipFlex));
      if(!tracked)ct.push(c.contactMs);
    }
    const ctAll = tracked?[]:sideContacts.filter(c=>!c.partial).map((c) => c.durMs);
    if(tracked) {
      const samples={overstridePct:over,kneeFlexTD:kfTD,kneeFlexPeakStance:kfPeak,trunkLeanTD:trunk,
        footStrikeAngle:foot,hipExtensionTO:hipExt};
      for(const key of Object.keys(pooled))for(const v of samples[key])pooled[key].push(v);
    }
    sideMetrics[s] = {
      overstridePct: median(over),
      kneeFlexTD: median(kfTD),
      kneeFlexPeakStance: median(kfPeak),
      trunkLeanTD: median(trunk),
      footStrikeAngle: median(foot),
      valgusDeg: view === 'frontal' ? Math.max(0, median(valgus)) : NaN,
      hipFlexTO: median(hipExt),
      contactTimeMs: tracked ? (timingBySide[s]?.meanMs ?? NaN) : median(ctAll.length ? ctAll : ct),
      cycles: cs.length,
    };
  }

  // ---- 全局指标 ----
  const strides = allCycles.map((c) => c.strideMs);
  const strideMs = rhythm ? 120000 / rhythm.rate : median(strides);
  const cadence = Number.isFinite(strideMs) ? 120000 / strideMs : NaN;
  const timing=tracked ? supportTiming(verified) : null;
  if (timing) result.quality.contactTiming=timing;
  const contactMs = tracked ? (timing?.meanMs ?? NaN) : median(allCycles.map(c=>c.contactMs));
  const ordered = [...contacts.left, ...contacts.right].sort((a,b)=>a.tdT-b.tdT);
  const flightMs = airborneTime(ordered,strideMs/2);
  const duty = Number.isFinite(contactMs) && Number.isFinite(strideMs) ? contactMs / strideMs : NaN;

  // 垂直振幅：髋部在一个周期内的峰峰值（绝对高度，非逐帧居中值）
  const oscs = [];
  for (const c of allCycles) {
    const ys = [];
    for (let i = c.startIdx; i <= c.endIdx; i++) ys.push(pre.hipY[i]);
    if (ys.length > 3) oscs.push((Math.max(...ys) - Math.min(...ys)) * legLenCm);
  }

  // 骨盆下沉：支撑侧对侧髋部下降量
  const drops = [];
  if (view === 'frontal') {
    for (const s of SIDES) {
      for (const c of cycles[s]) {
        let worst = -Infinity;
        for (let i = c.tdIdx; i <= c.toIdx; i++) {
          const tilt = angles[i].pelvicTilt; // 正 = 右髋更低
          const drop = s === 'left' ? tilt : -tilt;
          worst = Math.max(worst, drop);
        }
        if (Number.isFinite(worst)) drops.push(worst);
      }
    }
  }

  const mL = sideMetrics.left;
  const mR = sideMetrics.right;
  // Quantizing to video frames can explain an apparent left/right gap.
  // Keep each duration, but never penalize a difference inside the overlap.
  const {left:leftTime,right:rightTime}=timingBySide;
  const resolved=!tracked || !!(leftTime && rightTime &&
    (leftTime.highMs<rightTime.lowMs || rightTime.highMs<leftTime.lowMs));
  if(timing)result.quality.contactSidesResolved=resolved && !sideUncertain;
  const symPairs = [
    ...(resolved?[[mL?.contactTimeMs,mR?.contactTimeMs]]:[]),
    [mL?.kneeFlexPeakStance, mR?.kneeFlexPeakStance],
  ].filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const asymCandidates = symPairs.map(([a, b]) => (Math.abs(a - b) / (Math.abs(a + b) / 2 || 1)) * 100);
  const asymPct = !sideUncertain && asymCandidates.length ? Math.max(...asymCandidates) : NaN;

  // Hip-centred ankle coordinates cannot measure forward travel. With
  // steady belt speed entered by the user, distance = speed × stride time.
  const speedMs = Number.isFinite(opts.beltKmh) && opts.beltKmh>0 && opts.beltKmh<=50
    ? opts.beltKmh / 3.6 : NaN;
  const strideLenM = speedMs * strideMs / 1000;
  if (Number.isFinite(speedMs)) result.quality.speedSource = 'belt';

  // Pooled medians prevent a side with only one accepted event from
  // receiving the same weight as the side with many valid events.
  const aggregate=(key,sideKey=key)=>{
    if(tracked)return median(pooled[key]);
    return mL && mR ? (mL[sideKey]+mR[sideKey])/2 : mL?.[sideKey] ?? mR?.[sideKey];
  };
  const metrics = {
    cadence,
    contactTimeMs: contactMs,
    flightTimeMs: flightMs,
    dutyFactor: duty,
    vertOscCm: median(oscs),
    overstridePct: aggregate('overstridePct'),
    kneeFlexTD: aggregate('kneeFlexTD'),
    kneeFlexPeakStance: aggregate('kneeFlexPeakStance'),
    trunkLeanTD: aggregate('trunkLeanTD'),
    footStrikeAngle: aggregate('footStrikeAngle'),
    valgusDeg: view === 'frontal'
      ? (mL && mR ? (mL.valgusDeg + mR.valgusDeg) / 2 : (mL?.valgusDeg ?? mR?.valgusDeg))
      : NaN,
    pelvicDropDeg: view === 'frontal' ? Math.max(0, median(drops)) : NaN,
    hipExtensionTO: aggregate('hipExtensionTO','hipFlexTO'),
    asymPct,
    strideLenM,
    speedMs,
    strideMs,
  };

  result.metrics = metrics;
  result.perSide = sideUncertain ? {} : sideMetrics;
  result.contacts = ordered;
  if(timing && result.quality.sufficient) {
    const check=checkSupports(result,useFrames);
    if(check)result.quality.supportCheck=check;
  }

  // 未测量维度必须置空，避免用「不可能测到的量」参与负荷计算
  if (view === 'frontal') {
    for (const k of ['overstridePct', 'kneeFlexTD', 'kneeFlexPeakStance', 'trunkLeanTD', 'footStrikeAngle', 'hipExtensionTO']) {
      metrics[k] = NaN;
    }
    for (const s of SIDES) {
      if (!sideMetrics[s]) continue;
      for (const k of ['overstridePct', 'kneeFlexTD', 'kneeFlexPeakStance', 'trunkLeanTD', 'footStrikeAngle']) {
        sideMetrics[s][k] = NaN;
      }
    }
  } else {
    metrics.valgusDeg = NaN;
    metrics.pelvicDropDeg = NaN;
  }
  metrics.viewYawDeg = yawDeg; // 0 = 正面、90 = 侧面，中间即斜向

  // ---- 步态曲线 ----
  result.series = buildSeries(pre, angles, cycles);

  // ---- 负荷 ----
  // 斜向已做过投影校正，指标按矢状面处理；但它不是真正的正面，不计入膝内扣。
  const sagittalLike = view === 'frontal' ? 'frontal' : 'sagittal';
  const load = estimateLoad(metrics, { view: sagittalLike, bodyMassKg: bodyMassKg || undefined });
  load.ideal = idealLoad();
  load.perSide = sideUncertain ? {} : estimatePerSide(metrics, { view: sagittalLike });
  load.perSideRelative = {};
  for (const s of SIDES) {
    if (!load.perSide[s]) continue;
    load.perSideRelative[s] = {
      kliDeltaPct: load.perSide[s].kli - load.kli,
      impDeltaPct: load.perSide[s].imp - load.imp,
    };
  }
  result.load = load;

  // ---- 问题与方案 ----
  if (tracked && !result.quality.sufficient) {
    result.score=NaN;
    result.summary={headline:'仅有局部关节数据'};
    result.faults=[];
    result.plan=[];
    return result;
  }
  result.faults = detectFaults(metrics, { view: sagittalLike });
  result.plan = buildPlan(result.faults, metrics);
  result.score = overallScore(metrics, load, result.faults);

  // 严重度汇总，用于头部提示
  const worst = result.faults[0];
  result.summary = {
    headline: worst
      ? `主要问题：${worst.name}（${'★'.repeat(worst.severity)}）`
      : '未检出明显错误跑姿',
    kliDeltaPct: load.kli - load.ideal.kli,
    pfiDeltaPct: load.pfi - load.ideal.pfi,
    impDeltaPct: load.imp - load.ideal.imp,
  };

  return result;
}

function buildSeries(pre, angles, cycles) {
  const pooled = { left: [], right: [], mean: [] };
  for (const s of SIDES) {
    for (const c of cycles[s]) pooled[s].push(resampleCycle(pre, angles, c));
  }
  if (!pooled.left.length && !pooled.right.length) return null;
  const all = [...pooled.left, ...pooled.right];
  const med = (key) => {
    const out = [];
    for (let p = 0; p < CYCLE_POINTS; p++) out.push(median(all.map((s) => s[key][p])));
    return out;
  };
  const per = (side, key) => {
    if (!pooled[side].length) return null;
    const out = [];
    for (let p = 0; p < CYCLE_POINTS; p++) out.push(median(pooled[side].map((s) => s[key][p])));
    return out;
  };
  return {
    pct: Array.from({ length: CYCLE_POINTS }, (_, i) => i),
    kneeFlex: { left: per('left', 'kneeFlex'), right: per('right', 'kneeFlex'), mean: med('kneeFlex') },
    hipFlex: { left: per('left', 'hipFlex'), right: per('right', 'hipFlex'), mean: med('hipFlex') },
    ankleDorsi: { left: per('left', 'ankleDorsi'), right: per('right', 'ankleDorsi'), mean: med('ankleDorsi') },
    footAngle: { left: per('left', 'footAngle'), right: per('right', 'footAngle'), mean: med('footAngle') },
    hipHeight: { mean: med('hipMidY') },
    ankleRelX: { mean: med('ankleX') },
    trunkLean: { mean: med('trunkLean') },
    counts: { left: pooled.left.length, right: pooled.right.length },
  };
}

/** 生成「理想跑姿」参照曲线，用于对比图 */
export function idealCurveSeries() {
  const pct = Array.from({ length: CYCLE_POINTS }, (_, i) => i);
  // 以文献常见形态构造：TD 约 19° → 支撑中期 43° → 离地 30° → 摆动中期 105°
  const anchors = [
    [0, 19], [8, 38], [18, 44], [30, 43], [40, 33], [45, 30],
    [55, 62], [65, 105], [75, 95], [85, 55], [95, 28], [100, 19],
  ];
  const xs = anchors.map((a) => a[0]);
  const ys = anchors.map((a) => a[1]);
  const knee = pct.map((p) => sampleAt(xs, ys, p));
  return { pct, kneeFlex: knee };
}
