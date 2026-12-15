// Run: node --test tools/wechat/lab-test.cjs. Uses an in-memory bundle and isolated WeChat doubles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../../miniprogram');
const lab = path.join(root, 'components/lab');
const read = (name) => readFileSync(path.join(lab, name), 'utf8');
const bundle = buildSync({
  entryPoints: [path.join(root, 'entry.js')],
  write: false,
  bundle: true,
  format: 'cjs',
  platform: 'neutral',
  target: 'es2018',
}).outputFiles[0].text;
const run = (text, dependencies = {}) => {
  const mod = { exports: {} };
  compileFunction(text, ['module', 'exports', 'require'])(mod, mod.exports, (key) => dependencies[key]);
  return mod.exports;
};
const E = run(bundle);
const plot = run(read('plot.js'));
const M = run(read('metrics.js'), { '../../engine': E });
const incident = (dataset = {}, value) => ({ currentTarget: { dataset }, detail: { value } });
function create(training = {}, rows = [], target = '', storageKey, stores) {
  const platform = { rows: structuredClone(rows), confirm: true, notices: [], events: [] };
  const wx = {
    getStorageSync(key) {
      if (stores) return structuredClone(stores.get(key));
      assert.equal(key, 'running-world-lab');
      return structuredClone(platform.rows);
    },
    setStorageSync(key, data) {
      if (stores) return stores.set(key, structuredClone(data));
      assert.equal(key, 'running-world-lab');
      if (platform.full) throw Error('空间不足');
      platform.rows = structuredClone(data);
    },
    showModal({ title, content, success }) {
      platform.notices.push(title + ' ' + content);
      success?.({ confirm: platform.confirm });
    },
    showToast({ title }) {
      platform.notices.push(title);
    },
  };
  let cfg;
  compileFunction(read('index.js'), ['require', 'Component', 'wx'])(
    (name) => ({ '../../engine': E, './metrics': M, './plot': plot })[name],
    (component) => (cfg = component),
    wx,
  );
  const page = {
    ...cfg.methods,
    data: structuredClone(cfg.data),
    properties: { training: structuredClone(training), target, storageKey },
    setData(data, done) {
      Object.assign(this.data, data);
      done?.();
    },
    triggerEvent(name, detail) {
      platform.events.push(name);
      if (name === 'save') {
        platform.lastPatch = structuredClone(detail);
        if (platform.defer) return;
        if (!platform.full) {
          this.properties.training = { ...this.properties.training, ...structuredClone(detail) };
          cfg.properties.training.observer.call(this);
        }
        this.saveResult?.(!platform.full);
      }
    },
  };
  cfg.lifetimes.attached.call(page);
  return {
    page,
    platform,
    ready: () => cfg.lifetimes.ready.call(page),
    detach: () => cfg.lifetimes.detached.call(page),
    changeTarget: (key) => cfg.properties.target.observer.call(page, key),
  };
}
test('all native lab event bindings resolve, all 112 catalog records have a real input route', () => {
  const { page } = create();
  for (const [, method] of read('index.wxml').matchAll(/(?:bind|catch):?[\w-]+="(\w+)"/g))
    assert.equal(typeof page[method], 'function', method);
  assert.equal(page.data.count, 112);
  assert.equal(new Set(M.catalog.map((c) => c.id)).size, 112);
  const keys = new Set();
  for (const c of M.catalog) {
    assert.ok(c.sources.length, c.id);
    for (const { key } of c.sources) {
      keys.add(key);
      assert.ok(key === 'sessions' || M.spec(key)?.length > 1, c.id + ' / ' + key);
    }
  }
  for (const key of Object.keys(E.schemas)) assert.ok(keys.has(key), key);
});
test('112 native chart entries calculate from the same fixture as the site', async (t) => {
  const { fixture } = await import('../lab-fixture.mjs');
  const { s, rows, last } = fixture();
  Object.assign(s, {
    plan: { start: last, ids: ['squat'], days: 3, seconds: 30 },
    labScores: { [last]: [10, 20, 30, 40, 50, 60, 70, 80] },
    labSpeeds: {
      [last]: [
        [1, 1.2],
        [1.1, 1.3],
      ],
    },
    raceGoal: [60, 10],
    labPace: { [last]: [270, 280, 290, 300] },
  });
  for (const { id, title, sources } of M.catalog)
    await t.test(id + ' ' + title, () => {
      const results = M.panels(id, s, rows, last);
      assert.ok(results.length, id + ' no chart');
      for (const p of results) {
        assert.ok(p.title && p.labels.length && p.data.length);
        let operations = 0;
        const coords = (...values) => {
          assert.ok(values.every(Number.isFinite), id + ' invalid canvas coordinates ' + values);
          operations++;
        };
        const ctx = {
          beginPath() {},
          stroke() {},
          fill() {},
          moveTo: coords,
          lineTo: coords,
          arc: coords,
          fillRect: coords,
          fillText: (label, x, y) => coords(x, y),
        };
        for (let i = 0; i < p.labels.length; i++) plot.paint(ctx, p, i, M.axes);
        assert.ok(operations > 1, id + ' no drawing');
        assert.ok(
          p.data.every((row) => row.slice(1).some(Number.isFinite)),
          id + ' data',
        );
      }
      const keys = new Set(sources.map((s) => s.key));
      const partial = Object.fromEntries(
        Object.entries(s).filter(
          ([k]) => keys.has(k) || (keys.has('sessions') && ['logs', 'activities', 'plan'].includes(k)),
        ),
      );
      const limitedRows = rows.filter((r) => keys.has(r.key));
      assert.ok(M.panels(id, partial, limitedRows, last).length, id + ' missing input route');
      const blank = M.panels(id, {}, [], last);
      if (id !== 'E16') assert.deepEqual(blank, [], id + ' blank');
    });
});
test('group and text filters combine, catalog pagination and back preserve the active filter', () => {
  const { page } = create();
  assert.equal(page.data.list.length, 24);
  page.group(incident({ key: 'T' }));
  assert.equal(page.data.count, 40);
  page.more();
  assert.equal(page.data.list.length, 40);
  page.search(incident({}, 't30'));
  assert.equal(page.data.list.length, 1);
  page.select(incident({ id: 'T30' }));
  assert.equal(page.data.panels.length, 0);
  page.home();
  assert.equal(page.data.list[0].id, 'T30');
  page.group(incident({ key: 'P' }));
  assert.equal(page.data.count, 0);
});
test('manual entry validates fields, asks before overwrite and delete, persists records across launches', async () => {
  const { page, platform } = create();
  const day = '2025-01-02';
  page.detail('P20');
  page.edit(incident({ key: 'pain' }));
  const part = page.data.fields[0].options[3];
  page.changeDate(incident({}, day));
  page.changeField(incident({ i: 0 }, '3'));
  page.changeField(incident({ i: 1 }, '11'));
  await page.save();
  assert.ok(page.data.error);
  assert.equal(platform.rows.length, 0);
  page.changeField(incident({ i: 1 }, '7'));
  await page.save();
  assert.deepEqual(platform.rows, [E.validate('pain', day, [part, 7])]);
  assert.ok(page.data.panels.length);
  const two = create({}, platform.rows);
  two.page.detail('P20');
  two.page.edit(incident({ key: 'pain' }));
  two.page.fill(incident({ i: 0 }));
  assert.deepEqual(two.page.data.values, [part, '7']);
  assert.equal(two.page.data.choice[0], 3);
  two.platform.confirm = false;
  two.page.changeField(incident({ i: 1 }, '8'));
  await two.page.save();
  await two.page.remove(incident({ i: 0 }));
  assert.deepEqual(two.platform.rows, platform.rows);
  two.platform.confirm = true;
  await two.page.save();
  assert.deepEqual(two.platform.rows, [E.validate('pain', day, [part, 8])]);
  two.page.edit(incident({ key: 'pain' }));
  await two.page.remove(incident({ i: 0 }));
  assert.equal(two.platform.rows.length, 0);
  assert.equal(two.page.data.panels.length, 0);
});
test('batch input is atomic on validation, duplicates, cancellation and storage failure', async () => {
  const { page, platform } = create();
  page.detail('T10');
  page.edit(incident({ key: 'vo' }));
  page.mode();
  const first = 'date,vo2\n2025-01-01,54\n';
  for (const [value, fail] of [
    ['2025-01-01,52', true],
    ['2025-01-02,900', true],
    ['2025-01-02,55', false],
  ]) {
    page.inputCSV(incident({}, first + value));
    platform.confirm = false;
    await page.save();
    assert.equal(!!page.data.error, fail);
    assert.deepEqual(platform.rows, []);
  }
  platform.full = true;
  platform.confirm = true;
  await page.save();
  assert.ok(page.data.error);
  assert.deepEqual(platform.rows, []);
  platform.full = false;
  await page.save();
  assert.equal(platform.rows.length, 2);
  assert.deepEqual(
    page.data.points.map((p) => p.text),
    ['54', '55'],
  );
});
test('training-backed data is round-tripped using the parent event, not the lab storage', async () => {
  const training = { logs: [], activities: [], favorites: ['squat'] };
  const { page, platform } = create(training);
  page.detail('P29');
  page.edit(incident({ key: 'wellness' }));
  const day = '2025-01-01';
  page.changeDate(incident({}, day));
  page.changeField(incident({ i: 3 }, '70'));
  page.changeField(incident({ i: 5 }, '20'));
  await page.save();
  assert.deepEqual(page.properties.training, {
    ...training,
    wellness: { [day]: [null, null, null, 70, null, 20] },
  });
  assert.deepEqual(platform.events, ['save']);
  assert.deepEqual(platform.rows, []);
  assert.equal(page.data.points[0].text, '14');
  page.seriesPick(incident({}, 1));
  assert.equal(page.data.points[0].text, '56');
  page.inspect(incident({ index: 0 }));
  assert.match(platform.notices.at(-1), /脂肪量.*14/);
  page.edit(incident({ key: 'wellness' }));
  await page.remove(incident({ i: 0 }));
  assert.deepEqual(page.properties.training, { ...training, wellness: {} });
  page.detail('P21');
  page.edit(incident({ key: 'sessions' }));
  assert.equal(platform.events.at(-1), 'train');
});
test('measurement pairs share a zero axis and support paging without losing row details', () => {
  const day = '2025-01-02',
    values = Array.from({ length: 20 }, (_, i) => (i % 2 ? 0.75 : 1.25));
  const { page, platform } = create({ labSpeeds: { [day]: [values, values.map(() => 1)] } });
  page.detail('T30');
  assert.equal(page.data.count, 20);
  assert.equal(page.data.from, 9);
  assert.equal(page.data.barBase, 50);
  assert.equal(page.data.points[0].left, 50);
  assert.equal(page.data.points[1].left, 0);
  page.turn(incident({ next: 'first' }));
  assert.equal(page.data.from, 1);
  page.turn(incident({ next: 'next' }));
  assert.equal(page.data.from, 13);
  page.inspect(incident({ index: 12 }));
  assert.match(platform.notices.at(-1), /^13 .*0\.25/);
});
test('manual pace and special records enforce array length, range, ordering and missing measurements', () => {
  const day = '2025-01-02';
  for (const [key, a] of [
    ['labSpeeds', ['1 2', '1']],
    ['labSpeeds', ['1', '1']],
    ['effort', ['12', '0']],
    ['labPace', ['200']],
    ['races', ['120 52']],
    ['wellness', ['8', '', '', '', '7', '']],
  ])
    assert.throws(() => M.validate(key, day, a));
  const pace = M.validate('labPace', day, ['250 300 350']);
  assert.deepEqual(
    M.panels('T15', { labPace: { [day]: pace.v } }, [])[0].data.map((row) => row[1]),
    pace.v,
  );
  assert.deepEqual(M.validate('effort', day, ['0', '0']).v, [0, 0]);
  assert.throws(() => M.validate('effort', '2025-02-30', ['30', '3']));
});

