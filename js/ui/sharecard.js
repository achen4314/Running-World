// 分享卡片：把评分、三条问题、膝负荷与周期膝角画成一张可以直接发群的图
//
// 全部用 Canvas 2D 画（不依赖 DOM 布局、不依赖第三方库），
// 输出 1080 宽的 PNG，微信/Safari 里长按保存或直接调系统分享。
import {displayedContact} from '../core/supportReview.js';
import { EDGES, LM } from '../core/landmarks.js';

const W = 1080;
const PAD = 64;
const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

const INK = '#14171c';
const INK2 = '#3b4048';
const MUTED = '#7b8089';
const LINE = '#e6e2db';
const CARD = '#ffffff';
const GOOD = '#0e8a68';
const WARN = '#b9721b';
const BAD = '#c33c2b';
const C_L = '#2f6df0';
const C_R = '#8a5cf0';

const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const clip = (s, n) => {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const scoreColor = (v) => (v >= 80 ? GOOD : v >= 60 ? WARN : BAD);
const scoreWord = (v) => (v >= 85 ? '整体很稳' : v >= 70 ? '基本合理' : v >= 55 ? '有几处要改' : '复看落地');
const sevText = { 1: '轻微', 2: '中等', 3: '明显' };

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function text(ctx, s, x, y, { size = 26, weight = 400, color = INK, align = 'left', mono = false, letter = 0 } = {}) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  if (letter) {
    // 手动字距，Canvas 的 letterSpacing 兼容性还不齐
    let cx = x;
    const chars = Array.from(String(s));
    const total = chars.reduce((n, c) => n + ctx.measureText(c).width + letter, 0) - (chars.length ? letter : 0);
    if (align === 'right') cx = x - total;
    else if (align === 'center') cx = x - total / 2;
    for (const c of chars) {
      ctx.fillText(c, cx, y);
      cx += ctx.measureText(c).width + letter;
    }
  } else {
    ctx.fillText(String(s), x, y);
  }
  ctx.restore();
}

function pill(ctx, x, y, w, h, bg, fg, label, size = 22) {
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  text(ctx, label, x + w / 2, y + h / 2 + size * 0.36, { size, weight: 600, color: fg, align: 'center' });
}

function newCanvas(h) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = h;
  return c;
}

/** 单帧取景：分享卡片只画一帧，用这一帧的包围盒能把人物放得更大 */
function tightFit(frame, fallback) {
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const p of frame.lm) {
    if (!Number.isFinite(p.x)) continue;
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  if (x1 <= x0 || y1 <= y0) return fallback;
  const padX = Math.max((x1 - x0) * 0.16, 0.02);
  const padY = Math.max((y1 - y0) * 0.08, 0.015);
  return { x0: x0 - padX, y0: y0 - padY, x1: x1 + padX, y1: y1 + padY };
}

