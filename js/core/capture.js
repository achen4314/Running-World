import { median } from './geom.js';
// Pixel geometry belongs to analysis only. Keep unscaled landmarks for overlays.
export function metricFrames(frames, aspect = 1) {
  if (!Number.isFinite(aspect) || aspect === 1 || aspect <= 0 || aspect > 8) return frames;
  return frames.map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) * aspect })) }));
}
export function sampleRate(frames) {
  const span = frames.at(-1)?.t - frames[0]?.t;
  return span > 0 ? (1000 * (frames.length - 1)) / span : 0;
}
export function framing(poses) {
  if (poses.length > 1) return '多人入镜，请单独拍摄';
  const p = poses[0];
  if (!p) return '请走入画面';
  const visible = (i) =>
    p[i] && (p[i].visibility ?? 1) > 0.4 && p[i].x > 0.02 && p[i].x < 0.98 && p[i].y > 0.02 && p[i].y < 0.98;
  if (!visible(0) || ![11, 23, 25, 27, 31].every((i) => visible(i) || visible(i + 1)))
    return '请退后，保持头部和脚尖可见';
  const points = [0, 11, 12, 23, 24, 27, 28].filter(visible).map((i) => p[i]);
  if (
    !['x', 'y'].some(
      (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k])) > 0.32,
    )
  )
    return '主体太小，请靠近';
  return '';
}
// Search for a consistent circular contrast boundary around the selected hub.
// Coordinates and radius are in an isotropically downsampled frame.
const rays = Array.from({ length: 32 }, (_, i) => [
  Math.cos((i * Math.PI) / 16),
  Math.sin((i * Math.PI) / 16),
]);
export function plate({ data, width: w, height: h }, seed) {
  const at = (x, y) => data[4 * (Math.round(y) * w + Math.round(x)) + 1];
  let best = 0,
    match = null;
  const scan = (cx, cy, r0, r1, range, step) => {
    for (let y = cy - range; y <= cy + range; y += step)
      for (let x = cx - range; x <= cx + range; x += step)
        for (let r = r0; r <= r1; r++) {
          if (x < r + 3 || x >= w - r - 3 || y < r + 3 || y >= h - r - 3) continue;
          let score = 0,
            agree = 0;
          for (const [a, b] of rays) {
            const diff = at(x + a * (r + 2), y + b * (r + 2)) - at(x + a * (r - 2), y + b * (r - 2));
            if (Math.abs(diff) > 24) {
              agree += Math.sign(diff);
              score += Math.min(100, Math.abs(diff));
            }
          }
          if (Math.abs(agree) < 24) continue;
          const value =
            score + 40 * Math.abs(agree) - Math.hypot(x - seed.x, y - seed.y) * 2 + (seed.r ? 0 : r * 3);
          if (value > best) {
            best = value;
            match = { x, y, r };
          }
        }
  };
  scan(
    Math.round(seed.x),
    Math.round(seed.y),
    Math.round(seed.r || 12),
    Math.round(seed.r || Math.floor(Math.min(w, h) * 0.39)),
    seed.r ? 24 : 9,
    3,
  );
  if (match) scan(match.x, match.y, match.r, match.r, 2, 1);
  if (!match) return null;
  // Estimate the outer edge to subpixel precision on each ray, using
  // opposite sides of the disc to refine the centre independently of radius.
  let dx = 0,
    dy = 0,
    dr = 0,
    count = 0;
  for (const [a, b] of rays) {
    let mass = 0,
      offset = 0;
    const read = (t) => at(match.x + a * (match.r + t), match.y + b * (match.r + t));
    for (let t = -3; t < 3; t++) {
      const change = Math.abs(read(t + 1) - read(t));
      mass += change;
      offset += change * (t + 0.5);
    }
    if (mass < 30) continue;
    const delta = offset / mass;
    dx += a * delta;
    dy += b * delta;
    dr += delta;
    count++;
  }
  if (count < 24) return null;
  return {
    x: match.x + (2 * dx) / count,
    y: match.y + (2 * dy) / count,
    r: seed.r || match.r + dr / count,
    edgeRadius: match.r + dr / count,
  };
}
export const plateGapLimit = (fps) => Math.min(100, 2600 / fps);
export const poseGapLimit = 150;
// Positive vertical displacement in a fixed plane. Hysteresis rejects tremor.
// A gap, implausible jump or weak cadence invalidates the set.
export function lifts(points, cm) {
  const fps = sampleRate(points);
  if (!(cm >= 10 && cm <= 80) || points.length < 12 || fps < 20 || !Number.isFinite(fps)) return [];
  const radii = points.map((p) => p.edgeRadius ?? p.r);
  const radius = median(radii),
    scale = cm / (200 * radius);
  if (!(radius >= 12) || radii.some((r) => !Number.isFinite(r) || Math.abs(r / radius - 1) > 0.08)) return [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      prev = points[i - 1];
    if (![p.x, p.y, p.t].every(Number.isFinite)) return [];
    if (!i) continue;
    const dt = p.t - prev.t;
    if (
      dt <= 0 ||
      dt > plateGapLimit(fps) ||
      Math.hypot(p.x - prev.x, p.y - prev.y) * scale > dt * 0.005 + 0.01
    )
      return [];
  }
  // A three-frame median removes isolated centre jitter without lag on a monotone segment.
  const path = points.map(({ t, y }, i) => ({
    t,
    y: i && i < points.length - 1 ? median([points[i - 1].y, y, points[i + 1].y]) : y,
  }));
  let bottom = 0,
    top = 0,
    rising = false;
  const reps = [];
  function commit() {
    // Time the last sample on the bottom plateau and the first on the top plateau.
    // Static dwell otherwise inflates the duration on discs with subpixel noise.
    let a = bottom,
      b = top;
    const eps = Math.min(0.32, 0.002 / scale);
    while (a + 1 < b && path[bottom].y - path[a + 1].y <= eps) a++;
    while (b - 1 > a && path[b - 1].y - path[top].y <= eps) b--;
    const distance = (path[bottom].y - path[top].y) * scale;
    // Sub-frame endpoint estimates only when the plate is stationary outside the lift.
    // Linear motion has constant slope; at a smooth reversal displacement starts quadratically.
    function endpoint(i, dir, origin) {
      if (i - dir < 0 || i - dir >= path.length) return path[i].t;
      const delta = (j) => Math.abs(path[j].y - path[origin].y);
      const step = dir * Math.max(1, Math.round((b - a) * 0.045)),
        j = i + step,
        k = i + 2 * step,
        h = i + 3 * step;
      if (b - a < 6 || delta(j) <= 0 || delta(k) <= delta(j) || delta(h) <= delta(k)) return path[i].t;
      const slow =
        ((delta(h) - delta(k)) / (path[h].t - path[k].t)) * dir >
        ((1.22 * (delta(k) - delta(j))) / (path[k].t - path[j].t)) * dir;
      const x = slow ? Math.sqrt(delta(j)) : delta(j),
        y = slow ? Math.sqrt(delta(k)) : delta(k);
      const estimate = path[j].t - ((path[k].t - path[j].t) * x) / (y - x);
      const maxShift = slow ? Math.min(80, (path[b].t - path[a].t) * 0.08) : 600 / fps;
      return Math.abs(estimate - path[i].t) <= maxShift ? estimate : path[i].t;
    }
    const startMs = Math.max(path[0].t, endpoint(a, 1, bottom)),
      endMs = Math.min(path.at(-1).t, endpoint(b, -1, top));
    const seconds = (endMs - startMs) / 1000;
    if (distance >= 0.1 && seconds >= 0.12 && seconds <= 8 && b - a >= 6 && distance / seconds <= 4)
      reps.push({
        distance,
        seconds,
        speed: distance / seconds,
        startMs,
        endMs,
        fps,
        diameterCm: cm,
        radiusPx: radius,
        frames: b - a + 1,
      });
  }
  for (let i = 1; i < path.length; i++) {
    const p = path[i];
    if (!rising) {
      if (p.y >= path[bottom].y) bottom = i;
      if ((path[bottom].y - p.y) * scale > 0.045) {
        rising = true;
        top = i;
      }
    } else if (p.y < path[top].y) top = i;
    else if ((p.y - path[top].y) * scale > 0.045) {
      commit();
      bottom = i;
      rising = false;
    }
  }
  if (rising) {
    let first = top;
    while (first > bottom && path[first - 1].y - path[top].y <= Math.min(0.32, 0.002 / scale)) first--;
    if (path.at(-1).t - path[first].t >= 120) commit();
  }
  return reps;
}