test('external graph and lookup links handle initial values, changes and an empty reset', () => {
  const { page, changeTarget } = create({}, [], 'p13');
  assert.equal(page.data.detail.id, 'P13');
  changeTarget('T10');
  assert.equal(page.data.detail.id, 'T10');
  changeTarget('');
  assert.equal(page.data.detail, null);
  assert.equal(page.data.count, 112);
});

test('weekly targets and HYROX targets retain their site-compatible arrays and support earlier races', async () => {
  const { page } = create({
    races: { '2025-02-02': Array(16).fill(100), '2025-03-01': Array(16).fill(130) },
  });
  page.detail('E01');
  page.edit(incident({ key: 'goals' }));
  assert.deepEqual(page.data.values, ['15', '20', '60', '3']);
  page.changeField(incident({ i: 3 }, '5'));
  await page.save();
  assert.deepEqual(page.properties.training.goals, [15, 20, 60, 5]);
  page.detail('H20');
  page.edit(incident({ key: 'raceGoal' }));
  page.changeField(incident({ i: 0 }, '60'));
  await page.save();
  assert.deepEqual(page.properties.training.raceGoal, [60, 10]);
  assert.equal(page.data.points.at(-1).text, '2080');
  page.racePick(incident({}, 1));
  assert.equal(page.data.points.at(-1).text, '1600');
  page.seriesPick(incident({}, 3));
  assert.equal(page.data.points.at(-1).text, '10');
});
test('bulk diary import preserves rest days and rejects partial batches', async () => {
  const { page } = create();
  page.detail('T05');
  page.edit(incident({ key: 'effort' }));
  page.mode();
  const rows = Array.from(
    { length: 28 },
    (_, i) => '2025-01-' + String(i + 1).padStart(2, '0') + ',' + (i % 7 ? '30,5' : '0,0'),
  );
  page.inputCSV(incident({}, [...rows, rows[0]].join('\n')));
  await page.save();
  assert.equal(page.properties.training.effort, undefined);
  page.inputCSV(incident({}, rows.join('\n')));
  await page.save();
  assert.equal(page.data.points[0].text, '1');
  assert.equal(Object.keys(page.properties.training.effort).length, 28);
});