/** 把一个关键点帧画进指定的矩形容器（不依赖舞台 canvas） */
function drawSkeleton(ctx, { frame, frameIdx, fit, result, x, y, w, h }) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 30);
  ctx.fillStyle = '#14171c';
  ctx.fill();

  // 背景细网格，让骨骼有个「舞台」的感觉
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const yy = y + (h * i) / 5;
    ctx.beginPath();
    ctx.moveTo(x + 1, yy);
    ctx.lineTo(x + w - 1, yy);
    ctx.stroke();
  }

  const padX = 34;
  const top = y + 62;
  const boxW = w - padX * 2;
  const boxH = h - 62 - 34;
  const bw = Math.max(1e-6, fit.x1 - fit.x0);
  const bh = Math.max(1e-6, fit.y1 - fit.y0);
  const s = Math.min(boxW / bw, boxH / bh);
  const ox = x + padX + (boxW - bw * s) / 2 - fit.x0 * s;
  const oy = top + (boxH - bh * s) / 2 - fit.y0 * s;
  const map = (p) => ({ x: p.x * s + ox, y: p.y * s + oy });

  const lm = frame.lm;
  const stance = (result.contacts || []).find((c) => c.tdIdx <= frameIdx && frameIdx <= c.toIdx) || null;
  const stanceSide = stance ? stance.side : null;
  const sideKli = stanceSide && result.load && result.load.perSide && result.load.perSide[stanceSide]
    ? result.load.perSide[stanceSide].kli
    : null;
  const accent = sideKli == null ? '#eef2f7' : sideKli > 125 ? '#f0603f' : sideKli > 108 ? '#f0a03c' : '#31c48d';

  // 地面线
  const gy = fit.y1 * s + oy - 2;
  ctx.strokeStyle = 'rgba(255,255,255,.18)';
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.moveTo(x + 18, gy);
  ctx.lineTo(x + w - 18, gy);
  ctx.stroke();
  ctx.setLineDash([]);

  const bones = [];
  for (const [a, b] of EDGES) {
    const pa = lm[a];
    const pb = lm[b];
    if (!pa || !pb || !Number.isFinite(pa.x) || !Number.isFinite(pb.x)) continue;
    const isLeftLeg = a >= 23 && a % 2 === 1;
    const isRightLeg = a >= 23 && a % 2 === 0;
    bones.push({
      A: map(pa),
      B: map(pb),
      stance: !!stanceSide && ((stanceSide === 'left' && isLeftLeg) || (stanceSide === 'right' && isRightLeg)),
    });
  }
  // 深色描边 → 亮色本体，浅色背景下也看得清
  for (const b of bones) {
    ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.lineWidth = (b.stance ? 15 : 13);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(b.A.x, b.A.y);
    ctx.lineTo(b.B.x, b.B.y);
    ctx.stroke();
  }
  for (const b of bones) {
    ctx.strokeStyle = b.stance ? accent : '#eef2f7';
    ctx.lineWidth = b.stance ? 11 : 8;
    ctx.beginPath();
    ctx.moveTo(b.A.x, b.A.y);
    ctx.lineTo(b.B.x, b.B.y);
    ctx.stroke();
  }
  const joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  for (const i of joints) {
    const p = lm[i];
    if (!p || !Number.isFinite(p.x)) continue;
    const q = map(p);
    const isKnee = i === LM.lKnee || i === LM.rKnee;
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath();
    ctx.arc(q.x, q.y, (isKnee ? 13 : 9) + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isKnee ? accent : '#ffffff';
    ctx.beginPath();
    ctx.arc(q.x, q.y, isKnee ? 13 : 9, 0, Math.PI * 2);
    ctx.fill();
  }

  const cov = result.quality ? Math.round(result.quality.coverage * 100) : null;
  text(ctx, '触地瞬间', x + 30, y + 40, { size: 21, color: 'rgba(255,255,255,.55)', weight: 500 });
  if (cov != null && Number.isFinite(cov)) {
    text(ctx, `全身可见 ${cov}%`, x + w - 30, y + 40, { size: 21, color: 'rgba(255,255,255,.4)', align: 'right' });
  }
  ctx.restore();
}

/** 周期膝角折线（左/右），带参考区间 */
function drawCurve(ctx, { series, x, y, w, h }) {
  ctx.save();
  ctx.strokeStyle = 'rgba(20,23,28,.06)';
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, w, h, 22);
  ctx.fillStyle = '#fbfaf8';
  ctx.fill();
  ctx.stroke();

  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const left = series.kneeFlex && series.kneeFlex.left;
  const right = series.kneeFlex && series.kneeFlex.right;
  const all = [...(left || []), ...(right || [])].filter(Number.isFinite);
  if (!all.length) {
    text(ctx, '这段没有可用的周期曲线', x + w / 2, y + h / 2, { size: 22, color: MUTED, align: 'center' });
    ctx.restore();
    return;
  }
  let lo = Math.min(14, Math.min(...all));
  let hi = Math.max(50, Math.max(...all));
  const padV = (hi - lo) * 0.12;
  lo -= padV;
  hi += padV;
  const n = Math.max(left ? left.length : 0, right ? right.length : 0);
  const xOf = (i) => x + padL + (i / Math.max(1, n - 1)) * plotW;
  const yOf = (v) => y + padT + (1 - (v - lo) / (hi - lo)) * plotH;

  // 参考区间 14–50°
  ctx.fillStyle = 'rgba(14,138,104,.09)';
  ctx.fillRect(x + padL, yOf(50), plotW, Math.max(1, yOf(14) - yOf(50)));

  ctx.strokeStyle = 'rgba(20,23,28,.08)';
  for (let i = 0; i <= 2; i++) {
    const v = lo + ((hi - lo) * i) / 2;
    const yy = yOf(v);
    ctx.beginPath();
    ctx.moveTo(x + padL, yy);
    ctx.lineTo(x + w - padR, yy);
    ctx.stroke();
    text(ctx, f(v), x + padL - 8, yy + 6, { size: 18, color: MUTED, align: 'right', mono: true });
  }
  const line = (vals, color) => {
    if (!vals || !vals.length) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let started = false;
    vals.forEach((v, i) => {
      if (!Number.isFinite(v)) { started = false; return; }
      const px = xOf(i);
      const py = yOf(v);
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    });
    ctx.stroke();
  };
  line(left, C_L);
  line(right, C_R);

  ['0%', '50%', '100%'].forEach((t, i) => {
    const xx = x + padL + (plotW * i) / 2;
    text(ctx, t, xx, y + h - 6, { size: 18, color: MUTED, align: i === 0 ? 'left' : i === 2 ? 'right' : 'center', mono: true });
  });
  text(ctx, '°', x + padL - 8, y + padT - 2, { size: 17, color: MUTED, align: 'right', mono: true });
  ctx.restore();
}

