// Plot an overview in a fixed coordinate system. Raw values remain in the paged rows below.
const blue = '#006bc4',
  ink = '#1b263d',
  grid = '#dce3ea',
  orange = '#dd5435';
const colors = [blue, orange, '#18866f', '#8054a9', '#c08903', '#556175'];
const finite = Number.isFinite;
const compact = (n) => (Math.abs(n) > 99999 ? n.toExponential(1) : String(+n.toFixed(2)));
const extent = (values, withZero = false) => {
  let lo = withZero ? 0 : Infinity,
    hi = withZero ? 0 : -Infinity;
  for (const v of values)
    if (finite(v)) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  if (!finite(lo)) return [0, 1];
  if (hi === lo) return [lo - 1, hi + 1];
  return [lo, hi];
};
const median = (values) => {
  const list = values.slice().sort((a, b) => a - b);
  return (list[Math.floor(list.length / 2)] + list[Math.floor((list.length - 1) / 2)]) / 2;
};
const tau = Math.PI * 2;
const angle = (i, n) => (i * tau) / n - Math.PI / 2;
const shrink = (s, limit) => (String(s).length > limit ? String(s).slice(0, limit - 1) + '…' : String(s));

function paint(ctx, p, index, axes = []) {
  const { id, kind, data, labels } = p;
  const n = data.length;
  const values = data.map((r) => r[index + 1]);
  const xs = Array.from({ length: n }, (_, i) => i);
  const rect = (x, y, w, h, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  };
  const text = (s, x, y, align = 'left', color = ink, size = 10) => {
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px sans-serif';
    const limit = align === 'center' && x === 160 ? 26 : align === 'right' && x < 60 ? 8 : 14;
    ctx.fillText(shrink(s, limit), x, y);
  };
  const line = (x, y, tx, ty, color = grid, width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  };
  const arc = (x, y, r, a, b, color, width) => {
    ctx.beginPath();
    ctx.arc(x, y, r, a, b);
    if (width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
  };
  const dot = (x, y, color = blue, size = 3) => arc(x, y, size, 0, tau, color);
  const [, upper] = extent(values);
  rect(0, 0, 320, 200, '#fffdf5');
  if (!values.some(finite)) {
    text('没有该项读数', 160, 100, 'center');
    return;
  }
  // Concentric progress tracks for the week and a half gauge for single readings.
  if (['P22', 'E01'].includes(id)) {
    values.forEach((v, i) => {
      const r = 72 - i * 14;
      arc(88, 98, r, 0, tau, grid, 10);
      arc(88, 98, r, -tau / 4, tau * (Math.max(0, Math.min(v / 100, 1)) - 0.25), colors[i], 10);
      dot(180, 55 + i * 27, colors[i], 4);
      text(data[i][0] + ' ' + compact(v) + '%', 190, 59 + i * 27, 'left', ink, 11);
    });
    return;
  }
  if (kind === 'gauge') {
    const [, value, max] = data[0];
    arc(160, 145, 111, Math.PI, tau, grid, 20);
    arc(160, 145, 111, Math.PI, Math.PI * (1 + Math.max(0, Math.min(1, value / (max || 1)))), blue, 20);
    text(compact(value) + ' ' + (p.unit || ''), 160, 130, 'center', ink, 23);
    text('0', 49, 170, 'center');
    text(compact(max), 271, 170, 'center');
    return;
  }
  if (id === 'P01' || id === 'T33' || id === 'H13' || id === 'E05') {
    const radar = ['P01', 'T33'].includes(id) && axes.length;
    const count = id === 'E05' ? 52 : radar ? axes.length : n,
      limit = id === 'P01' || id === 'T33' ? 100 : Math.max(1, upper);
    const xy = (i, r) => [160 + Math.cos(angle(i, count)) * r, 100 + Math.sin(angle(i, count)) * r];
    for (const r of [18, 36, 54, 72]) arc(160, 100, r, 0, tau, grid, 1);
    for (let i = 0; i < count; i++) line(160, 100, ...xy(i, 72));
    const points = radar ? axes.map((label) => values[data.findIndex((r) => r[0] === label)]) : values;
    points.forEach((v, i) => {
      if (!finite(v) && !radar) return;
      const point = xy(id === 'E05' ? data[i][2] : i, ((v || 0) * 72) / limit);
      if (id === 'E05') {
        line(160, 100, ...point, blue, 3);
        return;
      }
      const j = (i + 1) % points.length;
      if (finite(v) && finite(points[j])) line(...point, ...xy(j, (points[j] * 72) / limit), blue, 2);
      if (finite(v)) dot(...point);
      const [x, y] = xy(i, 87);
      text(
        radar ? axes[i] : data[i][0],
        x,
        y + 4,
        x < 145 ? 'right' : x > 175 ? 'left' : 'center',
        finite(v) ? ink : '#7e8791',
        9,
      );
    });
    return;
  }
  if (kind === 'body') {
    // Map the same eleven selectable body regions to a front-facing pixel figure.
    const tint = (region) => {
      const value = data.find((r) => r[0] === region)?.[1];
      return !finite(value)
        ? '#dbe7f1'
        : value < 5
          ? '#78cfb1'
          : value < 20
            ? '#ffca57'
            : value < 50
              ? '#fa8f4b'
              : orange;
    };
    const block = (key, x, y, w, h) => {
      rect(x, y, w, h, ink);
      rect(x + 2, y + 2, w - 4, h - 4, tint(key));
    };
    block('头颈', 65, 9, 42, 38);
    rect(65, 9, 42, 8, ink);
    rect(61, 14, 12, 12, ink);
    rect(99, 14, 12, 12, ink);
    rect(76, 27, 5, 7, ink);
    rect(91, 27, 5, 7, ink);
    rect(82, 39, 8, 2, ink);
    block('肩', 48, 46, 76, 16);
    block('背', 61, 60, 50, 25);
    block('腰', 61, 83, 50, 13);
    block('髋', 61, 94, 50, 15);
    for (const side of [0, 1]) {
      const x = 61 + 28 * side;
      block('手臂', 46 + 66 * side, 60, 15, 42);
      block('大腿', x, 107, 22, 25);
      block('膝', x, 130, 22, 13);
      block('小腿', x, 141, 22, 27);
      block('踝', x, 166, 22, 12);
      block('足', x - 6 + 6 * side, 176, 28, 12);
    }
    const step = 166 / data.length;
    data.forEach(([name, v], i) => {
      const y = 16 + step * (i + 0.5);
      rect(167, y - 6, 10, 10, tint(name));
      text(name, 185, y + 3);
      text(compact(v), 294, y + 3, 'right');
    });
    return;
  }
  if (kind === 'rings') {
    const list = data.slice(-6),
      top = Math.max(...list.map((r) => r[1]));
    list.forEach(([year, v], i) => {
      const r = 79 - 12 * i;
      arc(88, 100, r, 0, tau, grid, 8);
      arc(88, 100, r, -tau / 4, tau * (v / top - 0.25), colors[i], 8);
      dot(185, 28 + i * 28, colors[i], 4);
      text(year + ' · ' + compact(v) + ' s', 195, 32 + i * 28);
    });
    return;
  }
  if (kind === 'flow') {
    const list = data.slice(-8).map(([name, v]) => [...name.split(' → '), v]);
    const total = list.reduce((sum, [a, b, v]) => sum + v, 0);
    const height = (v) => 120 * (v / total);
    const side = (col, x) => {
      const names = [...new Set(list.map((r) => r[col]))];
      let y = 10;
      return new Map(
        names.map((name, i) => {
          const h = height(list.filter((r) => r[col] === name).reduce((sum, r) => sum + r[2], 0));
          rect(x, y, 8, h, colors[i % colors.length]);
          text(name.slice(0, 6), col ? x + 12 : x - 5, y + h / 2 + 3, col ? 'left' : 'right', ink, 9);
          const start = y;
          y += h + 8;
          return [name, { y: start, color: colors[i % colors.length] }];
        }),
      );
    };
    const left = side(0, 71),
      right = side(1, 241);
    for (const [a, b, v] of list) {
      const l = left.get(a),
        r = right.get(b),
        w = height(v);
      const x0 = 79,
        x1 = 241;
      ctx.globalAlpha = 0.42;
      for (let i = 0; i < 54; i++) {
        const t = (i + 0.5) / 54;
        const y = l.y + (r.y - l.y) * t * t * (3 - 2 * t);
        rect(x0 + ((x1 - x0) * i) / 54, y, 3, w, l.color);
      }
      ctx.globalAlpha = 1;
      l.y += w;
      r.y += w;
    }
    if (n > 8) text('仅展示最近 8 项', 160, 196, 'center');
    return;
  }
  if (kind === 'bubble') {
    const list = data
        .slice()
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8),
      columns = Math.min(4, list.length);
    const rows = Math.ceil(list.length / columns),
      w = 314 / columns,
      h = 182 / rows;
    const maxRadius = Math.min(w / 2 - 6, h / 2 - 14, 58);
    list.forEach(([name, v], i) => {
      const x = 3 + w * (0.5 + (i % columns)),
        y = 3 + h * (0.5 + Math.floor(i / columns));
      const r = maxRadius * Math.sqrt(v / list[0][1]);
      dot(x, y, colors[i % colors.length], r);
      text(String(name).slice(0, 7), x, y + maxRadius + 13, 'center', ink, 10);
      if (r > 10) text(compact(v), x, y + 4, 'center', '#fff', 10);
    });
    if (n > 8) text('显示次数最多的 8 项', 160, 197, 'center');
    return;
  }
  if (kind === 'galaxy') {
    const max = Math.max(upper, 1);
    rect(0, 0, 320, 200, ink);
    for (let i = 0; i < 4; i++) arc(160, 93, 21 * (i + 1), 0, tau, '#2e415b', 1);
    values.forEach((v, i) => {
      const a = angle(i, Math.max(n / 3, 8)),
        r = 12 + Math.sqrt((i + 1) / n) * 70;
      dot(
        160 + Math.cos(a) * r,
        93 + Math.sin(a) * r,
        v ? '#8acfef' : '#4c627f',
        v ? 1 + (3.4 * v) / max : 1,
      );
    });
    text('由内向外 · 圆点越大负荷越高', 160, 194, 'center', '#fff', 9);
    return;
  }
  if (kind === 'small') {
    const max = Math.max(1, ...data.flatMap((r) => r.slice(1)));
    const h = 171 / n;
    data.forEach((r, i) => {
      const y = 7 + (i + 1) * h;
      text(r[0], 8, y - h / 2 + 4);
      r.slice(1).forEach((v, j) => {
        const height = ((h - 7) * v) / max;
        rect(92 + j * 13.5, y - height, 11, height, j === index ? blue : j % 2 ? '#edac6a' : '#8dc7e4');
      });
    });
    text(labels[index], 160, 193, 'center', blue);
    return;
  }
  if (['P21', 'E14', 'E03'].includes(id)) {
    const pad = (new Date(data[0][0] + 'T12:00:00').getDay() + 6) % 7;
    const w = 304 / Math.ceil((n + pad) / 7);
    values.forEach((v, i) => {
      const x = 8 + Math.floor((i + pad) / 7) * w,
        y = 31 + ((i + pad) % 7) * 19;
      if (!v) rect(x, y, w - 1, 17, grid);
      else {
        rect(x, y, w - 1, 17, 'rgba(0,104,200,' + (0.22 + (0.78 * v) / Math.max(upper, 1)) + ')');
      }
    });
    text(data[0][0], 8, 16);
    text(data[n - 1][0], 312, 16, 'right');
    text('按周排列 · 颜色越深数值越高', 160, 186, 'center');
    return;
  }
  if (['T20', 'T32', 'H04', 'P04', 'H23'].includes(id)) {
    const slice = id === 'T32' ? labels.map((l) => data.find((r) => r[0] === l) || [l]) : data.slice(-16),
      h = 161 / slice.length,
      w = 221 / labels.length;
    const ranges = labels.map((_, i) => extent(slice.map((r) => r[i + 1])));
    labels.forEach((label, j) =>
      text(
        labels.length > 6 ? String(j + 1) : label,
        92 + w * (j + 0.5),
        11,
        'center',
        j === index ? blue : ink,
        8,
      ),
    );
    slice.forEach((r, i) => {
      text(r[0], 4, 20 + (i + 0.5) * h, 'left', ink, Math.min(10, h - 2));
      labels.forEach((l, j) => {
        const v = r[j + 1],
          [low, high] = ranges[j];
        const intensity = Math.min(1, id === 'T32' ? Math.abs(v) : (v - low) / (high - low));
        let color = 'rgba(0,104,200,' + (0.16 + 0.84 * intensity) + ')';
        if (id === 'P04') color = v < -1.5 ? orange : v < -0.5 ? '#eeb52a' : '#319c82';
        if (id === 'H23' || id === 'T32')
          color =
            ((id === 'H23' ? v > 0 : v < 0) ? 'rgba(225,80,38,' : 'rgba(0,104,200,') +
            (0.15 + 0.85 * Math.min(1, Math.abs(v))) +
            ')';
        rect(92 + j * w, 17 + i * h, w - 1, h - 1, finite(v) ? color : grid);
      });
    });
    const legend =
      id === 'T32'
        ? '橙色负相关 · 蓝色正相关 · 灰色缺数据'
        : id === 'H23'
          ? '蓝色更快 · 橙色更慢'
          : '最近 ' + slice.length + ' 行 · 第 ' + (index + 1) + ' 列 ' + labels[index];
    text(legend, 160, 194, 'center');
    return;
  }
  if (['box', 'density'].includes(kind)) {
    const list = data.slice(-7),
      [low, high] = extent(list.flatMap((r) => [r[1], r[5]])),
      h = 162 / list.length;
    const X = (v) => 93 + (212 * (v - low)) / (high - low);
    list.forEach((r, i) => {
      const y = 12 + (i + 0.5) * h;
      const [, min, q1, mid, q3, max, ...raw] = r;
      text(r[0], 4, y + 3);
      line(X(min), y, X(max), y, ink);
      rect(X(q1), y - 7, Math.max(1, X(q3) - X(q1)), 14, '#9ecff7');
      line(X(mid), y - 10, X(mid), y + 10, ink, 2);
      raw.forEach((v, k) => {
        if (finite(v))
          dot(
            X(v),
            y - 4 + (k % 5) * 2,
            v < q1 - 1.5 * (q3 - q1) || v > q3 + 1.5 * (q3 - q1) ? orange : blue,
            1.5,
          );
      });
    });
    text(compact(low), 93, 192);
    text(compact(high), 305, 192, 'right');
    return;
  }
  if (kind === 'bullet') {
    const [, v, a, b, c] = data[0],
      X = (x) => 16 + (x * 286) / Math.max(v, c, 1);
    rect(16, 70, 286, 46, grid);
    rect(X(a), 70, X(b) - X(a), 46, '#7bc7fd');
    line(X(c), 63, X(c), 122, orange, 3);
    rect(16, 85, X(v) - 16, 14, ink);
    text('实际 ' + compact(v), 16, 51);
    text('P95 ' + compact(c), 302, 51, 'right', orange);
    text('P40–60  ' + compact(a) + ' 至 ' + compact(b), 160, 153, 'center', blue, 13);
    return;
  }
  if (kind === 'stack' || kind === 'timeline') {
    const list = data.slice(-8),
      h = 155 / list.length,
      max = Math.max(1, ...list.map((r) => r.slice(1).reduce((a, b) => a + b, 0)));
    list.forEach((r, i) => {
      const y = 14 + i * h;
      let x = 98;
      text(String(r[0]).slice(0, 10), 4, y + h / 2 + 3);
      labels.forEach((l, j) => {
        const w = (r[j + 1] / max) * 210;
        if (kind !== 'timeline' || j) rect(x, y + 2, w, h - 4, colors[j % colors.length]);
        x += w;
      });
    });
    dot(15, 184, colors[index % colors.length]);
    text(labels[index], 23, 188);
    return;
  }
  const scatter = kind === 'scatter' || kind === 'phase' || id === 'T30';
  const columns =
    kind === 'channels' || labels.length > 6 || ['T04', 'H15', 'E07'].includes(id)
      ? [index]
      : labels.map((_, i) => i);
  const bars =
    kind === 'bar' || kind === 'waterfall' || ['E02', 'P02', 'P24', 'H01', 'T18', 'E07', 'T40'].includes(id);
  const Xvalues = scatter ? data.map((r) => r[id === 'T30' ? 2 : 1]) : xs;
  const Yvalues = scatter
    ? data.map((r) => r[id === 'T30' ? 1 : 2])
    : data.flatMap((r) => columns.map((j) => r[j + 1]));
  const [x0, x1] = extent(Xvalues),
    [y0, y1] = extent(id === 'T30' ? data.flatMap((r) => [r[1], r[4], r[5]]) : Yvalues, bars);
  const X = (x) => 53 + ((x - x0) / (x1 - x0)) * 251;
  const Y = (y) => 162 - ((y - y0) / (y1 - y0)) * 128;
  [y0, (y0 + y1) / 2, y1].forEach((v) => {
    line(50, Y(v), 314, Y(v));
    text(compact(v), 41, Y(v) + 3, 'right');
  });
  if (y0 < 0 && y1 > 0) line(50, Y(0), 314, Y(0), ink);
  if (scatter) {
    const xi = id === 'T30' ? 1 : 0,
      yi = id === 'T30' ? 0 : 1;
    text(labels[yi] + ' ↑', 8, 16);
    text(labels[xi] + ' →', 312, 16, 'right');
    text(compact(x0), 53, 184);
    text(compact(x1), 304, 184, 'right');
    if (id === 'T37' || id === 'H08') {
      const cx = id === 'H08' ? 0 : median(Xvalues),
        cy = id === 'H08' ? 0 : median(Yvalues);
      line(X(cx), 34, X(cx), 162, ink);
      line(53, Y(cy), 304, Y(cy), ink);
    }
    if (id === 'T30')
      for (const j of [3, 4, 5]) line(53, Y(data[0][j]), 304, Y(data[0][j]), j === 3 ? blue : orange);
    data.forEach((r, i) => {
      if (i && kind === 'phase')
        line(X(Xvalues[i - 1]), Y(Yvalues[i - 1]), X(Xvalues[i]), Y(Yvalues[i]), '#9ecff7');
      dot(X(Xvalues[i]), Y(Yvalues[i]), r[0] === '我' ? orange : blue, r[0] === '我' ? 5 : 2.5);
    });
    return;
  }
  text(data[0][0], 42, 186);
  if (n > 1) text(data[n - 1][0], 310, 186, 'right');
  dot(16, 12, blue);
  text(labels[index], 24, 16);
  const step = Math.ceil(n / 480);
  if (step > 1) text('概览 · 每 ' + step + ' 点', 310, 16, 'right');
  for (const j of [...columns.filter((j) => j !== index), index]) {
    const selected = j === index,
      c = selected ? blue : '#9baab9';
    let prev = null;
    for (let i = 0; i < n; i += step) {
      const v = data[i][j + 1];
      if (!finite(v)) {
        prev = null;
        continue;
      }
      const x = X(i),
        y = Y(v);
      if (bars) {
        if (!selected) continue;
        const other = kind === 'waterfall' ? Y(data[i][index ? 1 : 2]) : Y(0);
        const w = Math.min(16, 180 / n);
        rect(
          x - w / 2,
          Math.min(y, other),
          w,
          Math.max(0.6, Math.abs(y - other)),
          y <= other ? blue : orange,
        );
      } else {
        if (prev) {
          if (kind === 'step') line(prev.x, prev.y, x, prev.y, c, selected ? 2 : 1);
          line(kind === 'step' ? x : prev.x, prev.y, x, y, c, selected ? 2 : 1);
        }
        if (n <= 20 || !prev) dot(x, y, c, selected ? 3 : 2);
        prev = { x, y };
      }
    }
  }
}
module.exports = { paint };