test('motion scores, jump and speed measurements stay distinct from examples and manual ratings', () => {
  const day = '2025-01-01';
  const score = { day, method: 'pose', type: 'squat', kind: 'test', score: 83, source: 'import' };
  const jump = { day, kind: 'jump', method: 'manual', metrics: [{ value: 32, unit: 'cm' }] };
  const speed = { day, kind: 'speed', method: 'manual', metrics: [{ value: 1.2, unit: 'm/s' }] };
  const training = {
    reports: [score, { ...score, score: 99, source: 'demo' }, jump, { ...jump, source: 'sample' }, speed],
    labScores: { [day]: [50] },
  };
  const { page } = create(training);
  page.detail('P01');
  assert.equal(page.data.panels.length, 2);
  assert.equal(page.data.points[0].text, '83');
  page.panelPick(incident({}, 1));
  assert.equal(page.data.points[0].text, '50');
  page.detail('T25');
  page.edit(incident({ key: 'jump' }));
  page.changeDate(incident({}, day));
  assert.equal(page.data.sampleCount, 1);
  page.takeSamples();
  assert.equal(page.data.values[0], '32');
  page.detail('T30');
  page.edit(incident({ key: 'labSpeeds' }));
  page.changeDate(incident({}, day));
  page.takeSamples();
  assert.deepEqual(page.data.values, ['1.2', '']);
});

