// The character is drawn over the sampled demonstration joints, in the mini program's 2D canvas.
const ink = '#171e38',
  shirt = '#ff713f',
  skin = '#ffd0a0',
  pants = '#435b97';
const mid = (a, b, t = 0.5) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const shift = (p, x, y) => ({ x: p.x + x, y: p.y + y });
function frameBox(frames, w, h) {
  const ref = frames[0].lm;
  const base = Math.hypot(ref[11].x - ref[23].x, ref[11].y - ref[23].y);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const { lm } of frames)
    for (const k of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32]) {
      const { x, y } = lm[k];
      if (!Number.isFinite(x + y)) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const scale = Math.min((0.94 * w) / (x1 - x0 + base * 1.2), (0.91 * h) / (y1 - y0 + base * 0.96));
  const dx = (w - scale * (x1 + x0)) / 2,
    dy = h * 0.92 - scale * (y1 + base * 0.15);
  return { unit: (scale * base) / 100, point: (p) => ({ x: p.x * scale + dx, y: p.y * scale + dy }) };
}
function draw(c, w, h, box, points, id, front) {
  let u = box.unit;
  const lm = points.map(box.point);
  const rect = (x, y, w, h, color) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  const line = (a, b, r, color, border = true) => {
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    if (border) {
      c.strokeStyle = ink;
      c.lineWidth = (r + 5) * u;
      c.stroke();
    }
    c.strokeStyle = color;
    c.lineWidth = r * u;
    c.stroke();
  };
  const dot = (p, r, color, border = true) => {
    c.beginPath();
    c.arc(p.x, p.y, r * u, 0, Math.PI * 2);
    c.fillStyle = color;
    c.fill();
    if (border) {
      c.strokeStyle = ink;
      c.lineWidth = 2.8 * u;
      c.stroke();
    }
  };
  c.lineJoin = 'round';
  c.lineCap = 'round';
  rect(0, 0, w, h, '#9edfff');
  for (let i = 0; i < 7; i++)
    rect((i * w) / 6, h * (0.79 + 0.035 * Math.cos(4 * i)), w / 6 + 1, 0.21 * h, '#83c8f0');
  rect(w * 0.11, h * 0.25, w * 0.15, h * 0.035, '#fffef5');
  rect(w * 0.15, h * 0.215, w * 0.065, h * 0.041, '#fffef5');
  rect(w * 0.78, h * 0.18, w * 0.11, h * 0.035, '#fffef5');
  rect(w * 0.81, h * 0.15, w * 0.05, h * 0.034, '#fffef5');
  rect(0, h * 0.92, w, h * 0.08, '#9ed262');
  rect(0, h * 0.92, w, h * 0.025, '#d4fc91');
  const sh = mid(lm[11], lm[12]),
    hip = mid(lm[23], lm[24]);
  if (['bench', 'dbBench', 'thrust', 'cableRow'].includes(id)) {
    const end = id === 'thrust' ? sh : hip;
    const a = shift(id === 'cableRow' ? hip : sh, -42 * u, 23 * u),
      b = { x: end.x + 22 * u, y: a.y };
    for (const p of [a, b]) line(p, { x: p.x, y: h * 0.92 }, 7, '#455c76');
    line(a, b, 14, '#4b6380');
  }
  if (['pullup', 'pulldown'].includes(id)) {
    const a = shift(lm[15], -24 * u, 0),
      b = shift(lm[16], 24 * u, 0);
    if (id === 'pulldown') {
      const m = mid(a, b);
      line(m, { x: m.x, y: 0 }, 3, ink, false);
    }
    line(a, b, 6, '#8495a7');
  }
  if (id === 'cableRow') line(lm[15], { x: w, y: lm[15].y + 5 * u }, 3, ink, false);
  const leg = (i, far) => {
    const [a, k, f] = [23, 25, 27].map((k) => lm[k + i]),
      col = far ? '#283859' : pants;
    line(a, k, 24, col);
    line(k, f, 16, col);
    dot(k, 10, col, false);
    line(mid(k, f, 0.73), f, 14, '#fafbf0', false);
    const toe = shift(f, (front ? (i ? 13 : -13) : 16) * u, 6 * u);
    const heel = shift(f, -4 * u, 6 * u);
    line(heel, toe, 15, far ? '#dc5e3c' : shirt);
    line(shift(heel, 0, 6 * u), shift(toe, 0, 6 * u), 4, '#fff', false);
  };
  const arm = (i, far) => {
    const a = lm[11 + i],
      b = lm[13 + i],
      hand = lm[15 + i];
    const tone = far ? '#e99e74' : skin;
    line(a, b, 15, tone);
    line(b, hand, 12, tone);
    dot(b, 7, tone, false);
    line(a, mid(a, b, 0.53), 19, far ? '#d54c35' : shirt);
    dot(hand, 8, tone);
    if (['curl', 'press', 'row', 'dbBench', 'lateral'].includes(id)) {
      dot(hand, 13, '#344673');
      dot(hand, 6, '#eff6ff');
    }
  };
  arm(1, true);
  leg(1, true);
  leg(0, false);
  const lean = Math.atan2(sh.x - hip.x, hip.y - sh.y);
  const top = front ? sh : mid(hip, sh, 1.02);
  line(hip, top, front ? 46 : 36, shirt);
  dot(hip, 18, pants);
  const direction = { x: Math.cos(lean), y: Math.sin(lean) };
  const stripe = mid(hip, top, 0.68);
  line(
    shift(stripe, -15 * direction.x * u, -15 * direction.y * u),
    shift(stripe, 15 * direction.x * u, 15 * direction.y * u),
    8,
    '#ffef90',
    false,
  );
  const head = mid(hip, top, 1.4);
  c.save();
  c.translate(head.x, head.y);
  c.rotate(lean * (front ? 0.25 : 0.92));
  c.scale(u, u);
  u = 1;
  const center = { x: 0, y: 0 };
  dot(center, 34, '#422a42');
  dot(shift(center, front ? 0 : 6, 4), 29, skin);
  line({ x: -25, y: -18 }, { x: 24, y: -18 }, 15, shirt);
  line({ x: -29, y: -15 }, { x: 40, y: -15 }, 6, '#ffcf65');
  dot({ x: front ? -11 : 8, y: 1 }, 3.6, ink, false);
  dot({ x: front ? 11 : 23, y: 1 }, 3.6, ink, false);
  dot({ x: front ? -19 : 1, y: 10 }, 4, '#f28b74', false);
  line({ x: front ? -5 : 12, y: 14 }, { x: front ? 5 : 20, y: 14 }, 3, ink, false);
  c.restore();
  u = box.unit;
  arm(0, false);
  if (['bench', 'rdl', 'deadlift', 'backSquat', 'thrust'].includes(id)) {
    const weight = id === 'thrust' ? hip : lm[15];
    dot(weight, 24, '#ef6551');
    dot(weight, 15, '#ffb549');
    dot(weight, 6, '#fff');
  }
}
module.exports = { frameBox, draw };
