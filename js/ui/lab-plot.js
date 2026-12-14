import { pixel, partner } from './pixels.js';
const palette = ['#087fff', '#14ad96', '#9863fa', '#f89842', '#e75683', '#56bcea', '#7bb751', '#c160d2'];
export const safe = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const ok = Number.isFinite,
  num = (x) => (ok(x) ? (+x.toFixed(2)).toLocaleString('zh-CN') : '—');
const col = (i) => palette[i % palette.length];
function range(a) {
  let lo = Infinity,
    hi = -Infinity;
  for (const x of a)
    if (ok(x)) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  if (!ok(lo)) return [0, 1];
  return [lo, lo === hi ? lo + 1 : hi];
}
const text = (x, y, s, anchor = 'start') =>
  '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + safe(s) + '</text>';
const path = (d, c, w = 2, fill = 'none') =>
  '<path d="' +
  d +
  '" stroke="' +
  c +
  '" stroke-width="' +
  w +
  '" fill="' +
  fill +
  '" stroke-linecap="round" stroke-linejoin="round"/>';
const dot = (x, y, r, c) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>';
const rect = (x, y, w, h, c) =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  Math.max(0, w) +
  '" height="' +
  Math.max(0, h) +
  '" rx="3" fill="' +
  c +
  '"/>';
