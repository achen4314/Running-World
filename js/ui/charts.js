// 纯 SVG 图表构建器（无第三方依赖）
const C = {
  ink: '#14171c',
  ink2: '#3a3f47',
  muted: '#7a7f87',
  line: '#e2dfd8',
  line2: '#eeebe5',
  good: '#0e8a68',
  warn: '#c9761a',
  bad: '#c8392a',
  band: 'rgba(14,138,104,.08)',
  grid: '#efede7',
};

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const n1 = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

/** 依数值跨度决定刻度小数位，避免都显示成 0 */
function tickDecimals(lo, hi) {
  const span = Math.abs(hi - lo);
  if (span >= 60) return 0;
  if (span >= 12) return 0;
  if (span >= 3) return 1;
  return 2;
}

export function ringGauge(score, opts = {}) {
  const size = opts.size || 84;
  const stroke = opts.stroke || 7;
  const r = (size - stroke) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const v = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  const circ = 2 * Math.PI * r;
  const color = v >= 80 ? C.good : v >= 60 ? C.warn : C.bad;
  const label = Number.isFinite(score) ? Math.round(score) : '—';
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.line2}" stroke-width="${stroke}"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
      stroke-linecap="round" stroke-dasharray="${(v / 100) * circ} ${circ}"
      transform="rotate(-90 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-family="ui-monospace, Menlo, monospace"
      font-size="${size * 0.26}" font-weight="600" fill="${color}">${label}</text>
    <text x="${cx}" y="${cy + size * 0.2}" text-anchor="middle" font-size="${size * 0.1}"
      fill="${C.muted}" letter-spacing="1">SCORE</text>
  </svg>`;
}

// Use the same clock for plotting, the playback cursor and tap-to-seek.
// Cycle averages and non-temporal series have an evenly spaced axis.
export function sampleAxis(frames,n) {
  const custom=n>1 && frames?.length===n &&
    frames.every((f,i)=>Number.isFinite(f?.t) && (!i||f.t>frames[i-1].t));
  const start=custom?frames[0].t:0;
  const span=custom?frames[n-1].t-start:Math.max(1,n-1);
  const ratioAt=i=>custom?(frames[Math.max(0,Math.min(n-1,i))].t-start)/span:i/span;
  const indexAt=r=>{
    const x=Math.max(0,Math.min(1,r));
    if(!custom)return Math.round(x*Math.max(0,n-1));
    const t=start+x*span;
    let lo=0,hi=n-1;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(frames[mid].t<t)lo=mid+1;
      else hi=mid;
    }
    return lo && t-frames[lo-1].t < frames[lo].t-t ? lo-1 : lo;
  };
  return {ratioAt,indexAt};
}

/**
 * 折线图。支持：
 *  - series / ideal：多条曲线
 *  - band：理想区间横带
 *  - shades：竖向区段着色（支撑期等）
 *  - markers：竖向事件线（触地等）
 *  - interactive：叠加透明层 + 游标点，几何参数写进 data-* 供外部换算
 */
export function lineChart(opts) {
  // 宽度按容器实际像素取，保证 1:1 渲染（不会把文字和线宽拉伸变形）
  const W = Math.max(280, Math.round(opts.width || 640));
  const H = opts.height || 210;
  const pad = { l: 40, r: 16, t: 18, b: 26 };
  const series = (opts.series || []).filter((s) => s && s.values && s.values.length);
  if (!series.length) return `<div class="empty" style="padding:20px">暂无数据</div>`;

  let lo = Infinity;
  let hi = -Infinity;
  if (opts.band) {
    lo = Math.min(lo, opts.band.lo);
    hi = Math.max(hi, opts.band.hi);
  }
  for (const s of series) {
    for (const v of s.values) {
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (opts.ideal && opts.ideal.values) {
    for (const v of opts.ideal.values) {
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }

  const minRange = opts.minRange == null ? 8 : opts.minRange;
  if (hi - lo < minRange) {
    const mid = (hi + lo) / 2;
    lo = mid - minRange / 2;
    hi = mid + minRange / 2;
  }
  const padV = (hi - lo) * 0.14;
  lo -= padV;
  hi += padV;

  const n = series[0].values.length;
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const axis=sampleAxis(opts.frames,n);
  const xOf = i => pad.l + axis.ratioAt(i)*plotW;
  const yOf = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * plotH;

  const path = (vals) => {
    let d = '';
    let started = false;
    vals.forEach((v, i) => {
      if (!Number.isFinite(v)) { started = false; return; }
      d += `${started ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`;
      started = true;
    });
    return d;
  };

  let g = '';

  // 竖向区段（支撑期）
  for (const sh of opts.shades || []) {
    const x1 = pad.l + Math.max(0, Math.min(1, sh.from)) * plotW;
    const x2 = pad.l + Math.max(0, Math.min(1, sh.to)) * plotW;
    if (x2 - x1 < 0.6) continue;
    g += `<rect x="${x1.toFixed(1)}" y="${pad.t}" width="${(x2 - x1).toFixed(1)}" height="${plotH}"
      fill="${sh.color || 'rgba(47,109,240,.06)'}"/>`;
  }

  // 网格 + 纵轴
  const dec = tickDecimals(lo, hi);
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const v = lo + ((hi - lo) * i) / ticks;
    const yy = yOf(v);
    g += `<line x1="${pad.l}" y1="${yy.toFixed(1)}" x2="${W - pad.r}" y2="${yy.toFixed(1)}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${pad.l - 8}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5"
      fill="${C.muted}" font-family="ui-monospace, monospace">${v.toFixed(dec)}</text>`;
  }

  // 理想区间
  if (opts.band) {
    const y1 = yOf(opts.band.hi);
    const y2 = yOf(opts.band.lo);
    g += `<rect x="${pad.l}" y="${y1.toFixed(1)}" width="${plotW}" height="${Math.max(1, y2 - y1).toFixed(1)}" fill="${C.band}"/>`;
    g += `<line x1="${pad.l}" y1="${y1.toFixed(1)}" x2="${W - pad.r}" y2="${y1.toFixed(1)}" stroke="${C.good}" stroke-width="1" stroke-dasharray="3 3" opacity=".45"/>`;
    g += `<line x1="${pad.l}" y1="${y2.toFixed(1)}" x2="${W - pad.r}" y2="${y2.toFixed(1)}" stroke="${C.good}" stroke-width="1" stroke-dasharray="3 3" opacity=".45"/>`;
  }

  // 事件竖线
  for (const m of opts.markers || []) {
    const x = pad.l + Math.max(0, Math.min(1, m.at)) * plotW;
    g += `<line x1="${x.toFixed(1)}" y1="${pad.t}" x2="${x.toFixed(1)}" y2="${H - pad.b}"
      stroke="${m.color || '#9aa0a6'}" stroke-width="1" stroke-dasharray="3 4" opacity=".55"/>`;
  }

  // 参考曲线
  if (opts.ideal && opts.ideal.values) {
    g += `<path d="${path(opts.ideal.values)}" fill="none" stroke="${C.good}" stroke-width="1.5"
      stroke-dasharray="5 4" opacity=".8"/>`;
  }

  // 数据线
  for (const s of series) {
    g += `<path d="${path(s.values)}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}"
      stroke-linejoin="round" stroke-linecap="round" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''}/>`;
  }

  // 数据点（记录类图表用，离散采样）
  if (opts.dots) {
    for (const s0 of series) {
      s0.values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        g += `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="2.6" fill="#fff" stroke="${s0.color}" stroke-width="1.6"/>`;
      });
    }
  }

  // 横轴
  const xLabels = opts.xLabels || [];
  xLabels.forEach((t, i) => {
    const xx = pad.l + (xLabels.length <= 1 ? 0 : (i / (xLabels.length - 1)) * plotW);
    const anchor = i === 0 ? 'start' : i === xLabels.length - 1 ? 'end' : 'middle';
    g += `<text x="${xx.toFixed(1)}" y="${H - 7}" text-anchor="${anchor}" font-size="9.5"
      fill="${C.muted}" font-family="ui-monospace, monospace">${esc(t)}</text>`;
  });
  if (opts.yUnit) {
    g += `<text x="${pad.l - 8}" y="${pad.t - 6}" text-anchor="end" font-size="9" fill="${C.muted}">${esc(opts.yUnit)}</text>`;
  }

  // 游标（位置由外部设置）
  const dots = series.map((s, i) => `<circle class="cur-dot" data-s="${i}" r="3.2" fill="${s.color}"
    stroke="#fff" stroke-width="1.4" opacity="0"/>`).join('');
  g += `<g class="cur" style="pointer-events:none">
    <line class="cur-line" x1="${pad.l}" y1="${pad.t - 2}" x2="${pad.l}" y2="${H - pad.b + 2}"
      stroke="#2f6df0" stroke-width="1.2" opacity="0" stroke-linecap="round"/>
    ${dots}
  </g>`;

  if (opts.interactive) {
    g += `<rect class="hit" x="${pad.l}" y="${pad.t}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:ew-resize"/>`;
  }

  const sizeStyle = opts.autoHeight ? 'width:100%;height:auto' : `height:${H}px;width:100%`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="${sizeStyle}"
    data-w="${W}" data-h="${H}" data-padl="${pad.l}" data-padr="${pad.r}" data-padt="${pad.t}" data-padb="${pad.b}"
    data-lo="${lo}" data-hi="${hi}" data-n="${n}">${g}</svg>`;
}