function drawLoadRow(ctx, { label, value, ideal, x, y, w, note }) {
  const d = value - ideal;
  const color = d > 6 ? BAD : d < -6 ? GOOD : MUTED;
  const max = Math.max(150, value * 1.18, ideal * 1.2);
  const barW = w - 300;
  const by = y + 34;
  text(ctx, label, x, y + 24, { size: 27, weight: 600, color: INK2 });
  text(ctx, note || '', x + 232, y + 24, { size: 20, color: MUTED });

  roundRect(ctx, x, by, barW, 16, 8);
  ctx.fillStyle = '#f0ede7';
  ctx.fill();
  roundRect(ctx, x, by, Math.max(6, (value / max) * barW), 16, 8);
  ctx.fillStyle = color;
  ctx.fill();
  const ix = x + (ideal / max) * barW;
  ctx.strokeStyle = GOOD;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ix, by - 6);
  ctx.lineTo(ix, by + 22);
  ctx.stroke();

  text(ctx, f(value), x + w, y + 24, { size: 30, weight: 600, color, align: 'right', mono: true });
  text(ctx, `较参考 ${d > 0 ? '+' : ''}${f(d)}%`, x + w, y + 56, { size: 20, color, align: 'right', mono: true });
}

/**
 * 生成分享卡片。
 * @param {{result:object, frames:Array, fit:object, heightCm?:number, dateStr?:string}} ctx
 * @returns {HTMLCanvasElement}
 */
