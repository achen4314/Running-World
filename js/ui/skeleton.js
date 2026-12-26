// Canvas 骨骼渲染器
import {drawOriented,turnOf} from '../core/orientation.js';
import { drawCoach } from './coach.js';
import { EDGES, LM } from '../core/landmarks.js';

const COL = {
  bone: '#e8ecf1',
  good: '#31c48d',
  warn: '#f0a03c',
  bad: '#f0603f',
  grid: 'rgba(255,255,255,.06)',
};

/** 圆角小底板，让文字在任何背景上都读得清 */
function badge(ctx, x, y, w, h, fill) {
  const r = 4;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}

/** 在顶点 B 处画 A-B-C 的夹角弧线 */
function drawArc(ctx, A, B, C, radius, color) {
  const a1 = Math.atan2(A.y - B.y, A.x - B.x);
  const a2 = Math.atan2(C.y - B.y, C.x - B.x);
  let diff = a2 - a1;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(B.x, B.y, radius, a1, a1 + diff, diff < 0);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

const loadColor = (kli) => (kli == null ? COL.bone : kli > 125 ? COL.bad : kli > 108 ? COL.warn : COL.good);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let dpr = window.devicePixelRatio || 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    if (
      canvas.width === Math.max(1, Math.round(rect.width * dpr)) &&
      canvas.height === Math.max(1, Math.round(rect.height * dpr))
    )
      return;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  /**
   * @param frame {lm:[{x,y,v}]}
   * @param opts  {video, fit:{x0,y0,x1,y1}, grid, groundY, angles, stanceSide, sideLoad,
   *               comVertical, showOverstride, overstrideLabel, trail, highlightStance}
   */
  function draw(frame, opts = {}) {
    // 尺寸过期检查（布局变化后 ResizeObserver 可能滞后一帧）
    const rect = canvas.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    if (Math.abs(canvas.width - rect.width * d) > 1 || Math.abs(canvas.height - rect.height * d) > 1) {
      dpr = d;
      canvas.width = Math.max(1, Math.round(rect.width * d));
      canvas.height = Math.max(1, Math.round(rect.height * d));
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    ctx.clearRect(0, 0, w, h);

    const demo = opts.coach && !opts.video && frame;
    if (demo && !opts.angles) return drawCoach(ctx, w, h, opts.coach);
    let map;
    if (opts.video && (opts.video.videoWidth ?? opts.video.width)) {
      const vw = opts.video.videoWidth ?? opts.video.width;
      const vh = opts.video.videoHeight ?? opts.video.height;
      const turn=turnOf(opts.turn);
      const width=turn%2?vh:vw, height=turn%2?vw:vh;
      const s=Math.min(w/width,h/height);
      const dw=width*s,dh=height*s;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      drawOriented(ctx,opts.video,dx,dy,dw,dh,turn);
      map = (p) => ({ x: dx + p.x * dw, y: dy + p.y * dh });
    } else if (opts.fit) {
      const { x0, y0, x1, y1 } = opts.fit;
      const bw = Math.max(1e-6, x1 - x0);
      const bh = Math.max(1e-6, y1 - y0);
      const s = Math.min(w / bw, h / bh);
      const dw = bw * s;
      const dh = bh * s;
      const ox = (w - dw) / 2 - x0 * s;
      const oy = (h - dh) / 2 - y0 * s;
      map = (p) => ({ x: p.x * s + ox, y: p.y * s + oy });
    } else {
      map = (p) => ({ x: p.x * w, y: p.y * h });
    }

    if (opts.grid) {
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        const y = (h * i) / 6;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
    if (!frame) return map;

    const lm = frame.lm;

    if (demo) map = drawCoach(ctx, w, h, opts.coach);
    if (!demo && opts.groundY != null) {
      const gy = map({ x: 0.5, y: opts.groundY }).y;
      ctx.strokeStyle = 'rgba(255,255,255,.18)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,.3)';
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('GROUND', 8, gy - 5);
    }

    const hipMidRaw = {
      x: (lm[LM.lHip].x + lm[LM.rHip].x) / 2,
      y: (lm[LM.lHip].y + lm[LM.rHip].y) / 2,
    };
    const hipMid = map(hipMidRaw);
    const stanceSide = opts.stanceSide;
    const sideColor = {
      left: loadColor(opts.sideLoad?.left),
      right: loadColor(opts.sideLoad?.right),
    };

    if (opts.comVertical) {
      ctx.strokeStyle = 'rgba(127,178,255,.5)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hipMid.x, hipMid.y);
      ctx.lineTo(hipMid.x, h * 0.95);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (opts.showOverstride && stanceSide) {
      const ank = lm[stanceSide === 'left' ? LM.lAnkle : LM.rAnkle];
      const ap = map(ank);
      const gy = opts.groundY != null ? map({ x: 0.5, y: opts.groundY }).y : h * 0.9;
      const dy = Math.min(h - 26, gy + 16);
      ctx.strokeStyle = 'rgba(240,160,60,.9)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(hipMid.x, dy);
      ctx.lineTo(ap.x, dy);
      ctx.moveTo(hipMid.x, dy - 4);
      ctx.lineTo(hipMid.x, dy + 4);
      ctx.moveTo(ap.x, dy - 4);
      ctx.lineTo(ap.x, dy + 4);
      ctx.stroke();
      if (opts.overstrideLabel) {
        const mx = (hipMid.x + ap.x) / 2;
        ctx.fillStyle = 'rgba(240,160,60,.95)';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(opts.overstrideLabel, mx, dy + 14);
      }
    }

    // 骨骼：先画一层深色描边，再画亮色本体。
    // 视频背景可能是白墙、天空或浅色地面，纯亮色线条会直接糊掉。
    ctx.lineCap = 'round';
    if (!demo) {
      const drawn = [];
      for (const [a, b] of EDGES) {
        const pa = lm[a];
        const pb = lm[b];
        if (!pa || !pb || !Number.isFinite(pa.x) || !Number.isFinite(pb.x)) continue;
        const isLeft = a % 2 === 1 && a >= 23;
        const isRight = a % 2 === 0 && a >= 23;
        const isStanceLeg =
          stanceSide && ((stanceSide === 'left' && isLeft) || (stanceSide === 'right' && isRight));
        const vis = Math.min(pa.v ?? 1, pb.v ?? 1);
        drawn.push({ A: map(pa), B: map(pb), vis, highlight: isStanceLeg && opts.highlightStance });
      }

      for (const d of drawn) {
        ctx.strokeStyle = `rgba(9,11,15,${0.22 + 0.28 * d.vis})`;
        ctx.lineWidth = (d.highlight ? 6 : 5) + 1.4;
        ctx.beginPath();
        ctx.moveTo(d.A.x, d.A.y);
        ctx.lineTo(d.B.x, d.B.y);
        ctx.stroke();
      }
      for (const d of drawn) {
        const base = d.highlight ? sideColor[stanceSide] : '#eef2f7';
        ctx.globalAlpha = 0.45 + 0.55 * d.vis;
        ctx.strokeStyle = base;
        ctx.lineWidth = d.highlight ? 4.2 : 2.8;
        ctx.beginPath();
        ctx.moveTo(d.A.x, d.A.y);
        ctx.lineTo(d.B.x, d.B.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // 关节
      const joints = [
        LM.lShoulder,
        LM.rShoulder,
        LM.lElbow,
        LM.rElbow,
        LM.lWrist,
        LM.rWrist,
        LM.lHip,
        LM.rHip,
        LM.lKnee,
        LM.rKnee,
        LM.lAnkle,
        LM.rAnkle,
        LM.lHeel,
        LM.rHeel,
        LM.lToe,
        LM.rToe,
      ];
      for (const i of joints) {
        const p = lm[i];
        if (!p || !Number.isFinite(p.x)) continue;
        const q = map(p);
        const vis = p.v ?? 1;
        const isKnee = i === LM.lKnee || i === LM.rKnee;
        const isStanceKnee =
          isKnee && ((i === LM.lKnee && stanceSide === 'left') || (i === LM.rKnee && stanceSide === 'right'));
        const rad = isKnee ? 4.4 : 2.9;
        // 深色底盘：保证在亮背景上也看得见
        ctx.fillStyle = 'rgba(9,11,15,.42)';
        ctx.beginPath();
        ctx.arc(q.x, q.y, rad + 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isStanceKnee ? sideColor[stanceSide] : `rgba(255,255,255,${0.55 + 0.45 * vis})`;
        ctx.beginPath();
        ctx.arc(q.x, q.y, rad, 0, Math.PI * 2);
        ctx.fill();
        if (isStanceKnee) {
          ctx.strokeStyle = 'rgba(255,255,255,.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(q.x, q.y, rad + 5, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (opts.focus === i) {
          ctx.strokeStyle = 'rgba(127,178,255,.95)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(q.x, q.y, rad + 9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(127,178,255,.18)';
          ctx.beginPath();
          ctx.arc(q.x, q.y, rad + 9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // 角度弧线：在关节处画出「两段肢体之间的夹角」，比只写一个数字直观
    if (opts.arcs && opts.arcFocus) {
      const tri = {
        knee: ['hip', 'knee', 'ankle'],
        hip: ['shoulder', 'hip', 'knee'],
        ankle: ['knee', 'ankle', 'toe'],
      }[opts.arcFocus];
      if (tri) {
        for (const side of ['left', 'right']) {
          const idx =
            side === 'left'
              ? { shoulder: LM.lShoulder, hip: LM.lHip, knee: LM.lKnee, ankle: LM.lAnkle, toe: LM.lToe }
              : { shoulder: LM.rShoulder, hip: LM.rHip, knee: LM.rKnee, ankle: LM.rAnkle, toe: LM.rToe };
          const A = lm[idx[tri[0]]];
          const B = lm[idx[tri[1]]];
          const C = lm[idx[tri[2]]];
          if (!A || !B || !C) continue;
          if (![A.x, B.x, C.x].every(Number.isFinite)) continue;
          const value = opts.arcs[opts.arcFocus]?.[side] ?? opts.arcs[side]?.[opts.arcFocus];
          if (!Number.isFinite(value)) continue;
          drawArc(ctx, map(A), map(B), map(C), 30, side === 'left' ? '#7fb2ff' : '#c8a8ff');
        }
      }
    }

    // 角度标注
    if (opts.angles) {
      ctx.font = '10.5px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      // 斜向拍摄的数字是反投影后的估计值，加「≈」避免和画面上看到的夹角对不上
      const ap = opts.approx ? '≈' : '';
      for (const side of ['left', 'right']) {
        const k = lm[side === 'left' ? LM.lKnee : LM.rKnee];
        const val = opts.angles.knee ? opts.angles.knee[side] : opts.angles[side];
        if (!k || !Number.isFinite(k.x) || !Number.isFinite(val)) continue;
        const q = map(k);
        const t = `${ap}${val.toFixed(0)}°`;
        const tw = ctx.measureText(t).width;
        badge(ctx, q.x + 12, q.y - 20, tw + 10, 15, 'rgba(12,15,20,.72)');
        ctx.fillStyle = '#fff';
        ctx.fillText(t, q.x + 17, q.y - 9);
      }
      if (Number.isFinite(opts.angles.trunk)) {
        const q = map(lm[LM.lShoulder]);
        const txt = `躯干 ${opts.approx ? '≈' : ''}${opts.angles.trunk.toFixed(0)}°`;
        const tw = ctx.measureText(txt).width;
        badge(ctx, q.x - tw - 16, q.y + 8, tw + 10, 15, 'rgba(12,15,20,.72)');
        ctx.fillStyle = '#fff';
        ctx.fillText(txt, q.x - tw - 11, q.y + 19);
      }
    }

    // 膝轨迹
    if (opts.trail && opts.trail.length > 1) {
      ctx.strokeStyle = 'rgba(127,178,255,.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      opts.trail.forEach((p, i) => {
        const q = map(p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.stroke();
    }

    return map;
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return { draw, resize, canvas, ctx, dispose: () => observer.disconnect() };
}