test('speed CV uses the same sample-standard-deviation convention as the web report', () => {
  const samples = [1, 2, 3];
  const p = M.panels('T40', { labSpeeds: { '2025-01-01': [samples, samples] } }, []);
  assert.equal(p[0].data[0][1], 50);
});

test('canvas measures the native view, ignores stale draw callbacks and falls back to data rows', () => {
  const { page, ready, detach } = create(
    {},
    [E.validate('vo', '2025-03-01', [46]), E.validate('vo', '2025-03-02', [48])],
    'T10',
  );
  const requests = [];
  let calls = 0;
  const canvas = {
    getContext(type) {
      assert.equal(type, '2d');
      return {
        scale(x, y) {
          assert.equal(x, 2);
          assert.equal(y, 2);
        },
        fillText() {
          calls++;
        },
        fillRect() {},
        beginPath() {},
        lineTo() {},
        moveTo() {},
        stroke() {},
        fill() {},
        arc() {},
      };
    },
  };
  const box = { node: canvas, width: 320, height: 200 };
  page.createSelectorQuery = () => ({
    select(v) {
      assert.equal(v, '#lab-plot');
      return this;
    },
    fields() {
      return this;
    },
    exec(cb) {
      requests.push(cb);
    },
  });
  ready();
  page.seriesPick(incident({}, 1));
  requests.shift()([box]);
  assert.equal(calls, 0);
  requests.shift()([box]);
  assert.ok(calls);
  assert.equal(canvas.width, 640);
  assert.equal(canvas.height, 400);
  assert.equal(page.data.plotError, false);
  page.seriesPick(incident({}, 0));
  requests.shift()([null]);
  assert.equal(page.data.plotError, true);
  assert.equal(page.data.points.length, 2);
  page.detail('T10');
  detach();
  requests.shift()([null]);
  assert.equal(page.data.plotError, false);
});

