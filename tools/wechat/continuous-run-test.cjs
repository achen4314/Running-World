const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const src = readFileSync(join(__dirname, '../../miniprogram/components/motion/vision.js'), 'utf8');

function clip({
  n = 200,
  fps = 20,
  ambiguous = [],
  missing = [],
  multiple = [],
  badTime,
  enabled = true,
} = {}) {
  const state = { reset: 0, closed: 0 };
  const model = {
    async start() {},
    dispose() {
      state.closed++;
    },
    resetTrack() {
      state.reset++;
    },
    async detect() {
      const index = state.i - 1;
      if (ambiguous.includes(index)) throw Object.assign(Error(), { code: 'ambiguous', conflict: 'partial' });
      if (multiple.includes(index)) throw Object.assign(Error(), { code: 'multiple' });
      if (missing.includes(index)) return null;
      return Array(33).fill([index / n, 0.5, 0, 1]);
    },
  };
  const lib = {};
  compileFunction(src, ['module', 'require'])(lib, () => ({ supported: () => true, localPose: () => model }));
  const wx = {
    chooseMedia() {},
    getVideoInfo({ success }) {
      success({ fps, duration: n / fps });
    },
    createVideoDecoder() {
      let end;
      state.i = 0;
      return {
        start() {},
        remove() {},
        off() {},
        on(name, cb) {
          end = cb;
        },
        getFrameData() {
          if (state.i === n) {
            end();
            return null;
          }
          const i = state.i++;
          return {
            width: 48,
            height: 48,
            data: new ArrayBuffer(48 * 48 * 4),
            pkPts: i === badTime ? 0 : (i * 1e6) / fps,
          };
        },
      };
    },
  };
  state.task = lib.exports.videoTask(wx, { tempFilePath: 'test' }, 'run', () => {}, true, enabled);
  return state;
}
test('one uninterrupted range is offered, with local timestamps, visibility and identity boundaries', async () => {
  const c = clip({ ambiguous: [70], missing: [90] });
  await assert.rejects(c.task.run(), (e) => {
    assert.equal(e.code, 'ambiguous');
    assert.equal(e.details.tag, 'partial');
    assert.equal(e.details.seen, 71);
    const s = e.segment;
    assert.deepEqual([s.from, s.to, s.frames.length, s.coverage], [3550, 9950, 128, 99]);
    assert.equal(s.frames[0].t, 0);
    assert.equal(s.frames[0].lm[0][0], 71 / 200);
    assert.equal(s.frames.at(-1).t, 6400);
    return true;
  });
  assert.equal(c.reset, 1);
  assert.equal(c.closed, 1);
});
test('a later verified pair cancels all recovery even after a long clean interval', async () => {
  const c = clip({ ambiguous: [90], multiple: [192] });
  await assert.rejects(c.task.run(), (e) => e.code === 'multiple' && !e.segment);
  assert.equal(c.closed, 1);
});
test('a timing failure after a conflict never offers a slice', async () => {
  await assert.rejects(
    clip({ ambiguous: [90], badTime: 195 }).task.run(),
    (e) => /时间戳/.test(e.message) && !e.segment,
  );
});
test('insufficient segments, unresolved visibility or lack of opt-in prevent recovery', async () => {
  for (const opts of [
    { ambiguous: [50, 100, 150] },
    { ambiguous: [60], enabled: false },
    { n: 150, ambiguous: [50], missing: Array.from({ length: 48 }, (_, i) => 52 + i * 2) },
  ]) {
    await assert.rejects(clip(opts).task.run(), (e) => e.code === 'ambiguous' && !e.segment);
  }
});
test('a 200ms gap splits a run even if no ambiguous skeleton was found', async () => {
  await assert.rejects(
    clip({ missing: [110, 111, 112] }).task.run(),
    (e) => e.code === 'gap' && e.segment.from === 0 && e.segment.to === 5450,
  );
});
test('25 seconds at 30 fps retain both endpoints and original times around three isolated misses', async () => {
  const c = clip({ n: 750, fps: 30, missing: [20, 215, 607] });
  const out = await c.task.run();
  assert.equal(c.i, 750);
  assert.equal(out.frames.length, 747);
  assert.equal(out.frames[0].t, 0);
  assert.ok(Math.abs(out.frames[20].t - 700) < 1e-5);
  assert.ok(Math.abs(out.frames.at(-1).t - 749000 / 30) < 1e-5);
  assert.equal(c.reset, 0);
  assert.equal(c.closed, 1);
});
