import {displayedContact} from '../core/supportReview.js';
import { localDay } from '../core/training.js';
import { sum, positive, velocityStats } from '../core/performance.js';
import {
  standardized,
  racePlan,
  composition,
  correlation,
  heatRows,
  weekly,
  loadTrend,
  exerciseSeries,
  splitReport,
  rollingBaseline,
  percentile,
  average,
} from '../core/insights.js';
import { pixel, partner } from './pixels.js';
const number = (v, n = 1) => (Number.isFinite(v) ? String(+v.toFixed(n)) : '—');
const fields = ['里程', '训练组', '计时分钟', '记录日'];
const units = ['km', '组', '分钟', '天'];
const ringColors = ['#fa5269', '#18b587', '#4593ff', '#a476ef'];
function persist(state, key, value, toast) {
  try {
    const current = JSON.parse(localStorage.getItem('achen.training')) || state;
    localStorage.setItem('achen.training', JSON.stringify({ ...current, [key]: value }));
    state[key] = value;
    toast('已保存');
    return true;
  } catch {
    toast('保存失败，请检查可用存储空间');
    return false;
  }
}
function picker(body, labels, render) {
  const select = document.createElement('select'),
    out = document.createElement('div');
  select.setAttribute('aria-label', '选择分析对象');
  labels.forEach((name, i) => select.add(new Option(name, i)));
  body.append(select, out);
  select.onchange = () => {
    out.replaceChildren();
    render(out, +select.value);
  };
  select.onchange();
}
const dated = (rows, get) =>
  rows.map((r, i) => ({ x: Date.parse(r.day) / 86400000, y: get(r, i), label: r.day }));