export function buildShareCard({ result, frames, fit, dateStr }) {
  const faults = (result.faults || []).slice(0, 3);
  const issueCount = Math.max(1, faults.length);
  // 正面视角的膝角曲线是投影变形的，不该画出来误导人
  const hasCurve = result.view !== 'frontal' && !!(result.series && result.series.kneeFlex && (result.series.kneeFlex.left || result.series.kneeFlex.right));

  const cardY = 148;
  const cardH = 476;
  const issuesTitleY = cardY + cardH + 76;
  const issuesTop = issuesTitleY + 30;
  const issueH = 112;
  const issuesBottom = issuesTop + issueCount * issueH;
  const loadTitleY = issuesBottom + 62;
  const loadTop = loadTitleY + 34;
  const loadH = 94;
  const loadBottom = loadTop + 3 * loadH;
  const curveTitleY = loadBottom + 64;
  const curveTop = curveTitleY + 30;
  const curveH = 208;
  const footerY = (hasCurve ? curveTop + curveH : loadBottom) + 56;
  const H = footerY + 62;

  const c = newCanvas(H);
  const ctx = c.getContext('2d');

  // 背景
  ctx.fillStyle = '#f5f4f0';
  ctx.fillRect(0, 0, W, H);
  // 顶部一条细黑线，和 App 顶栏呼应
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, 8);

  // ---- 头部 ----
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(PAD + 7, 62, 7, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, 'Achen Running', PAD + 26, 72, { size: 31, weight: 650 });
  const date = dateStr || new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  text(ctx, date, W - PAD, 68, { size: 22, color: MUTED, align: 'right', mono: true });
  text(ctx, '跑步姿态 · 膝负荷', PAD, 112, { size: 22, color: MUTED });

  // ---- 评分卡 ----
  roundRect(ctx, PAD, cardY, W - PAD * 2, cardH, 32);
  ctx.fillStyle = CARD;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  text(ctx, result.quality?.contactTiming?'跑姿参考分':'跑姿评分', PAD + 42, cardY + 62, { size: 25, color: MUTED });
  const sc = result.score;
  const color = scoreColor(sc);
  const scText = Number.isFinite(sc) ? String(Math.round(sc)) : '—';
  ctx.save();
  ctx.font = `600 146px ${MONO}`;
  const scW = ctx.measureText(scText).width;
  ctx.restore();
  text(ctx, scText, PAD + 40, cardY + 214, { size: 146, weight: 600, color, mono: true });
  text(ctx, '/100', PAD + 44 + scW + 8, cardY + 214, { size: 30, color: MUTED, mono: true });
  pill(ctx, PAD + 42, cardY + 244, 168, 44, `${color}18`, color, scoreWord(sc), 23);

  // 三个关键数
  const m = result.metrics || {};
  const facts = [
    ['步频', f(m.cadence), 'spm'],
    [result.quality?.supportCheck?'纳入触地均值':result.quality?.contactTiming?'平均触地估算':'触地', f(displayedContact(result)), 'ms'],
    ['膝负荷', f(result.load && result.load.kli), 'KLI'],
  ];
  facts.forEach(([k, v, u], i) => {
    const bx = PAD + 42 + i * 132;
    const by = cardY + 330;
    text(ctx, k, bx, by, { size: 20, color: MUTED });
    text(ctx, v, bx, by + 42, { size: 33, weight: 600, mono: true });
    ctx.save();
    ctx.font = `600 33px ${MONO}`;
    const vw = ctx.measureText(v).width;
    ctx.restore();
    text(ctx, u, bx + vw + 8, by + 42, { size: 18, color: MUTED });
  });

  // 骨骼
  const td = (result.contacts || [])[0];
  const idx = td ? td.tdIdx : Math.floor(frames.length * 0.3);
  const frame = frames[Math.min(frames.length - 1, Math.max(0, idx))];
  if (frame) {
    drawSkeleton(ctx, {
      frame,
      frameIdx: Math.min(frames.length - 1, Math.max(0, idx)),
      fit: tightFit(frame, fit || { x0: 0, y0: 0, x1: 1, y1: 1 }),
      result,
      x: W - PAD - 424,
      y: cardY + 34,
      w: 392,
      h: cardH - 68,
    });
  }

  // ---- 问题 ----
  text(ctx, '需要调整的地方', PAD, issuesTitleY, { size: 30, weight: 650 });
  text(ctx, `按影响排序 · 共 ${(result.faults || []).length} 处`, W - PAD, issuesTitleY, { size: 20, color: MUTED, align: 'right' });

  const issuePalette = { 3: BAD, 2: WARN, 1: '#c3bdb0' };
  const issueBg = { 3: '#fbeae7', 2: '#fdf2e4', 1: '#f1efea' };
  if (!faults.length) {
    text(ctx, '这次没有发现明显问题，保持现在的节奏。', PAD, issuesTop + 46, { size: 26, color: INK2 });
  } else {
    faults.forEach((ft, i) => {
      const y = issuesTop + i * issueH;
      roundRect(ctx, PAD, y, W - PAD * 2, 96, 18);
      ctx.fillStyle = CARD;
      ctx.fill();
      ctx.strokeStyle = LINE;
      ctx.stroke();
      ctx.fillStyle = issuePalette[ft.severity] || WARN;
      roundRect(ctx, PAD, y, 7, 96, 4);
      ctx.fill();

      text(ctx, clip(ft.name, 18), PAD + 26, y + 44, { size: 28, weight: 600 });
      text(ctx, `当前 ${f(ft.value, 1)}${ft.unit || ''} · 参考 ${ft.threshold}`, PAD + 26, y + 76, { size: 21, color: MUTED, mono: false });
      pill(ctx, W - PAD - 100, y + 26, 76, 40, issueBg[ft.severity] || issueBg[2], issuePalette[ft.severity] || WARN, sevText[ft.severity] || '留意', 21);
    });
  }

  // ---- 负荷 ----
  text(ctx, '膝关节负荷', PAD, loadTitleY, { size: 30, weight: 650 });
  text(ctx, '100 = 理想参考', W - PAD, loadTitleY, { size: 20, color: MUTED, align: 'right' });
  const ideal = (result.load && result.load.ideal) || { kli: 100, pfi: 100, imp: 100 };
  drawLoadRow(ctx, { label: '膝负荷 KLI', value: result.load.kli, ideal: ideal.kli, x: PAD, y: loadTop, w: W - PAD * 2, note: '伸展力矩' });
  drawLoadRow(ctx, { label: '髌股压力 PFI', value: result.load.pfi, ideal: ideal.pfi, x: PAD, y: loadTop + loadH, w: W - PAD * 2, note: '髌骨后方' });
  drawLoadRow(ctx, { label: '冲击负荷 IMP', value: result.load.imp, ideal: ideal.imp, x: PAD, y: loadTop + loadH * 2, w: W - PAD * 2, note: '落地冲击' });

  // ---- 曲线 ----
  if (hasCurve) {
    text(ctx, '一个步态周期里的膝角', PAD, curveTitleY, { size: 30, weight: 650 });
    text(ctx, '0% = 触地', W - PAD, curveTitleY, { size: 20, color: MUTED, align: 'right' });
    drawCurve(ctx, { series: result.series, x: PAD, y: curveTop, w: W - PAD * 2, h: curveH });
  }

  // ---- 页脚 ----
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, footerY - 18);
  ctx.lineTo(W - PAD, footerY - 18);
  ctx.stroke();
  text(ctx, '视频分析 · 触地与关节负荷均为估算', PAD, footerY + 14, { size: 20, color: MUTED });
  text(ctx, 'achen4314.github.io/Running-World', W - PAD, footerY + 14, { size: 20, color: MUTED, align: 'right', mono: true });

  return c;
}
