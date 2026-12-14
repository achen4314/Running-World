import test from 'node:test';
import assert from 'node:assert/strict';
import { series } from '../js/ui/athlete.js';
import { follow, squatCycles } from '../js/ui/plateReview.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { analyzeTest } from '../js/core/tests.js';
const now = new Date(2026, 0, 2, 12);
const state = {
  logs: [
    { day: '2025-12-31', seconds: 30 },
    { day: '2026-01-02', seconds: 90 },
  ],
  activities: [
    { at: now.getTime(), km: 3.5 },
    { at: now.getTime(), km: 1.25 },
  ],
};
test('趋势跨年和日期边界', () => {
  const { days, values } = series(state, [{ at: now.getTime() }], 7, now);
  assert.equal(days[0], '2025-12-27');
  assert.deepEqual(values[0], [0, 0, 0, 0, 0, 0, 4.75]);
  assert.deepEqual(values[1], [0, 0, 0, 0, 0.5, 0, 1.5]);
  assert.equal(values[2][6], 1);
});
test('空记录不填示例', () =>
  assert.ok(
    series({ activities: [], logs: [] }, [], 30, now)
      .values.flat()
      .every((n) => n === 0),
  ));
test('遮挡手臂与脚踝隐藏部分指标', () => {
  const frames = TEST_DEMOS.pushup({});
  for (const f of frames) for (const i of [14, 16, 27, 28]) f.lm[i].v = 0;
  const a = analyzeTest(frames, { type: 'pushup', view: 'sagittal' });
  assert.equal(a.valid, false);
  assert.ok(a.metrics[0].value > 0);
  assert.ok(!a.metrics.some((m) => ['sym', 'line'].includes(m.key)));
});
test('深蹲关节跟踪断开不报整组分数', () => {
  const frames = TEST_DEMOS.backSquat({});
  frames.slice(50).forEach((f) => (f.t += 1500));
  assert.equal(analyzeTest(frames, { type: 'backSquat', view: 'sagittal' }).valid, false);
});
test('两次完整下蹲，过滤未完成的一次', () => {
  const samples = [0, 10, 30, 45, 25, 2, 0, 10, 40, 20, 0, 45].map((y, i) => ({ t: i * 0.25, y: y + 50 }));
  assert.equal(squatCycles(samples, 300).length, 2);
});
test('杠铃片中心跟踪及低对比拒绝', () => {
  function frame(y) {
    const data = new Uint8ClampedArray(160 * 240 * 4);
    for (let j = 0; j < 240; j++)
      for (let i = 0; i < 160; i++) if (Math.hypot(i - 80, j - y) < 13) data[4 * (160 * j + i) + 1] = 255;
    return { width: 160, height: 240, data };
  }
  const ref = follow(frame(90), { x: 80, y: 90 });
  assert.ok(ref);
  assert.equal(follow(frame(-50), { x: 80, y: 90 }), null);
  assert.equal(follow(frame(100), ref, ref.template).y, 100);
});
