const { detectPlate, plateLifts, plateSampleRate } = require('../../engine');

const round = (v, digits = 2) => Number(v.toFixed(digits));
const slow = '采样不足 20 fps，请改善光线或关闭其他应用';
const lost = '圆片跟踪中断，请固定机位并重新点选';
const gap = '帧间隔不稳定，请重新采集';
const align = '轻点近侧杠铃片中心';

// The back camera fills the preview from the centre. Keep the same projected
// coordinates for touch and overlay, including any cropping at the edges.
function projection(rect, w, h) {
  const k = Math.max(rect.width / w, rect.height / h);
  const dx = (rect.width - w * k) / 2,
    dy = (rect.height - h * k) / 2;
  return {
    point: (x, y) => ({ x: (x - rect.left - dx) / k, y: (y - rect.top - dy) / k }),
    ring: (p) => ({
      left: round(dx + (p.x - p.r) * k),
      top: round(dy + (p.y - p.r) * k),
      diameter: round(2 * p.r * k),
    }),
  };
}

// The shared ring detector reads byte 1 of each RGBA pixel. Choose its source
// channel on the first lock only, then reuse the same plane throughout the set.
// Isotropic resizing preserves the ratio between diameter and vertical travel.
const rays = Array.from({ length: 32 }, (_, i) => [
  Math.cos((i * Math.PI) / 16),
  Math.sin((i * Math.PI) / 16),
]);
function capture(width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 48 ||
    Math.max(width, height) > 4096
  )
    throw Error('相机帧尺寸异常');
  const k = Math.max(1, Math.max(width, height) / 384);
  const w = Math.round(width / k),
    h = Math.round(height / k);
  const pixels = { width: w, height: h, data: new Uint8Array(4 * w * h) };
  const map = new Uint32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) map[y * w + x] = 4 * (Math.floor(y * k) * width + Math.floor(x * k));
  const border = [];
  for (let y = 0; y < h; y += 4)
    for (let x = 0; x < w; x += 4)
      if (x < w * 0.09 || x > w * 0.91 || y < h * 0.09 || y > h * 0.91) border.push(map[y * w + x]);
  const edgeSamples = new Uint8Array(border.length);
  let seen = false;
  let channel = 1;
  function project(rgba, ch) {
    for (let i = 0; i < map.length; i++) pixels.data[4 * i + 1] = rgba[map[i] + ch];
  }
  // The strongest ring in all three channels may be a bright metal hub.
  // Probe only larger radii at the already confirmed centre. Re-use the
  // shared detector for final edge refinement and all subsequent tracking.
  function outerRing(hit) {
    const { x, y, r } = hit;
    const max = Math.floor(Math.min(x - 3, y - 3, w - x - 4, h - y - 4, Math.min(w, h) * 0.39));
    const at = (a, b, d) => pixels.data[4 * (Math.round(y + b * d) * w + Math.round(x + a * d)) + 1];
    for (let radius = max; radius >= r + 4; radius--) {
      let agree = 0;
      for (const [a, b] of rays) {
        const diff = at(a, b, radius + 2) - at(a, b, radius - 2);
        if (Math.abs(diff) > 24) agree += Math.sign(diff);
      }
      if (Math.abs(agree) < 24) continue;
      const outer = detectPlate(pixels, { x, y, r: radius });
      if (
        outer &&
        outer.edgeRadius > r + 3 &&
        Math.hypot(outer.x - x, outer.y - y) <= Math.max(3, r * 0.12)
      ) {
        return { ...outer, r: outer.edgeRadius };
      }
    }
    return hit;
  }
  function find(frame, seed) {
    const rgba = new Uint8Array(frame.data);
    if (seed.r) {
      project(rgba, channel);
      return detectPlate(pixels, seed);
    }
    let chosen = null;
    // A shiny hub may itself be circular. Prefer the larger *concentric*
    // boundary. A nearby unrelated circle cannot replace the first match.
    for (const ch of [1, 0, 2]) {
      project(rgba, ch);
      let hit = detectPlate(pixels, seed);
      if (!hit || !Number.isFinite(hit.r) || hit.r < 12) continue;
      hit = outerRing(hit);
      if (
        chosen &&
        (hit.r <= chosen.r + 1 ||
          Math.hypot(hit.x - chosen.x, hit.y - chosen.y) > Math.max(3, chosen.r * 0.12))
      )
        continue;
      chosen = hit;
      channel = ch;
    }
    return chosen;
  }
  return {
    w,
    h,
    find,
    read(frame) {
      if (frame.width !== width || frame.height !== height) throw Error('取景方向改变，请重新打开相机');
      if (!frame.data || frame.data.byteLength !== width * height * 4) throw Error('相机帧不完整，请重试');
      const rgba = new Uint8Array(frame.data);
      // Check shake independently of the active tracking channel. Changing
      // the channel at lock time must not look like movement on the next frame.
      let moved = 0,
        sum = 0,
        count = 0;
      const luma = (i) => (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
      for (let n = 0; n < border.length; n++) {
        const v = luma(border[n]);
        if (Math.abs(edgeSamples[n] - v) > 36) moved++;
        edgeSamples[n] = v;
      }
      for (let i = 0; i < map.length; i += 7) {
        sum += luma(map[i]);
        count++;
      }
      const light = sum / count,
        shake = seen && moved / border.length > 0.22;
      seen = true;
      return shake
        ? '画面晃动，请固定手机'
        : light < 35
          ? '光线偏暗，请补光'
          : light > 235
            ? '画面过亮，请避开逆光'
            : '';
    },
  };
}

