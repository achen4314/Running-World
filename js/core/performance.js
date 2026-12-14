import { localDay, schedule } from './training.js';
export const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
const sd = (xs) => {
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
};
export const positive = (x) => Number.isFinite(x) && x > 0;
export function agreement(values, refs) {
  if (
    !values.length ||
    values.length !== refs?.length ||
    ![...values, ...refs].every((x) => positive(x) && x <= 5)
  )
    return null;
  const pairs = values.map((v, i) => ({ x: (v + refs[i]) / 2, y: v - refs[i], v, ref: refs[i] }));
  const d = pairs.map((p) => p.y),
    bias = mean(d),
    margin = d.length > 1 ? 1.96 * sd(d) : null;
  return {
    pairs,
    bias,
    mae: mean(d.map(Math.abs)),
    rmse: Math.sqrt(mean(d.map((v) => v * v))),
    limits: margin === null ? [] : [bias - margin, bias + margin],
  };
}
export function reference(input, reps) {
  if (
    !['Metric VBT', '位移传感器', '其他'].includes(input?.device) ||
    !Array.isArray(input.values) ||
    !agreement(
      reps.map((r) => r.speed),
      input.values,
    )
  )
    return null;
  return { device: input.device, values: input.values };
}
export function velocityStats(values) {
  if (!values.length || !values.every(positive)) return null;
  const best = Math.max(...values),
    avg = mean(values);
  return {
    best,
    avg,
    loss: 100 * (1 - values.at(-1) / best),
    cv: values.length > 1 ? (100 * sd(values)) / avg : null,
  };
}
// One fastest completed repetition per load, with no extrapolation beyond measured loads.
export function loadProfile(records, type) {
  const byLoad = new Map();
  for (const r of records) {
    if (r.type !== type || !positive(r.weight) || r.result?.valid === false || !r.speeds?.length) continue;
    const best = velocityStats(r.speeds.map((p) => p.speed))?.best;
    if (best > (byLoad.get(r.weight) || 0)) byLoad.set(r.weight, best);
  }
  const dots = [...byLoad].sort(([a], [b]) => a - b).map(([x, y]) => ({ x, y }));
  if (dots.length < 3) return { dots };
  const mx = mean(dots.map((p) => p.x)),
    my = mean(dots.map((p) => p.y));
  const xx = sum(dots.map((p) => (p.x - mx) ** 2)),
    yy = sum(dots.map((p) => (p.y - my) ** 2));
  if (!xx || !yy) return { dots };
  const slope = sum(dots.map((p) => (p.x - mx) * (p.y - my))) / xx;
  return { dots, slope, intercept: my - slope * mx, r2: Math.min(1, (slope * slope * xx) / yy) };
}
export function timeline(state, n = 364, now = new Date()) {
  const days = Array.from({ length: n }, (_, i) => ({
    day: localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i + 1 - n)),
    sets: 0,
    kg: 0,
    loaded: 0,
    seconds: 0,
    km: 0,
    activities: 0,
  }));
  const map = new Map(days.map((x) => [x.day, x]));
  for (const l of state.logs) {
    const d = map.get(l.day);
    if (!d) continue;
    d.sets++;
    if (positive(l.seconds)) d.seconds += l.seconds;
    if (positive(l.reps) && positive(l.kg)) {
      d.kg += l.reps * l.kg;
      d.loaded++;
    }
  }
  for (const a of state.activities) {
    const d = map.get(localDay(a.at));
    if (!d) continue;
    d.activities++;
    if (positive(a.km)) d.km += a.km;
  }
  let streak = 0,
    longest = 0,
    cumulative = 0;
  for (const d of days) {
    streak = d.sets + d.activities ? streak + 1 : 0;
    longest = Math.max(streak, longest);
    cumulative += d.kg;
    d.total = cumulative;
  }
  const adherence = [];
  if (state.plan?.start && Array.isArray(state.plan.ids)) {
    const done = new Map();
    for (const l of state.logs) {
      const k = l.day + '|' + l.move;
      done.set(k, (done.get(k) || 0) + 1);
    }
    for (let i = 0; i < 28; i++) {
      const { day, kind, ids, blocks } = schedule(state.plan, i, state.dayPlan);
      if (kind !== '训练' || day > days.at(-1).day) continue;
      const tasks = [...new Set(ids)];
      adherence.push({
        day,
        percent:
          (100 *
            tasks.filter(
              (id) => (done.get(day + '|' + id) || 0) >= (blocks?.find((b) => b.id === id)?.sets || 1),
            ).length) /
          tasks.length,
      });
    }
  }
  return { days, adherence, streak, longest };
}
export function moving(values, n = 7) {
  let e = values[0];
  return values.map((x, i) => {
    e += ((x - e) * 2) / (1 + n);
    return { ewma: e, avg: i < n - 1 ? null : mean(values.slice(i + 1 - n, i + 1)) };
  });
}
export function raceStats(splits) {
  if (splits.length !== 16 || !splits.every(positive)) return null;
  const runs = splits.filter((_, i) => !(i % 2)),
    stations = splits.filter((_, i) => i % 2);
  let t = 0;
  return {
    runs,
    stations,
    runTime: sum(runs),
    stationTime: sum(stations),
    total: sum(splits),
    cumulative: splits.map((s) => (t += s)),
    cv: (100 * sd(runs)) / mean(runs),
    fade: 100 * (sum(runs.slice(4)) / sum(runs.slice(0, 4)) - 1),
  };
}