const note = (el, text) => {
  const p = document.createElement('p');
  p.className = 'perf-empty';
  p.textContent = text;
  el.append(p);
};
function goalList(state) {
  return fields.map((_, i) => (positive(state.goals?.[i]) ? state.goals[i] : [15, 20, 60, 3][i]));
}
function rings(now, goals) {
  const arcs = now
    .map((n, i) => {
      const r = 55 - 12 * i,
        dash = Math.min(1, n / goals[i]) * 100;
      return `<circle r="${r}" stroke="var(--edge)" opacity=".22"/><circle r="${r}" stroke="${ringColors[i]}" class="goal-stroke" pathLength="100" stroke-dasharray="${dash} 100" stroke-linecap="${n ? 'round' : 'butt'}"/>`;
    })
    .join('');
  return `<svg class="goal-rings" aria-hidden="true" viewBox="-64 -64 128 128"><g transform="rotate(-90)" fill="none" stroke-width="9">${arcs}</g></svg>`;
}
export function weekHeader(state, history) {
  const { current } = weekly(history.days);
  return `<button class="week-peek" type="button">${rings(current, goalList(state))}<span><small>本周里程</small><b>${number(current[0])} km</b></span><span><small>训练组</small><b>${current[1]} 组</b></span><span><small>计时</small><b>${number(current[2])} 分</b></span><i>›</i></button>`;
}
export function weeklyView(body, state, history, toast, plot) {
  const goals = goalList(state),
    { current, prev, days } = weekly(history.days);
  body.innerHTML = `<section class="goal-board"><div class="goal-art">${rings(current, goals)}${pixel(partner())}</div><div>${fields.map((k, i) => `<div class="goal-line"><i style="background:${ringColors[i]}"></i>${k}<strong>${number(current[i])}</strong><small> / ${goals[i]}</small></div>`).join('')}</div></section><details class="goal-form"><summary>编辑每周目标</summary><form class="perf-form"><div class="perf-fields">${fields.map((name, i) => `<label>${name} · ${units[i]}<input type="number" required min="${i ? 1 : 0.1}" max="${i === 3 ? 7 : 10000}" step="${i ? 1 : 0.1}" value="${goals[i]}"></label>`).join('')}</div><button class="btn primary">保存目标</button></form></details>`;
  body.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const next = [...e.currentTarget.querySelectorAll('input')].map((x) => x.valueAsNumber);
    if (persist(state, 'goals', next, toast)) {
      weeklyView(body, state, history, toast, plot);
      const peek = document.querySelector('.week-peek .goal-rings');
      if (peek) peek.outerHTML = rings(current, next);
    }
  };
  const list = document.createElement('div');
  list.className = 'range-list';
  list.innerHTML =
    '<b>本周与上周同期</b>' +
    fields
      .map(
        (name, i) =>
          `<div><span>${name}</span><em style="--v:${100 * Math.min(1, current[i] / goals[i])}%;--tone:${ringColors[i]}"></em><b>${current[i] > prev[i] ? '+' : ''}${number(current[i] - prev[i])} ${units[i]}</b></div>`,
      )
      .join('');
  body.append(list);
  note(body, '周一至今 · 彩条为目标进度，右侧为较上周同期的变化。');
  plot(
    body,
    '按日记录 · 训练组',
    '组',
    dated(days, (d) => d.sets),
    { bars: true },
  );
}
function renderDiary(body, state, key, fields, draw, toast) {
  const today = localDay(Date.now()),
    load = key === 'effort';
  body.innerHTML = `<details><summary>${load ? '记录每日负荷' : '记录五项主观状态'}</summary><form class="perf-form"><label>日期<input type="date" required max="${today}" value="${today}"></label><div class="perf-fields">${fields.map(([label, max]) => `<label>${label}<input type="number" min="1" max="${max}" step="1" required></label>`).join('')}</div>
 <small>${load ? '训练分钟 × 当日整体用力程度。休息日单独记录，缺失日保持空白。' : '每项 1 至 7 分，分数越高表示感受越差。'}</small>
 <button class="btn primary">保存当日</button>${load ? '<button type="button" data-restday class="btn">记为休息日</button>' : ''}<button type="button" class="btn" data-remove-day>删除当日</button></form></details><div></div>`;
  const form = body.querySelector('form'),
    [date, ...inputs] = form.querySelectorAll('input'),
    out = body.lastChild;
  const remove = form.querySelector('[data-remove-day]');
  date.onchange = () => {
    const row = state[key]?.[date.value];
    inputs.forEach((input, i) => (input.value = row?.[i] || ''));
    remove.disabled = !row;
  };
  function render() {
    date.onchange();
    out.replaceChildren();
    draw(out, state[key] || {});
  }
  function save(v) {
    if (!date.reportValidity()) return;
    const next = { ...state[key] };
    if (v) next[date.value] = v;
    else delete next[date.value];
    if (persist(state, key, next, toast)) {
      render();
      body.firstChild.open = false;
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    save(inputs.map((el) => el.valueAsNumber));
  };
  if (load) form.querySelector('[data-restday]').onclick = () => save([0, 0]);
  remove.onclick = () => {
    if (confirm('删除所选日期的记录？')) save(null);
  };
  render();
}
export function effortView(body, state, toast, plot, stats) {
  renderDiary(
    body,
    state,
    'effort',
    [
      ['训练分钟', 1440],
      ['主观用力 1–10', 10],
    ],
    (out, diary) => {
      const rows = loadTrend(diary);
      if (!rows.length) return note(out, '填写训练时长与用力程度，连续 7 天可看单调性，28 天可看负荷比。');
      const latest = rows.at(-1),
        seq = rows.slice(-latest.count),
        last = seq.slice(-7);
      out.innerHTML = stats([
        ['最近负荷', number(latest.value)],
        ['连续记录', latest.count + ' 天'],
        ['7 / 28 天比', number(latest.ratio, 2)],
      ]);
      const p95 = percentile(
        seq.slice(-29, -1).map((r) => r.value),
        0.95,
      );
      if (positive(p95) && seq.length >= 8) {
        out.insertAdjacentHTML(
          'beforeend',
          `<div class="range-list"><b>最近一天与此前 ${Math.min(28, seq.length - 1)} 天 P95</b><div><span>${latest.day.slice(5)}</span><em style="--v:${Math.min(100, (100 * latest.value) / p95)}%;--tone:#548cff"></em><b>${number(latest.value)} / ${number(p95)}</b></div></div>`,
        );
      }
      plot(
        out,
        '每日训练负荷',
        'AU',
        dated(rows.slice(-28), (r) => r.value),
        { bars: true },
      );
      if (seq.length >= 7) {
        out.insertAdjacentHTML(
          'beforeend',
          stats([
            ['7 日总量', number(sum(last.map((r) => r.value)))],
            ['单调性', number(latest.mono, 2)],
            ['应变', number(latest.strain)],
          ]),
        );
        for (const [key, title] of [
          ['mono', '7 日单调性'],
          ['strain', '7 日应变'],
          ['ratio', '急慢性负荷比'],
        ]) {
          const valid = seq.filter((r) => Number.isFinite(r[key])).slice(-84);
          if (valid.length)
            plot(
              out,
              title,
              key === 'strain' ? 'AU' : '',
              dated(valid, (r) => r[key]),
            );
        }
      }
      if (seq.length >= 42) {
        const recent = seq.slice(-364);
        plot(
          out,
          '长期与短期负荷 · 紫线为 7 天',
          'AU',
          dated(recent, (r) => r.ctl).map((p, i) => ({
            ...p,
            second: recent[i].atl,
            extra: '短期 ' + number(recent[i].atl),
          })),
        );
        plot(
          out,
          '负荷平衡 · 长期减短期',
          'AU',
          dated(recent.slice(-28), (r) => r.balance),
          { bars: true },
        );
      }
      note(out, 'AU = 分钟 × 主观用力。7 / 28 天比按连续日期均值计算。连续 42 天显示长期与短期指数趋势。');
    },
    toast,
  );
}
export function surveyView(body, state, toast, plot, stats) {
  const labels = ['睡眠差', '疲劳', '压力', '酸痛', '情绪低落'];
  renderDiary(
    body,
    state,
    'feelings',
    labels.map((k) => [k, 7]),
    (out, data) => {
      const rows = Object.entries(data)
        .filter(([, a]) => Array.isArray(a) && a.length === 5 && a.every((v) => v >= 1 && v <= 7))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, a]) => ({ day, a }));
      if (!rows.length) return note(out, '记录睡眠、疲劳、压力、酸痛与情绪，追踪自己的感受变化。');
      const last = rows.at(-1);
      out.innerHTML = stats([
        ['最新记录', last.day.slice(5)],
        ['感受合计', sum(last.a) + ' / 35'],
        ['最近 7 次均值', number(average(rows.slice(-7).map((r) => sum(r.a))))],
      ]);
      plot(
        out,
        '五项感受 · 越高越差',
        '分',
        last.a.map((y, x) => ({ x, y, label: labels[x] })),
        { bars: true },
      );
      picker(out, ['总分', ...labels], (target, i) =>
        plot(
          target,
          '主观感受 · ' + ['总分', ...labels][i],
          '分',
          dated(rows, (r) => (i ? r.a[i - 1] : sum(r.a))),
        ),
      );
    },
    toast,
  );
}
export function strengthView(body, state, plot, stats) {
  const groups = exerciseSeries(state);
  if (!groups.length) return note(body, '记录带重量和次数的训练组后，可按动作查看最大负重、组数和训练量。');
  picker(
    body,
    groups.map((r) => r.name),
    (out, i) => {
      const rows = groups[i].days,
        last = rows.at(-1);
      out.innerHTML = stats([
        ['最高 kg', number(Math.max(...rows.map((d) => d.best)))],
        ['最近组数', last.sets],
        ['最近次数', last.reps],
      ]);
      for (const [key, title, unit] of [
        ['best', '每日最大负重', 'kg'],
        ['volume', '动作训练量', 'kg'],
        ['reps', '完成总次数', '次'],
        ['relative', '最大负重 / 当日体重', '倍'],
      ]) {
        const list = rows.filter((d) => positive(d[key]));
        if (list.length)
          plot(
            out,
            title,
            unit,
            dated(list, (d) => d[key]),
            { bars: key === 'volume' || key === 'reps' },
          );
      }
      note(out, '不含热身组。恢复页有同日体重时显示相对负重。');
    },
  );
}
export function testView(body, records, plot) {
  const items = records
    .filter(
      (r) => r.result?.valid !== false && r.result?.quality?.sufficient !== false && Number.isFinite(r.score),
    )
    .sort((a, b) => a.at - b.at);
  if (!items.length) return note(body, '完成动作测试或跑姿分析后，按项目与机位对比每次测评。');
  const groups = new Map();
  for (const r of items) {
    const key = (r.type || 'run') + '|' + r.view;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const rows = [...groups.values()];
  picker(
    body,
    rows.map(
      (g) =>
        (g[0].kind === 'test' ? g[0].label : '跑姿') +
        ' · ' +
        ({ sagittal: '侧面', frontal: '正面', oblique: '斜面' }[g[0].view] || '其他机位'),
    ),
    (target, i) => {
      const group = rows[i],
        metrics = new Map();
      function add(name, unit, r, y) {
        if (!Number.isFinite(y)) return;
        const key = name + ' ' + unit;
        if (!metrics.has(key)) metrics.set(key, { name, unit, dots: [] });
        metrics.get(key).dots.push({ label: localDay(r.at), y, x: metrics.get(key).dots.length });
      }
      for (const r of group) {
        add('评分', '分', r, r.score);
        if (r.kind === 'test') {
          for (const m of r.result?.metrics || []) add(m.label || m.key, m.unit || '', r, m.value);
        } else {
          add('步频', '步/分', r, r.cadence);
          add('膝负荷指数', '', r, r.kli);
          add('提示数量', '项', r, r.faults);
          const m = r.result?.metrics || {};
          for (const [key, title, unit] of [
            ['contactTimeMs', '触地时间', 'ms'],
            ['strideMs', '同侧步态周期', 'ms'],
            ['vertOscCm', '垂直振幅', 'cm'],
            ['overstridePct', '落点相对位置', '%'],
            ['kneeFlexTD', '触地膝屈曲', '°'],
            ['kneeFlexPeakStance', '支撑期峰值膝屈曲', '°'],
            ['trunkLeanTD', '触地躯干前倾', '°'],
            ['footStrikeAngle', '着地足角', '°'],
            ['valgusDeg', '膝内扣', '°'],
            ['pelvicDropDeg', '骨盆下降', '°'],
            ['hipExtensionTO', '离地髋角', '°'],
            ['asymPct', '双侧差异', '%'],
            ['strideLenM', '估计步幅', 'm'],
            ['speedMs', '速度记录', 'm/s'],
          ])
            add(title, unit, r, key==='contactTimeMs'?displayedContact(r.result):m[key]);
          if (Number.isFinite(m.dutyFactor)) add('支撑期占比', '%', r, m.dutyFactor * 100);
          const side = r.result?.perSide;
          if (positive(side?.left?.contactTimeMs) && positive(side?.right?.contactTimeMs)) {
            const l = side.left.contactTimeMs,
              u = side.right.contactTimeMs;
            add('双侧触地时间不对称', '%', r, (100 * Math.abs(l - u)) / Math.max(l, u));
          }
        }
      }
      const series = [...metrics.values()];
      const grid = document.createElement('div');
      grid.className = 'reading-list';
      const chart = document.createElement('div');
      target.append(chart, grid);
      for (const [i, { name, unit, dots }] of series.entries()) {
        const b = document.createElement('button');
        b.innerHTML = '<span></span><b></b><small></small>';
        b.firstChild.textContent = name;
        b.children[1].textContent = number(dots.at(-1).y, 2) + ' ' + unit;
        const diff = dots.length > 1 ? dots.at(-1).y - dots.at(-2).y : null;
        b.lastChild.textContent =
          (diff === null ? '仅 1 次' : '较前次 ' + (diff > 0 ? '+' : '') + number(diff, 2)) +
          ' · ' +
          dots.at(-1).label.slice(5);
        b.onclick = () => {
          for (const el of grid.children) el.setAttribute('aria-pressed', String(el === b));
          chart.replaceChildren();
          plot(chart, name, unit, dots);
          if (chart.getBoundingClientRect().bottom < 100) chart.scrollIntoView({ block: 'center' });
        };
        grid.append(b);
        if (!i) b.click();
      }
    },
  );
}
export function splitView(body, activities, plot, stats, time) {
  const list = activities.filter((a) => a.splits?.length);
  if (!list.length) {
    if (activities.length) note(body, '重新导入原始 GPX、TCX 或 FIT 可补全公里分段。');
    return;
  }
  picker(
    body,
    list.map((a) => a.day + ' · ' + a.name),
    (out, i) => {
      const rows = list[i].splits.filter((r) => positive(r.seconds) && positive(r.meters));
      const { cv, drift, fade } = splitReport(rows);
      const pct = (v) => (Number.isFinite(v) ? number(v) + '%' : '—');
      out.innerHTML = stats([
        ['配速 CV', pct(cv)],
        ['后半变化', pct(fade)],
        ['速度心率解耦', pct(drift)],
      ]);
      const points = rows.map((r, x) => ({
        x,
        label: '第 ' + (x + 1) + ' 段',
        y: Math.round((1000 * r.seconds) / r.meters),
        extra: number(r.meters) + ' m',
      }));
      plot(out, '公里分段配速', '分/km', points, { bars: true, format: time });
      if (rows.some((r) => positive(r.hr)))
        plot(
          out,
          '分段心率',
          'bpm',
          points.map((p, x) => ({ ...p, y: rows[x].hr })),
        );
      note(out, '比较仅使用完整公里段，奇数段略去中段。解耦为前后半程速度与心率之比的相对下降。');
    },
  );
}
export function raceBreakdown(out, rows, selected, s, plot, time) {
  const fraction = (100 * s.runTime) / s.total;
  out.insertAdjacentHTML(
    'beforeend',
    `<div class="race-bar"><b>分段构成</b><div><i style="width:${fraction}%"></i></div><span>跑段 ${time(s.runTime)} · ${number(fraction)}%　体能站 ${time(s.stationTime)} · ${number(100 - fraction)}%</span></div>`,
  );
  const stations = ['滑雪机', '推雪橇', '拉雪橇', '跳远', '划船', '农夫行走', '弓步', '墙球'];
  plot(
    out,
    '体能站耗时排序',
    '分:秒',
    s.stations
      .map((y, i) => ({ y, label: stations[i] }))
      .sort((a, b) => b.y - a.y)
      .map((r, x) => ({ ...r, x })),
    { bars: true, format: time },
  );
  if (rows.length > 1) {
    raceHeatmap(out, rows, time);
    const fastest = rows.reduce((a, b) => (sum(a.v) < sum(b.v) ? a : b));
    let delta = 0;
    plot(
      out,
      '与总用时最佳场次的累计差',
      '秒',
      selected.v.map((y, x) => ({ x, y: (delta += y - fastest.v[x]), label: '第 ' + (x + 1) + ' 段' })),
      { lines: [0] },
    );
    plot(
      out,
      '分段总时长趋势',
      '分:秒',
      dated(rows, (r) => sum(r.v)),
      { format: time },
    );
  }
}
export function baselinePoints(list) {
  return list.map((p, i) => {
    const second = rollingBaseline(list, i);
    return { ...p, second, extra: second ? '此前 60 天中位数 ' + number(second) : '' };
  });
}
export function wellnessExtra(out, rows, state, plot) {
  for (const [key, title, unit] of [
    ['efficiency', '睡眠效率', '%'],
    ['fat', '脂肪量', 'kg'],
    ['lean', '去脂体重', 'kg'],
  ]) {
    const dots = dated(rows, (r) => composition(r.v)[key]).filter((p) => positive(p.y));
    if (dots.length) plot(out, title, unit, dots);
  }
  if (rows.length >= 8) note(out, '紫线为此前 60 天内的个人中位数，至少需要 7 条同项记录。');
  recoveryMap(out, rows);
  const lag = Array.from({ length: 8 }, (_, x) => {
    const pairs = rows.slice(-90).map(({ day, v }) => {
      const d = new Date(day + 'T12:00:00');
      d.setDate(d.getDate() - x);
      const a = state.effort?.[localDay(d)];
      return [a ? a[0] * a[1] : null, v[2]];
    });
    return { x, y: correlation(pairs), label: x ? '前 ' + x + ' 天' : '同日' };
  });
  if (lag.some((p) => Number.isFinite(p.y))) plot(out, '训练负荷与 HRV · 滞后天数', 'r', lag, { bars: true });
  const labels = ['睡眠', '静息心率', 'HRV', '体重', '前日负荷'];
  const values = rows.map((r) => {
    const d = new Date(r.day + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    const effort = state.effort?.[localDay(d)];
    return [...r.v.slice(0, 4), effort ? effort[0] * effort[1] : null];
  });
  if (values.length < 7) return;
  const grid = document.createElement('section');
  grid.className = 'cor-grid';
  grid.innerHTML = '<b>指标相关性</b><small>近 90 次记录 · Pearson r</small><div></div><output></output>';
  const cells = grid.querySelector('div');
  cells.append(document.createElement('span'));
  const short = ['睡眠', '静息', 'HRV', '体重', '负荷'];
  short.forEach((k) => {
    const el = document.createElement('span');
    el.textContent = k;
    cells.append(el);
  });
  labels.forEach((name, i) => {
    const label = document.createElement('span');
    label.textContent = short[i];
    cells.append(label);
    labels.forEach((other, j) => {
      const pairs = values
          .slice(-90)
          .map((a) => [a[i], a[j]])
          .filter((p) => p.every(Number.isFinite)),
        r = correlation(pairs);
      const b = document.createElement('button');
      b.textContent = number(r, 2);
      b.style.background =
        r === null
          ? 'var(--card2)'
          : `color-mix(in srgb,${r < 0 ? '#ff8b64' : '#3996ff'} ${Math.round(10 + Math.abs(r) * 35)}%,var(--card))`;
      b.setAttribute('aria-label', name + '与' + other + ' ' + b.textContent);
      b.onclick = () =>
        (grid.querySelector('output').textContent =
          name +
          ' × ' +
          other +
          ' · ' +
          pairs.length +
          ' 对 · ' +
          (r === null ? '样本或变化不足' : 'r = ' + number(r, 2)));
      cells.append(b);
    });
  });
  out.append(grid);
  cells.querySelectorAll('button')[1].click();
}
function raceHeatmap(out, rows, time) {
  const data = heatRows(rows.slice(-12));
  const grid = document.createElement('div');
  grid.className = 'race-heat';
  grid.innerHTML = '<b>16 段对比</b><small>同段内较快为蓝，较慢为橙</small><div></div><output></output>';
  const inner = grid.querySelector('div');
  for (const row of data) {
    const date = document.createElement('span');
    date.textContent = row.day.slice(5);
    inner.append(date);
    row.values.forEach(({ v, delta, scale }, i) => {
      const b = document.createElement('button');
      const desc = row.day + ' · 第 ' + (i + 1) + ' 段 · ' + time(v) + ' · 较图内最佳 +' + delta + ' 秒';
      b.setAttribute('aria-label', desc);
      b.title = desc;
      b.style.background = `color-mix(in srgb,#ff9150 ${Math.round(scale * 100)}%,#4597f9)`;
      b.onclick = () => {
        grid.querySelector('output').textContent = desc;
      };
      inner.append(b);
    });
  }
  out.append(grid);
  inner.querySelector('button').click();
}
export function achievements(body, state, history, records, toast, stats) {
  const km = sum(state.activities.map((x) => x.km).filter(positive)),
    days = new Set(state.logs.map((x) => x.day)).size;
  const badges = [
    ['首次训练', days, 1],
    ['完成百组', state.logs.length, 100],
    ['累计 50 km', km, 50],
    ['连续七天', history.longest, 7],
    ['动作测评', records.filter((x) => x.kind === 'test').length, 1],
    ['完成比赛', Object.keys(state.races || {}).length, 1],
  ];
  body.innerHTML =
    stats([
      ['已解锁', badges.filter(([, v, k]) => v >= k).length + ' / 6'],
      ['累计里程', number(km)],
      ['训练天数', days],
    ]) +
    '<div class="trophies">' +
    badges
      .map(
        ([name, v, goal], i) =>
          `<div class="${v >= goal ? 'earned' : ''}">${pixel(i)}<b>${name}</b><progress value="${Math.min(v, goal)}" max="${goal}"></progress><small>${v >= goal ? '已达成' : number(v) + ' / ' + goal}</small></div>`,
      )
      .join('') +
    '</div>';
  const today = localDay(Date.now());
  const card = document.createElement('section');
  card.className = 'countdown';
  card.innerHTML =
    '<div class="perf-title"><b>赛事倒计时</b><output></output></div><form class="perf-form"><label>比赛日期<input type="date" required></label><div class="flex"><button class="btn primary">设定日期</button><button type="button" class="btn">清除</button></div></form>';
  const date = card.querySelector('input'),
    out = card.querySelector('output');
  function display() {
    date.value = state.eventDay || '';
    const days = (Date.parse(date.value) - Date.parse(today)) / 86400000;
    out.textContent = !date.value
      ? '未设置'
      : days === 0
        ? '比赛日'
        : days > 0
          ? '还有 ' + days + ' 天'
          : '已过 ' + -days + ' 天';
  }
  display();
  card.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    if (persist(state, 'eventDay', date.value, toast)) display();
  };
  card.querySelector('button[type=button]').onclick = () => {
    if (persist(state, 'eventDay', '', toast)) display();
  };
  body.append(card);
}

function recoveryMap(out, rows) {
  const titles = ['睡眠', '静息', 'HRV', '体重', '卧床', '体脂'];
  const units = ['h', 'bpm', 'ms', 'kg', 'h', '%'];
  const days = rows
    .slice(-14)
    .map((r, k) => ({
      ...r,
      t: titles.map((_, c) => standardized(rows, rows.length - Math.min(rows.length, 14) + k, c)),
    }));
  if (!days.some((r) => r.t.some(Boolean))) return;
  const box = document.createElement('section');
  box.className = 't-map';
  box.innerHTML =
    '<b>与个人基线比较</b><small>此前 90 天 · 蓝色偏低，紫色偏高 · 点日期查看</small><div></div><output></output><div class="t-bars"></div><small>个人均值为 50，每 10 分代表一个标准差。每项至少 7 条历史记录，横线表示数据不足或无波动。</small>';
  const grid = box.querySelector('div'),
    bars = box.querySelector('.t-bars');
  function focus(k) {
    const r = days[k];
    grid.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', j === k));
    box.querySelector('output').textContent = r.day + ' · T 分数';
    bars.replaceChildren();
    r.t.forEach((t, j) => {
      if (!t) return;
      const line = document.createElement('div');
      const x = Math.min(50, Math.abs(t.score - 50) * 1.25);
      line.innerHTML =
        '<span>' +
        titles[j] +
        '</span><div><i style="left:' +
        (t.score < 50 ? 50 - x : 50) +
        '%;width:' +
        x +
        '%;background:' +
        (t.score < 50 ? '#248afa' : '#9566ee') +
        '"></i></div><b>' +
        number(t.score) +
        '</b>';
      line.setAttribute(
        'aria-label',
        titles[j] + ' ' + r.v[j] + units[j] + '，T 分数 ' + number(t.score) + '，基线 ' + t.n + ' 次',
      );
      bars.append(line);
    });
    if (!bars.children.length) bars.textContent = '当日没有可比较的指标';
  }
  const axis = document.createElement('span');
  axis.innerHTML = '<span></span>' + titles.map((t) => '<span>' + t + '</span>').join('');
  grid.append(axis);
  days.forEach((r, k) => {
    const b = document.createElement('button');
    b.innerHTML =
      '<span>' +
      r.day.slice(5) +
      '</span>' +
      r.t
        .map((t) =>
          t
            ? '<span style="background:color-mix(in srgb,' +
              (t.score < 50 ? '#248afa' : '#9566ee') +
              ' ' +
              Math.min(55, 8 + Math.abs(t.score - 50) * 1.8) +
              '%,var(--card))">' +
              Math.round(t.score) +
              '</span>'
            : '<span>—</span>',
        )
        .join('');
    b.onclick = () => focus(k);
    grid.append(b);
  });
  out.append(box);
  focus(days.findLastIndex((r) => r.t.some(Boolean)));
}
export function racePlanner(out, state, toast, values, fields, plot, time) {
  const box = document.createElement('section');
  box.className = 'pace-plan';
  box.innerHTML =
    '<b>赛道进度 · 16 段</b><div class="segment-strip"></div><input type="range" aria-label="查看赛段" min="0" max="15" value="0"><output></output><details><summary>目标线与提速试算</summary><form class="perf-form"><div class="perf-fields"><label>目标分钟<input required type="number" min="1" max="1440" step="0.1"></label><label>分段缩短 %<input required type="number" min="1" max="50"></label></div><button class="btn primary">保存目标</button></form><div class="scenario"></div></details>';
  const strip = box.querySelector('.segment-strip'),
    slider = box.querySelector('input'),
    form = box.querySelector('form'),
    [minutes, pct] = form.querySelectorAll('input'),
    scenario = box.querySelector('.scenario');
  const total = sum(values);
  values.forEach((v, i) => {
    const item = document.createElement('i');
    item.style.flex = v + ' 1 0';
    item.onclick = () => {
      slider.value = i;
      slider.oninput();
    };
    strip.append(item);
  });
  slider.oninput = () => {
    const i = +slider.value;
    Array.from(strip.children).forEach((el, j) => el.classList.toggle('active', i === j));
    box.querySelector('output').textContent =
      fields[i][0] +
      ' · ' +
      time(values[i]) +
      ' · 累计 ' +
      time(sum(values.slice(0, i + 1))) +
      ' · ' +
      number((100 * values[i]) / total) +
      '%';
  };
  slider.oninput();
  minutes.value = state.raceGoal?.[0] || Math.ceil(total / 60);
  pct.value = state.raceGoal?.[1] || 10;
  function draw() {
    scenario.replaceChildren();
    if (!form.checkValidity()) return;
    const rows = racePlan(values, +minutes.value, +pct.value);
    plot(
      scenario,
      '累计时间与等分目标线',
      '分:秒',
      rows.map((r) => ({
        x: r.i,
        y: r.total,
        label: fields[r.i][0],
        extra: (r.delta > 0 ? '慢 ' : r.delta < 0 ? '快 ' : '持平 ') + number(Math.abs(r.delta)) + ' 秒',
      })),
      { format: time, trend: (x) => rows[x].target, fromZero: true },
    );
    note(scenario, '虚线按目标总时长均分，不含转换区。下图按每一段单独缩短 ' + pct.value + '% 试算。');
    plot(
      scenario,
      '各段可节省时间 · 从高到低',
      '秒',
      rows.sort((a, b) => b.save - a.save).map((r, x) => ({ x, y: r.save, label: fields[r.i][0] })),
      { bars: true },
    );
  }
  form.oninput = draw;
  form.onsubmit = (e) => {
    e.preventDefault();
    persist(state, 'raceGoal', [+minutes.value, +pct.value], toast);
  };
  box.querySelector('details').ontoggle = (e) => {
    if (e.target.open) draw();
    else scenario.replaceChildren();
  };
  out.append(box);
}
