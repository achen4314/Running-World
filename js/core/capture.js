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
  return { x: match.x + (2 * dx) / count, y: match.y + (2 * dy) / count, r: seed.r || match.r + dr / count };
}
// Positive vertical displacement in a fixed plane. Hysteresis rejects tremor.
// A gap, implausible jump or weak cadence invalidates the set.
export function lifts(points, cm) {
  if (!(cm >= 10 && cm <= 80) || points.length < 12 || sampleRate(points) < 15) return [];
  const scale = cm / (200 * points[0].r);
  if (!Number.isFinite(scale) || scale <= 0) return [];
  let bottom = points[0],
    top = bottom,
    rising = false;
  const reps = [];
  function commit() {
    const distance = (bottom.y - top.y) * scale,
      seconds = (top.t - bottom.t) / 1000;
    if (distance >= 0.1 && seconds >= 0.12 && seconds <= 8)
      reps.push({ distance, seconds, speed: distance / seconds });
  }
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      prev = points[i - 1],
      dt = p.t - prev.t;
    if (
      !(dt > 0 && dt <= 150) ||
      !Number.isFinite(p.y) ||
      Math.hypot(p.x - prev.x, p.y - prev.y) * scale > dt * 0.005 + 0.01
    )
      return [];
    if (!rising) {
      if (p.y >= bottom.y) bottom = p;
      if ((bottom.y - p.y) * scale > 0.045) {
        rising = true;
        top = p;
      }
    } else if (p.y < top.y) top = p;
    else if ((p.y - top.y) * scale > 0.045) {
      commit();
      bottom = p;
      rising = false;
    }
  }
  if (rising && points.at(-1).t - top.t >= 120) commit();
  return reps;
}
