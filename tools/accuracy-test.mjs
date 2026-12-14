import test from 'node:test';
import assert from 'node:assert/strict';
import { lifts, plate } from '../js/core/capture.js';
const profiles = [];
for (const fps of [30, 60, 120])
  for (const duration of [0.4, 0.7, 1, 1.5])
    for (const r of [20, 28]) {
      const distance = 0.45,
        expected = distance / duration;
      const name = fps + ' fps · ' + duration + ' s · ' + r + ' px';
      test('pixel benchmark ' + name, () => {
        let seed = { x: 80, y: 130 };
        const points = [];
        for (let i = 0; i <= Math.ceil((duration + 0.6) * fps); i++) {
          const t = i / fps;
          const u = Math.max(0, Math.min(1, (t - 0.3) / duration));
          const y = 130 - 2 * r * u,
            x = 80 + Math.sin(u * Math.PI) * 3;
          const data = new Uint8ClampedArray(160 * 180 * 4);
          for (let j = 0; j < 180; j++)
            for (let k = 0; k < 160; k++) {
              const f = Math.max(0, Math.min(1, r + 0.5 - Math.hypot(k - x, j - y)));
              data[4 * (160 * j + k) + 1] = 35 + 172 * f + 5 * Math.sin(i + 7 * k + 13 * j);
            }
          seed = plate({ width: 160, height: 180, data }, seed);
          assert.ok(seed);
          points.push({ ...seed, t: t * 1000 });
        }
        const reps = lifts(points, 45);
        assert.equal(reps.length, 1);
        const delta = reps[0].speed - expected;
        profiles.push(delta);
        assert.ok(Math.abs(delta) < 0.02, name + ' error ' + delta);
        assert.ok(Math.abs(reps[0].distance - distance) < 0.01);
      });
    }
test('calibrated track rejects malformed, scaled and undersampled paths', () => {
  const p = Array.from({ length: 50 }, (_, i) => ({
    x: 90,
    y: 150 - Math.min(30, i) * 2,
    r: 25,
    t: (i * 1000) / 30,
  }));
  assert.equal(lifts(p, 50).length, 1);
  for (const bad of [{ x: NaN }, { r: 19 }, { y: Infinity }, { t: NaN }]) {
    assert.deepEqual(lifts(p.with(5, { ...p[5], ...bad }), 50), []);
  }
  assert.deepEqual(
    lifts(
      p.map((a) => ({ ...a, t: a.t * 1.6 })),
      50,
    ),
    [],
  );
  console.log(
    'VBT synthetic',
    profiles.length,
    'MAE',
    profiles.reduce((s, x) => s + Math.abs(x), 0) / profiles.length,
    'max',
    Math.max(...profiles.map(Math.abs)),
  );
});
test('smooth acceleration, oblique travel, frame clock jitter', () => {
  let errors = [];
  for (const fps of [24, 30, 60, 120])
    for (const seconds of [0.42, 0.73, 1.16, 1.52]) {
      const points = Array.from({ length: Math.ceil((seconds + 1) * fps) }, (_, i) => {
        const t = (i + 0.05 * Math.sin(i * 12)) / fps,
          u = Math.max(0, Math.min(1, (t - 0.45) / seconds));
        return {
          x: 120 + 10 * u,
          y: 160 - (60 * (1 - Math.cos(Math.PI * u))) / 2 + 0.03 * Math.sin(i * 7),
          t: t * 1000,
          r: 30,
        };
      });
      const reps = lifts(points, 45);
      assert.equal(reps.length, 1);
      errors.push(reps[0].speed - 0.45 / seconds);
    }
  console.log(
    'curved MAE',
    errors.reduce((s, x) => s + Math.abs(x), 0) / errors.length,
    'max',
    Math.max(...errors.map(Math.abs)),
  );
  assert.ok(Math.max(...errors.map(Math.abs)) < 0.03);
});

import { TEST_DEMOS } from '../js/core/demoTest.js';
import { TESTS, analyzeTest } from '../js/core/tests.js';
for (const d of TESTS)
  test('sampling robustness · ' + d.name, () => {
    const frames = TEST_DEMOS[d.id]({});
    const run = (f) => analyzeTest(f, { type: d.id, view: d.view });
    const r = run(frames);
    const count = (a) => a.reps?.length ?? a.metrics.find((m) => m.key === 'reps')?.value;
    for (const result of [
      run(frames.filter((_, i) => i % 5 !== 3)),
      run(
        frames.map((f, i) => ({
          ...f,
          lm: f.lm.map((p, j) => ({
            ...p,
            x: p.x + 0.0005 * Math.sin(i + j),
            y: p.y + 0.0005 * Math.cos(i + j),
          })),
        })),
      ),
    ]) {
      assert.equal(count(result), count(r));
      assert.ok(Math.abs(result.score - r.score) <= 5);
      if (!count(r))
        for (const [i, m] of r.metrics.entries())
          if (Number.isFinite(m.value)) assert.ok(Math.abs(result.metrics[i].value - m.value) < 1.5, m.key);
    }
  });
