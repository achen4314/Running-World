import { comparisonIssue } from './comparison.js';
import { budget } from './budget.js';
import { localDay, schedule, findMove, templates, recommend } from './training.js';
import { validate } from './lab-data.js';
import { velocityStats, agreement, reference } from './performance.js';

export const prefsKeys = [
  'training',
  'settings.v1',
  'graph',
  'profile',
  'theme',
  'lab.v1',
  'partner',
  'journey',
  'motion',
  'speak',
];
export const read = (key, fallback) => JSON.parse(localStorage.getItem('achen.' + key) || 'null') ?? fallback;
export function savePrefs(changes) {
  const previous = new Map();
  try {
    for (const [key, v] of Object.entries(changes)) {
      if (!prefsKeys.includes(key)) throw Error('未知项目');
      const k = 'achen.' + key;
      previous.set(k, localStorage.getItem(k));
      if (v == null) localStorage.removeItem(k);
      else
        localStorage.setItem(
          k,
          ['theme', 'motion', 'speak', 'partner'].includes(key) ? String(v) : JSON.stringify(v),
        );
    }
  } catch (err) {
    for (const [k, v] of [...previous].reverse()) {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    }
    throw err;
  }
}
export function restorePrefs(prefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw Error('快照格式不匹配');
  const changes = Object.fromEntries(
    prefsKeys.filter((k) => Object.hasOwn(prefs, k)).map((k) => [k, prefs[k]]),
  );
  const t = changes.training,
    g = changes.graph;
  if (
    t &&
    (!Array.isArray(t.logs) ||
      !Array.isArray(t.activities) ||
      !Array.isArray(t.favorites || []) ||
      t.logs.some((l) => !l || typeof l.move !== 'string' || !Number.isFinite(l.seconds)) ||
      t.activities.some((a) => !Number.isFinite(a?.km) || !Number.isFinite(a.at)) ||
      (t.plan &&
        (!Array.isArray(t.plan.ids) ||
          t.plan.ids.some((id) => !findMove(id)) ||
          !Number.isFinite(Date.parse(t.plan.start)) ||
          (t.plan.order &&
            (!Array.isArray(t.plan.order) ||
              t.plan.order.length !== 28 ||
              new Set(t.plan.order).size !== 28 ||
              !t.plan.order.every((i) => Number.isInteger(i) && i >= 0 && i < 28))))))
  )
    throw Error('训练记录格式错误');
  if (t) {
    for (const p of [t.plan, t.dayPlan]) {
      if (!p) continue;
      if (p.minutes != null || p === t.dayPlan) {
        if (!Array.isArray(p.ids) || p.ids.some((id) => !findMove(id))) throw Error('训练动作无效');
        budget(p.minutes, p.ids);
      }
    }
    if (!t.favorites) t.favorites = [];
    if (t.logs.some((l) => typeof l.day !== 'string' || !Number.isFinite(l.at))) throw Error('训练日期无效');
  }
  if (
    t?.reports != null &&
    (!Array.isArray(t.reports) ||
      t.reports.some(
        (r) =>
          !r ||
          typeof r.id !== 'string' ||
          !r.id ||
          !Array.isArray(r.metrics) ||
          r.metrics.some((m) => typeof m?.label !== 'string' || !Number.isFinite(m.value)),
      ))
  )
    throw Error('分析报告格式错误');
  if (changes.journey?.seen && !Array.isArray(changes.journey.seen)) throw Error('向导设置格式错误');
  if (g && (!Array.isArray(g.notes) || !g.styles || g.notes.some((n) => typeof n?.title !== 'string')))
    throw Error('图谱格式错误');
  if (g) {
    const dict = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
    if (
      !dict(g.styles) ||
      Object.values(g.styles).some((s) => !dict(s) || (s.size != null && !Number.isFinite(Number(s.size))))
    )
      throw Error('图谱样式无效');
    for (const pos of [g.mobile, g.desktop, g.positions]) {
      if (
        pos != null &&
        (!dict(pos) ||
          Object.values(pos).some((a) => !Array.isArray(a) || a.length !== 2 || !a.every(Number.isFinite)))
      )
        throw Error('图谱坐标无效');
    }
  }
  if (changes['lab.v1'] != null)
    changes['lab.v1'] = changes['lab.v1'].map((r) => validate(r.key, r.day, r.v, r.start));
  return changes;
}
export function real(r) {
  return (
    !!r &&
    !['demo', 'sample'].includes(r.source) &&
    !String(r.id).startsWith('demo:') &&
    r.result?.valid !== false &&
    r.result?.quality?.sufficient !== false &&
    Number.isFinite(r.at)
  );
}
export function retest(records, day) {
  return records.find((r) => real(r) && r.kind !== 'test' && localDay(r.at) === day);
}
export function baseline(records, row) {
  return records
    .filter(
      (r) =>
        real(r) &&
        r.at < row.at &&
        r.view === row.view &&
        (r.kind === 'test') === (row.kind === 'test') &&
        (row.kind === 'test' || !comparisonIssue(r, row)) &&
        r.type === row.type &&
        (r.weight ?? null) === (row.weight ?? null) &&
        (!row.speeds?.length || (row.weight > 0 && r.speeds?.length)),
    )
    .sort((a, b) => b.at - a.at)[0];
}
export function planDay(plan, day) {
  return Math.round((Date.parse(day) - Date.parse(plan?.start)) / 86400000);
}
export function linksFor(plan, day, move, temporary) {
  const n = planDay(plan, day),
    inPlan = n >= 0 && n < 28 && schedule(plan, n, temporary).ids.includes(move);
  const planId = inPlan ? plan.id || plan.start : null;
  return {
    sessionId: (planId || 'free') + ':' + day,
    planId,
    taskId: inPlan ? [planId, day, move].join(':') : null,
  };
}
export function addSet(state, record, values, now = Date.now()) {
  if (!real(record) || record.kind !== 'test' || !findMove(record.type)) throw Error('需要有效测试');
  if (
    (values.kg != null && !(Number.isFinite(values.kg) && values.kg >= 0 && values.kg <= 1000)) ||
    (values.reps != null && !(Number.isInteger(values.reps) && values.reps > 0 && values.reps <= 999))
  )
    throw Error('检查重量和次数');
  if (state.logs.some((l) => l.testId === record.id)) throw Error('本组已记录');
  const day = localDay(record.at),
    id = crypto.randomUUID();
  const row = {
    id,
    setId: id,
    at: record.at,
    day,
    ...linksFor(state.plan, day, record.type, state.dayPlan),
    testId: record.id,
    exerciseId: record.type,
    move: record.type,
    exerciseName: record.label,
    seconds: Math.max(0, Math.round(((record.frames?.at(-1)?.t || 0) - (record.frames?.[0]?.t || 0)) / 1000)),
    source: record.source || 'test',
    setType: values.setType,
    kg: values.kg,
    reps: values.reps,
    feel: values.feel,
    note: '',
    savedAt: now,
  };
  if (record.speeds?.length) row.velocity = velocityStats(record.speeds.map((p) => p.speed));
  return {
    ...state,
    paused: state.paused || values.feel === '不适',
    logs: [row, ...state.logs].sort((a, b) => b.at - a.at),
  };
}
export function proposePlan(goal, runs, state, minutes, days, day, gear) {
  const title =
    goal === '力量训练'
      ? '基础力量'
      : goal === '动作评估'
        ? '动作控制'
        : recommend(runs.find(real), goal, state.logs);
  const strength = { 哑铃: ['dbBench', 'row', 'press'], 杠铃: ['backSquat', 'bench', 'deadlift'] };
  const ids = (
    (title === '基础力量' && Object.hasOwn(strength, gear) && strength[gear]) ||
    templates[title]
  ).slice();
  const { seconds } = budget(minutes, ids);
  return { id: crypto.randomUUID(), start: day, days, minutes, seconds, ids, title, gear };
}
export function validationGroups(records) {
  const groups = new Map();
  for (const r of records.filter(real)) {
    if (!r.speeds?.length || !reference(r.reference, r.speeds)) continue;
    const key = [r.type, r.view, r.reference.device].join('/');
    if (!groups.has(key))
      groups.set(key, {
        key,
        device: r.reference.device,
        view: r.view,
        name: r.label,
        count: 0,
        v: [],
        refs: [],
      });
    const g = groups.get(key);
    g.count++;
    g.v.push(...r.speeds.map((p) => p.speed));
    g.refs.push(...r.reference.values);
  }
  return [...groups.values()].map((g) => ({ ...g, ...agreement(g.v, g.refs) }));
}

