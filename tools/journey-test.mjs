import test from 'node:test';
import assert from 'node:assert/strict';
import { localDay, schedule } from '../js/core/training.js';
import { validate } from '../js/core/lab-data.js';
import {
  addSet,
  baseline,
  retest,
  linksFor,
  real,
  season,
  validationGroups,
  restorePrefs,
  mergeActivity,
  swapPlan,
  proposePlan,
  savePrefs,
} from '../js/core/journey.js';
import { coachData, coachReply, draftSets, period } from '../js/core/assistant.js';
const now = Date.now(),
  today = localDay(now);
const trial = {
  kind: 'test',
  id: 't1',
  type: 'backSquat',
  source: 'camera',
  label: '杠铃深蹲',
  at: now,
  view: 'sagittal',
  weight: 60,
  speeds: [{ speed: 0.8 }, { speed: 0.6 }],
  frames: [{ t: 0 }, { t: 5000 }],
  result: { valid: true },
};
const state = {
  logs: [],
  activities: [],
  favorites: [],
  plan: { id: 'p1', start: today, title: '基础力量', ids: ['backSquat'], seconds: 30, days: 3 },
};
const run = { id: 'r1', source: 'video', at: now, kind: 'run', view: 'sagittal', score: 71 };
const opts = { setType: 'normal', kg: 60, reps: 2, feel: '适中' };
const context = { records: [trial, run], data: state, prefs: {}, profile: { goal: '力量训练' }, lab: [] };
test('retest completion follows real run date and disappears on deletion', () => {
  const rows = [trial, { ...run, source: 'demo' }, { ...run, result: { quality: { sufficient: false } } }];
  assert.equal(retest(rows, today), undefined);
  assert.equal(retest([run, ...rows], today), run);
  assert.equal(retest([run], '2020-01-01'), undefined);
  assert.equal(real({ ...run, id: 'demo:01' }), false);
});
test('matched baseline excludes changed view, load and invalid trials', () => {
  const p = { ...trial, at: now - 10000 };
  assert.equal(
    baseline(
      [{ ...p, weight: 70 }, { ...p, view: 'frontal' }, { ...p, result: { valid: false } }, trial],
      trial,
    ),
    undefined,
  );
  assert.equal(baseline([p, trial], trial), p);
});
test('test, training set and daily task share identifiers and block double save', () => {
  const next = addSet(state, trial, opts);
  assert.equal(next.logs[0].taskId, linksFor(state.plan, today, trial.type).taskId);
  assert.equal(next.logs[0].seconds, 5);
  assert.ok(Math.abs(next.logs[0].velocity.loss - 25) < 1e-8);
  assert.throws(() => addSet(next, trial, opts));
  assert.throws(() => addSet(state, { ...trial, source: 'demo' }, opts));
  assert.equal(addSet(state, trial, { ...opts, feel: '不适' }).paused, true);
});
test('calendar moves tasks without changing dates or losing retests', () => {
  const to = schedule(state.plan, 6).day;
  const plan = swapPlan(state.plan, today, to, today);
  assert.equal(schedule(plan, 0).kind, '复测');
  assert.equal(schedule(plan, 6).day, to);
  assert.equal(schedule(plan, 6).kind, '训练');
  assert.throws(() => swapPlan(plan, today, today, today));
  assert.throws(() => swapPlan(plan, today, '2021-02-01', today));
});
test('restore reads older backups without erasing newer preferences', () => {
  assert.deepEqual(restorePrefs({ training: state, connection: 'x' }), { training: state });
  assert.throws(() => restorePrefs({ 'lab.v1': [{ key: 'bad' }] }));
  assert.throws(() => restorePrefs({ training: { ...state, plan: { ...state.plan, order: [0] } } }));
});
test('quota rollback restores previous training and sensor state', () => {
  const store = new Map([['achen.training', '{}']]);
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem(k, v) {
      if (k === 'achen.lab.v1') throw Error('quota');
      store.set(k, v);
    },
    removeItem: (k) => store.delete(k),
  };
  try {
    assert.throws(() => savePrefs({ training: state, 'lab.v1': [] }));
    assert.equal(store.get('achen.training'), '{}');
  } finally {
    delete globalThis.localStorage;
  }
});
test('activity import merges channels, rejects collisions and deduplicates', () => {
  const a = { at: now, km: 5, seconds: 1250 },
    s = validate('stream', today, ['心率 bpm', [120, 121]], now);
  const m = mergeActivity(state, [], a, [s]);
  const again = mergeActivity(m.data, m.rows, a, [s]);
  assert.equal(again.rows.length, 1);
  assert.equal(again.data.activities.length, 1);
  assert.throws(() => mergeActivity(m.data, m.rows, { ...a, seconds: 100 }, [s]));
  assert.throws(() => mergeActivity(m.data, m.rows, a, [{ ...s, v: ['心率 bpm', [90, 100]] }]));
});
test('VBT agreement stays separate per reference device and view', () => {
  const t = { ...trial, reference: { device: 'Metric VBT', values: [0.75, 0.59] } };
  const groups = validationGroups([
    t,
    { ...t, view: 'frontal' },
    { ...t, reference: { ...t.reference, device: '其他' } },
    { ...t, source: 'demo' },
  ]);
  assert.equal(groups.length, 3);
  assert.ok(Math.abs(groups[0].mae - 0.03) < 1e-9);
});
test('chat drafts never apply mutations and include exercise IDs', () => {
  const draft = coachReply('记录深蹲 80kg，5次，3组', context);
  assert.equal(draft.patch.logs.length, 3);
  assert.equal(draft.patch.logs[0].exerciseId, 'backSquat');
  assert.equal(state.logs.length, 0);
  assert.equal(draftSets('记录深蹲 80kg 1000次 2组'), undefined);
  assert.equal(draftSets('深蹲 50kg 3次'), undefined);
  assert.equal(draftSets('记录深蹲 -80kg 3次'), undefined);
  assert.equal(coachReply('生成每周2天的计划', context).patch.plan.days, 2);
  assert.equal(proposePlan('力量训练', [], state, 15, 3, today).title, '基础力量');
});
test('coach context omits raw poses, free notes, demo records and raw sensors', () => {
  const summary = coachData(
    {
      ...context,
      records: [trial, { ...run, source: 'demo' }],
      data: { ...state, logs: [{ ...opts, note: 'private' }] },
      lab: [{ key: 'stream', day: today, v: ['心率 bpm', [120, 130]] }],
    },
    [],
  );
  assert.equal(summary.records.length, 1);
  assert.equal(summary.sensors[0].mean, 125);
  assert.doesNotMatch(JSON.stringify(summary), /private|frames|120,130/);
  assert.match(coachReply('解读当前数据', { ...context, context: { recordId: 't1' } }).text, /0.70/);
});
test('annual milestones count a day once across records, sets and activities', () => {
  const data = { ...addSet(state, trial, opts), activities: [{ at: now, km: 5 }] };
  const months = season(data, [trial, run], new Date().getFullYear());
  const m = months[new Date().getMonth()];
  assert.deepEqual(m, { sets: 1, tests: 2, kg: 120, days: 1, km: 5 });
  assert.equal(period(data, 7).days, 1);
});
test('each preference snapshot preserves its own value and excludes credentials', async () => {
  const { snapshot } = await import('../js/ui/cloud.js');
  const values = {
    'achen.theme': 'dark',
    'achen.partner': '8',
    'achen.speak': '1',
    'achen.motion': 'off',
    'achen.connection': 'private',
  };
  globalThis.localStorage = { getItem: (k) => values[k] ?? null };
  try {
    const prefs = restorePrefs(snapshot([]).prefs);
    for (const k of ['theme', 'partner', 'speak', 'motion']) assert.equal(prefs[k], values['achen.' + k]);
    assert.equal(prefs.connection, undefined);
  } finally {
    delete globalThis.localStorage;
  }
});
test('coach matches graph destinations and next scheduled retest', () => {
  assert.equal(coachReply('打开P03图表', context).chartId, 'P03');
  assert.equal(coachReply('打开仰卧起坐', context).test, 'situp');
  assert.ok(coachReply('下次复测', context).text.includes(schedule(state.plan, 6).day));
});