const med = (a) => {
  const b = a.slice().sort((x, y) => x - y);
  return (b[Math.floor((a.length - 1) / 2)] + b[Math.floor(a.length / 2)]) / 2;
};
const grid = 'var(--line)';
export function drawPanel(root, p) {
  const { kind: k, title, labels, data: a, unit, note } = p,
    n = a.length;
  const box = document.createElement('section');
  box.className = 'lab-plot';
  const values = a.flatMap((r) => r.slice(1, labels.length + 1)).filter(ok),
    [lo, hi] = range(values);
  const scale = (x, l = lo, h = hi) => (x - l) / (h - l || 1);
  let h = 188,
    s = '',
    interactive = false,
    xy = [];
  const bar = (l, r, y, c) => rect(Math.min(l, r), y, Math.max(1, Math.abs(r - l)), 9, c);
  const rowText = (i, y) => text(0, y, String(a[i][0]).slice(0, 15));
  if (k === 'body') {
    h = 298;
    const zones = {
      头颈: [[165, 34]],
      肩: [
        [130, 72],
        [200, 72],
      ],
      手臂: [
        [117, 111],
        [213, 111],
      ],
      背: [[165, 92]],
      腰: [[165, 126]],
      髋: [
        [145, 151],
        [185, 151],
      ],
      大腿: [
        [145, 187],
        [185, 187],
      ],
      膝: [
        [145, 215],
        [185, 215],
      ],
      小腿: [
        [145, 246],
        [185, 246],
      ],
      踝: [
        [145, 272],
        [185, 272],
      ],
      足: [
        [135, 286],
        [195, 286],
      ],
    };
    s =
      dot(165, 31, 23, grid) +
      rect(130, 57, 70, 107, grid) +
      path(
        'M137 71L116 110L108 148 M193 71L214 110L222 148 M145 157V278L133 286 M185 157V278L197 286',
        grid,
        22,
      );
    a.forEach(([l, x], i) => {
      const pts = zones[l],
        y = pts[0][1];
      if (!pts) return;
      for (const [u, v] of pts) s += dot(u, v, 8 + x * 0.06, x > 60 ? col(4) : x > 25 ? col(3) : col(0));
      const right = i % 2,
        pos = right ? pts.at(-1)[0] + 10 : pts[0][0] - 10;
      s +=
        path('M' + pos + ' ' + y + 'H' + (right ? 246 : 84), grid) +
        text(right ? 252 : 78, y + 3, l + ' ' + num(x), right ? 'start' : 'end');
    });
  } else if (k === 'gauge') {
    const [, x, m] = a[0],
      pct = Math.max(0, Math.min(1, x / m));
    h = 146;
    const arc = (f) =>
      Array.from({ length: 101 }, (_, i) => [
        166 - 107 * Math.cos((Math.PI * i * f) / 100),
        124 - 107 * Math.sin((Math.PI * i * f) / 100),
      ]).join('L');
    s =
      path('M' + arc(1), grid, 17) +
      path('M' + arc(pct), 'url(#fill' + root.children.length + ')', 17) +
      '<text class="meter-number" x="166" y="108" text-anchor="middle">' +
      safe(num(x)) +
      '</text>' +
      text(59, 145, '0', 'middle') +
      text(272, 145, num(m), 'middle');
  } else if (['wheel', 'galaxy', 'rings'].includes(k)) {
    h = 258;
    a.forEach((r, i) => {
      const theta =
          (2 * Math.PI * (r[2] ?? i)) / (k === 'wheel' && title.includes('52') ? 52 : n) - Math.PI / 2,
        ratio = r[1] / (hi || 1),
        rad = 36 + ratio * 77;
      const pt = (b, t = theta) => [166 + b * Math.cos(t), 129 + b * Math.sin(t)];
      if (k === 'wheel') {
        const angle = title.includes('52') ? -Math.PI / 2 + (2 * Math.PI * r[2]) / 52 : theta;
        if (ok(r[1]))
          s += path(
            'M' + pt(32, angle) + 'L' + pt(rad, angle),
            ratio > 0.7 ? col(2) : col(0),
            n > 20 ? 4 : 8,
          );
      } else if (k === 'galaxy') {
        const b = i * 2.39996;
        s += dot(
          ...pt(114 * Math.sqrt((i + 1) / n), b),
          1 + 6 * Math.sqrt(ratio),
          col(Math.floor(ratio * 3)),
        );
      } else {
        const length = 110 - (i * 90) / n;
        s +=
          '<circle cx="166" cy="129" r="' +
          length +
          '" stroke="' +
          col(i) +
          '" stroke-width="' +
          Math.min(10, 72 / n) +
          '" stroke-dasharray="' +
          2 * Math.PI * length * ratio +
          ' 900" fill="none"/>';
      }
    });
  } else if (k === 'bubble') {
    const count = Math.min(4, n);
    h = Math.ceil(n / count) * 82;
    a.forEach(([l, x], i) => {
      const u = (((i % count) + 0.5) * 332) / count,
        y = Math.floor(i / count) * 82 + 37;
      s +=
        '<g opacity=".35">' +
        dot(u, y, 36 * Math.sqrt(x / hi), col(i)) +
        '</g>' +
        text(u, y + 4, l.slice(0, 7), 'middle');
    });
  } else if (k === 'flow') {
    const parts = a.map((r) => r[0].split(' → ')),
      total = a.reduce((s, x) => s + x[1], 0);
    const src = [...new Set(parts.map((p) => p[0]))],
      dst = [...new Set(parts.map((p) => p[1]))];
    h = Math.max(src.length, dst.length) * 35 + 120;
    const layout = (keys, side) => {
      let y = 10;
      const m = new Map();
      for (const key of keys) {
        const size = (a.reduce((s, r, i) => s + (parts[i][side] === key ? r[1] : 0), 0) * 120) / total;
        m.set(key, y);
        s += text(side ? 257 : 72, y + size / 2 + 3, key.slice(0, 6), side ? 'start' : 'end');
        y += size + 30;
      }
      return m;
    };
    const l = layout(src, 0),
      r = layout(dst, 1);
    a.forEach((row, i) => {
      const [from, to] = parts[i],
        size = (row[1] * 120) / total,
        x = l.get(from),
        y = r.get(to);
      s +=
        '<g opacity=".6">' +
        path(
          'M78 ' +
            (x + size / 2) +
            ' C164 ' +
            (x + size / 2) +
            ' 168 ' +
            (y + size / 2) +
            ' 252 ' +
            (y + size / 2),
          col(src.indexOf(from)),
          size,
        ) +
        '</g>';
      l.set(from, x + size);
      r.set(to, y + size);
    });
  } else if (
    [
      'stack',
      'heat',
      'lights',
      'bar',
      'bullet',
      'small',
      'timeline',
      'waterfall',
      'pair',
      'density',
      'box',
    ].includes(k)
  ) {
    const dy = k === 'small' ? 86 : k === 'density' ? 63 : 36;
    h = n * dy + 10;
    const left = 108,
      right = 325;
    const end =
      k === 'timeline'
        ? Math.max(...a.map((r) => r[1] + r[2]))
        : k === 'stack'
          ? Math.max(...a.map((r) => r.slice(1).reduce((s, v) => s + v, 0)))
          : hi;
    const X = (x) => left + 217 * scale(x, Math.min(0, lo), Math.max(0, end));
    a.forEach((r, i) => {
      const y = i * dy + 18;
      s += rowText(i, y + 4);
      if (k === 'small') {
        r.slice(1).forEach(
          (x, j) => (s += rect(left + j * 13.5, y + 50 - (56 * x) / hi, 10, (56 * x) / hi, col(j % 2))),
        );
      } else if (k === 'heat' || k === 'lights') {
        r.slice(1).forEach((x, j) => {
          const w = 217 / (r.length - 1),
            c = k === 'lights' ? (x >= -0.5 ? col(1) : x >= -1.5 ? col(3) : col(4)) : x < 0 ? col(0) : col(3);
          s +=
            '<g opacity="' +
            Math.min(0.8, 0.2 + Math.abs(x) / (k === 'heat' && unit !== 'Z' ? 120 : 5)) +
            '">' +
            rect(left + j * w, y - 12, w - 3, 25, c) +
            '</g>' +
            text(left + (j + 0.5) * w, y + 4, num(x), 'middle');
        });
      } else if (k === 'stack') {
        let prev = 0;
        r.slice(1).forEach((x, j) => {
          if (x > 0) s += bar(X(prev), X((prev += x)), y - 4, col(j));
        });
      } else if (k === 'timeline') s += bar(X(r[1]), X(r[1] + r[2]), y - 4, col(i));
      else if (k === 'waterfall') s += bar(X(r[1]), X(r[2]), y - 4, r[1] > r[2] ? col(1) : col(3));
      else if (k === 'pair')
        s +=
          path('M' + X(r[1]) + ' ' + y + ' H' + X(r[2]), grid, 4) +
          dot(X(r[1]), y, 4, col(0)) +
          dot(X(r[2]), y, 4, col(1));
      else if (k === 'density' || k === 'box') {
        const [min, q1, m, q3, max, ...samples] = r.slice(1);
        const xx = (x) => left + 212 * scale(x);
        if (k === 'density') {
          const w = Math.max((hi - lo) / 100, (max - min) * 0.25 * samples.length ** -0.2);
          let d = 'M' + left + ' ' + (y + 25);
          for (let j = 0; j <= 52; j++) {
            const x = lo + ((hi - lo) * j) / 52;
            const f = samples.reduce((s, a) => s + Math.exp(-0.5 * ((a - x) / w) ** 2), 0) / samples.length;
            d += ' L' + xx(x) + ' ' + (y + 25 - 40 * f);
          }
          s += '<g opacity=".42">' + path(d + ' L320 ' + (y + 25) + 'Z', col(i), 1, col(i)) + '</g>';
        }
        s +=
          path('M' + xx(min) + ' ' + y + ' H' + xx(max), col(i)) +
          bar(xx(q1), xx(q3), y - 4, col(i)) +
          dot(xx(m), y, 3, 'white');
        if (k === 'box')
          for (const x of samples)
            if (x < q1 - 1.5 * (q3 - q1) || x > q3 + 1.5 * (q3 - q1)) s += dot(xx(x), y, 4, col(4));
      } else {
        s += bar(X(0), X(end), y - 4, grid);
        if (k === 'bullet')
          s += rect(X(r[2]), y - 10, X(r[3]) - X(r[2]), 20, '#93d4ff') + rect(X(r[4]), y - 12, 2, 24, col(4));
        if (r[1]) s += bar(X(0), X(r[1]), y - 4, r[1] < 0 ? col(3) : col(0));
      }
    });
  } else {
    const scatter = ['scatter', 'phase'].includes(k),
      rank = k === 'rank';
    const sx = a.map((r) => r[1]),
      sy = a.map((r) => r[2]);
    const [l, b] = scatter ? range(sy) : [lo, hi],
      [min, max] = range(sx);
    const X = (v, i) => 40 + 278 * (scatter ? scale(v, min, max) : n === 1 ? 0.5 : i / (n - 1));
    const Y = (x, m = l, M = b) => 157 - 139 * (rank ? 1 - scale(x, m, M) : scale(x, m, M));
    for (const y of [18, 87.5, 157]) s += path('M39 ' + y + 'H322', grid, 1);
    if (k !== 'channels')
      s += text(36, 20, num(rank ? l : b), 'end') + text(36, 159, num(rank ? b : l), 'end');
    if (scatter) {
      s += path('M' + X(med(sx)) + ' 18V157 M40 ' + Y(med(sy)) + ' H318', 'var(--muted)', 1);
    }
    s +=
      text(39, 181, scatter ? num(min) : String(a[0][0]).slice(0, 16)) +
      text(320, 181, scatter ? num(max) : n === 1 ? '' : String(a.at(-1)[0]).slice(0, 16), 'end');
    labels.forEach((_, j) => {
      if (scatter && !j) return;
      const bounds = k === 'channels' ? range(a.map((r) => r[j + 1])) : [l, b];
      let d = '';
      const indices = [];
      const step = Math.ceil(n / 640);
      for (let i = 0; i < n; i += step) {
        let low = i,
          high = i;
        for (let m = i + 1; m < Math.min(n, i + step); m++) {
          if (a[m][j + 1] < a[low][j + 1]) low = m;
          if (a[m][j + 1] > a[high][j + 1]) high = m;
        }
        indices.push(Math.min(low, high));
        if (low !== high) indices.push(Math.max(low, high));
      }
      if (indices.at(-1) !== n - 1) indices.push(n - 1);
      for (const i of indices) {
        const r = a[i],
          v = r[j + 1];
        if (!ok(v)) continue;
        const x = X(r[1], i),
          y = Y(v, ...bounds);
        if (scatter || n < 24) s += dot(x, y, scatter ? 4 : 2.7, col(scatter && i === n - 1 ? 3 : j));
        d += !d ? 'M' + x + ' ' + y : k === 'step' ? 'H' + x + 'V' + y : 'L' + x + ' ' + y;
      }
      if (d && k === 'hero') s += '<g opacity=".17">' + path(d + ' L318 157H40Z', col(j), 0, col(j)) + '</g>';
      if (d && k !== 'scatter') s += path(d, col(j));
    });
    interactive = true;
    xy = a.map((r, i) => X(r[1], i));
  }
  box.innerHTML =
    '<strong>' +
    safe(title) +
    '</strong><output></output><svg viewBox="0 0 332 ' +
    h +
    '" role="img" aria-label="' +
    safe(title) +
    '"><defs><linearGradient id="fill' +
    root.children.length +
    '"><stop stop-color="#007aff"/><stop offset="1" stop-color="#39d4c1"/></linearGradient></defs><g class="lab-ink">' +
    s +
    '</g><path class="lab-cursor" stroke="var(--ink)" opacity=".4"/></svg>' +
    (n > 1
      ? '<input type="range" aria-label="逐项查看" min="0" max="' + (n - 1) + '" value="' + (n - 1) + '">'
      : '') +
    '<small>' +
    safe(note) +
    '</small>';
  const svg = box.querySelector('svg'),
    slider = box.querySelector('input');
  if (k === 'hero') {
    box.classList.add('lab-scorecard');
    box.insertAdjacentHTML(
      'afterbegin',
      '<div class="hero-athlete">' + pixel(partner()) + '<span>本周英雄卡</span></div>',
    );
  }
  if (p.id === 'E15') box.classList.add('lab-glow');
  if (p.forecast) {
    const [s, b, min, max] = p.forecast;
    const control = document.createElement('label');
    control.innerHTML =
      '试算 5 km 用时 · 秒<input type="number" min="' +
      min +
      '" max="' +
      max +
      '" value="' +
      min +
      '"><b></b>';
    const field = control.querySelector('input');
    field.oninput = () => {
      const x = +field.value,
        t = Math.round(b + s * x);
      control.querySelector('b').textContent =
        x < min || x > max
          ? '请输入样本范围 ' + min + '–' + max + ' 秒'
          : '预估完赛 ' + Math.floor(t / 60) + ' 分 ' + (t % 60) + ' 秒';
    };
    field.oninput();
    box.append(control);
  }
  function select(i) {
    const row = a[i];
    box.querySelector('output').innerHTML =
      k === 'gauge'
        ? ''
        : '<b>' +
          safe(row[0]) +
          '</b> ' +
          labels
            .map(
              (l, j) =>
                '<span><i style="background:' +
                col(j) +
                '"></i>' +
                safe(labels.length > 1 ? l + ' ' : '') +
                num(row[j + 1]) +
                ' ' +
                safe(unit) +
                '</span>',
            )
            .join(' ');
    if (slider) {
      slider.value = i;
      slider.setAttribute('aria-valuetext', box.querySelector('output').textContent);
    }
    if (interactive) box.querySelector('.lab-cursor').setAttribute('d', 'M' + xy[i] + ' 16V159');
  }
  if (slider) {
    slider.oninput = () => select(+slider.value);
    svg.onpointerdown = (e) => {
      const r = svg.getBoundingClientRect(),
        x = (332 * (e.clientX - r.left)) / r.width,
        y = (e.clientY - r.top) / r.height;
      if (interactive) select(xy.reduce((m, v, i) => (Math.abs(v - x) < Math.abs(xy[m] - x) ? i : m), 0));
      else if (k === 'wheel') {
        const angle = (Math.atan2(y * h - 129, x - 166) + Math.PI * 2.5) % (2 * Math.PI);
        const distances = a.map((r, i) =>
          Math.cos((2 * Math.PI * (r[2] ?? i)) / (p.id === 'E05' ? 52 : n) - angle),
        );
        select(distances.indexOf(Math.max(...distances)));
      } else if (k === 'rings')
        select(Math.max(0, Math.min(n - 1, Math.round(((110 - Math.hypot(x - 166, y * h - 129)) * n) / 90))));
      else if (k === 'bubble') {
        const columns = Math.min(n, 4);
        select(Math.min(n - 1, Math.floor((y * h) / 82) * columns + Math.floor((x * columns) / 332)));
      } else if (k === 'body' || k === 'flow') return;
      else select(Math.max(0, Math.min(n - 1, Math.floor(y * n))));
    };
  }
  select(n - 1);
  root.append(box);
}
