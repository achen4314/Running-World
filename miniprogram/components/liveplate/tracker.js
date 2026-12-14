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

// The website detector uses only green-channel contrast. Keep a reusable,
// isotropically resized analysis buffer and sparse border samples for shake.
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
    for (let x = 0; x < w; x++) map[y * w + x] = 4 * (Math.floor(y * k) * width + Math.floor(x * k)) + 1;
  const border = [];
  for (let y = 0; y < h; y += 4)
    for (let x = 0; x < w; x += 4)
      if (x < w * 0.09 || x > w * 0.91 || y < h * 0.09 || y > h * 0.91) border.push(4 * (y * w + x) + 1);
  let seen = false;
  return {
    w,
    h,
    pixels,
    read(frame) {
      if (frame.width !== width || frame.height !== height) throw Error('取景方向改变，请重新打开相机');
      if (!frame.data || frame.data.byteLength !== width * height * 4) throw Error('相机帧不完整，请重试');
      const rgba = new Uint8Array(frame.data);
      let moved = 0,
        sum = 0;
      for (const i of border) if (Math.abs(pixels.data[i] - rgba[map[(i - 1) / 4]]) > 36) moved++;
      for (let i = 0; i < map.length; i++) {
        const value = rgba[map[i]];
        pixels.data[4 * i + 1] = value;
        sum += value;
      }
      const light = sum / map.length,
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
    const recording = started !== null;
    let problem = image.read(frame);
    if (last !== null && (now <= last || now - last > 100)) problem = gap;
    last = now;
    if (!problem && seed) {
      const hit = detectPlate(image.pixels, seed);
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
      if (deadline !== null && now >= deadline) started = now;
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
      const reps = plateLifts(points, cm);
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
      if (!ready || started !== null || deadline !== null || now - last > 100) return false;
      deadline = now + 3000;
      lastUpdate = -Infinity;
      return true;
    },
    finish() {
      if (started === null || points.length < 12) throw Error('采集过短，请完成一次上升并在顶端短暂停留');
      const fps = plateSampleRate(points);
      if (fps < 20) throw Error(slow);
      if (points.some((p, i) => i > 0 && p.t - points[i - 1].t > Math.min(100, 2600 / fps))) throw Error(gap);
      const reps = plateLifts(points, cm);
      if (!reps.length) throw Error('未识别到完整上升，请保持圆片可见，在顶端停稳再结束');
      const speeds = reps.map((r) => r.speed);
      return {
        kind: 'speed',
        label: '杠铃向心均速',
        method: 'plate',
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
module.exports = { tracker, projection };
