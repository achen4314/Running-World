// Canvas 骨骼渲染器
import { EDGES, LM } from '../core/landmarks.js';

const COL = {
  bone: '#e8ecf1',
  good: '#31c48d',
  warn: '#f0a03c',
  bad: '#f0603f',
  grid: 'rgba(255,255,255,.06)',
};

const loadColor = (kli) => (kli == null ? COL.bone : kli > 125 ? COL.bad : kli > 108 ? COL.warn : COL.good);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let dpr = window.devicePixelRatio || 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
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

    let map;
    if (opts.video && opts.video.videoWidth) {
      const vw = opts.video.videoWidth;
      const vh = opts.video.videoHeight;
      const s = Math.min(w / vw, h / vh);
      const dw = vw * s;
      const dh = vh * s;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      ctx.drawImage(opts.video, dx, dy, dw, dh);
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

    if (opts.groundY != null) {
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

    // 骨骼
    ctx.lineCap = 'round';
    for (const [a, b] of EDGES) {
      const pa = lm[a];
      const pb = lm[b];
      if (!pa || !pb || !Number.isFinite(pa.x) || !Number.isFinite(pb.x)) continue;
      const isLeft = a % 2 === 1 && a >= 23;
      const isRight = a % 2 === 0 && a >= 23;
      const isStanceLeg = stanceSide && ((stanceSide === 'left' && isLeft) || (stanceSide === 'right' && isRight));
      const vis = Math.min(pa.v ?? 1, pb.v ?? 1);
      const highlight = isStanceLeg && opts.highlightStance;
      ctx.strokeStyle = highlight ? sideColor[stanceSide] : `rgba(232,236,241,${0.3 + 0.6 * vis})`;
      ctx.lineWidth = highlight ? 4.4 : 3;
      const A = map(pa);
      const B = map(pb);
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(B.x, B.y);
      ctx.stroke();
    }

    // 关节
    const joints = [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist,
      LM.lHip, LM.rHip, LM.lKnee, LM.rKnee, LM.lAnkle, LM.rAnkle, LM.lHeel, LM.rHeel, LM.lToe, LM.rToe];
    for (const i of joints) {
      const p = lm[i];
      if (!p || !Number.isFinite(p.x)) continue;
      const q = map(p);
      const isKnee = i === LM.lKnee || i === LM.rKnee;
      const isStanceKnee = isKnee && ((i === LM.lKnee && stanceSide === 'left') || (i === LM.rKnee && stanceSide === 'right'));
      ctx.fillStyle = isStanceKnee ? sideColor[stanceSide] : `rgba(255,255,255,${0.4 + 0.5 * (p.v ?? 1)})`;
      ctx.beginPath();
      ctx.arc(q.x, q.y, isKnee ? 4.6 : 3, 0, Math.PI * 2);
      ctx.fill();
      if (isStanceKnee) {
        ctx.strokeStyle = 'rgba(255,255,255,.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (opts.focus === i) {
        ctx.strokeStyle = 'rgba(127,178,255,.95)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(127,178,255,.18)';
        ctx.beginPath();
        ctx.arc(q.x, q.y, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 角度标注
    if (opts.angles) {
      ctx.font = '10.5px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      for (const side of ['left', 'right']) {
        const k = lm[side === 'left' ? LM.lKnee : LM.rKnee];
        const val = opts.angles[side];
        if (!k || !Number.isFinite(k.x) || !Number.isFinite(val)) continue;
        const q = map(k);
        const t = `${val.toFixed(0)}°`;
        const tw = ctx.measureText(t).width;
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(q.x + 9, q.y - 17, tw + 8, 14);
        ctx.fillStyle = '#fff';
        ctx.fillText(t, q.x + 13, q.y - 6);
      }
      if (Number.isFinite(opts.angles.trunk)) {
        const q = map(lm[LM.lShoulder]);
        const txt = `躯干 ${opts.angles.trunk.toFixed(0)}°`;
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(q.x - tw - 14, q.y + 6, tw + 8, 14);
        ctx.fillStyle = '#fff';
        ctx.fillText(txt, q.x - tw - 10, q.y + 17);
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

  new ResizeObserver(resize).observe(canvas);
  resize();
  return { draw, resize, canvas, ctx };
}
