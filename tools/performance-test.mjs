import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agreement,
  velocityStats,
  loadProfile,
  timeline,
  moving,
  raceStats,
  reference,
} from '../js/core/performance.js';
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9);
test('differences use app minus device and sample SD', () => {
  const a = agreement([1, 1.2], [1.1, 1.1]);
  near(a.mae, 0.1);
  near(a.rmse, 0.1);
  near(a.bias, 0);
  near(a.limits[1], 1.96 * Math.sqrt(0.02));
  assert.deepEqual(agreement([1], [1]).limits, []);
  assert.equal(agreement([1], [1, 1]), null);
  assert.equal(reference({ device: 'Metric VBT', values: [NaN] }, [{ speed: 1 }]), null);
});
test('peak, loss and sample CV', () => {
  const s = velocityStats([0.8, 1, 0.6]);
  near(s.loss, 40);
  near(s.cv, 25);
  assert.equal(velocityStats([1]).cv, null);
});
test('LVP separates movements and uses best speed per measured load', () => {
  const records = [20, 40, 60, 60, 80].map((weight, i) => ({
    weight,
    type: i === 4 ? 'bench' : 'squat',
    speeds: [{ speed: [1, 0.8, 0.4, 0.6, 1][i] }],
  }));
  const r = loadProfile(records, 'squat');
  near(r.slope, -0.01);
  near(r.r2, 1);
  near(r.intercept, 1.2);
  assert.equal(r.dots.length, 3);
  assert.equal(loadProfile(records, 'bench').slope, undefined);
});
test('calendar year boundary, missing weights, repeated plan movements', () => {
  const state = {
    logs: [
      { day: '2025-12-31', move: 'march', reps: 8, kg: 50 },
      { day: '2025-12-31', move: 'march' },
    ],
    activities: [{ at: new Date(2026, 0, 1, 12).getTime(), km: 5 }],
    plan: { days: 3, ids: ['calf'], start: '2025-12-31', seconds: 30 },
  };
  const h = timeline(state, 4, new Date(2026, 0, 1, 12));
  assert.equal(h.days.at(-1).total, 400);
  assert.equal(h.streak, 2);
  assert.equal(h.adherence.length, 1);
  near(h.adherence[0].percent, 100 / 3);
});
test('EWMA initialization and rolling history', () => {
  const r = moving([2, 4, 6], 3);
  assert.equal(r[0].avg, null);
  near(r[2].avg, 4);
  near(r[2].ewma, 4.5);
});
test('16 alternating splits exclude transitions', () => {
  const a = raceStats(Array.from({ length: 16 }, (_, i) => (i % 2 ? 60 : 240)));
  near(a.runTime, 1920);
  near(a.stationTime, 480);
  near(a.total, 2400);
  near(a.fade, 0);
  near(a.cv, 0);
  assert.equal(raceStats([0]), null);
});
