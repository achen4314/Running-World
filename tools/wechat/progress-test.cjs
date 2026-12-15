// Run against the actual WeChat engine and component after the WeChat build.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const root = path.resolve(__dirname, '../../miniprogram');
const here = root + '/components/progress/';
const now = +new Date(2026, 11, 15, 12);
const stamp = (n) => +new Date(2026, 11, 15 + n, 9);
class Clock extends Date {
  static now() {
    return now;
  }
}
let component;
function load(file) {
  const mod = { exports: {} };
  compileFunction(fs.readFileSync(file + '.js', 'utf8'), ['module', 'require', 'Component', 'Date'], {
    filename: file + '.js',
  })(
    mod,
    (key) => load(path.resolve(path.dirname(file), key)),
    (options) => (component = options),
    Clock,
  );
  return mod.exports;
}
const engine = load(root + '/engine');
const model = load(here + 'model');
load(here + 'index');
const day = (n) => engine.localDay(stamp(n));
const event = (dataset = {}, value = 0) => ({ currentTarget: { dataset }, detail: { value } });
const log = (n, override = {}) => ({
  day: day(n),
  at: stamp(n),
  move: 'calf',
  reps: 8,
  kg: 3,
  seconds: 45,
  ...override,
});
const run = (n, score, override = {}) => ({
  kind: 'run',
  type: 'run',
  label: '跑姿分析',
  source: 'import',
  view: 'sagittal',
  method: 'pose',
  score,
  metrics: [{ label: '步频', unit: '步/分', value: 160 + n }],
  at: stamp(n),
  ...override,
});
function mount(training, target = 'profile') {
  const s = {
    ...component.methods,
    properties: { target, training },
    data: structuredClone(component.data),
    setData(changes) {
      Object.assign(this.data, changes);
    },
    events: [],
    triggerEvent(name, data) {
      this.events.push([name, data]);
    },
  };
  component.lifetimes.attached.call(s);
  return s;
}
test('periods include today and left boundary, exclude future, empty, sample and non-calendar data', () => {
  const training = {
    logs: [0, -1, -6, -7, -27, -28, -80, 1]
      .map((n) => log(n))
      .concat([null, { day: '2025-02-30' }, log(0, { source: 'demo' })]),
    reports: [run(-6, 51), run(-7, 58), run(-28, 60)],
  };
  const before = structuredClone(training);
  for (const [range, len, reports] of [
    [7, 3, 1],
    [28, 5, 2],
    [0, 7, 3],
  ]) {
    const m = model.progress(training, range);
    assert.equal(m.activeDays, len);
    assert.equal(m.reportCount, reports);
    assert.equal(m.rows.length, range || 7);
    assert.equal(m.rows.at(-1).day, day(0));
  }
  assert.deepEqual(before, training);
});
test('sets, timers, activity and total volume use website timeline units, including weighted warm-up sets', () => {
  const training = {
    logs: [log(0), log(0, { kg: null }), log(-2, { setType: 'warmup', kg: 12.5 })],
    activities: [
      { at: stamp(-1), km: 2.33, seconds: 800 },
      { at: stamp(0), km: 1.02, seconds: 400 },
    ],
  };
  const m = model.progress(training, 7);
  assert.deepEqual(
    m.stats.map((x) => x.value),
    ['3', '3', '2.25', '124', '3.35', '2'],
  );
  const web = engine.timeline(training, 7, new Date(now));
  assert.deepEqual(
    m.rows.map((d) => d.volume),
    web.days.map((d) => d.kg),
  );
  assert.equal(m.rows.at(-1).items.length, 3);
  assert.equal(model.summary(m, 2, 0).detail, day(0) + ' · 24 kg');
  assert.equal(model.summary(m, 4, 0).detail, day(0) + ' · 6.67 分钟');
  const empty = model.summary(model.progress({}, 7), 1, 0);
  assert.ok(empty.chart.bars.every((b) => b.height === 0 && Number.isFinite(b.bottom)));
});
test('reports are grouped by condition and exact metric unit, sorted chronologically, never combined with demos', () => {
  const training = {
    reports: [
      run(-6, 30),
      run(-3, 44, { method: 'manual' }),
      run(0, 60, { metrics: [{ label: '步频', unit: 'Hz', value: 2.6 }] }),
      run(-2, 56, { view: 'frontal' }),
      run(-4, 75, { type: 'calf', kind: 'test' }),
      run(-3, 90, { weight: 50 }),
      run(-2, 88, { weight: 25 }),
      run(-1, 0),
      run(0, 100, { source: 'demo' }),
      run(0, 99, { result: { valid: false } }),
    ],
  };
  const m = model.progress(training, 7);
  assert.equal(m.groups.length, 6);
  const t = model.trend(m);
  assert.deepEqual([t.baseline, t.latest, t.change, t.count], ['30', '60', '+30', 3]);
  assert.equal(t.metricNames.length, 3);
  assert.equal(t.chart.bars[1].number, '0');
  assert.equal(model.trend(m, t.groupKey, m.groups[0].metrics.find((x) => x.unit === 'Hz').id).count, 1);
});
test('manually marked videos support real units, negative values and one-sample guidance', () => {
  const r = (n, v) => ({
    kind: 'speed',
    label: '向心速度',
    method: 'manual',
    at: stamp(n),
    metrics: [{ label: '速度', value: v, unit: 'm/s' }],
  });
  const page = mount({ reports: [r(-1, -0.3), r(0, 0.5)] }, 'trend');
  const t = page.data.comparison;
  assert.equal(t.next, 'tips');
  assert.equal(t.change, '+0.8');
  assert.ok(t.chart.bars[0].negative);
  assert.equal(t.chart.bars[0].bottom, 0);
  assert.ok(t.chart.zero > 0);
  page.properties.training = { reports: [r(0, 0)] };
  component.properties.training.observer.call(page);
  assert.equal(page.data.comparison.count, 1);
  assert.equal(page.data.chart.zero, 0);
});
test('all history pages bounded to 28 training days or 14 measurements, point controls cross neither end', () => {
  const a = Array.from({ length: 100 }, (_, i) => -i);
  const s = mount({ logs: a.map((n) => log(n)), reports: a.map((n) => run(n, 55)) });
  s.period(event({ days: 0 }));
  assert.equal(s.data.chart.pages, 4);
  assert.equal(s.data.chart.bars.length, 28);
  s.select(event({ index: 0 }));
  s.move(event({ step: -1 }));
  assert.equal(s.data.chart.active, 0);
  s.move(event({ step: 1 }));
  assert.equal(s.data.chart.active, 1);
  s.turn(event({ step: 1 }));
  assert.equal(s.data.chart.last, day(-28));
  s.section(event({ target: 'trend' }));
  assert.equal(s.data.chart.bars.length, 14);
  assert.equal(s.data.chart.pages, 8);
  s.turn(event({ step: 7 }));
  assert.equal(s.data.chart.bars.length, 2);
  assert.equal(s.data.chart.first, day(-99));
  s.period(event({ days: 28 }));
  assert.equal(s.data.comparison.count, 28);
  s.chooseMetric(event({}, 1));
  assert.equal(s.data.comparison.unit, '步/分');
});
test('prop observers, selectors, empty guides and feature navigation update without stale points', () => {
  const s = mount(null);
  assert.equal(s.data.chart, null);
  s.go(event({ id: 'train' }));
  component.properties.target.observer.call(s, 'trend');
  assert.equal(s.data.comparison, null);
  s.go(event({ id: 'test' }));
  assert.deepEqual(s.events, [
    ['go', { id: 'train' }],
    ['go', { id: 'test' }],
  ]);
  s.properties.training = { logs: [log(-1)], reports: [run(0, 30), run(-1, 45, { view: 'frontal' })] };
  component.properties.training.observer.call(s);
  assert.equal(s.data.groups.length, 2);
  s.chooseGroup(event({}, 1));
  assert.equal(s.data.comparison.latest, '45');
  component.properties.target.observer.call(s, 'summary');
  s.chooseMetric(event({}, 2));
  assert.equal(s.data.chartKey, 2);
  assert.equal(s.data.chart.active, 5);
  assert.equal(s.data.items.length, 1);
  component.lifetimes.detached.call(s);
  assert.equal(s.model, null);
  const template = fs.readFileSync(here + 'index.wxml', 'utf8');
  for (const [, method] of template.matchAll(/bind(?:tap|change)="(\w+)"/g))
    assert.equal(typeof s[method], 'function');
});
test('live barbell and manual speed results have independent charts and return to their capture screen', () => {
  const speed = { at: stamp(0), kind: 'speed', metrics: [{ label: '向心均速', value: 0.48, unit: 'm/s' }] };
  const state = {
    activities: [{ at: stamp(0), km: 6 }],
    reports: [
      { ...speed, method: 'plate', label: '杠铃向心均速' },
      { ...speed, method: 'manual', label: '向心均速' },
    ],
  };
  const s = mount(state);
  assert.equal(s.data.chartKey, 3);
  s.section(event({ target: 'trend' }));
  assert.equal(s.data.groups.length, 2);
  assert.equal(s.data.comparison.next, 'plate');
  s.chooseGroup(event({}, 1));
  assert.equal(s.data.comparison.next, 'tips');
});

test('local 33-point trends show a distinct method and never use VisionKit or pose scores as baseline', () => {
  const scores = [
    run(-3, 61, { method: 'local33' }),
    run(-2, 90, { method: 'visionkit' }),
    run(-1, 75),
    run(0, 70, { method: 'local33' }),
    run(0, 98, { method: 'local33', source: 'synthetic' }),
  ];
  const m = model.progress({ reports: scores }, 7);
  assert.equal(m.groups.length, 3);
  const local = m.groups.find((g) => g.method === 'local33');
  assert.match(local.name, /本机 33 点/);
  const t = model.trend(m, local.key);
  assert.deepEqual([t.baseline, t.latest, t.change, t.count, t.next], ['61', '70', '+9', 2, 'run']);
});
