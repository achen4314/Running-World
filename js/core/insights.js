import { localDay, findMove } from './training.js';
import { sum, positive } from './performance.js';
export const average = (a) => (a.length ? sum(a) / a.length : null);
export function variability(a) {
  const m = average(a);
  return a.length > 1 && m > 0 ? (100 * Math.sqrt(average(a.map((x) => (x - m) ** 2)))) / m : null;
}
export function weekly(days, now = new Date()) {
  const span = ((now.getDay() + 6) % 7) + 1,
    current = days.slice(-span),
    prev = days.slice(-span - 7, -7);
  const group = (arr) => [
    sum(arr.map((d) => d.km)),
    sum(arr.map((d) => d.sets)),
    sum(arr.map((d) => d.seconds)) / 60,
    arr.filter((d) => d.activities || d.sets).length,
  ];
  return { current: group(current), prev: group(prev), days: current };
}
// Missing diary dates break the sequence. An explicit rest day is a measured zero.
export function loadTrend(diary) {
  const output = [];
  let series = [],
    last = null,
    ctl = 0,
    atl = 0;
  for (const day of Object.keys(diary).sort()) {
    const a = diary[day],
      stamp = Date.parse(day);
    if (
      !Number.isFinite(stamp) ||
      !Array.isArray(a) ||
      a.length !== 2 ||
      !a.every(Number.isFinite) ||
      a[0] < 0 ||
      a[0] > 1440 ||
      a[1] < 0 ||
      a[1] > 10
    )
      continue;
    const value = a[0] * a[1];
    if (stamp - last !== 86400000) {
      series = [];
      ctl = atl = value;
    }
    last = stamp;
    series.push(value);
    ctl += (value - ctl) / 42;
    atl += (value - atl) / 7;
    const week = series.slice(-7),
      baseline = series.slice(-28);
    const spread = variability(week),
      mono = week.length === 7 && spread > 0 ? 100 / spread : null;
    output.push({
      day,
      value,
      count: series.length,
      ctl,
      atl,
      balance: ctl - atl,
      mono,
      strain: mono === null ? null : sum(week) * mono,
      ratio: baseline.length === 28 && sum(baseline) > 0 ? average(week) / average(baseline) : null,
    });
  }
  return output;
}
export function exerciseSeries(state) {
  const dict = new Map();
  for (const l of state.logs) {
    if (!positive(l.kg) || !positive(l.reps) || !l.day || l.setType === 'warmup') continue;
    const key = l.exerciseId || l.move;
    if (!dict.has(key))
      dict.set(key, { name: l.exerciseName || findMove(key)?.name || key, days: new Map() });
    const map = dict.get(key).days,
      d = map.get(l.day) || { day: l.day, best: 0, volume: 0, sets: 0, reps: 0 };
    d.best = Math.max(l.kg, d.best);
    d.volume += l.kg * l.reps;
    d.reps += l.reps;
    d.sets++;
    const body = state.wellness?.[l.day]?.[3];
    if (positive(body)) d.relative = d.best / body;
    map.set(l.day, d);
  }
  return [...dict.values()].map((g) => ({
    name: g.name,
    days: [...g.days.values()].sort((a, b) => a.day.localeCompare(b.day)),
  }));
}
export function splitReport(splits) {
  const full = splits.filter((s) => s.meters >= 999.99 && positive(s.seconds));
  const pace = full.map((s) => s.seconds),
    n = Math.floor(full.length / 2);
  const fade = n ? 100 * (average(pace.slice(-n)) / average(pace.slice(0, n)) - 1) : null;
  const efficiency = (xs) =>
    xs.every((s) => positive(s.hr))
      ? sum(xs.map((s) => s.meters)) / sum(xs.map((s) => s.seconds * s.hr))
      : null;
  const first = efficiency(full.slice(0, n)),
    last = efficiency(full.slice(-n));
  return { fade, cv: variability(pace), drift: n && first && last ? 100 * (1 - last / first) : null };
}
export function rollingBaseline(list, i, span = 60) {
  const end = Date.parse(list[i].day);
  const values = list
    .slice(0, i)
    .filter((r) => end - Date.parse(r.day) <= span * 86400000)
    .map((r) => r.y)
    .filter(positive)
    .sort((a, b) => a - b);
  if (values.length < 7) return null;
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2;
}
export const percentile = (xs, q) =>
  xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(q * xs.length) - 1] : null;
export function composition(row) {
  const [sleep, , , mass, inBed, fat] = row;
  return {
    efficiency: positive(sleep) && positive(inBed) && sleep <= inBed ? (sleep * 100) / inBed : null,
    fat: positive(mass) && positive(fat) && fat < 100 ? (mass * fat) / 100 : null,
    lean: positive(mass) && positive(fat) && fat < 100 ? mass * (1 - fat / 100) : null,
  };
}
export function correlation(pairs) {
  const data = pairs.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (data.length < 7) return null;
  const x = average(data.map((a) => a[0])),
    y = average(data.map((a) => a[1]));
  const cross = sum(data.map(([a, b]) => (a - x) * (b - y)));
  const sd = Math.sqrt(sum(data.map(([a]) => (a - x) ** 2)) * sum(data.map(([, b]) => (b - y) ** 2)));
  return sd > 0 ? cross / sd : null;
}
export function heatRows(rows) {
  const columns = Array.from({ length: 16 }, (_, i) => rows.map((r) => r.v[i]));
  const min = columns.map((xs) => Math.min(...xs));
  const max = columns.map((xs) => Math.max(...xs));
  return rows.map((r) => ({
    day: r.day,
    values: r.v.map((v, i) => ({
      v,
      delta: v - min[i],
      scale: max[i] === min[i] ? 0 : (v - min[i]) / (max[i] - min[i]),
    })),
  }));
}

// Compare each reading only with prior days. The sign describes direction, not desirability.
export function standardized(rows, i, column) {
  const y = rows[i].v[column];
  if (!positive(y)) return null;
  const end = Date.parse(rows[i].day);
  const history = rows
    .slice(Math.max(0, i - 90), i)
    .filter((r) => end - Date.parse(r.day) <= 90 * 86400000)
    .map((r) => r.v[column])
    .filter(positive);
  if (history.length < 7 || Math.min(...history) === Math.max(...history)) return null;
  const m = average(history);
  const sd = Math.sqrt(sum(history.map((x) => (x - m) ** 2)) / (history.length - 1));
  return { score: 50 + (10 * (y - m)) / sd, n: history.length };
}
export function racePlan(splits, minutes, percent) {
  if (
    splits.length !== 16 ||
    !splits.every(positive) ||
    !positive(minutes) ||
    !positive(percent) ||
    percent > 100
  )
    return null;
  let total = 0;
  return splits.map((seconds, i) => {
    total += seconds;
    const target = (minutes * 60 * (i + 1)) / 16;
    return { i, total, target, delta: total - target, save: (seconds * percent) / 100 };
  });
}