// Plate samples and body observations have different clocks. Only commit
// real plate observations bracketed by two valid posture checks. A lost
// selection, unstable camera or >150 ms without a pose ends speed reporting.
export function confirmedPlateTrack(maxPending = 64) {
  const limit = Number.isInteger(maxPending) ? Math.min(1800, Math.max(1, maxPending)) : 64;
  const points=[],buffer=[];
  let broken=false,previous=-Infinity,verified=null;
  let plateGapMs = 0, poseGapMs = 0;
  function add(t,selection,steady=true) {
    if(broken)return;
    // The callback for a checked frame can arrive after later camera
    // samples. Apply the 150 ms rule to source times in confirm(), never
    // to worker turnaround time. Cap the buffer even for a stalled worker.
    if(!Number.isFinite(t)||t<=previous||!steady||!selection||buffer.length>=limit) {
      broken=true;
      buffer.length=0;
      return;
    }
    if (Number.isFinite(previous)) plateGapMs = Math.max(plateGapMs, t - previous);
    buffer.push({...selection,t});
    previous=t;
  }
  function confirm(t,valid) {
    if(broken)return;
    if (verified !== null && Number.isFinite(t)) poseGapMs = Math.max(poseGapMs, t - verified);
    if (!valid || !Number.isFinite(t) || t > previous || !buffer.some((p) => p.t === t) ||
        (verified !== null && (t <= verified || t - verified > poseGapLimit))) {
      broken=true;
      buffer.length=0;
      return;
    }
    while(buffer.length && buffer[0].t<=t) {
      const sample=buffer.shift();
      if(verified!==null || sample.t===t)points.push(sample);
    }
    verified=t;
  }
  function finish() {
    if (!broken && verified !== null) poseGapMs = Math.max(poseGapMs, previous - verified);
    if (verified === null || poseGapMs > poseGapLimit) broken = true;
    buffer.length=0;
  }
  return {
    points, add, confirm, finish,
    get broken() { return broken; },
    get plateGapMs() { return plateGapMs; },
    get poseGapMs() { return poseGapMs; },
  };
}