// A callback timestamp includes scheduling latency. Only centre a sample
// on its neighbours when all nine arrivals support the same cadence. Never
// insert points, bridge a drop or use corrected times to bypass raw checks.
function centeredTimes(points) {
  if (points.length < 9) return points;
  const period = (points[points.length - 1].t - points[0].t) / (points.length - 1);
  return points.map((p, i) => {
    if (i < 4 || i + 4 >= points.length) return p;
    let mean = 0;
    for (let j = i - 4; j <= i + 4; j++) mean += points[j].t / 9;
    for (let j = i - 4; j <= i + 4; j++) {
      if (Math.abs(points[j].t - mean - (j - i) * period) > period * 0.4) return p;
      if (j > i - 4 && Math.abs(points[j].t - points[j - 1].t - period) > period * 0.65) return p;
    }
    return { ...p, t: mean };
  });
}
// Fast plateaus often begin between two frames. Only refine when the
// observed travel is linear to subpixel accuracy and both ends are still.
// With stationary endpoints and a smooth reversal, travel near the
// endpoints is approximately quadratic in time. Fit sqrt(distance)
// separately at each end. Leave unsteady or unsupported cases unchanged.
function refineRep(rep, points) {
  const period = 1000 / rep.fps;
  const margin = Math.max(period, Math.min(80, rep.seconds * 60));
  const start = points.filter((p) => p.t < rep.startMs - margin).slice(-3);
  const end = points.filter((p) => p.t > rep.endMs + margin).slice(0, 3);
  if (start.length < 3 || end.length < 3) return rep;
  const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
  const bottom = mean(start.map((p) => p.y)),
    top = mean(end.map((p) => p.y));
  const span = bottom - top;
  if (
    span < 10 ||
    start.some((p) => Math.abs(p.y - bottom) > 0.35) ||
    end.some((p) => Math.abs(p.y - top) > 0.35)
  )
    return rep;
  const observed = points.filter(
    (p) =>
      p.t >= rep.startMs - period &&
      p.t <= rep.endMs + period &&
      bottom - p.y > 0.04 * span &&
      p.y - top > 0.04 * span,
  );
  if (observed.length < 6 || observed[0].y - observed[observed.length - 1].y < span * 0.6) return rep;
  const t = mean(observed.map((p) => p.t)),
    y = mean(observed.map((p) => p.y));
  const slope = mean(observed.map((p) => (p.t - t) * (p.y - y))) / mean(observed.map((p) => (p.t - t) ** 2));
  if (!(slope < 0)) return rep;
  const curved = observed.some((p) => Math.abs(p.y - y - slope * (p.t - t)) > 0.35);
  function boundary(level, dir) {
    if (!curved) return t + (level - y) / slope;
    const side = points.filter((p) => {
      const d = (level - p.y) * dir;
      return (
        p.t >= rep.startMs - margin &&
        p.t <= rep.endMs + margin &&
        d > Math.max(0.4, span * 0.012) &&
        d < 0.15 * span
      );
    });
    if (side.length < 4) return NaN;
    const root = (p) => Math.sqrt((level - p.y) * dir);
    const tm = mean(side.map((p) => p.t)),
      ym = mean(side.map(root));
    const m = mean(side.map((p) => (p.t - tm) * (root(p) - ym))) / mean(side.map((p) => (p.t - tm) ** 2));
    if (!(m * dir > 0) || side.some((p) => Math.abs(ym + m * (p.t - tm) - root(p)) > 0.1)) return NaN;
    return tm - ym / m;
  }
  const startMs = boundary(bottom, 1),
    endMs = boundary(top, -1);
  if (
    !Number.isFinite(startMs + endMs) ||
    Math.abs(startMs - rep.startMs) > margin ||
    Math.abs(endMs - rep.endMs) > margin
  )
    return rep;
  const seconds = (endMs - startMs) / 1000,
    speed = rep.distance / seconds;
  return seconds >= 0.12 && seconds <= 8 && speed <= 4 ? { ...rep, startMs, endMs, seconds, speed } : rep;
}
function measuredLifts(points, cm) {
  const raw = plateLifts(points, cm);
  if (!raw.length) return raw;
  const centered = centeredTimes(points);
  const fit = plateLifts(centered, cm);
  if (fit.length !== raw.length) return raw;
  const limit = Math.max(80, (2 * 1000) / plateSampleRate(points));
  return fit.every(
    (r, i) => Math.abs(r.startMs - raw[i].startMs) <= limit && Math.abs(r.endMs - raw[i].endMs) <= limit,
  )
    ? fit.map((r) => refineRep(r, centered))
    : raw;
}

