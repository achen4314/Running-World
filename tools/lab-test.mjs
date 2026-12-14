import { test } from 'node:test';
import assert from 'node:assert/strict';
import { charts, schemas, validate, parseFile } from '../js/core/lab-data.js';
import { build, dfa, powerCurve } from '../js/core/lab.js';
import { heartPacket, channels } from '../js/io/sensors.js';
import { fixture, days } from './lab-fixture.mjs';
const { s, rows, last } = fixture();
const check = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-5, v + ' vs ' + expected);
const expected = {
  P03: (p) =>
    check(
      p[0][1],
      build('P30', s, rows)[0].data.reduce((x, r) => x + r[1], 0),
    ),
  P04: (p) => assert.equal(p.length, 14),
  P05: (p) => check(p[0][1], 30 * 6),
  P06: (p) => assert.ok(p[0][1] > 0),
  P07: (p) => check(p[0][1] - p[0][2], p[0][3]),
  P08: (p) => check(p[0][5], 25),
  P09: (p) =>
    check(
      p[0].slice(1).reduce((x, y) => x + y),
      100,
    ),
  P10: (p) => check(p[0][2], 489),
  P11: (p) => check(p.length, 600),
  P12: (p) => check(p[0][3], 306),
  P13: (p) => check(p[1][2], 1),
  P14: (p) => check(p[0][2], 70 * 9.80665),
  P15: (p) => check(p[0][1], 30),
  P16: (p) => check(p[0][4], 68),
  P17: (p) => check(p[0][1], Math.log(45)),
  P19: (p) => check(p[0][1], 15),
  P20: (p) => assert.ok(p.every((r) => r[1] >= 0 && r[1] <= 100)),
  P23: (p) => check(p[1][1], 34),
  P25: (p) => check(p[0][2], 0.75),
  P26: (p) => check(p[1][1], 4),
  P27: (p) => check(p[1][1], 488.2),
  P28: (p) => check(p[0][3], 31),
  P30: (p) => assert.equal(p.length, 4),
  T01: (p) => assert.equal(p.length, 90),
  T03: (p) => assert.equal(p.length, 62),
  T06: (p) => assert.ok(p.some((r) => r[1] > 0)),
  T07: (p) =>
    check(
      p.reduce((a, b) => a + b[2], 0),
      1,
    ),
  T08: (p) => check(p[0][1], p[0][2]),
  T09: (p) => check(p.length, 6),
  T10: (p) => check(p[0][1], 51),
  T11: (p) => check(p[0][1], 1289 / 60),
  T12: (p) => check(p.length, 4),
  T13: (p) => check(p[0].length, 5),
  T14: (p) => check(p[0][1], 100),
  T15: (p) => check(p[4][2], 312),
  T16: (p) => check(p.at(-1)[2], 300),
  T17: (p) => check(p[0][2], 45),
  T19: (p) => check(p.length, 63),
  T21: (p) => check(p.at(-1)[1], 1),
  T22: (p) => check(p[0].length, 5),
  T23: (p) => check(p[0][5], 160),
  T24: (p) => check(p[0][1], 96 / 70),
  T25: (p) => check(p[0][1], 31),
  T26: (p) => check(p[1][1], 60 * 9.80665),
  T27: (p) => assert.ok(p[0][3] > p[0][2]),
  T28: (p) => check(p[1][1], 0.8 * p[0][1] + 0.2 * 78),
  T29: (p) => check(p.length, 90),
  T31: (p) => check(p[0][2], 4),
  T34: (p) => assert.ok(p[0][1] > 0),
  T35: (p) => check(p[0].length, 38),
  T36: (p) => check(p[0][1] - p[0][2], 3),
  T37: (p) => check(p[0][2], 45),
  T38: (p) => check(p[1][2], 100),
  T39: (p) => check(p[0][2], 50),
  H05: (p) => check(p[0][1], 2 / Math.sqrt(2.5)),
  H06: (p) => check(p[0][1], 0),
  H07: (p) => check(p[1][1], 11000),
  H08: (p) => check(p.length, 6),
  H09: (p) => check(p[2][1], 40),
  H10: (p) =>
    check(
      p[0].slice(1).reduce((x, y) => x + y),
      100,
    ),
  H11: (p) => check(p[0][1], p[0][2]),
  H12: (p) => check(p.at(-1)[1], 100),
  H13: (p) => check(p.length, 16),
  H14: (p) => check(p[15][1], 163),
  H16: (p) => check(p.length, 4),
  H17: (p) => check(p[4][1], 5),
  H18: (p) => check(p.length, 17),
  H19: (p) => check(p[0][1] - p[0][2], 4),
  H21: (p) => check(p[0][1], 30),
  H22: (p) => check(p.length, 2),
  H23: (p) => check(p.length, 16),
  H24: (p) => assert.ok(p[0][1] > 1),
  E04: (p) => check(p.length, 3),
  E05: (p) => check(p.length, 13),
  E06: (p) => assert.ok(p[0][2] > p[0][1]),
  E08: (p) => check(p.length, 90),
  E09: (p) =>
    check(
      p.reduce((a, b) => a + b[1], 0),
      95,
    ),
  E10: (p) => check(p[0][1], 5),
  E11: (p) => check(p[0][1], 60),
  E12: (p) => assert.ok(p[0][1] > p[1][1]),
  E13: (p) => check(p[0][1], 1285),
  E15: (p) => check(p[0][2], 100),
  E16: (p) => check(p[2][1], 90),
  E17: (p) => check(p[0][1], 120000 / 1285),
  E18: (p) => check(p.length, 14),
};
for (const [id, t] of charts)
  test(id + ' ' + t, () => {
    const a = build(id, s, rows, last);
    assert.ok(a.length);
    for (const p of a) assert.ok(p.data.every((row) => row.slice(1).some(Number.isFinite)));
    expected[id](a[0].data);
    if (id !== 'E16') assert.deepEqual(build(id, {}, [], last), []);
  });
