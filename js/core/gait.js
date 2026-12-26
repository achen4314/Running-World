// 步态事件检测与周期归一化
import { median, mean, sampleAt, smoothArray, stdev, percentile } from './geom.js';
import { SIDES, SIDE_IDX } from './landmarks.js';

export const CYCLE_POINTS = 101;
// Match the rhythm search window. An out-of-window estimate can come from
// slow motion, walking or a missed event. Never choose a playback factor for it.
const MIN_RHYTHM = 90, MAX_RHYTHM = 300;
export function checkRunClock(cadence) {
  return Number.isFinite(cadence) && (cadence<MIN_RHYTHM || cadence>MAX_RHYTHM);
}

/**
 * 触地检测：以踝关节相对地面的高度做迟滞阈值判定。
 * 支撑期踝高接近基线（≈0），腾空期显著抬升。
 */
export function detectContacts(pre, side, video = false) {
  let h = pre.smooth[`footHeight_${side}`];
  const idx = SIDE_IDX[side];
  // A raised heel during push-off does not mean the entire foot has left
  // the floor. Combine the ankle trajectory with visible heel/toe support.
  if (video) {
    const sole = pre.frames.map(({lm}) => {
      const heel=lm[idx.heel], toe=lm[idx.toe];
      return Math.min(heel.v,toe.v)>0.3 ? Math.max(heel.y,toe.y) : NaN;
    });
    const floor = percentile(sole,0.93);
    if (Number.isFinite(floor) && sole.filter(Number.isFinite).length>0.65*h.length)
      h = h.map((ankle,i)=>Number.isFinite(sole[i]) ? (ankle+(floor-sole[i])/pre.legLenPx)/2 : ankle);
  }
  const loc = pre.loc;
  const n = h.length;
  const minGap = Math.max(1, Math.round((0.06 / (1 / pre.fps)) || 2));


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
      if (last && c[0] - last[1] <= minGap && loc[c[0]].t-loc[last[1]].t<=80) last[1] = c[1];
      else merged.push([...c]);
    }
    return merged
      .map(([a, b]) => {
        // The transition lies between frames. The midpoint keeps the
        // estimate on the source clock without inventing sub-frame precision.
        const tdT = video && a>0 ? (loc[a-1].t+loc[a].t)/2 : loc[a].t;
        const toT = video && b+1<n ? (loc[b+1].t+loc[b].t)/2 : loc[b].t;
        let partial = a === 0 || b === n-1;
        // Both transitions need adjacent observations. Never time across
        // a dropout that would also disqualify a full stride in buildCycles.
        const from=video?Math.max(1,a):a+1, to=video?Math.min(n-1,b+1):b;
        for (let i=from; i<=to; i++) {
          const dt=loc[i].t-loc[i-1].t;
          if (!(dt>0 && dt<=160)) partial=true;
        }
        const contact={ side, tdIdx:a, toIdx:b, tdT, toT, durMs:toT-tdT, partial };
        if(video && !partial){
          // The shortest/longest support compatible with these two frame
          // brackets. This quantifies sample timing only, not pose error.
          contact.lowMs=loc[b].t-loc[a].t;
          contact.highMs=loc[b+1].t-loc[a-1].t;
        }
        return contact;
      })
      .filter((c) => c.durMs >= 70 && c.durMs <= 700);
  };

  // 默认阈值基于「脚离地高度」，适合镜头固定的常见场景
  let out = video ? run(0.07, 0.09) : run(0.03, 0.045);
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
      if (strideMs < 300 || strideMs > 1800 || a.partial || a.durMs >= strideMs) continue;
      let missing = false;
      for (let k=a.tdIdx+1; k<=b.tdIdx; k++) {
        const dt = pre.loc[k].t-pre.loc[k-1].t;
        if (!(dt>0 && dt<=160)) missing = true;
      }
      if (missing) continue;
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
        swingMs: strideMs - a.durMs,
      });
    }
  }
  return cycles;
}

// A stride verifies both the start and the next touchdown. Only count a
// shared endpoint once, and require an observed take-off on that step.
export function observedSupports(contacts, cycles) {
  const anchors=new Set();
  for(const c of cycles){
    anchors.add(c.startIdx);
    anchors.add(c.endIdx);
  }
  return contacts.filter(c=>!c.partial && anchors.has(c.tdIdx) &&
    Number.isFinite(c.lowMs) && Number.isFinite(c.highMs));
}