function tracker(first, cm) {
  const image = capture(first.width, first.height);
  const points = [];
  let seed,
    lockAt,
    selectionIssue = '',
    locked = 0,
    ready = false,
    deadline = null,
    started = null,
    last = null,
    lastUpdate = -Infinity;
  function clear() {
    seed = null;
    locked = 0;
    ready = false;
    deadline = null;
  }
  function step(frame, now) {
    if (!Number.isFinite(now)) throw Error(gap);
    const recording = started !== null;
    let problem = image.read(frame);
    // A first lock scans several channels. Start the stability clock again
    // after a slow calibration frame; never forgive a gap during acquisition.
    if (last !== null && (now <= last || now - last > 100)) {
      if (!recording && deadline === null && locked === 1 && now > last) locked = 0;
      else problem = gap;
    }
    last = now;
    if (!problem && seed) {
      const hit = image.find(frame, seed);
      if (!hit || hit.r < 12 || Math.abs(hit.edgeRadius / hit.r - 1) > 0.08) problem = lost;
      else {
        if (!locked) lockAt = now;
        seed = hit;
        locked++;
      }
    }
    if (problem) {
      if (recording) throw Error(problem);
      if (seed) selectionIssue = problem;
      clear();
    }
    let fps = locked > 1 && now > lockAt ? (1000 * (locked - 1)) / (now - lockAt) : 0;
    if (!recording) {
      ready = locked > 1 && now - lockAt >= 600 && fps >= 20;
      if (!ready) deadline = null;
      if (deadline !== null && now >= deadline) {
        started = now;
        // Show the first recorded frame even if the last countdown repaint
        // was less than 125 ms ago. Keep timing tied to this frame's arrival.
        lastUpdate = -Infinity;
      }
    }
    if (started !== null) {
      const elapsed = now - started;
      points.push({ ...seed, t: elapsed });
      fps = plateSampleRate(points);
      if (elapsed >= 1000 && fps < 20) throw Error(slow);
      if (elapsed >= 30000) return { done: true };
    }
    if (now - lastUpdate < 125 && !problem) return null;
    lastUpdate = now;
    if (started !== null) {
      const reps = measuredLifts(points, cm);
      return {
        phase: 'record',
        point: seed,
        fps: round(fps, 1),
        status: '采集中 · ' + ((now - started) / 1000).toFixed(1) + ' s',
        ready: false,
        feedback: reps.length
          ? '第 ' + reps.length + ' 次 · ' + reps[reps.length - 1].speed.toFixed(2) + ' m/s'
          : '等待完整上升',
      };
    }
    const status =
      problem ||
      (!seed
        ? selectionIssue || align
        : now - lockAt < 600
          ? '保持圆片入镜…'
          : !ready
            ? slow
            : '确认绿环贴合圆片外缘');
    return {
      phase: deadline === null ? 'preview' : 'count',
      point: seed || null,
      ready,
      fps: round(fps, 1),
      status,
      feedback: deadline === null ? '' : Math.ceil((deadline - now) / 1000) + ' 秒后开始',
    };
  }
  return {
    w: image.w,
    h: image.h,
    step,
    select(point) {
      if (started !== null || deadline !== null || !Number.isFinite(point.x + point.y)) return;
      clear();
      selectionIssue = '';
      seed = point;
      lastUpdate = -Infinity;
    },
    start(now) {
      if (
        !Number.isFinite(now) ||
        now < last ||
        !ready ||
        started !== null ||
        deadline !== null ||
        now - last > 100
      )
        return false;
      deadline = now + 3000;
      lastUpdate = -Infinity;
      return true;
    },
    finish() {
      if (started === null || points.length < 12) throw Error('采集过短，请完成一次上升并在顶端短暂停留');
      const fps = plateSampleRate(points);
      if (fps < 20) throw Error(slow);
      if (points.some((p, i) => i > 0 && p.t - points[i - 1].t > Math.min(100, 2600 / fps))) throw Error(gap);
      const reps = measuredLifts(points, cm);
      if (!reps.length) throw Error('未识别到完整上升，请保持圆片可见，在顶端停稳再结束');
      const speeds = reps.map((r) => r.speed);
      return {
        kind: 'speed',
        label: '杠铃向心均速',
        method: 'plate',
        timingVersion: 'arrival-2',
        shortAscent: reps.some((r) => r.frames < 10),
        input: cm,
        diameterCm: cm,
        frames: points.length,
        fps: round(fps, 1),
        startSec: round(reps[0].startMs / 1000, 3),
        endSec: round(reps[reps.length - 1].endMs / 1000, 3),
        metrics: [
          { label: '向心均速', value: round(speeds.reduce((a, b) => a + b, 0) / reps.length), unit: 'm/s' },
          { label: '最快一次', value: round(Math.max(...speeds)), unit: 'm/s' },
          { label: '完整上升', value: reps.length, unit: '次' },
        ],
        reps: reps.map((r, i) => ({
          index: i + 1,
          speed: round(r.speed),
          cm: round(r.distance * 100, 1),
          seconds: round(r.seconds, 3),
        })),
      };
    },
  };
}
module.exports = { tracker, projection, centeredTimes };