/** 从 svg 的 data-* 还原几何关系，供外部做指针 ↔ 数据点换算 */
export function readGeom(svg,frames) {
  const d = svg.dataset;
  const w = +d.w;
  const h = +d.h;
  const padl = +d.padl;
  const padr = +d.padr;
  const padt = +d.padt;
  const padb = +d.padb;
  const lo = +d.lo;
  const hi = +d.hi;
  const n = +d.n;
  const axis=sampleAxis(frames,n);
  const plotW = w - padl - padr;
  const plotH = h - padt - padb;
  return {
    w, h, padl, padr, padt, padb, lo, hi, n, plotW, plotH,
    xOf: i => padl + axis.ratioAt(i)*plotW,
    yOf: (v) => padt + (1 - (v - lo) / (hi - lo)) * plotH,
    indexAt: axis.indexAt,
  };
}

/** 三个负荷指数的对比条（理想 vs 当前） */
export function loadBars(items) {
  const rows = items.map((it) => {
    const max = Math.max(it.ideal * 1.6, it.current * 1.15, 140);
    const wIdeal = (it.ideal / max) * 100;
    const wCur = (it.current / max) * 100;
    const delta = it.current - it.ideal;
    const color = delta > 6 ? C.bad : delta < -6 ? C.good : C.muted;
    return `<div style="margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px">
        <span style="font-size:12.5px;font-weight:600">${esc(it.label)}
          <span style="font-weight:400;color:var(--muted);font-size:11px"> · ${esc(it.desc || '')}</span></span>
        <span style="font-family:var(--mono);font-size:12px;color:${color}">
          <b style="font-size:13px">${it.current.toFixed(0)}</b>
          <span style="color:var(--muted)"> / 理想 ${it.ideal.toFixed(0)}</span>
          <span style="margin-left:6px">${delta > 0 ? '+' : ''}${delta.toFixed(0)}%</span></span>
      </div>
      <div style="position:relative;height:20px">
        <div style="position:absolute;left:0;right:0;top:7px;height:6px;background:var(--line-2);border-radius:3px"></div>
        <div style="position:absolute;left:0;top:2px;height:5px;width:${wIdeal}%;background:${C.good};opacity:.55;border-radius:3px"></div>
        <div style="position:absolute;left:0;bottom:2px;height:5px;width:${wCur}%;background:${color};border-radius:3px"></div>
        <div style="position:absolute;left:${wIdeal}%;top:0;bottom:0;width:1.5px;background:${C.good}"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted);margin-top:3px;font-family:var(--mono)">
        <span>${esc(it.note || '')}</span><span>指数</span>
      </div>
    </div>`;
  }).join('');
  return `<div>${rows}</div>`;
}

