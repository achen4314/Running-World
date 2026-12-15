// Calendar dates are local to the device. UTC is used only to enumerate date
// labels without skipping or repeating a day during daylight-saving changes.
const { localDay, findMove, motionOptions } = require('../../engine');
const ranges = [7, 28, 0];
const chartKeys = [
  ['sets', '组数', '组'],
  ['minutes', '计时', '分钟'],
  ['volume', '训练量', 'kg'],
  ['km', '里程', 'km'],
  ['duration', '活动时长', '分钟'],
];
const views = { frontal: '正面', sagittal: '侧面', oblique: '斜向' };
const methods = {
  pose: '姿态分析',
  local33: '本机 33 点',
  visionkit: '微信视频识别',
  manual: '手动标记',
  web: '网页分析',
  camera: '相机采集',
  live: '实时采集',
  plate: '杠铃追踪',
};
const oneDay = 86400000;
const dayAt = (day, n) => new Date(Date.parse(day) + n * oneDay).toISOString().slice(0, 10);
const validDate = (day) =>
  typeof day === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  dayAt(day, 0) === day;
const dateOf = (row) =>
  validDate(row.day)
    ? row.day
    : Number.isFinite(row.at) && Number.isFinite(new Date(row.at).getTime())
      ? localDay(row.at)
      : '';
const amount = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
const display = (n) => String(Number(n.toFixed(2)));
const measured = (r) =>
  r &&
  !['demo', 'sample', 'example', 'synthetic'].includes(r.source) &&
  !String(r.id).startsWith('demo:') &&
  r.valid !== false &&
  r.quality?.sufficient !== false &&
  r.result?.valid !== false &&
  r.result?.quality?.sufficient !== false;