test('daily records keep edits and history until parent storage succeeds, and send only changed keys', async () => {
  const { page, platform } = create({ logs: [{ id: 'earlier' }], effort: { '2025-01-01': [10, 3] } });
  page.detail('T04');
  page.edit(incident({ key: 'effort' }));
  page.fill(incident({ i: 0 }));
  page.changeField(incident({ i: 0 }, '45'));
  platform.full = true;
  await page.save();
  assert.equal(page.data.source, 'effort');
  assert.deepEqual(page.data.values, ['45', '3']);
  assert.deepEqual(page.properties.training.effort['2025-01-01'], [10, 3]);
  assert.ok(page.data.error);
  assert.deepEqual(platform.lastPatch, { effort: { '2025-01-01': [45, 3] } });
  platform.full = false;
  await page.save();
  assert.equal(page.data.source, '');
  assert.deepEqual(page.properties.training.effort['2025-01-01'], [45, 3]);
  page.edit(incident({ key: 'effort' }));
  platform.full = true;
  await page.remove(incident({ i: 0 }));
  assert.equal(page.data.source, 'effort');
  assert.equal(page.data.recent.length, 1);
  assert.ok(page.data.error);
});
test('delayed acknowledgement blocks duplicate goal writes and cannot close another chart', async () => {
  const { page, platform } = create();
  page.detail('P22');
  page.edit(incident({ key: 'goals' }));
  platform.defer = true;
  await page.save();
  await page.save();
  assert.equal(page.data.source, 'goals');
  assert.deepEqual(platform.events, ['save']);
  page.detail('P29');
  page.edit(incident({ key: 'wellness' }));
  page.saveResult(true);
  assert.equal(page.data.source, 'wellness');
});
test('native video scores stay distinct from pose imports and synthetic records', () => {
  const day = '2025-01-01';
  const actual = { day, source: 'import', kind: 'test', method: 'visionkit', type: 'squat', score: 0 };
  const state = {
    reports: [actual, { ...actual, score: 91, method: 'pose' }, { ...actual, score: 99, source: 'demo' }],
  };
  for (const id of ['P01', 'T33']) {
    const rows = M.panels(id, state, []);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((p) => p.title.includes('微信视频')).data[0][1], 0);
    assert.equal(rows.find((p) => p.title.includes('动捕导入')).data[0][1], 91);
  }
});
test('nulls and booleans are never silently converted to a measured zero', () => {
  const day = '2025-01-01';
  for (const values of [
    [false, 0],
    [null, 0],
    [0, null],
    [[], 0],
  ])
    assert.throws(() => M.validate('effort', day, values));
  assert.deepEqual(M.validate('labScores', day, [0, null, null, null, null, null, null, null]).v, [
    0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
});

test('guest and account chart writes and deletes stay in separate storage keys', async () => {
  const guest = 'running-world-lab',
    a = guest + ':Runner_A-123',
    b = guest + ':runner_b';
  const day = '2025-01-01',
    stores = new Map([[guest, [E.validate('vo', day, [35])]]]);
  for (const [key, value] of [
    [a, 46],
    [b, 58],
  ]) {
    const { page } = create({}, [], 'T10', key, stores);
    assert.equal(page.data.panels.length, 0);
    page.edit(incident({ key: 'vo' }));
    assert.equal(page.data.recent.length, 0);
    page.changeDate(incident({}, day));
    page.changeField(incident({ i: 0 }, String(value)));
    await page.save();
    assert.deepEqual(stores.get(key), [E.validate('vo', day, [value])]);
  }
  const { page } = create({}, [], 'T10', a, stores);
  assert.equal(page.data.points[0].text, '46');
  page.edit(incident({ key: 'vo' }));
  assert.equal(page.data.recent.length, 1);
  await page.remove(incident({ i: 0 }));
  assert.deepEqual(stores.get(a), []);
  assert.equal(create({}, [], 'T10', b, stores).page.data.points[0].text, '58');
  assert.equal(create({}, [], 'T10', undefined, stores).page.data.points[0].text, '35');
});

test('invalid account keys fail closed and never fall back to the guest key', async () => {
  const stores = new Map([['running-world-lab', [E.validate('vo', '2025-01-01', [36])]]]);
  const reads = [];
  const original = stores.get.bind(stores);
  stores.get = (k) => {
    reads.push(k);
    return original(k);
  };
  for (const key of [
    '',
    null,
    'running-world-v1',
    'running-world-lab:',
    'running-world-lab:X:Y',
    'running-world-lab:A/B',
    'running-world-lab:user%',
    'running-world-lab:\n',
  ]) {
    const { page } = create({}, [], 'T10', key, stores);
    assert.ok(page.data.error);
    assert.equal(page.data.panels.length, 0);
    page.edit(incident({ key: 'vo' }));
    page.changeField(incident({ i: 0 }, '55'));
    await page.save();
    assert.ok(page.data.error);
  }
  assert.deepEqual(reads, []);
  assert.equal(stores.size, 1);
});

test('a chart replacement or deletion awaiting confirmation cannot cross a changed account or detached page', async () => {
  const a = 'running-world-lab:a',
    b = 'running-world-lab:b',
    day = '2025-01-01';
  const before = [
    [a, [E.validate('vo', day, [45])]],
    [b, [E.validate('vo', day, [70])]],
  ];
  for (const operation of ['save', 'remove']) {
    for (const detachPage of [false, true]) {
      const stores = new Map(structuredClone(before));
      const { page, detach } = create({}, [], 'T10', a, stores);
      page.edit(incident({ key: 'vo' }));
      page.fill(incident({ i: 0 }));
      page.changeField(incident({ i: 0 }, '89'));
      const pending = page[operation](incident({ i: 0 }));
      if (detachPage) detach();
      else page.properties.storageKey = b;
      await pending;
      assert.deepEqual([...stores], before);
    }
  }
});

test('P01 and T33 separate local 33-point video, VisionKit, imported and manual scores', () => {
  const day = '2025-03-01',
    current = { day, source: 'import', kind: 'run', type: 'run', method: 'local33', score: 88 };
  const state = {
    reports: [
      current,
      { ...current, score: 91, method: 'visionkit' },
      { ...current, method: 'pose', score: 77 },
      { ...current, day: '2025-01-01', score: 42 },
      { ...current, source: 'demo', score: 100 },
      { ...current, source: 'synthetic', score: 99 },
      { ...current, id: 'demo:running', score: 100 },
      { ...current, quality: { sufficient: false }, score: 90 },
    ],
    labScores: { [day]: [54] },
  };
  for (const id of ['P01', 'T33']) {
    const rows = M.panels(id, state, [], day);
    assert.equal(rows.length, 4);
    const local = rows.find((p) => p.title.includes('本机 33 点'));
    assert.equal(local.data[0][1], 88);
    if (id === 'T33') assert.equal(local.data[0][2], 42);
    assert.equal(rows.find((p) => p.title.includes('微信视频')).data[0][1], 91);
    assert.equal(rows.find((p) => p.title.includes('动捕导入')).data[0][1], 77);
    assert.equal(rows.find((p) => p.title.includes('手动评分')).data[0][1], 54);
  }
});
