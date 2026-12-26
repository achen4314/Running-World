import { motionFrames,motionRate } from '../core/clip.js';
import {displayedContact} from '../core/supportReview.js';
import { buildCycles } from '../core/gait.js';
import { comparisonIssue } from '../core/comparison.js';
import {metricFrames} from '../core/capture.js';
// 两次分析并排对比：同一相位下的两副骨骼 + 同一张图上的两条曲线
//
// 这一页要回答的问题只有一个：「改了动作之后，到底有没有变好」。
// 所以两边的取帧必须对齐到同一个步态相位（% of stride），否则左边触地、
// 右边腾空，看起来就会得出完全相反的结论。
import { analyzeSession } from '../core/analyze.js';
import { normalizeFrames, smoothFrames, LM } from '../core/landmarks.js';
import { lineChart } from './charts.js';

const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const dateOf = (at) => new Date(at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
export const stampOf = (at) => new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** 把所有可见关键点框进舞台，左右留出余量（与跑步页同一套取景逻辑） */
export function bodyFit(frames) {
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  const hipX = [];
  for (const fr of frames) {
    for (const p of fr.lm) {
      if (!Number.isFinite(p.x) || (p.v ?? 1) < 0.25) continue;
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    const hx = (fr.lm[LM.lHip].x + fr.lm[LM.rHip].x) / 2;
    if (Number.isFinite(hx)) hipX.push(hx);
  }
  if (x1 <= x0 || y1 <= y0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  const py = Math.max((y1 - y0) * 0.06, 0.02);
  hipX.sort((a, b) => a - b);
  const cx = hipX.length ? hipX[Math.floor(hipX.length / 2)] : (x0 + x1) / 2;
  const halfW = Math.max(x1 - cx, cx - x0, (y1 - y0) * 0.62) + 0.03;
  return { x0: cx - halfW, y0: y0 - py, x1: cx + halfW, y1: y1 + py };
}

/** 历史记录 → 可对比的一侧（重新分析一遍，拿到曲线与触地事件） */
export function hydrate(rec) {
  try {
    const frames = (rec.frames || []).map((fr) => ({
      t: fr.t,
      lm: fr.lm.map(([x, y, z, v]) => ({
        x: x == null ? NaN : x,
        y: y == null ? NaN : y,
        z: z ?? 0,
        v: x == null ? 0 : v ?? 1,
      })),
    }));
    if (frames.length < 15) return null;
    const trackLegs = (rec.capture?.kind==='video' || ['video','camera'].includes(rec.source)) && (!rec.result || ['gait-pts-2','gait-pts-3'].includes(rec.result.quality?.algorithm));
    const norm = smoothFrames(motionFrames(normalizeFrames(frames),rec.capture),{trackLegs,aspect:rec.aspect,legacyTiming:rec.result?.quality?.algorithm==='gait-pts-2'}).frames;
    const result = rec.result || analyzeSession(metricFrames(norm,rec.aspect), {
      view: rec.view || 'sagittal',
      heightCm: rec.height || 172,
      source: 'history', videoClock:trackLegs, beltKmh:rec.beltKmh,
      label: rec.label || '',
      fps: motionRate(rec.fps || 30,rec.capture),
      smooth: false,
    });
    return { rec, frames: norm, result, fit: bodyFit(norm) };
  } catch (e) {
    // 旧版本的记录结构可能对不上，宁可返回空，也不要把整页打崩
    return null;
  }
}

/** 当前这次分析不必重算：直接用屏幕上这份结果，数字才不会和上面打架 */
export function fromRun(run, heightCm) {
  if (!run || !run.result || !run.frames) return null;
  return {
    rec: {
      id: '__current',
      at: Date.now(),
      label: run.label || '本次分析',
      view: run.view,
      score: run.result.score,
      height: heightCm,
    },
    frames: run.frames,
    result: run.result,
    fit: run.fit || bodyFit(run.frames),
  };
}

// Use the same accepted TD → TD intervals as the analyzer. Left and right
// contacts are interleaved. A partial or missing period isn't a whole stride.
function typicalCycles(side) {
  const frames=side.frames || [], {contacts=[],metrics={},quality={}}=side.result || {};
  const best={};
  if(quality.sideUncertain || quality.sufficient===false)return best;
  const valid=contacts.filter(c=>Number.isInteger(c.tdIdx) && c.tdIdx>=0 &&
    c.tdIdx<frames.length && Number.isFinite(c.tdT));
  for(const cy of buildCycles({loc:frames},valid)){
    if(cy.endIdx<=cy.startIdx)continue;
    const expected=metrics.strideMs || 120000/metrics.cadence;
    const error=Number.isFinite(expected) && expected>0 ? Math.abs(cy.strideMs/expected-1) : 0;
    if(!best[cy.side] || error<best[cy.side].error)best[cy.side]={...cy,error};
  }
  return best;
}

// Lock both panels to the same foot or show both entire timelines. Mixing
// one clip's percent progress with the other's stride would imply a false match.
export function alignedCycles(a,b) {
  const x=typicalCycles(a), y=typicalCycles(b);
  let pair=null;
  for(const foot of ['left','right']){
    if(!x[foot] || !y[foot])continue;
    const error=x[foot].error+y[foot].error;
    if(!pair || error<pair.error)pair={foot,a:x[foot],b:y[foot],error};
  }
  return pair;
}

export function frameIndexAt(side,pct,cycle) {
  const frames=side.frames;
  if(!frames?.length)return 0;
  if(cycle===undefined)cycle=Object.values(typicalCycles(side)).sort((a,b)=>a.error-b.error)[0];
  let lo=cycle?.startIdx??0, hi=cycle?.endIdx??frames.length-1;
  const u=clamp(pct/100,0,1);
  if(u===0 || lo===hi)return lo;
  if(u===1)return hi;
  const start=cycle?.startT??frames[lo].t, end=cycle?.endT??frames[hi].t;
  const t=start+u*(end-start);
  if(!Number.isFinite(t))return Math.round(lo+u*(hi-lo));
  if(t<=frames[lo].t)return lo;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(frames[mid].t<t)lo=mid+1;
    else hi=mid;
  }
  return t-frames[lo-1].t<=frames[lo].t-t?lo-1:lo;
}

/** 当前帧落在哪只脚的支撑期里（用来给骨骼上色） */
export function stanceAt(side, idx) {
  const cs = (side.result && side.result.contacts) || [];
  for (const c of cs) {
    if (c.tdIdx <= idx && idx <= c.toIdx) return c;
  }
  return null;
}

const JOINTS = {
  knee: { title: '膝关节屈曲角', unit: '°', key: 'kneeFlex', band: [14, 50] },
  hip: { title: '髋关节角度', unit: '°', key: 'hipFlex' },
  ankle: { title: '踝关节角度', unit: '°', key: 'ankleDorsi' },
};

export function chartFor(a, b, joint, width = 320) {
  const def = JOINTS[joint] || JOINTS.knee;
  // 正面视角下膝/髋/踝的矢状曲线本来就不该拿来比（投影完全变形）
  if (a.result.view === 'frontal' || b.result.view === 'frontal') {
    return {
      title: def.title,
      unit: def.unit,
      empty: '两次里有一次是正面视角，矢状面曲线不可比。正面记录请比评分、膝负荷与触地时间。',
    };
  }
  const vals = (side) => {
    const s = side.result.series && side.result.series[def.key];
    if (!s) return null;
    return s.mean || s.left || s.right || null;
  };
  const va = vals(a);
  const vb = vals(b);
  const series = [];
  if (va) series.push({ label: `A · ${dateOf(a.rec.at)}`, color: '#8e96a3', values: va, width: 2, dash: '5 4' });
  if (vb) series.push({ label: `B · ${dateOf(b.rec.at)}`, color: '#2f6df0', values: vb, width: 2.4 });
  if (!series.length) return { title: def.title, unit: def.unit, empty: '这两次都没有可用的周期曲线。' };
  const svg = lineChart({
    width,
    height: 190,
    series,
    band: def.band ? { lo: def.band[0], hi: def.band[1] } : null,
    xLabels: ['0%', '25%', '50%', '75%', '100%'],
    yUnit: def.unit,
    minRange: 10,
  });
  return { title: def.title, unit: def.unit, svg };
}

const DIFF_ROWS = [
  { label: '跑姿评分', get: (r) => r.score, dec: 0, dir: 'higher', eps: 1 },
  { label: '膝负荷', get: (r) => r.load && r.load.kli, dec: 0, dir: 'lower', eps: 2 },
  { label: '髌股压力', get: (r) => r.load && r.load.pfi, dec: 0, dir: 'lower', eps: 2 },
  { label: '冲击负荷', get: (r) => r.load && r.load.imp, dec: 0, dir: 'lower', eps: 2 },
  { label: '步频', get: (r) => r.metrics.cadence, dec: 0, dir: null },
  { label: '触地时间', get: displayedContact, dec: 0, dir: null, eps: 10 },
  { label: '触地膝角', get: (r) => r.metrics.kneeFlexTD, dec: 1, dir: null, eps: 1.5 },
  { label: '落点超前', get: (r) => r.metrics.overstridePct, dec: 1, dir: 'lower', eps: 1.5 },
  { label: '左右差异', get: (r) => r.metrics.asymPct, dec: 1, dir: 'lower', eps: 1 },
];

function verdictText(a, b) {
  const sa = a.result.score;
  const sb = b.result.score;
  const ka = a.result.load ? a.result.load.kli : NaN;
  const kb = b.result.load ? b.result.load.kli : NaN;
  const ds = sb - sa;
  const dk = kb - ka;
  const parts = [];
  if (Number.isFinite(ds) && Math.abs(ds) >= 2) parts.push(`评分 ${ds > 0 ? '+' : ''}${f(ds)}`);
  if (Number.isFinite(dk) && Math.abs(dk) >= 2) parts.push(`膝负荷 ${dk > 0 ? '+' : ''}${f(dk)}%`);
  const head = parts.length ? `${parts.join('、')}。` : '两次差别不大。';

  if (Number.isFinite(ds) && ds >= 2 && Number.isFinite(dk) && dk <= -2) {
    return `${head}参考分上升，膝负荷估算下降。是否更省力还需结合相同跑速下的实际感受。`;
  }
  if (Number.isFinite(ds) && ds >= 2 && Number.isFinite(dk) && dk > 2) {
    return `${head}参考分和膝负荷估算同时升高，建议回看落点和触地膝角。`;
  }
  if (Number.isFinite(ds) && ds <= -2) {
    return `${head}本次参考分较低，请回看原片并核对拍摄条件。`;
  }
  if (Number.isFinite(dk) && Math.abs(dk) >= 4) {
    return `${head}本次膝负荷估算有变化，建议用相同条件复测。`;
  }
  return `${head}保持同一机位、同一速度多测几次，单次的小波动不必过度解读。`;
}

export function diffBlock(a, b) {
  const issue = comparisonIssue(a,b);
  const rows = DIFF_ROWS.map((row) => {
    const va = row.get(a.result);
    const vb = row.get(b.result);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return null;
    const delta = vb - va;
    const eps = row.eps || 0.5;
    let cls = 'flat';
    if (!issue && Math.abs(delta) > eps) {
      if (row.dir === 'higher') cls = delta > 0 ? 'down' : 'up';
      else if (row.dir === 'lower') cls = delta < 0 ? 'down' : 'up';
    }
    return { ...row, va, vb, delta, cls };
  }).filter(Boolean);

  const table = rows.length
    ? `<table class="cmp">
        <thead><tr><th>项目</th><th>A · 之前</th><th>B · 之后</th><th>变化</th></tr></thead>
        <tbody>
          ${rows.map((r) => `<tr>
            <td>${r.label}</td>
            <td class="num">${f(r.va, r.dec)}</td>
            <td class="num">${f(r.vb, r.dec)}</td>
            <td class="num ${r.cls}">${issue ? '—' : (r.delta > 0 ? '+' : '') + f(r.delta, r.dec > 0 ? 1 : 0)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="cmp-note">${issue?'保留两次测量值，不判断进退。':'请核对两次跑速与拍摄距离。'}</p>`
    : '<p class="cmp-note">没有可对上的共同指标（可能两次视角完全不同）。</p>';

  return `<div class="card">
    <div class="card-head"><h3>逐项差异</h3><span class="sub">B 相对 A</span></div>
    <div class="card-body">
      <p class="verdict-line">${issue || verdictText(a, b)}</p>
      ${table}
    </div>
  </div>`;
}
