import {
  achievements,
  wellnessExtra,
  weeklyView,
  splitView,
  effortView,
  surveyView,
  strengthView,
  testView,
  baselinePoints,
  racePlanner,
  raceBreakdown,
} from './insights.js';
import { pixel } from './pixels.js';
import { localDay } from '../core/training.js';
import {
  sum,
  positive,
  agreement,
  velocityStats,
  loadProfile,
  timeline,
  moving,
  raceStats,
  reference,
} from '../core/performance.js';

const fmt = (v, n = 2) => (Number.isFinite(v) ? String(+v.toFixed(n)) : '—');
const esc = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const time = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
const sprite = pixel;
const stats = (rows) =>
  '<div class="perf-stats">' + rows.map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('') + '</div>';
function head(root, title, sub, i) {
  root.innerHTML = `<div class="perf-head"><div><small>${sub}</small><h3>${title}</h3></div><button aria-label="切换像素伙伴" class="buddy">${sprite(i)}</button></div>`;
  root.querySelector('.buddy').onclick = (e) => {
    e.currentTarget.innerHTML = sprite(++i);
  };
}
function tabs(box, items, render) {
  const nav = document.createElement('div'),
    body = document.createElement('div');
  nav.className = 'perf-nav';
  body.className = 'perf-body';
  box.append(nav, body);
  for (const [i, name] of items.entries()) {
    const b = document.createElement('button');
    b.textContent = name;
    nav.append(b);
    b.onclick = () => {
      for (const el of nav.children) el.setAttribute('aria-pressed', String(el === b));
      body.replaceChildren();
      render(body, i);
    };
  }
  nav.firstChild.click();
}
function empty(box, text) {
  const p = document.createElement('p');
  p.className = 'perf-empty';
  p.textContent = text;
  box.append(p);
}
function plot(box, title, unit, points, options = {}) {
  const dots = points.filter((p) => Number.isFinite(p.y) && Number.isFinite(p.x));
  if (!dots.length) return empty(box, title + ' · 暂无记录');
  const section = document.createElement('section');
  section.className = 'perf-plot';
  const {
    bars = false,
    scatter = false,
    lines = [],
    trend,
    format = (v) => fmt(v),
    fromZero = bars,
  } = options;
  if (dots.length === 1 && !scatter && !bars && !lines.length) {
    const p = dots[0];
    section.classList.add('one-reading');
    section.innerHTML = '<div class="perf-title"><b></b><small></small></div><output></output>';
    section.querySelector('b').textContent = title;
    section.querySelector('small').textContent = p.label;
    section.querySelector('output').textContent = format(p.y) + ' ' + unit + (p.extra ? ' · ' + p.extra : '');
    box.append(section);
    return;
  }
  const ys = [
    ...dots.map((p) => p.y),
    ...dots.map((p) => p.second).filter(Number.isFinite),
    ...lines,
    ...(trend ? dots.map((p) => trend(p.x)) : []),
  ];
  const lo = Math.min(...ys, fromZero ? 0 : Infinity),
    hi = Math.max(...ys, fromZero ? 0 : -Infinity);
  const padding = hi === lo ? Math.max(1, Math.abs(lo) * 0.05) : (hi - lo) * 0.13;
  const min = fromZero
      ? lo
      : format === time
        ? Math.max(0, lo - padding)
        : lo - padding,
    max = hi + padding;
  const start = Math.min(...dots.map((p) => p.x)),
    end = Math.max(...dots.map((p) => p.x));
  const width = Math.min(26, 243 / dots.length);
  const X = (x) => (end === start ? 182 : 48 + ((x - start) / (end - start)) * 268),
    Y = (y) => 119 - ((y - min) / (max - min)) * 105;
  const coords = dots.map((p) => [X(p.x), Y(p.y)]);
  const axisLabel = (v) =>
    format === time
      ? time(Math.round(v))
      : Math.abs(v) >= 10000
        ? fmt(v / 1000, 1) + 'k'
        : fmt(v, Math.abs(max - min) < 0.1 ? 3 : 1);
  const grid = [min, (min + max) / 2, max]
    .map(
      (v) =>
        `<path d="M42 ${Y(v)}H326" stroke="var(--line)"/><text x="39" text-anchor="end" y="${Y(v) + 3}">${esc(axisLabel(v))}</text>`,
    )
    .join('');
  const line = (x1, y1, x2, y2) =>
    `<path d="M${X(x1)} ${Y(y1)} L${X(x2)} ${Y(y2)}" stroke="#e88c56" stroke-width="1.6" stroke-dasharray="4 3"/>`;
  const second = dots.filter((p) => Number.isFinite(p.second));
  const overlay = second.length
    ? `<polyline fill="none" points="${second.map((p) => [X(p.x), Y(p.second)]).join(' ')}" stroke="#a48bec" stroke-width="2"/>`
    : '';
  const markers = bars
    ? coords
        .map(
          ([x, y], i) =>
            `<rect x="${x - width / 2}" y="${Math.min(y, Y(0))}" width="${width}" height="${Math.abs(y - Y(0))}" rx="${Math.min(4, width / 2)}" fill="${dots[i].tone || 'var(--accent)'}"/>`,
        )
        .join('')
    : (scatter
        ? ''
        : `<polyline points="${coords.join(' ')}" stroke="var(--accent)" fill="none" stroke-width="2.2" stroke-linejoin="round"/>`) +
      coords
        .map(
          ([x, y]) =>
            `<circle cx="${x}" cy="${y}" r="${scatter ? 4 : 2.7}" fill="var(--accent)" stroke="var(--card)"/>`,
        )
        .join('');
  section.innerHTML = `<div class="perf-title"><b>${esc(title)}</b><small>${esc(unit)}</small></div><output></output><svg viewBox="0 0 340 146" role="img" aria-label="${esc(title)}">${grid}${lines.map((v) => line(start, v, end, v)).join('')}${trend ? line(start, trend(start), end, trend(end)) : ''}<g class="marks">${markers}${overlay}</g><circle class="focus" r="6" stroke="var(--accent)" fill="var(--card)" stroke-width="2.5"/>${bars && dots.length <= 6 && dots.every((p) => p.label.length <= 4) ? dots.map((p) => `<text x="${X(p.x)}" y="139" text-anchor="middle">${esc(p.label)}</text>`).join('') : `<text x="42" y="139">${esc(options.xTitle ? fmt(start) : dots[0].label)}</text><text x="186" text-anchor="middle" y="139">${options.xTitle || ''}</text><text text-anchor="end" x="324" y="139">${end === start ? '' : esc(options.xTitle ? fmt(end) : dots.at(-1).label)}</text>`}</svg>
 <input type="range" aria-label="${esc(title)} 数据点" min="0" max="${dots.length - 1}" value="${dots.length - 1}" ${dots.length === 1 ? 'hidden' : ''}>`;
  const svg = section.querySelector('svg'),
    ring = section.querySelector('.focus'),
    slider = section.querySelector('input');
  function select(i, active = false) {
    const p = dots[i];
    if (active) options.onSelect?.(p.x);
    ring.setAttribute('cx', coords[i][0]);
    ring.setAttribute('cy', coords[i][1]);
    const caption = p.label + '　' + format(p.y) + ' ' + unit + (p.extra ? ' · ' + p.extra : '');
    section.querySelector('output').textContent = caption;
    slider.value = i;
    slider.setAttribute('aria-valuetext', caption);
  }
  slider.oninput = () => select(+slider.value, true);
  svg.onpointerdown = (e) => {
    svg.setPointerCapture(e.pointerId);
    move(e);
  };
  function move(e) {
    const rect = svg.getBoundingClientRect(),
      x = (340 * (e.clientX - rect.left)) / rect.width,
      y = (146 * (e.clientY - rect.top)) / rect.height;
    const dist = coords.map(([a, b]) => Math.hypot(a - x, scatter ? b - y : 0));
    select(dist.indexOf(Math.min(...dist)), true);
  }
  svg.onpointermove = (e) => {
    if (e.buttons || (!options.onSelect && e.pointerType === 'mouse')) move(e);
  };
  select(title.includes('组别') ? dots.findIndex((d) => d.y === hi) : dots.length - 1);
  box.append(section);
}
function agreementPlot(box, values, refs) {
  const a = agreement(values, refs);
  if (!a) return empty(box, '逐次输入同组参考速度，单位 m/s。');
  box.insertAdjacentHTML(
    'beforeend',
    stats([
      ['偏差', fmt(a.bias, 3)],
      ['MAE', fmt(a.mae, 3)],
      ['RMSE', fmt(a.rmse, 3)],
    ]),
  );
  plot(
    box,
    'Bland–Altman · 差值',
    'm/s',
    a.pairs.map((p, i) => ({ ...p, label: '第 ' + (i + 1) + ' 次', extra: '参考 ' + fmt(p.ref, 3) })),
    { scatter: true, xTitle: '两者均值 m/s', lines: [0, a.bias, ...a.limits], format: (v) => fmt(v, 3) },
  );
  empty(
    box,
    '本机 − 参考 · ' +
      a.pairs.length +
      ' 对' +
      (a.limits.length ? ' · 95% 一致性界限 ' + a.limits.map((x) => fmt(x, 3)).join(' 至 ') + ' m/s' : ''),
  );
}
export function velocityPanel(box, reps, row, save, toast) {
  const values = reps.map((p) => p.speed),
    v = velocityStats(values);
  if (!v) return;
  const panel = document.createElement('section');
  panel.className = 'perf card';
  head(panel, '逐次表现', 'VELOCITY　/　垂直上升', 1);
  panel.insertAdjacentHTML(
    'beforeend',
    stats([
      ['最快 m/s', fmt(v.best)],
      ['末次速度损失', fmt(v.loss, 1) + '%'],
      ['变异系数 CV', v.cv == null ? '—' : fmt(v.cv, 1) + '%'],
    ]),
  );
  const p = reps[0];
  if (positive(p.fps) && positive(p.diameterCm))
    empty(
      panel,
      fmt(p.fps, 1) + ' fps · 片径 ' + fmt(p.diameterCm) + ' cm · 标尺 ' + fmt(p.radiusPx * 2, 1) + ' px',
    );
  tabs(panel, ['均速', '行程', '用时', '对照'], (body, i) => {
    if (i !== 3)
      return plot(
        body,
        ['向心均速', '垂直行程', '上升时间'][i],
        ['m/s', 'cm', 's'][i],
        reps.map((p, x) => ({
          x,
          y: [p.speed, p.distance * 100, p.seconds][i],
          label: '第 ' + (x + 1) + ' 次',
        })),
        { bars: true },
      );
    const ref = reference(row?.reference, reps);
    body.innerHTML = `<form class="perf-form"><label>参考设备<select><option>Metric VBT</option><option>位移传感器</option><option>其他</option></select></label><label>按顺序填写 ${reps.length} 次均速（m/s）<textarea required placeholder="用空格、逗号或换行分隔"></textarea></label><button class="btn primary">${save ? '保存并对照' : '本次对照'}</button><small role="status"></small></form><div></div>`;
    const form = body.firstChild,
      select = form.querySelector('select'),
      area = form.querySelector('textarea'),
      out = body.lastChild;
    if (ref) {
      select.value = ref.device;
      area.value = ref.values.join(' ');
      agreementPlot(out, values, ref.values);
    }
    form.oninput = () => {
      out.replaceChildren();
      form.lastChild.textContent = '';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const r = reference(
        {
          device: select.value,
          values: area.value
            .trim()
            .split(/[\s,，;；]+/)
            .map(Number),
        },
        reps,
      );
      if (!r) {
        form.lastChild.textContent = '请逐次对应，每个数值需大于 0 且不超过 5 m/s';
        return;
      }
      out.replaceChildren();
      agreementPlot(out, values, r.values);
      if (row && !save) {
        row.reference = r;
        toast('仅本次对照，可导出 CSV');
      }
      if (row && save) {
        try {
          await save([{ ...row, reference: r }]);
          row.reference = r;
          toast('对照已保存');
        } catch {
          toast('未能保存，请重试');
        }
      }
    };
  });
  box.prepend(panel);
}
const dated = (rows, get) => rows.map((r, x) => ({ x, y: get(r, x), label: r.day.slice(5) }));
function calendar(body, history) {
  const { days, streak, longest } = history;
  body.innerHTML =
    stats([
      ['记录日', days.filter((d) => d.sets + d.activities).length],
      ['连续至今', streak + ' 天'],
      ['最长连续', longest + ' 天'],
    ]) +
    '<div class="perf-title"><b>52 周运动日历</b><small>组数 + 活动次数</small></div><div class="cal-scroll"><div class="perf-cal"></div></div><output></output>';
  const grid = body.querySelector('.perf-cal'),
    out = body.querySelector('output');
  const select = (i) => {
    const d = days[i];
    const last = grid.querySelector('[tabindex="0"]');
    if (last) last.tabIndex = -1;
    grid.children[i].tabIndex = 0;
    grid.querySelector('[aria-current]')?.removeAttribute('aria-current');
    grid.children[i].setAttribute('aria-current', 'date');
    out.textContent = d.day + '　' + d.sets + ' 组 · ' + d.activities + ' 次活动 · ' + fmt(d.km) + ' km';
  };
  for (const [i, d] of days.entries()) {
    const b = document.createElement('button'),
      n = d.sets + d.activities;
    b.style.setProperty('--fill', (n ? Math.min(100, 28 + 12 * n) : 0) + '%');
    b.tabIndex = i === days.length - 1 ? 0 : -1;
    b.onkeydown = (e) => {
      const shift = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (shift) {
        e.preventDefault();
        grid.children[i + shift]?.focus();
      }
    };
    b.title = d.day + ' · ' + n + ' 项';
    b.setAttribute('aria-label', b.title);
    b.onclick = b.onfocus = () => select(i);
    grid.append(b);
  }
  select(days.length - 1);
  requestAnimationFrame(() => grid.parentElement?.scrollTo(grid.scrollWidth, 0));
}
function loading(body, state, history) {
  const recent = history.days.slice(-28);
  const kg = sum(recent.map((d) => d.kg)),
    loaded = sum(recent.map((d) => d.loaded));
  body.innerHTML = stats([
    ['近 28 天', sum(recent.map((d) => d.sets)) + ' 组'],
    ['负重组', loaded + ' 组'],
    ['总量 kg', fmt(kg, 1)],
  ]);
  if (!loaded) empty(body, '记录重量与次数后生成训练量，按每组 kg × 次数累加。');
  else {
    plot(
      body,
      '每日负重训练量',
      'kg',
      dated(recent, (d) => d.kg),
      { bars: true },
    );
    const baseline = recent[0].total - recent[0].kg;
    plot(
      body,
      '累计训练量',
      'kg',
      dated(recent, (d) => d.total - baseline),
      { fromZero: true },
    );
    const roll = moving(recent.map((d) => d.kg));
    plot(
      body,
      '指数加权 · 紫线为 7 天均值',
      'kg',
      dated(recent, (_, i) => roll[i].ewma).map((p, i) => ({
        ...p,
        second: roll[i].avg,
        extra: '7 天均值 ' + fmt(roll[i].avg, 1),
      })),
      { fromZero: true },
    );
  }
  if (history.adherence.length)
    plot(
      body,
      '本期计划 · 当日已做动作比例',
      '%',
      dated(history.adherence, (d) => d.percent),
      { bars: true },
    );
  const groups = ['warmup', 'normal', 'drop', 'failure', 'restPause', 'cluster'];
  const counts = groups.map(
    (k) =>
      state.logs.filter((l) => l.setType === k && l.day >= recent[0].day && l.day <= recent.at(-1).day)
        .length,
  );
  if (sum(counts))
    plot(
      body,
      '近 28 天组别分布',
      '组',
      counts.map((y, x) => ({ x, y, label: ['热身', '正式', '递减', '力竭', '暂停', '集群'][x] })),
      { bars: true },
    );
}
function velocityHistory(body, records) {
  const rows = records.filter((r) => r.speeds?.length && r.result?.valid !== false);
  if (!rows.length)
    return empty(body, '打开杠铃硬拉、深蹲或卧推的相机，开启杠铃片测速。记录不同负重后可查看速度曲线。');
  const select = document.createElement('select'),
    target = document.createElement('div');
  select.setAttribute('aria-label', '测速动作');
  for (const type of new Set(rows.map((r) => r.type)))
    select.add(new Option(rows.find((r) => r.type === type).label, type));
  body.append(select, target);
  select.onchange = () => {
    const group = rows.filter((r) => r.type === select.value).sort((a, b) => a.at - b.at);
    const { dots, intercept, slope, r2 } = loadProfile(group, select.value);
    target.replaceChildren();
    plot(
      target,
      '组内最快均速',
      'm/s',
      group.map((r, x) => ({
        x,
        label: localDay(r.at),
        y: velocityStats(r.speeds.map((p) => p.speed))?.best,
        extra: positive(r.weight) ? r.weight + ' kg' : '未记负重',
      })),
    );
    if (group.length > 1) {
      for (const [key, name, u] of [
        ['avg', '组内平均速度', 'm/s'],
        ['loss', '末次速度损失', '%'],
        ['cv', '组内速度变异系数', '%'],
      ]) {
        const series = group.map((r, x) => ({
          x,
          y: velocityStats(r.speeds.map((p) => p.speed))?.[key],
          label: localDay(r.at),
        }));
        if (series.some((p) => Number.isFinite(p.y))) plot(target, name, u, series);
      }
    }
    if (dots.length)
      plot(
        target,
        '负重—速度 · 各重量最快一次',
        'm/s',
        dots.map((p) => ({ ...p, label: p.x + ' kg' })),
        { scatter: true, xTitle: '负重 kg', trend: slope == null ? null : (x) => intercept + slope * x },
      );
    empty(
      target,
      slope == null
        ? '记录至少 3 个不同负重和不同速度后拟合。'
        : '斜率 ' + fmt(slope, 4) + ' m/s/kg · R² ' + fmt(r2, 3),
    );
    const refs = group.filter((r) => reference(r.reference, r.speeds));
    for (const device of new Set(refs.map((r) => r.reference.device))) {
      const selected = refs.filter((r) => r.reference.device === device);
      empty(target, device + ' · 同动作合并对照');
      agreementPlot(
        target,
        selected.flatMap((r) => r.speeds.map((p) => p.speed)),
        selected.flatMap((r) => r.reference.values),
      );
    }
  };
  select.onchange();
}
function activities(body, state, records) {
  const rows = state.activities
    .slice()
    .sort((a, b) => a.at - b.at)
    .map((a) => ({ ...a, day: localDay(a.at) }));
  splitView(body, rows.slice().reverse(), plot, stats, time);
  const timed = rows.filter((a) => positive(a.km) && positive(a.seconds));
  if (timed.length)
    plot(
      body,
      '活动均配速 · 含所有导入项目',
      '分/km',
      dated(timed, (a) => Math.round(a.seconds / a.km)),
      { format: time },
    );
  const heart = rows.filter((a) => positive(a.hr));
  if (heart.length)
    plot(
      body,
      '活动平均心率',
      'bpm',
      dated(heart, (a) => a.hr),
    );
  const runs = records
    .filter(
      (r) => (!r.kind || r.kind === 'run') && r.result?.quality?.sufficient !== false && positive(r.cadence),
    )
    .sort((a, b) => a.at - b.at);
  if (runs.length)
    plot(
      body,
      '视频步频',
      '步/分',
      runs.map((r, x) => ({ x, y: r.cadence, label: localDay(r.at) })),
    );
  if (!body.children.length) empty(body, '导入含距离、时长、心率的活动，或完成跑姿分析。');
}
const stations = ['滑雪机', '推雪橇', '拉雪橇', '波比跳远', '划船', '农夫行走', '负重弓步', '墙球'];
const wellness = [
  ['睡眠时长', 'h', 24],
  ['晨间静息心率', 'bpm', 250],
  ['HRV · rMSSD', 'ms', 500],
  ['体重', 'kg', 500],
  ['卧床时长', 'h', 24],
  ['体脂率', '%', 99.99],
];
function journal(body, state, mode, toast) {
  const race = mode === 'races',
    today = localDay(Date.now());
  const fields = race
    ? Array.from({ length: 16 }, (_, i) => [i % 2 ? stations[i >> 1] : '跑段 ' + (1 + i / 2), '秒', 86400])
    : wellness;
  const data = { ...state[mode] };
  body.innerHTML = `<details><summary>${race ? '记录 HYROX · 16 段' : '记录恢复指标'}</summary><form class="perf-form"><label>日期<input type="date" max="${today}" required value="${today}"></label><div class="perf-fields">${fields.map(([name, u, max]) => `<label>${name} · ${u}<input type="number" min="${race ? 1 : 0.01}" step="${race ? 1 : 0.01}" max="${max}" ${race ? 'required' : ''}></label>`).join('')}</div><div class="flex"><button class="btn primary">保存当日</button><button class="btn" type="button">删除当日</button></div></form></details><div></div>`;
  const form = body.querySelector('form'),
    [date, ...inputs] = form.querySelectorAll('input'),
    out = body.lastChild,
    remove = form.querySelector('[type=button]');
  date.onchange = () => {
    inputs.forEach((input, i) => (input.value = data[date.value]?.[i] ?? ''));
    remove.disabled = !data[date.value];
  };
  function render() {
    out.replaceChildren();
    date.onchange();
    const rows = Object.entries(data)
      .filter(
        ([day, v]) =>
          /^\d{4}-\d\d-\d\d$/.test(day) &&
          Array.isArray(v) &&
          (race ? v.length === 16 : v.length >= 4 && v.length <= fields.length) &&
          (!race || raceStats(v)),
      )
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, v]) => ({ day, v }));
    if (!rows.length)
      return empty(
        out,
        race
          ? '按顺序录入 8 个跑段与 8 个体能站，分段合计不含转换区。'
          : '可单独录入任一指标，按记录日期查看趋势。',
      );
    if (!race) {
      fields.forEach(([name, u], i) => {
        const list = rows.filter((r) => positive(r.v[i]));
        if (list.length)
          plot(
            out,
            name,
            u,
            baselinePoints(
              list.map((r) => ({ x: Date.parse(r.day) / 86400000, day: r.day, y: r.v[i], label: r.day })),
            ),
          );
      });
      wellnessExtra(out, rows, state, plot);
      return;
    }
    const selected = rows.find((r) => r.day === date.value) || rows.at(-1),
      s = raceStats(selected.v);
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', '比赛日期');
    for (const r of rows) pick.add(new Option(r.day, r.day));
    pick.value = selected.day;
    pick.onchange = () => {
      date.value = pick.value;
      render();
    };
    out.append(pick);
    out.insertAdjacentHTML(
      'beforeend',
      stats([
        ['分段合计', time(s.total)],
        ['跑段 CV', fmt(s.cv, 1) + '%'],
        ['后四段变化', fmt(s.fade, 1) + '%'],
      ]),
    );
    racePlanner(out, state, toast, selected.v, fields, plot, time);
    raceBreakdown(out, rows, selected, s, plot, time);
    const points = (arr) =>
      arr.map((y, x) => ({ x, y, label: fields[x][0], tone: x % 2 ? '#968ae8' : 'var(--accent)' }));
    plot(out, '跑段与体能站 · 不含转换', '分:秒', points(selected.v), { bars: true, format: time });
    plot(
      out,
      '跑段用时',
      '分:秒',
      s.runs.map((y, x) => ({ x, y, label: '跑段 ' + (x + 1) })),
      { format: time },
    );
    plot(out, '累计分段用时', '分:秒', points(s.cumulative), { format: time });
    if (rows.length > 1)
      plot(
        out,
        '相对个人分段最佳',
        '秒',
        points(selected.v.map((v, i) => v - Math.min(...rows.map((r) => r.v[i])))),
        { bars: true },
      );
  }
  function commit(values) {
    const next = { ...data };
    if (values) next[date.value] = values;
    else delete next[date.value];
    try {
      const current = JSON.parse(localStorage.getItem('achen.training')) || state;
      localStorage.setItem('achen.training', JSON.stringify({ ...current, [mode]: next }));
      if (values) data[date.value] = values;
      else delete data[date.value];
      state[mode] = next;
      render();
      body.firstChild.open = false;
      toast(values ? '已保存' : '已删除');
    } catch {
      toast('保存失败');
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = inputs.map((input) => input.valueAsNumber || null);
    if (!race && v[4] && v[0] > v[4]) return toast('睡眠时长不能超过卧床时长');
    if (!v.some(positive)) return toast('请填写至少一个指标');
    commit(v);
  };
  remove.onclick = () => {
    if (confirm('删除这一天的记录？')) commit(null);
  };
  render();
}
export function dashboard(root, state, records, toast, summary = false) {
  const panel = document.createElement('section');
  panel.className = 'perf card';
  head(
    panel,
    summary ? '训练量与执行率' : '表现中心',
    summary ? 'WORKLOAD　/　28 DAYS' : 'PERFORMANCE　/　LAB',
    summary ? 2 : 0,
  );
  const history = timeline(state);
  if (summary) loading(panel, state, history);
  else
    tabs(
      panel,
      ['本周', '训练量', '测速', '负荷', '活动', '力量', '测评', '日历', '恢复', '体感', 'HYROX', '成就'],
      (body, i) => {
        if (i === 0) weeklyView(body, state, history, toast, plot);
        if (i === 1) loading(body, state, history);
        if (i === 2) velocityHistory(body, records);
        if (i === 3) effortView(body, state, toast, plot, stats);
        if (i === 4) activities(body, state, records);
        if (i === 5) strengthView(body, state, plot, stats);
        if (i === 6) testView(body, records, plot);
        if (i === 7) calendar(body, history);
        if (i === 8 || i === 10) journal(body, state, i === 8 ? 'wellness' : 'races', toast);
        if (i === 11) achievements(body, state, history, records, toast, stats);
        if (i === 9) surveyView(body, state, toast, plot, stats);
      },
    );
  root.append(panel);
}

export function rhythmPanel(box, reps, jump) {
  if (!reps?.length) return;
  const el = document.createElement('details');
  el.className = 'perf rhythm';
  el.innerHTML = '<summary>分次节奏与角度</summary>';
  box.after(el);
  const row = (p, x, y) => ({
    x,
    y,
    label: '第 ' + (x + 1) + ' 次',
    extra: '去程 ' + fmt(p.up) + ' · 停留 ' + fmt(p.hold) + ' · 回程 ' + fmt(p.down) + ' s',
  });
  tabs(el, ['周期', '角度变化', '停留时间'], (body, i) => {
    plot(
      body,
      ['完整周期', '关节角度变化', '峰值停留'][i],
      ['s', '°', 's'][i],
      reps.map((p, x) => row(p, x, [p.up + p.hold + p.down, p.arc, p.hold][i])),
      { bars: true, onSelect: (x) => jump(reps[x].peak) },
    );
  });
}
