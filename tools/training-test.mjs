import assert from 'node:assert/strict';
import { motion, moves } from '../js/core/moves.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { schedule, catalog, recommend, explain } from '../js/core/training.js';
import { fitActivity } from '../js/core/activity.js';
import { matchPatch } from '../js/ui/bench.js';

for (const move of moves) {
  const frames = TEST_DEMOS[move.id]({});
  const r = motion(frames, move);
  assert.equal(r.reps.length, 5, move.id);
  assert.ok(r.reps.every((p) => p.up > 0 && p.down > 0));
  assert.ok(
    !motion(
      frames.map((f) => ({ ...frames[0], t: f.t })),
      move,
    ).valid,
  );
  const missing = frames.map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, v: 0 })) }));
  assert.equal(motion(missing, move).valid, false);
}
assert.equal(new Set(catalog.map((m) => m.id)).size, 35);
for (let n = 1; n <= 4; n++) {
  const days = Array.from({ length: 28 }, (_, i) =>
    schedule({ start: '2026-12-18', days: n, ids: ['calf'], seconds: 30 }, i),
  );
  assert.equal(days.filter((d) => d.kind === '训练').length, n * 4);
  assert.equal(days.filter((d) => d.kind === '复测').length, 4);
  assert.equal(days[27].day, '2027-01-14');
}
assert.equal(recommend(null, '改善跑姿', [{ feel: '吃力' }]), '轻松活动');
assert.match(
  explain(
    '步频',
    [
      { id: 'a', view: 'frontal', cadence: 168 },
      { id: 'b', view: 'sagittal', cadence: 171 },
      { id: 'c', view: 'frontal', cadence: 166 },
    ],
    [],
    [],
  ),
  /增加 2.0/,
);
assert.throws(() => fitActivity(new ArrayBuffer(16), 'invalid'));
const bytes = [
  14, 16, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0, 64, 0, 0, 20, 0, 3, 253, 4, 134, 5, 4, 134, 3, 1, 2,
];
for (let i = 0; i < 2; i++) bytes.push(0, 1 + 60 * i, 0, 0, 0, 0, 100 * i, 0, 0, 120 + i * 2);
bytes[4] = bytes.length - 14;
const a = fitActivity(new Uint8Array(bytes).buffer, 'run.fit');
assert.equal(a.hr, 121);
assert.equal(a.seconds, 60);
assert.equal(a.km, 0.256);
const image = new Uint8ClampedArray(45 * 45 * 4);
for (let y = 14; y < 25; y++)
  for (let x = 19; x < 30; x++) image.fill(255, (y * 45 + x) * 4, (y * 45 + x + 1) * 4);
assert.deepEqual(
  matchPatch({ getImageData: () => ({ data: image }) }, 22, 22, new Uint8ClampedArray(11 * 11 * 4).fill(255)),
  [24, 19],
);
console.log('通过：15 项动作、低可见度、静态片段、四周计划、教练、FIT 与器械跟踪');
