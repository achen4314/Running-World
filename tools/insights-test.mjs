import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../js/core/activity.js';
import { localDay } from '../js/core/training.js';
import { timeline } from '../js/core/performance.js';
import {
  loadTrend,
  weekly,
  composition,
  correlation,
  heatRows,
  exerciseSeries,
  rollingBaseline,
  splitReport,
} from '../js/core/insights.js';
const day = (i) => localDay(new Date(2026, 0, 1 + i, 12));
test('公里边界插值、尾段与位置隐私', () => {
  const a = summarize(
    [
      { d: 0, t: 0, hr: 120 },
      { d: 1600, t: 480000, hr: 120 },
      { d: 2500, t: 750000, hr: 120 },
    ],
    'run',
  );
  assert.deepEqual(
    a.splits.map((p) => p.seconds),
    [300, 300, 150],
  );
  assert.equal(a.splits.at(-1).meters, 500);
  assert.equal(splitReport(a.splits).drift, 0);
  assert.equal(splitReport(a.splits).cv, 0);
  assert.equal('x' in a.splits[0], false);
  assert.throws(() => summarize([{ t: 2 }, { t: 1 }]));
});
test('缺心率不计算解耦，尾段不影响衰减', () => {
  const a = splitReport([
    { meters: 1000, seconds: 300 },
    { meters: 1000, seconds: 330 },
    { meters: 200, seconds: 120 },
  ]);
  assert.equal(a.drift, null);
  assert.ok(Math.abs(a.fade - 10) < 0.001);
});
test('显式休息日和未记录日分别处理', () => {
  const diary = Object.fromEntries(Array.from({ length: 42 }, (_, i) => [day(i), [30, 4]]));
  let rows = loadTrend(diary);
  assert.equal(rows[26].ratio, null);
  assert.equal(rows.at(-1).ratio, 1);
  assert.equal(rows.at(-1).mono, null);
  assert.equal(rows.at(-1).balance, 0);
  diary[day(40)] = [0, 0];
  rows = loadTrend(diary);
  assert.ok(rows.at(-1).ratio < 1);
  assert.ok(rows.at(-1).strain > 0);
  delete diary[day(40)];
  assert.equal(loadTrend(diary).at(-1).count, 1);
});
test('跨年与周一同期', () => {
  const state = {
    activities: [],
    logs: [
      { day: '2025-12-29', seconds: 60 },
      { day: '2026-01-05', seconds: 90 },
      { day: '2026-01-04', seconds: 15 },
    ],
  };
  const now = new Date(2026, 0, 5, 12);
  const { prev, current } = weekly(timeline(state, 14, now).days, now);
  assert.deepEqual(prev, [0, 1, 1, 1]);
  assert.deepEqual(current, [0, 1, 1.5, 1]);
});
test('相对负重只使用同日体重，排除热身', () => {
  const logs = [
    { day: day(0), move: 'lift', kg: 100, reps: 10 },
    { day: day(1), move: 'lift', kg: 90, reps: 2 },
    { day: day(1), move: 'lift', kg: 120, reps: 2, setType: 'warmup' },
  ];
  const d = exerciseSeries({ logs, wellness: { [day(1)]: [null, null, null, 60] } })[0].days;
  assert.equal(d[0].relative, undefined);
  assert.equal(d[1].relative, 1.5);
  assert.equal(d[1].volume, 180);
});
test('体成分、睡眠效率与旧记录', () => {
  assert.deepEqual(composition([8, 60, 48, 70, 10, 20]), { lean: 56, fat: 14, efficiency: 80 });
  assert.deepEqual(composition([8, 60, 48, 70]), { lean: null, fat: null, efficiency: null });
});
test('相关性与历史基线不足时留空', () => {
  const a = Array.from({ length: 8 }, (_, i) => ({ day: day(i), y: i + 1 }));
  assert.equal(rollingBaseline(a, 6), null);
  assert.equal(rollingBaseline(a, 7), 4);
  assert.equal(correlation(a.map((r) => [r.y, 1])), null);
  assert.equal(correlation(a.map((r) => [r.y, -2 * r.y])), -1);
});
test('分段热图只比较相同站点', () => {
  const rows = heatRows([
    { day: day(1), v: Array(16).fill(60) },
    { day: day(2), v: Array(16).fill(100) },
  ]);
  assert.deepEqual(rows[1].values[1], { v: 100, delta: 40, scale: 1 });
});
import { standardized, racePlan } from '../js/core/insights.js';
test('基线仅用此前 90 日有效值，排除当前值、缺失值、零方差', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ day: day(i), v: [i + 1, 1, null] }));
  assert.equal(standardized(rows, 6, 0), null);
  assert.equal(standardized(rows, 7, 1), null);
  assert.equal(standardized(rows, 7, 2), null);
  assert.ok(Math.abs(standardized(rows, 7, 0).score - (50 + 40 / Math.sqrt(28 / 6))) < 1e-8);
  rows[8].day = day(99);
  assert.equal(standardized(rows, 8, 0), null);
});
test('16 段目标线与单段提速试算', () => {
  const plan = racePlan(Array(16).fill(300), 84, 10);
  assert.equal(plan[15].delta, -240);
  assert.equal(plan[0].target, 315);
  assert.equal(plan[1].save, 30);
  assert.equal(racePlan([20], 40, 10), null);
});
