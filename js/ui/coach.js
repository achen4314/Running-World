// Demonstration-only character rig. All dimensions below use 100 units per torso.
import { partner } from './pixels.js';
const fitCache = new WeakMap();
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const point = (x, y) => ({ x, y });
const plus = (a, x, y) => point(a.x + x, a.y + y);
const mix = (a, b, f = 0.5) => point(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const theta = (a, b) => Math.atan2(b.x - a.x, a.y - b.y);
const move = (a, ang, x, y) =>
  plus(a, Math.cos(ang) * x - Math.sin(ang) * y, Math.sin(ang) * x + Math.cos(ang) * y);
const kits = [
  ['#ff8244', '#dd4927', '#ffd47e'],
  ['#458bff', '#294ecf', '#8edfff'],
  ['#bc80ff', '#7838cd', '#f6befa'],
  ['#15b6a0', '#087f89', '#8ef1c9'],
  ['#ff5887', '#be2759', '#ffb182'],
  ['#6465f9', '#3938bc', '#c9bcff'],
  ['#ffbb36', '#ed7828', '#fff3aa'],
  ['#d4dcfc', '#676ec7', '#fff'],
  ['#1ccadb', '#05889d', '#b9ffff'],
  ['#ff7889', '#d24269', '#ffdceb'],
  ['#9c71ed', '#6a39c2', '#70eada'],
  ['#98d84f', '#3b9e54', '#e0ff8e'],
];
function headPose(lm, id, u, front) {
  const sh = mix(lm[11], lm[12]),
    hip = mix(lm[23], lm[24]);
  const lean = theta(hip, sh);
  const flat = ['bench', 'dbBench', 'glute', 'thrust'].includes(id);
  const angle = front
    ? lean * 0.35
    : flat
      ? -1.49
      : id === 'situp'
        ? lean + 0.1 + 0.26 * Math.cos(lean)
        : id === 'pushup'
          ? lean - 0.16
          : lean * 0.8;
  return { center: move(sh, angle, front ? 0 : 4 * u, -40 * u), angle };
}
function framing(frames, id, front) {
  const cached = fitCache.get(frames);
  if (cached && cached.id === id && cached.front === front) return cached;
  const ref = frames[Math.floor(frames.length * 0.5)].lm;
  const u = distance(mix(ref[11], ref[12]), mix(ref[23], ref[24])) / 100;
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity,
    ground = -Infinity;
  for (const { lm } of frames) {
    const { center } = headPose(lm, id, u, front);
    left = Math.min(left, center.x - u * 43);
    right = Math.max(right, center.x + u * 43);
    top = Math.min(top, center.y - u * 52);
    bottom = Math.max(bottom, center.y + u * 34);
    for (const k of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32]) {
      const p = lm[k];
      if (!Number.isFinite(p?.x) || !Number.isFinite(p.y)) continue;
      left = Math.min(left, p.x - u * 25);
      right = Math.max(right, p.x + u * 30);
      top = Math.min(top, p.y - u * 24);
      bottom = Math.max(bottom, p.y + u * 19);
      if (k === 27 || k === 28) ground = Math.max(ground, p.y + u * 17);
      if (id === 'pushup' && (k === 15 || k === 16)) ground = Math.max(ground, p.y + u * 9);
    }
  }
  const cfg = { id, front, u, left, right, top, bottom, ground };
  fitCache.set(frames, cfg);
  return cfg;
}
// Four-point interpolating cubic, evaluated from the media clock, including while scrubbing.
export function sampleDemo(frames, ms) {
  let a = 0,
    b = frames.length - 1;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (frames[m].t - frames[0].t <= ms) a = m;
    else b = m - 1;
  }
  const first = frames[a],
    next = frames[a + 1];
  if (!next) return first.lm;
  const t = clamp((ms - first.t + frames[0].t) / Math.max(1, next.t - first.t), 0, 1);
  const prev = frames[a - 1] || first,
    after = frames[a + 2] || next;
  function cubic(v0, v1, v2, v3) {
    return v1 + 0.5 * t * (v2 - v0 + t * (2 * v0 - 5 * v1 + 4 * v2 - v3 + t * (3 * (v1 - v2) + v3 - v0)));
  }
  return first.lm.map((p, i) =>
    point(
      cubic(prev.lm[i].x, p.x, next.lm[i].x, after.lm[i].x),
      cubic(prev.lm[i].y, p.y, next.lm[i].y, after.lm[i].y),
    ),
  );
}
function room(c, w, h, floor, dark, mat) {
  const bg = c.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, dark ? '#18233e' : '#d5e9ff');
  bg.addColorStop(0.85, dark ? '#354670' : '#f3f9ff');
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  c.save();
  c.fillStyle = dark ? '#607fbc26' : '#ffffff80';
  for (let i = 0; i < 3; i++) {
    const x = w * (0.06 + 0.112 * i),
      y = h * 0.15;
    c.beginPath();
    c.roundRect(x, y, w * 0.1, h * 0.5, h * 0.026);
    c.fill();
  }
  c.fillStyle = dark ? '#94bbff18' : '#ffffff66';
  c.beginPath();
  c.moveTo(0.06 * w, h * 0.65);
  c.lineTo(0.39 * w, h * 0.65);
  c.lineTo(0.58 * w, floor);
  c.lineTo(0.25 * w, floor);
  c.fill();
  c.fillStyle = dark ? '#ffffff12' : '#ffffff77';
  c.beginPath();
  c.arc(w * 0.89, h * 0.23, h * 0.096, 0, Math.PI * 2);
  c.fill();
  c.lineWidth = h * 0.007;
  c.strokeStyle = dark ? '#b2dcff51' : '#b0c9e8';
  for (let j = 0; j < 2; j++) {
    c.beginPath();
    c.arc(w * 0.89, h * 0.23, h * (0.074 - 0.014 * j), 0, Math.PI * 1.6);
    c.stroke();
  }
  c.fillStyle = dark ? '#1d2846' : '#bfd3ee';
  c.fillRect(0, floor - h * 0.064, w, h);
  c.fillStyle = dark ? '#34486a' : '#a8bfdf';
  c.fillRect(0, floor - h * 0.064, w, h * 0.009);
  c.fillStyle = mat ? (dark ? '#5487d9' : '#7aabf3') : dark ? '#9bc5ff20' : '#fff6';
  c.beginPath();
  c.roundRect(w * 0.06, floor - h * 0.029, w * 0.88, h * 0.073, h * 0.035);
  c.fill();
  c.restore();
}
export function drawCoach(c, w, h, { frames, ms = 0, id = 'run', front = false }) {
  const cfg = framing(frames, id, front),
    { u, top, left, right, bottom } = cfg;
  const dark = document.documentElement.dataset.theme === 'dark';
  const scale = Math.min(
    (0.88 * w) / (right - left),
    Math.max(h * 0.6, Math.min(0.79 * h, h * 0.89 - 38)) / (bottom - top),
  );
  const ox = (w - (right + left) * scale) / 2,
    oy = h * 0.897 - bottom * scale;
  const map = (p) => point(ox + p.x * scale, oy + p.y * scale);
  const lm = sampleDemo(frames, ms).map((p) => point((p.x - left) / u, (p.y - top) / u));
  const unit = u * scale,
    origin = map(point(left, top));
  const sh = mix(lm[11], lm[12]),
    hip = mix(lm[23], lm[24]);
  let floor = (cfg.ground - top) / u;
  if (id === 'lunge' || id === 'split') floor = lm[27].y + 17;
  if (id === 'pushup') floor = lm[15].y + 9;
  if (id === 'situp') {
    // The pelvis stays on the mat. Arms and chin follow the upper body, not the room.
    for (const index of [23, 24]) lm[index].y = floor - 15;
    hip.y = floor - 15;
  }
  if (id === 'split' || id === 'lunge') {
    const base = frames[0].lm[28],
      foot = lm[28];
    foot.x = (base.x - left) / u - 13;
    foot.y = id === 'split' ? floor - 59 : floor - 18;
    const v = lm[24],
      dir = theta(v, foot),
      dist = distance(v, foot);
    const bend = Math.sqrt(Math.max(0, 74 ** 2 - (dist / 2) ** 2));
    lm[26] = move(mix(v, foot), dir, -bend, 0);
  }
  if (id === 'glute' || id === 'thrust') {
    floor = lm[27].y + 17;
  }
  const lean = theta(hip, sh);
  const groundWork = ['situp', 'pushup', 'glute', 'thrust', 'bench', 'dbBench'].includes(id);
  room(c, w, h, origin.y + floor * unit, dark, groundWork);
  c.save();
  c.translate(origin.x, origin.y);
  c.scale(unit, unit);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const kit = partner() % 12;
  const [main, shade, trim] = kits[kit] || kits[0],
    ink = '#192849',
    hair = '#322843',
    skin = [3, 7, 10].includes(kit) ? '#d99565' : '#ffcb98',
    shadow = [3, 7, 10].includes(kit) ? '#ae6648' : '#e8956b',
    white = '#fcfcff';
  const sec = ms * 0.001;
  const fill = (color, border = ink, width = 2.3) => {
    c.fillStyle = color;
    c.fill();
    if (border) {
      c.strokeStyle = border;
      c.lineWidth = width;
      c.stroke();
    }
  };
  const ellipse = (p, w, h, color, stroke = ink, lw = 2.2) => {
    c.beginPath();
    c.ellipse(p.x, p.y, w, h, 0, 0, Math.PI * 2);
    fill(color, stroke, lw);
  };
  const segment = (a, b, width, color) => {
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  };
  const shape = (s, color, stroke = ink, width = 2.2) => {
    const p = new Path2D(s);
    c.fillStyle = color;
    c.fill(p);
    if (stroke) {
      c.lineWidth = width;
      c.strokeStyle = stroke;
      c.stroke(p);
    }
  };
  const local = (p, ang, fn) => {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(ang);
    fn();
    c.restore();
  };
  const limb = (a, b, r1, r2, color) => {
    const d = distance(a, b);
    local(a, theta(a, b), () => {
      c.beginPath();
      c.moveTo(-r1, 0);
      c.quadraticCurveTo(-r1 - 1, -d * 0.44, -r2, -d);
      c.arc(0, -d, r2, Math.PI, Math.PI * 2);
      c.quadraticCurveTo(r1 + 1, -d * 0.45, r1, 0);
      c.arc(0, 0, r1, 0, Math.PI);
      fill(color);
    });
  };
  if (id === 'cableRow') {
    const q = lm[15];
    segment(q, point(q.x + 240, q.y + 19), 2.5, '#53698a');
    segment(plus(q, 0, -12), plus(q, 0, 12), 6, ink);
  }
  const midFoot = mix(lm[27], lm[28]);
  const shadowX = groundWork ? (hip.x + midFoot.x) * 0.5 : midFoot.x;
  ellipse(
    point(shadowX, floor + 3),
    groundWork ? 112 : Math.min(84, 46 + distance(lm[27], lm[28]) * 0.28),
    5.6,
    '#14285a2c',
    null,
  );
  if (['bench', 'dbBench', 'thrust', 'cableRow'].includes(id)) {
    const base = id === 'cableRow' ? hip : sh,
      y = base.y + 20;
    const end = id === 'thrust' ? sh.x + 10 : id === 'cableRow' ? hip.x + 30 : hip.x + 18;
    const start = base.x - (id === 'cableRow' ? 22 : 70);
    for (const x of [start + 12, end - 12]) segment(point(x, y), point(x, floor), 7, '#566987');
    segment(point(start, y), point(end, y), 14, ink);
    segment(point(start, y - 2), point(end, y - 2), 8, '#5f78aa');
  }
  if (['pullup', 'pulldown'].includes(id)) {
    const p = lm[15],
      q = lm[16],
      mid = mix(p, q);
    if (id === 'pulldown') segment(mid, point(mid.x, -100), 2, '#647797');
    segment(plus(p, -19, 0), plus(q, 19, 0), 7, ink);
    segment(plus(p, -19, -1), plus(q, 19, -1), 2, '#869ebe');
  }
  if (id === 'split') segment(plus(lm[28], -8, 13), point(lm[28].x - 8, floor), 14, '#53698a');
  function leg(i, far) {
    const hipPt = lm[23 + i],
      k = lm[25 + i],
      ank = lm[27 + i],
      toe = lm[31 + i];
    const color = far ? '#26375d' : '#40578d';
    limb(k, ank, 10.2, 6.8, color);
    limb(hipPt, k, 15, 10.6, color);
    ellipse(k, 10.1, 10, color, null);
    if (!far) {
      segment(mix(hipPt, k, 0.22), mix(hipPt, k, 0.83), 3, '#718dd2');
      segment(mix(k, ank, 0.22), mix(k, ank, 0.64), 2, '#6986cc');
    }
    const sock = mix(ank, k, 0.31);
    limb(ank, sock, 7, 7.7, far ? '#bbc9de' : white);
    segment(mix(ank, k, 0.18), mix(ank, k, 0.23), 14, main);
    const footAngle =
      front || !['calf', 'pushup', 'run', 'singleRdl', 'pistol'].includes(id)
        ? 0
        : clamp(Math.atan2(toe.y - ank.y, toe.x - ank.x) - 0.28, -0.65, 1.35);
    local(ank, footAngle, () => {
      if (front && !i) c.scale(-1, 1);
      if (front) c.scale(0.75, 1);
      shape('M-10 11 Q-12 -4 -7 -5 L5 -4 Q12 2 20 3 Q29 4 28 12 Q14 17 -10 13Z', far ? shade : main);
      shape('M-11 10 Q5 13 28 9 L28 14 Q19 19 -10 16Z', white);
      segment(point(5, 2), point(13, 5), 2.5, white);
    });
  }
  function arm(i, far) {
    let a = lm[11 + i],
      b = lm[13 + i],
      hand = lm[15 + i];
    if (id === 'situp') {
      const bend = theta(hip, sh);
      a = move(sh, bend, 0, 3);
      b = move(sh, bend, 17 + 4 * Math.cos(bend), 34);
      hand = move(sh, bend, 25, 5);
    }
    if (['glute', 'thrust'].includes(id)) {
      b = plus(a, 39, 6);
      hand = plus(a, 76, 5);
    }
    const tone = far ? shadow : skin;
    limb(a, b, 10, 8, tone);
    limb(b, hand, 8.3, 6, tone);
    ellipse(b, 7.7, 7.6, tone, null);
    limb(a, mix(a, b, 0.54), 12, 11, far ? shade : main);
    segment(mix(a, b, 0.4), mix(a, b, 0.46), 18.3, trim);
    limb(mix(b, hand, 0.68), mix(b, hand, 0.81), 7.2, 6.9, far ? shade : main);
    ellipse(hand, 8, 8.8, tone);
    if (!far) ellipse(plus(hand, 3, -2), 3.5, 4, skin, null);
    if (['curl', 'press', 'row', 'dbBench', 'lateral'].includes(id)) {
      ellipse(hand, 12, 12, '#41557f');
      ellipse(hand, 6, 6, '#95aade');
      ellipse(hand, 2.3, 2.3, white, null);
    }
  }
  if (!front) {
    arm(1, true);
    leg(1, true);
  } else leg(1, false);
  leg(0, false);
  const len = distance(sh, hip);
  local(hip, lean, () => {
    c.scale(front ? 1.2 : 1, len / 100);
    ellipse(point(0, -2), front ? 25 : 19, 17, '#364d80');
    const flex = id === 'situp' ? 5 + 12 * Math.max(0, Math.cos(lean)) : 3;
    c.beginPath();
    c.moveTo(-19, -4);
    c.bezierCurveTo(-18 - flex, -46, -23 - flex, -71, -20, -98);
    c.quadraticCurveTo(-16, -114, 1, -112);
    c.quadraticCurveTo(23, -113, 23, -91);
    c.quadraticCurveTo(24, -70, 17 - flex / 2, -48);
    c.lineTo(19, -4);
    c.quadraticCurveTo(0, 2, -19, -4);
    fill(main);
    c.beginPath();
    c.moveTo(-18, -6);
    c.quadraticCurveTo(-17 - flex, -55, -20, -86);
    c.quadraticCurveTo(-16, -26, 14, -8);
    c.quadraticCurveTo(4, -1, -18, -6);
    fill(shade, null);
    segment(point(-15, -10), point(15, -10), 4, trim);
    shape('M-5 -77 L7 -77 L0 -67 L9 -67 L-5 -50 L-1 -62 L-10 -62Z', white, null);
  });
  const head = headPose(lm, id, 1, front);
  limb(sh, head.center, 10, 10, skin);
  if (front) arm(1, false);
  arm(0, false);
  function plate(q) {
    ellipse(q, 25, 25, '#324873');
    ellipse(q, 19, 19, '#466393', '#8fa6cf', 2);
    ellipse(q, 9, 9, '#cadaf5');
    ellipse(q, 4, 4, ink, null);
  }
  if (['deadlift', 'rdl', 'bench', 'backSquat', 'thrust'].includes(id))
    plate(id === 'thrust' ? hip : id === 'backSquat' ? plus(sh, -10, 0) : lm[15]);
  const bounce = Math.sin(2 * Math.PI * sec * 0.68);
  const lag = sampleDemo(frames, Math.max(0, ms - 68));
  const sway = clamp(theta(mix(lag[23], lag[24]), mix(lag[11], lag[12])) - lean, -0.22, 0.22);
  head.angle += sway * 0.33;
  local(head.center, head.angle, () => {
    const profile = front ? 0 : 1;
    c.scale(1 + 0.011 * bounce, 1 - 0.011 * bounce);
    ellipse(point(-3, -3), 32, 31, hair);
    ellipse(point(3, 2), 29, 27, skin);
    ellipse(point(-25, 7), 6, 8, skin);
    shape(
      'M-30 2 Q-36 -27 -7 -34 Q19 -38 32 -10 L22 -13 L24 -6 L9 -15 L5 -6 L-8 -13 L-17 0 L-19 10 L-24 7 L-26 -1Z',
      hair,
    );
    if ([0, 2, 6, 8, 9, 11].includes(kit)) {
      for (const x of [-21, 20])
        local(point(x, -24), x * 0.016 + sway * 0.62 + 0.025 * bounce, () => {
          shape('M-12 2 Q-10 -23 -5 -22 Q7 -18 13 1Z', main);
          shape('M-7 -5 L-5 -16 L4 -6Z', trim, null);
        });
    } else {
      ellipse(point(-23, -23 + 1.6 * bounce), 12, 12, hair);
      shape('M-26 -19 Q-17 -36 0 -36 Q23 -37 29 -19Z', main);
    }
    shape('M-34 -16 Q-12 -25 30 -17 L32 -9 Q4 -14 -32 -7Z', main);
    segment(point(-18, -15), point(-7, -16), 3, white);
    const blink = Math.min(1, Math.abs(((sec + 0.77) % 3.25) - 1.52) / 0.065);
    const eyes = profile ? [6, 25] : [-9, 14];
    for (const x of eyes) {
      ellipse(point(x, 5), 3.25, Math.max(0.84, 5.5 * blink), ink, null);
      if (blink > 0.65) ellipse(point(x + 0.9, 3), 1.1, 1.3, 'white', null);
    }
    ellipse(point(profile ? -2 : -16, 13), 5, 2.7, '#ef927d', null);
    if (!profile) ellipse(point(20, 13), 5, 2.7, '#ef927d', null);
    const mx = profile ? 16 : 2;
    c.beginPath();
    c.moveTo(mx - 4, 14);
    c.quadraticCurveTo(mx, 18.5 + bounce, mx + 4, 14);
    c.lineWidth = 2;
    c.strokeStyle = ink;
    c.stroke();
  });
  c.restore();
  return map;
}
