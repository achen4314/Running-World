import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coachReply, draftSets } from '../js/core/assistant.js';
import { budget, timedSession } from '../js/core/budget.js';
import { proposePlan, restorePrefs } from '../js/core/journey.js';
import { localDay, schedule, findMove } from '../js/core/training.js';
import { accountId } from '../js/ui/cloud.js';
import { parts } from '../js/core/gym.js';
const day = localDay(Date.now());
const first = proposePlan('力量训练', [], { logs: [] }, 25, 3, day, '徒手');
const ask = (q, plan = first) =>
  coachReply(q, {
    records: [],
    data: { logs: [], activities: [], plan },
    profile: { goal: '力量训练' },
    prefs: {},
  });
test('body weight, overhead and loaded squats are distinct', () => {
  for (const name of ['徒手深蹲', '自重深蹲', 'air squat', '深蹲', '无负重深蹲']) {
    const [set] = draftSets('记录' + name + '12次');
    assert.equal(set.move, 'airSquat');
    assert.equal(set.kg, null);
    assert.equal(findMove(set.exerciseId).name, '徒手深蹲');
  }
  assert.equal(ask('打开徒手深蹲').libraryMove, '徒手深蹲');
  assert.equal(ask('打开过头深蹲').test, 'squat');
  assert.equal(ask('打开杠铃深蹲').test, 'backSquat');
  assert.equal(ask('记录深蹲 80kg 3x5').patch.logs[0].move, 'backSquat');
});
test('multi action parsing preserves equipment, set type, order, reps and weights', () => {
  const rows = draftSets(
    '记录热身组徒手深蹲 2组每组12次，正式组哑铃 卧推 12.5kg 3×8；杠铃硬拉 70公斤 6次 1组 力竭',
  );
  assert.deepEqual(
    rows.map((r) => [r.move, r.kg, r.reps, r.setType]),
    [
      ...Array(2).fill(['airSquat', null, 12, 'warmup']),
      ...Array(3).fill(['dbBench', 12.5, 8, 'normal']),
      ['deadlift', 70, 6, 'failure'],
    ],
  );
  assert.equal(new Set(rows.map((r) => r.setId)).size, 6);
  assert.deepEqual(
    draftSets('记录伏地挺身 10次2组和深蹲15次3组').map((r) => r.reps),
    [10, 10, 15, 15, 15],
  );
});
test('equipment variants reference the matching catalog', () => {
  const rows = Object.keys(parts).flatMap((k) =>
    JSON.parse(readFileSync(new URL('../js/data/' + k + '.json', import.meta.url))),
  );
  for (const [name, gear] of [
    ['哑铃深蹲', 'dumbbell'],
    ['哑铃硬拉', 'dumbbell'],
    ['杠铃前蹲', 'barbell'],
    ['杠铃划船', 'barbell'],
    ['壶铃高脚杯蹲', 'kettlebell'],
    ['史密斯深蹲', 'smith machine'],
  ]) {
    const [set] = draftSets('记录' + name + ' 2组 8次');
    assert.equal(rows.find((r) => 'og-' + r[0] === set.exerciseId)?.[2], gear);
  }
  assert.equal(ask('打开RDL').test, 'rdl');
  assert.equal(ask('打开哑铃卧推').test, 'dbBench');
  assert.equal(ask('打开哑铃深蹲').timerMove.id, 'og-0413');
});
test('reject ambiguous, partial, negated and inconsistent drafts', () => {
  for (const q of [
    '徒手深蹲30kg 5次',
    '硬拉 10次加未知动作 5次',
    '卧推10次 俯卧撑',
    '哑铃杠铃卧推 3次',
    '深蹲10次 12次',
    '杠铃硬拉 -5kg 5次',
    '卧推 3次31组',
    '深蹲 0次',
    '取消记录深蹲 1次',
  ])
    assert.equal(ask('记录' + q).patch, undefined, q);
});
test('today override leaves plan, retest and future slots unchanged', () => {
  const before = structuredClone(first),
    patch = ask('今天只有10分钟').patch;
  assert.deepEqual(Object.keys(patch), ['dayPlan']);
  assert.deepEqual(before, first);
  assert.equal(schedule(first, 0, patch.dayPlan).budget.total, 600);
  for (let i = 1; i < 28; i++) assert.deepEqual(schedule(first, i, patch.dayPlan), schedule(first, i));
  assert.equal(schedule({ ...first, id: 'new' }, 0, patch.dayPlan).budget.total, 1500);
  assert.equal(ask('调整今天计划').patch, undefined);
  assert.equal(ask('今天10分钟，每次30分钟').patch, undefined);
  assert.equal(ask('今天只有10分钟', { ...first, order: [1, 0] }).patch, undefined);
  assert.equal(ask('今天只有10分钟', null).patch.dayPlan.planId, null);
});
test('plan difference includes gear, days and time, only cycle confirmation replaces plan', () => {
  const d = ask('生成每周2天每次40分钟哑铃力量计划');
  assert.match(d.text, /当前.*25 分钟.*徒手深蹲.*\n新计划.*每周 2 天.*40 分钟.*哑铃卧推/);
  assert.equal(d.patch.dayPlan, null);
  assert.deepEqual(d.patch.plan.ids, ['dbBench', 'row', 'press']);
  assert.equal(ask('整个周期调整为每次 20 分钟').patch.plan.minutes, 20);
  assert.equal(ask('今天只有 0 分钟').patch, undefined);
  assert.equal(ask('生成每周5天的计划').patch, undefined);
  assert.equal(ask('调整今天计划为181分钟').patch, undefined);
});
test('all 1074 combinations of time and exercise count balance to the second', () => {
  for (let minutes = 2; minutes <= 180; minutes++)
    for (let n = 1; n <= 6; n++) {
      const { blocks, budget: b } = timedSession(
        day,
        Array.from({ length: n }, (_, i) => String(i)),
        minutes,
      );
      const elapsed =
        blocks.reduce((s, x) => s + x.sets * x.seconds + (x.sets - 1) * x.rest, 0) +
        (blocks.length - 1) * b.change;
      assert.equal(elapsed, minutes * 60);
      assert.ok(blocks.every((x) => x.seconds > 0 && x.rest >= 0));
    }
  assert.throws(() => budget(1, ['a']));
  assert.throws(() => budget(10, []));
});
test('legacy plans still work, invalid time budgets cannot be restored', () => {
  const old = { start: day, ids: ['squat'], days: 3, seconds: 30 };
  assert.equal(schedule(old, 7).seconds, 35);
  const training = { plan: old, logs: [], activities: [] };
  assert.deepEqual(restorePrefs({ training }).training.plan, old);
  assert.throws(() => restorePrefs({ training: { ...training, dayPlan: { minutes: -1, ids: ['calf'] } } }));
});
test('production usernames are stable and never use personal email addresses', () => {
  assert.equal(accountId(' Runner_123 '), accountId('runner_123'));
  for (const s of ['x', 'abc@sample.com', 'aa bb', 'x'.repeat(25)]) assert.throws(() => accountId(s));
});