export function supportTiming(contacts) {
  if(!contacts.length)return null;
  return { count:contacts.length, meanMs:mean(contacts.map(c=>c.durMs)),
    lowMs:mean(contacts.map(c=>c.lowMs)), highMs:mean(contacts.map(c=>c.highMs)) };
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
  series.hipMidY = pre.hipY.slice(startIdx, endIdx + 1);
  series.ankleX = pre.loc.slice(startIdx, endIdx + 1).map((l) => l[ SIDE_IDX[cycle.side].ankle ].x);
  series.hipX = pre.hipX.slice(startIdx, endIdx + 1);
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

// A side view provides one maximum of absolute ankle separation per step,
// even if the landmark labels briefly swap. Fit on presentation timestamps
// (milliseconds), not indices. Require a repeatable oscillation over at least
// five steps. The 90–300 spm search band and confidence cutoffs are quality
// guards for this estimator, not athlete norms.
export function stepRhythm(pre) {
  if (pre.durationSec < 1.4 || pre.fps < 12) return null;
  const rows = [];
  for (let i=0; i<pre.loc.length; i++) {
    const l = pre.loc[i], a = pre.frames[i].lm[27], b = pre.frames[i].lm[28];
    if (Math.min(a.v,b.v)<0.2) continue;
    const x = Math.abs(l[27].x-l[28].x);
    if (!Number.isFinite(x)) continue;
    rows.push([l.t, x]);
  }
  if (rows.length<24 || rows.length<pre.loc.length*0.65) return null;
  const estimates = [];
  for (let left=0, right=0; left<rows.length; left=right) {
    const t0 = rows[left][0];
    while (right<rows.length && rows[right][0]-t0<=7000) right++;
    const span = rows[right-1][0]-t0;
    if (right-left<24 || span<1400) continue;
    const series = rows.slice(left,right);
    const avg = mean(series.map(r=>r[1]));
    let power = 0;
    for (const row of series) {
      row[1]-=avg;
      power+=row[1]*row[1];
    }
    if (power/series.length<0.055**2) continue;
    let best = null;
    for (let rate=MIN_RHYTHM; rate<=MAX_RHYTHM; rate++) {
      const omega=rate*2*Math.PI/60000;
      if (span*rate<4.8*60000) continue;
      let c=0,s=0,cc=0,ss=0,cs=0;
      for (const [t,x] of series) {
        const cos=Math.cos((t-t0)*omega), sin=Math.sin((t-t0)*omega);
        c+=x*cos; s+=x*sin;
        cc+=cos*cos; ss+=sin*sin; cs+=cos*sin;
      }
      const fit=(c*c*ss+s*s*cc-2*s*c*cs)/((cc*ss-cs*cs)*power);
      if (Number.isFinite(fit) && fit>0.43 && (!best || best.fit<fit)) best={rate,fit};
    }
    if (best) estimates.push(best);
  }
  if (!estimates.length || estimates.length*7<pre.durationSec*0.45) return null;
  const rate=median(estimates.map(s=>s.rate));
  return { rate, fit:median(estimates.map(s=>s.fit)), windows:estimates.length };
}

export function airborneTime(contacts, stepMs) {
  if (!(stepMs>0)) return NaN;
  const gaps = [];
  for (let i=1; i<contacts.length; i++) {
    const a=contacts[i-1], b=contacts[i], dt=b.tdT-a.tdT;
    if (a.side===b.side || dt<0.55*stepMs || dt>1.45*stepMs || a.partial || b.partial) continue;
    gaps.push(Math.max(0,b.tdT-a.toT));
  }
  return gaps.length>1 ? median(gaps) : NaN;
}

// Reject a bilateral movement (squats, heel raises) that happens to cross
// a foot-height threshold repeatedly. Use robust spans in leg lengths and
// only visible ankles. A side view also permits clear fore/aft scissoring.
export function hasGaitMotion(pre) {
  const dx=[],dy=[],trunk=[];
  for (const row of pre.loc) {
    if (row._vis('left')<.3 || row._vis('right')<.3) continue;
    dx.push(row[27].x-row[28].x);
    dy.push(row[27].y-row[28].y);
    trunk.push(row.shMid.y);
  }
  if (dy.length<12 || !(median(trunk)>.24)) return false;
  const swings=(a,min)=>{
    const low=percentile(a,.1),high=percentile(a,.9);
    return high-low>=min && low<-.02 && high>.02;
  };
  return swings(dy,.10) || swings(dx,.25);
}