/** 横向归因瀑布：从 100 出发，逐项叠加到最终指数 */
export function waterfall(factors, total) {
  const items = factors.filter((f) => Math.abs(f.deltaPct) > 0.05);
  const skipped = factors.length - items.length;
  if (!items.length) {
    return `<div class="empty" style="padding:22px">每个因素都落在理想区间内，没有额外负荷来源。</div>`;
  }
  const LW = 150;
  const PLOT = 400;
  const maxV = Math.max(total, 100) * 1.16;
  const scale = PLOT / maxV;
  const X = (v) => LW + v * scale;

  let cum = 100;
  const rows = items.map((f, i) => {
    const start = cum;
    const end = cum * (1 + f.deltaPct / 100);
    const x1 = X(Math.min(start, end));
    const w = Math.max(1.6, Math.abs(X(end) - X(start)));
    const color = f.deltaPct > 0 ? C.bad : C.good;
    cum = end;
    const y = i * 30;
    const lx = X(Math.max(start, end)) + 6;
    return `<g transform="translate(0,${y})">
      <text x="0" y="13" font-size="11" fill="${C.ink2}">${esc(f.label)}</text>
      <rect x="${LW}" y="3" width="${PLOT}" height="13" fill="#f8f7f4" rx="2"/>
      <rect x="${x1.toFixed(1)}" y="3" width="${w.toFixed(1)}" height="13" fill="${color}" rx="2" opacity=".85"/>
      <line x1="${X(start).toFixed(1)}" y1="0" x2="${X(start).toFixed(1)}" y2="18" stroke="${C.line}" stroke-width="1"/>
      <text x="${lx.toFixed(1)}" y="13" font-size="10.5" font-family="ui-monospace, monospace"
        fill="${color}">${f.deltaPct > 0 ? '+' : ''}${f.deltaPct.toFixed(1)}%</text>
    </g>`;
  }).join('');

  const H = items.length * 30 + 52;
  const totalColor = total > 100 ? C.bad : C.good;
  const ty = items.length * 30 + 14;
  return `<svg class="chart" viewBox="0 0 620 ${H}" style="height:auto">
    <line x1="${LW}" y1="0" x2="${LW}" y2="${items.length * 30 + 2}" stroke="${C.line}" stroke-width="1"/>
    <text x="${LW - 6}" y="11" text-anchor="end" font-size="9" fill="${C.muted}"
      font-family="ui-monospace, monospace">100</text>
    ${rows}
    <g transform="translate(0,${ty})">
      <text x="0" y="14" font-size="11.5" font-weight="600" fill="${C.ink}">合计</text>
      <rect x="${X(Math.min(100, total)).toFixed(1)}" y="4" width="${Math.max(2, Math.abs(X(total) - X(100))).toFixed(1)}"
        height="13" fill="${totalColor}" rx="2"/>
      <text x="${(X(Math.max(total, 100)) + 6).toFixed(1)}" y="14" font-size="11.5" font-weight="600"
        font-family="ui-monospace, monospace" fill="${totalColor}">${total.toFixed(0)}</text>
      <line x1="${X(100).toFixed(1)}" y1="-2" x2="${X(100).toFixed(1)}" y2="20"
        stroke="${C.muted}" stroke-width="1" stroke-dasharray="2 3"/>
    </g>
    ${skipped ? `<text x="0" y="${H - 4}" font-size="9.5" fill="${C.muted}">另有 ${skipped} 项因素处于理想区间或缺少对应视角数据，未计入</text>` : ''}
  </svg>`;
}