for (const k of Object.keys(schemas))
  test('录入与 CSV 往返 ' + k, () => {
    const r = rows.find((a) => a.key === k),
      csv = [r.day, ...r.v.map((x) => (Array.isArray(x) ? x.join(' ') : x))].join(',');
    assert.deepEqual(parseFile(k, csv), [r]);
    assert.throws(() => parseFile(k, csv + '\n' + csv));
    assert.throws(() => validate(k, '2026-02-30', r.v));
  });
test('设备原始包', () => {
  assert.deepEqual(heartPacket(new DataView(Uint8Array.of(16, 140, 0, 4, 0, 3).buffer)), {
    hr: 140,
    rr: [1000, 750],
  });
  assert.deepEqual(heartPacket(new DataView(Uint8Array.of(9, 160, 0, 0, 0).buffer)), { hr: 160, rr: [] });
  assert.throws(() => heartPacket(new DataView(Uint8Array.of(16, 140, 0).buffer)));
  assert.throws(() => heartPacket(new DataView(Uint8Array.of(4, 120).buffer)));
});
test('短间隔重采样与断点拒绝', () => {
  assert.deepEqual(
    channels([
      { t: 0, power: 100 },
      { t: 2000, power: 200 },
    ])[0].v[1],
    [100, 150, 200],
  );
  assert.throws(() =>
    channels([
      { t: 0, power: 100 },
      { t: 6000, power: 200 },
    ]),
  );
});
test('无方差和不合法数据', () => {
  assert.equal(dfa(Array(256).fill(900)), null);
  assert.deepEqual(powerCurve([0, 10, 20, 30, 40]), [
    [1, 40],
    [5, 20],
  ]);
  assert.throws(() => validate('sleep', last, [30, 30, 30, 60]));
  assert.throws(() => validate('lift', last, ['A', [50, 40, 60], [1, 2, 3], 0.5]));
});
import { powerPacket, zoneMinutes } from '../js/io/sensors.js';
import { fitActivity } from '../js/core/activity.js';
test('骑行功率解析、异常值与分区', () => {
  assert.equal(powerPacket(new DataView(Uint8Array.of(0, 0, 44, 1).buffer)).power, 300);
  assert.throws(() => powerPacket(new DataView(Uint8Array.of(0, 0, 255, 255).buffer)));
  assert.deepEqual(zoneMinutes(Array(60).fill(120), [100, 120, 140, 160]), [0, 1, 0, 0, 0]);
  assert.throws(() => zoneMinutes([125], [100, 110, 105, 120]));
});
test('FIT 设备通道与距离，不保留坐标', () => {
  const bytes = [
    14, 16, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0, 64, 0, 0, 20, 0, 6, 253, 4, 134, 5, 4, 134, 3, 1, 2, 6, 2,
    132, 7, 2, 132, 2, 2, 132,
  ];
  for (let i = 0; i < 2; i++) bytes.push(0, 1 + i, 0, 0, 0, 0, i, 0, 0, 120 + i, 184, 11, 44, 1, 196, 9);
  bytes[4] = bytes.length - 14;
  let rows;
  const a = fitActivity(Uint8Array.from(bytes).buffer, 'session.fit', (p) => (rows = channels(p)));
  assert.deepEqual(
    rows.map((r) => r.v[1][0]),
    [120, 300, 10.8, 0],
  );
  assert.ok(rows.every((r) => r.start === a.at && !('x' in r)));
});
test('同日不同场次不可错配心率和功率', () => {
  const a = validate('stream', last, ['心率 bpm', [120, 122]], 1000);
  const b = validate('stream', last, ['功率 W', [180, 178]], 2000);
  assert.equal(build('P11', {}, [a, b]).length, 0);
  assert.equal(build('P11', {}, [a, { ...b, start: 1000 }]).length, 1);
});
test('空白分布和只有一个有效指标时不可补零', () => {
  assert.deepEqual(build('P03', { wellness: s.wellness }, rows), []);
  assert.deepEqual(build('T12', {}, [validate('stream', last, ['功率 W', [120, 130, 140]])]), []);
  assert.deepEqual(build('P11', {}, [validate('stream', last, ['心率 bpm', [145, 152]])]), []);
});