// Keep imported sensor series immutable. A matching timestamp alone is insufficient to replace an activity.
export function mergeActivity(data, rows, a, streams) {
  const old = data.activities.find((x) => x.at === a.at);
  if (old && (Math.abs(old.km - a.km) >= 0.01 || old.seconds !== a.seconds))
    throw Error('相同时间存在不同活动');
  const series = streams.filter((s) => s.start === a.at);
  const seen = new Map(rows.map((r) => [r.id, r]));
  for (const s of series) {
    if (seen.has(s.id) && JSON.stringify(seen.get(s.id).v) !== JSON.stringify(s.v))
      throw Error('传感器数据冲突');
  }
  const extra = series.filter((s) => !seen.has(s.id));
  const activity = {
    ...(old || a),
    sessionId: old?.sessionId || 'activity:' + a.at,
    splits: old?.splits?.length ? old.splits : a.splits,
    channels: [...new Set([...(old?.channels || []), ...series.map((s) => s.v[0])])],
  };
  return {
    rows: [...rows, ...extra],
    added: !old,
    count: extra.length,
    data: {
      ...data,
      activities: [activity, ...data.activities.filter((x) => x !== old)].sort((a, b) => b.at - a.at),
    },
  };
}

export function season(data, records, year) {
  const months = Array.from({ length: 12 }, () => ({ days: new Set(), kg: 0, km: 0, tests: 0, sets: 0 }));
  const mark = (day) => {
    if (day?.slice(0, 4) !== String(year)) return;
    const m = months[Number(day.slice(5, 7)) - 1];
    if (m) m.days.add(day);
    return m;
  };
  for (const l of data.logs) {
    const m = mark(l.day);
    if (m) {
      m.kg += (l.kg || 0) * (l.reps || 0);
      m.sets++;
    }
  }
  for (const a of data.activities) {
    const m = mark(localDay(a.at));
    if (m) m.km += a.km;
  }
  for (const r of records.filter(real)) {
    const m = mark(localDay(r.at));
    if (m) m.tests++;
  }
  return months.map((m) => ({ ...m, days: m.days.size }));
}
export function swapPlan(plan, from, to, today) {
  const a = planDay(plan, from),
    b = planDay(plan, to);
  if (
    ![a, b].every((v) => Number.isInteger(v) && v >= 0 && v < 28) ||
    from < today ||
    to < today ||
    from === to
  )
    throw Error('请选择本周期内两个不同的未过期日期');
  const order = plan.order?.slice() || Array.from({ length: 28 }, (_, i) => i);
  [order[a], order[b]] = [order[b], order[a]];
  return { ...plan, order };
}