/** 六维评分条 */
export function dimBars(dims) {
  const rows = dims.map((d) => {
    const v = Number.isFinite(d.score) ? d.score : 0;
    const color = v >= 85 ? C.good : v >= 60 ? C.warn : C.bad;
    return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:9px">
      <span style="width:88px;font-size:12px;color:var(--ink2);flex:none">${esc(d.label)}</span>
      <div style="flex:1;height:7px;background:var(--line-2);border-radius:4px;overflow:hidden">
        <div style="height:100%;width:${v}%;background:${color};border-radius:4px"></div>
      </div>
      <span style="width:60px;text-align:right;font-family:var(--mono);font-size:12px;color:${color}">${Number.isFinite(d.score) ? Math.round(v) : '—'}</span>
    </div>`;
  }).join('');
  return `<div>${rows}</div>`;
}

/** 触地/支撑时序条 */
export function contactTimeline(cycles, totalMs) {
  const W = 620;
  const H = 54;
  const rows = ['left', 'right'];
  let g = '';
  const maxT = Math.max(totalMs, 1);
  rows.forEach((side, ri) => {
    const y = 8 + ri * 22;
    g += `<text x="0" y="${y + 9}" font-size="10" fill="${C.muted}" font-family="ui-monospace, monospace">${side === 'left' ? 'L' : 'R'}</text>`;
    g += `<line x1="16" y1="${y + 5}" x2="${W}" y2="${y + 5}" stroke="${C.line2}" stroke-width="9" stroke-linecap="round"/>`;
    for (const c of cycles.filter((x) => x.side === side)) {
      const x1 = 16 + (c.tdT / maxT) * (W - 20);
      const x2 = 16 + (c.toT / maxT) * (W - 20);
      g += `<rect x="${x1.toFixed(1)}" y="${y + 0.5}" width="${Math.max(1.2, x2 - x1).toFixed(1)}" height="9"
        rx="4.5" fill="${side === 'left' ? '#2f6df0' : '#8a5cf0'}" opacity=".78"/>`;
    }
  });
  g += `<text x="0" y="${H - 2}" font-size="9.5" fill="${C.muted}" font-family="ui-monospace, monospace">0 s</text>`;
  g += `<text x="${W}" y="${H - 2}" text-anchor="end" font-size="9.5" fill="${C.muted}" font-family="ui-monospace, monospace">${(maxT / 1000).toFixed(1)} s</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="height:auto">${g}</svg>`;
}

/** 指标卡（带区间着色） */
export function metricTile({ label, value, unit, score, note }) {
  const color = !Number.isFinite(score) ? '' : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
  return `<div class="metric ${color}">
    <div class="k">${esc(label)}</div>
    <div class="v">${Number.isFinite(value) ? value : '—'}<small>${esc(unit || '')}</small></div>
    ${note ? `<div style="font-size:10px;color:var(--muted);margin-top:1px">${esc(note)}</div>` : ''}
  </div>`;
}

export { C as COLORS, n1 };

// Map the actual SVG viewport (including padding and letterboxing) to a frame.
export function testCursor(box, chart, frames, jump) {
  const svg=box.querySelector('svg.chart')
  if(!svg||!frames.length)return null
  const geom=readGeom(svg,frames),line=svg.querySelector('.cur-line'),dots=[...svg.querySelectorAll('.cur-dot')]
  const out=document.createElement('output')
  out.className='test-readout'
  box.append(out)
  const max=Math.min(geom.n,frames.length)-1
  let index=-1
  function move(e){
    const matrix=svg.getScreenCTM()
    if(!matrix)return
    const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x
    jump(Math.min(max,geom.indexAt((x-geom.padl)/geom.plotW)))
  }
  svg.onpointerdown=e=>{svg.setPointerCapture(e.pointerId);move(e)}
  svg.onpointermove=e=>{if(svg.hasPointerCapture(e.pointerId))move(e)}
  svg.tabIndex=0
  svg.setAttribute('role','slider')
  svg.setAttribute('aria-label',chart.title+' · 逐帧定位')
  svg.setAttribute('aria-valuemin','0')
  svg.setAttribute('aria-valuemax',max)
  svg.onkeydown=e=>{
    const target={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:max}[e.key]
    if(!Number.isFinite(target))return
    e.preventDefault()
    jump(Math.max(0,Math.min(max,target)))
  }
  return i=>{
    if(i===index||i<0||i>max)return
    index=i
    const x=geom.xOf(i)
    line.setAttribute('x1',x);line.setAttribute('x2',x);line.setAttribute('opacity',.8)
    const values=chart.series.map((s,k)=>{
      const y=s.values[i],dot=dots[k]
      dot.setAttribute('opacity',Number.isFinite(y)?1:0)
      if(Number.isFinite(y)){dot.setAttribute('cx',x);dot.setAttribute('cy',geom.yOf(y))}
      return s.label+' '+n1(y)+chart.unit
    })
    out.textContent=[((frames[i].t-frames[0].t)/1000).toFixed(2)+' s',...values].join(' · ')
    svg.setAttribute('aria-valuenow',i)
    svg.setAttribute('aria-valuetext',out.textContent)
  }
}