function seriesFor(rows) {
  const groups = new Map();
  for (const r of rows) {
    const kind = r.kind || '',
      type = r.type || (kind === 'test' || !kind ? r.label : kind),
      view = r.view || '',
      method = r.method || '';
    const weight = r.weight ?? r.loadKg;
    const key = JSON.stringify([kind, type, view, method, weight]);
    const name = [
      r.label || type || '动作测试',
      views[view] || view,
      methods[method] || method,
      Number.isFinite(weight) ? weight + ' kg' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const metrics = Array.isArray(r.metrics) ? r.metrics.slice() : [];
    if (
      Number.isFinite(r.score) &&
      !metrics.some((m) => m?.unit === '分' && Number.isFinite(m.value) && /评分|得分/.test(m.label))
    )
      metrics.unshift({ label: '参考评分', unit: '分', value: r.score });
    const seen = new Set();
    for (const m of metrics) {
      if (!m || !Number.isFinite(m.value) || !m.label) continue;
      const id = JSON.stringify([m.label, m.unit || '']);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!groups.has(key)) groups.set(key, { key, name, kind, type, method, metrics: new Map() });
      const group = groups.get(key);
      if (!group.metrics.has(id))
        group.metrics.set(id, { id, label: m.label, unit: m.unit || '', points: [] });
      group.metrics.get(id).points.push({ day: dateOf(r), stamp: r.at, value: m.value });
    }
  }
  return [...groups.values()].map((group) => ({
    ...group,
    metrics: [...group.metrics.values()].sort((a, b) => Number(b.unit === '分') - Number(a.unit === '分')),
  }));
}
function progress(training, period, now = Date.now()) {
  const today = localDay(now),
    range = ranges.includes(period) ? period : 7,
    start = range ? dayAt(today, 1 - range) : '';
  const keep = (rows) =>
    (Array.isArray(rows) ? rows : []).filter((r) => {
      if (!measured(r)) return false;
      const day = dateOf(r);
      return day && day >= start && day <= today;
    });
  const logs = keep(training?.logs),
    activities = keep(training?.activities);
  const reports = keep(training?.reports).sort((a, b) => (b.at || 0) - (a.at || 0));
  const days = new Map();
  const blank = (day) => ({
    day,
    sets: 0,
    minutes: 0,
    volume: 0,
    km: 0,
    duration: 0,
    activities: 0,
    items: [],
  });
  function dayFor(row) {
    const day = dateOf(row);
    if (!days.has(day)) days.set(day, blank(day));
    return days.get(day);
  }
  for (const log of logs) {
    const d = dayFor(log);
    d.sets++;
    d.minutes += amount(log.seconds) / 60;
    d.volume += amount(log.kg) * amount(log.reps);
    const text = [
      amount(log.kg) ? display(log.kg) + ' kg' : '',
      amount(log.reps) ? log.reps + ' 次' : '',
      amount(log.seconds) ? display(log.seconds) + ' 秒' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    d.items.push({
      name: log.exerciseName || findMove(log.exerciseId || log.move)?.name || '训练',
      text: text || '1 组',
    });
  }
  for (const a of activities) {
    const d = dayFor(a);
    d.activities++;
    d.km += amount(a.km);
    d.duration += amount(a.seconds) / 60;
    d.items.push({
      name: a.name || '运动记录',
      text: display(amount(a.km)) + ' km · ' + display(amount(a.seconds) / 60) + ' 分钟',
    });
  }
  const totals = blank(today);
  for (const d of days.values()) for (const [key] of chartKeys) totals[key] += d[key];
  const active = [...days.keys()].sort();
  const dates = range ? Array.from({ length: range }, (_, i) => dayAt(start, i)) : active;
  const rows = dates.map((d) => days.get(d) || blank(d));
  const groups = seriesFor(reports);
  const stats = [
    [days.size, '运动天数', '天'],
    [totals.sets, '训练组数', '组'],
    [totals.minutes, '计时', '分钟'],
    [totals.volume, '训练量', 'kg'],
    [totals.km, '里程', 'km'],
    [activities.length, '导入活动', '次'],
  ];
  return {
    stats: stats.map(([v, label, unit]) => ({ value: display(v), label, unit })),
    rows,
    groups,
    reportCount: reports.length,
    activeDays: days.size,
    today,
  };
}
// Restrict each setData payload to visible points and the selected day's detail.
function plot(points, page, index, size) {
  const pages = Math.max(1, Math.ceil(points.length / size));
  const offset = Number.isInteger(page) ? Math.min(Math.max(page, 0), pages - 1) : 0;
  const end = points.length - size * offset;
  const visible = points.slice(Math.max(0, end - size), end);
  const high = Math.max(0, ...visible.map((v) => v.value)),
    low = Math.min(0, ...visible.map((v) => v.value));
  const span = high - low || 1;
  const active = Number.isInteger(index) && index >= 0 && index < visible.length ? index : visible.length - 1;
  const bars = visible.map((p, i) => ({
    label: p.day.slice(5),
    number: display(p.value),
    index: i,
    height: (Math.abs(p.value) / span) * 100,
    bottom: ((Math.min(p.value, 0) - low) / span) * 100,
    negative: p.value < 0,
  }));
  return {
    bars,
    active,
    offset,
    pages,
    zero: (Math.abs(low) / span) * 100,
    first: visible[0]?.day || '',
    last: visible.at(-1)?.day || '',
    point: visible[active],
  };
}
function summary(model, key, offset, index) {
  const [field, label, unit] = chartKeys[key];
  const values = model.rows.map((d) => ({ day: d.day, value: d[field], row: d }));
  const { point, ...chart } = plot(values, offset, index, 28);
  const d = point?.row;
  const detail = d ? d.day + ' · ' + display(point.value) + ' ' + unit : '';
  return {
    chart,
    detail,
    label,
    unit,
    items: d?.items.slice(0, 5) || [],
    rest: Math.max(0, (d?.items.length || 0) - 5),
  };
}
function trend(model, groupKey, metricKey, offset, index) {
  const group =
    model.groups.find((g) => g.key === groupKey) ||
    model.groups.find((g) => g.metrics.some((m) => m.unit === '分')) ||
    model.groups[0];
  if (!group) return null;
  const metric = group.metrics.find((m) => m.id === metricKey) || group.metrics[0];
  const points = metric.points.slice().reverse();
  const { point, ...chart } = plot(points, offset, index, 14);
  const first = points[0],
    last = points.at(-1),
    delta = Number((last.value - first.value).toFixed(2));
  const time = Number.isFinite(point.stamp) ? new Date(point.stamp) : null;
  const clock = time
    ? ' ' + String(time.getHours()).padStart(2, '0') + ':' + String(time.getMinutes()).padStart(2, '0')
    : '';
  return {
    groupKey: group.key,
    metricKey: metric.id,
    groupIndex: model.groups.indexOf(group),
    metricIndex: group.metrics.indexOf(metric),
    metricNames: group.metrics.map((m) => m.label + (m.unit ? ' · ' + m.unit : '')),
    count: points.length,
    unit: metric.unit,
    latest: display(last.value),
    baseline: display(first.value),
    change: (delta > 0 ? '+' : '') + display(delta),
    detail: point.day + clock + ' · ' + display(point.value) + ' ' + metric.unit,
    chart,
    next:
      group.method === 'plate'
        ? 'plate'
        : group.method === 'manual'
          ? 'tips'
          : group.kind === 'run'
            ? 'run'
            : motionOptions.some((o) => o.id === group.type)
              ? group.type
              : 'test',
  };
}
module.exports = { progress, summary, trend, chartKeys, ranges, methodLabels: methods };
