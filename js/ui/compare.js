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
    const trackLegs = ['video','camera'].includes(rec.source) && (!rec.result || ['gait-pts-2','gait-pts-3'].includes(rec.result.quality?.algorithm));
    const norm = smoothFrames(normalizeFrames(frames),{trackLegs,aspect:rec.aspect,legacyTiming:rec.result?.quality?.algorithm==='gait-pts-2'}).frames;
    const result = rec.result || analyzeSession(metricFrames(norm,rec.aspect), {
      view: rec.view || 'sagittal',
      heightCm: rec.height || 172,
      source: 'history', videoClock:trackLegs, beltKmh:rec.beltKmh,
      label: rec.label || '',
      fps: rec.fps || 30,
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

/** 取一侧最接近典型步幅的完整周期，把 0–100% 映射到帧号 */
function typicalCycle(side) {
  const cs = (side.result && side.result.contacts) || [];
  let best = null;
  for (let i = 0; i < cs.length - 1; i++) {
    const a = cs[i];
    const b = cs[i + 1];
    if (a.side !== b.side) continue;
    const span = b.tdIdx - a.tdIdx;
    const ms = b.tdT - a.tdT;
    if (span <= 0 || ms < 300 || ms > 1800) continue;
    const score = Math.abs(ms - 780); // 780ms ≈ 77 spm 单侧 / 154 spm 双侧，取最接近的
    if (!best || score < best.score) best = { a, b, score };
  }
  return best;
}

export function frameIndexAt(side, pct) {
  const n = side.frames ? side.frames.length : 0;
  if (!n) return 0;
  const cyc = typicalCycle(side);
  if (!cyc) return clamp(Math.round((pct / 100) * (n - 1)), 0, n - 1);
  const idx = Math.round(cyc.a.tdIdx + (pct / 100) * (cyc.b.tdIdx - cyc.a.tdIdx));
  return clamp(idx, 0, n - 1);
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
  { label: '触地时间', get: (r) => r.metrics.contactTimeMs, dec: 0, dir: null, eps: 10 },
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
    return `${head}动作更省力，改动方向是对的——保持这个做法，两周后再用同一机位复测。`;
  }
  if (Number.isFinite(ds) && ds >= 2 && Number.isFinite(dk) && dk > 2) {
    return `${head}动作看起来更顺，但关节压力反而上去了，先别加跑量，重点看下面「落点超前」与「触地膝角」两项。`;
  }
  if (Number.isFinite(ds) && ds <= -2) {
    return `${head}这次不如上一次。先对比下面几项，找出是哪一项退步，再决定要不要继续改。`;
  }
  if (Number.isFinite(dk) && Math.abs(dk) >= 4) {
    return `${head}评分变化不大，但负荷方向已经变了，建议以负荷为准继续观察。`;
  }
  return `${head}保持同一机位、同一速度多测几次，单次的小波动不必过度解读。`;
}

export function diffBlock(a, b) {
  const mixedAnalysis=a.result.quality?.algorithm!==b.result.quality?.algorithm;
  const rows = DIFF_ROWS.map((row) => {
    const va = row.get(a.result);
    const vb = row.get(b.result);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return null;
    const delta = vb - va;
    const eps = row.eps || 0.5;
    let cls = 'flat';
    if (!mixedAnalysis && Math.abs(delta) > eps) {
      if (row.dir === 'higher') cls = delta > 0 ? 'down' : 'up';
      else if (row.dir === 'lower') cls = delta < 0 ? 'down' : 'up';
    }
    return { ...row, va, vb, delta, cls };
  }).filter(Boolean);

  const mixedView = a.result.view !== b.result.view;
  const table = rows.length
    ? `<table class="cmp">
        <thead><tr><th>项目</th><th>A · 之前</th><th>B · 之后</th><th>变化</th></tr></thead>
        <tbody>
          ${rows.map((r) => `<tr>
            <td>${r.label}</td>
            <td class="num">${f(r.va, r.dec)}</td>
            <td class="num">${f(r.vb, r.dec)}</td>
            <td class="num ${r.cls}">${r.delta > 0 ? '+' : ''}${f(r.delta, r.dec > 0 ? 1 : 0)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="cmp-note">${mixedAnalysis?'两次计算版本不同，差值只供查阅。':'绿色与红色表示相对参考值的变化。'}
        ${mixedView ? '机位不同，建议同机位复测。' : '同机位、同速度下的对比才有意义。'}</p>`
    : '<p class="cmp-note">没有可对上的共同指标（可能两次视角完全不同）。</p>';

  return `<div class="card">
    <div class="card-head"><h3>逐项差异</h3><span class="sub">B 相对 A</span></div>
    <div class="card-body">
      <p class="verdict-line">${mixedAnalysis?'建议用同一版本复算两段原片后再比较。':verdictText(a, b)}</p>
      ${table}
    </div>
  </div>`;
}
