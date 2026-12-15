const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');

const unit = { exports: {} };
compileFunction(readFileSync(join(__dirname, '../../miniprogram/components/motion/vision.js'), 'utf8'), [
  'module',
])(unit);
const { landmarks } = unit.exports;
const body = (id, offset) => ({
  id,
  type: 5,
  detectId: 70,
  score: 0.92,
  points: Array.from({ length: 23 }, (_, i) => ({ x: offset + (i % 2) * 0.15, y: 0.1 + i * 0.035 })),
  confidence: Array(23).fill(0.94),
});
const first = body(1, 0.16);
const second = body(2, 0.62);
const read = (anchors) => landmarks(anchors, 'run');

test('empty, explicitly non-body and zero-evidence entries cannot make one athlete count as two', () => {
  const expected = read([first]);
  assert.ok(expected);
  for (const ignored of [
    null,
    undefined,
    {},
    { type: 1 },
    { ...second, type: 3 },
    { type: 5, score: 0, points: [], confidence: [] },
    { ...second, score: 0, confidence: new Float32Array(23) },
  ]) {
    assert.equal(read([ignored]), null);
    assert.deepEqual(read([ignored, first]), expected);
    assert.deepEqual(read([first, ignored]), expected);
  }
});
test('count bodies before exercise-specific quality filtering, never merging even overlapping candidates', () => {
  const cropped = { ...second, confidence: second.confidence.map((v, i) => (i < 13 ? v : 0)) };
  assert.equal(read([cropped]), null);
  for (const other of [second, cropped, { ...second, score: 0.59 }, { ...first, id: 2 }, first]) {
    assert.throws(() => read([first, other]), { code: 'multiple' });
    assert.throws(() => read([other, null, first]), { code: 'multiple' });
  }
});
test('unknown types, corrupt shapes and invalid score cannot silently drop a possible second person', () => {
  for (const malformed of [
    { type: 5 },
    { ...second, type: 99 },
    { ...second, points: second.points.slice(1) },
    { ...second, score: NaN },
    { ...second, score: 2 },
    { ...second, confidence: 'x'.repeat(23) },
  ]) {
    assert.throws(() => read([malformed]), { code: 'format' });
    assert.throws(() => read([malformed, first]), { code: 'ambiguous' });
    assert.throws(() => read([first, malformed]), { code: 'ambiguous' });
  }
});
test('legacy 23-point payloads work and still require the same score and visible joints', () => {
  const { points, score, confidence } = first;
  assert.deepEqual(read([{ points, score, confidence }]), read([first]));
  assert.equal(read([{ ...first, score: 0.59 }]), null);
  assert.equal(read([{ ...first, confidence: confidence.map((v, i) => (i === 5 ? 0.3 : v)) }]), null);
});