// The camera never waits for the worker. On slow machines retain selected
// real snapshots, not coordinates from a previous frame. Limit retained
// pixels to 48 MiB and process one image at a time in source order.
export function poseChecks(verify, fail) {
  const waiting = [];
  let bytes = 0, current = null, last = -Infinity, closed = false;
  function cancel() {
    closed = true;
    waiting.length = bytes = 0;
  }
  async function drain() {
    while (waiting.length && !closed) {
      const frame = waiting.shift();
      bytes -= frame.pixels.data.byteLength;
      await verify(frame);
    }
  }
  return {
    add(frame) {
      if (closed) return false;
      // At 20–60 fps the next source frame is normally within 75–125 ms.
      // A real gap still fails the independent 150 ms confirmation gate.
      if (current && frame.time - last < 0.075) return true;
      const size = frame.pixels.data.byteLength;
      if (bytes + size > 48 * 1024 * 1024 || waiting.length >= 144) return false;
      last = frame.time;
      waiting.push(frame);
      bytes += size;
      if (!current) {
        current = drain().catch((error) => {
          if (closed) return;
          cancel();
          fail(error);
        }).finally(() => { current = null; });
      }
      return true;
    },
    get busy() { return current !== null; },
    get remaining() { return waiting.length + Number(!!current); },
    finish() { return current; },
    cancel,
  };
}
