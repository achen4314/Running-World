import { validate, channelNames } from '../js/core/lab-data.js';
import { loadTrend } from '../js/core/insights.js';
export const days = Array.from({ length: 96 }, (_, i) =>
  new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10),
);
export function fixture() {
  const s = { logs: [], activities: [], wellness: {}, effort: {}, feelings: {}, races: {} },
    rows = [];
  const add = (k, d, ...v) => rows.push(validate(k, d, v)),
    last = days[89],
    arr = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  for (let i = 0; i < 90; i++) {
    const d = days[i];
    s.effort[d] = [25 + (i % 12), 2 + (i % 5)];
    s.wellness[d] = [6 + (i % 4), 51 + (i % 7), 45 + (i % 9), 70, 10, 19];
    s.feelings[d] = [2, 3, 4, 5, 1 + (i % 7)];
    s.logs.push({ kg: 80 + (i % 8), day: d, move: 'squat', exerciseName: '深蹲', reps: 6 });
    if (i > 84) {
      s.races[d] = arr(16, (j) => (j % 2 ? 100 + j + i : 205 + j + i));
      add('zone', d, [10, 15, 25, 10, 5]);
      add('side', d, '跳高', 30, 31 + (i % 3));
      add('sleep', d, 240, 82, 110, 500);
      add('pain', d, ['膝', '肩', '背'][i % 3], i % 5);
      add('jump', d, [30, 31, 32 + (i % 5)]);
      add('vo', d, 50 + (i % 4));
      add('run', d, 5, 1200 + i, 1200);
      add('growth', d, 12, 150 + (i % 4), [144, 148, 155, 160]);
      add('forecast', d, 123 + i, 120 + i);
      add('season', d, 55 + (i % 4), 32, 19);
      add('five', d, 1100 + i, 4050 + 3 * i);
      add('lactate', d, [9, 12, 15], [1, 2 + (i % 3), 6]);
      add('rank', d, '甲', 85);
      add('rank', d, '乙', 81 + (i % 7));
      add(
        'group',
        d,
        'A' + i,
        30 + (i % 2) * 5,
        arr(16, (j) => 100 + j + i * j),
        120,
      );
      add('rox', d, [15, 12, 40, 11, 21]);
      for (const j of [0, 1, 2])
        add(
          'stream',
          d,
          channelNames[j],
          arr(600, (t) => (j === 0 ? 130 + (t % 24) : j === 1 ? 400 + i - t * 0.4 : 12 + (t % 4))),
        );
    }
    add('plan', d, 120 + i);
  }
  for (const d of days.slice(90)) add('plan', d, 130);
  let a = 0,
    b = 0;
  for (const r of loadTrend(s.effort)) {
    a = a * Math.exp(-1 / 42) + r.value;
    b = b * Math.exp(-1 / 7) + r.value;
    add('score', r.day, 50 + 0.003 * a - 0.004 * b);
  }
  s.activities.push({
    at: Date.parse(last),
    name: '晨跑',
    seconds: 1530,
    km: 5,
    splits: arr(5, (i) => ({ meters: 1000, seconds: 300 + i * 3, hr: 140 })),
  });
  add('phase', days[0], '基础', 32, 100);
  add('phase', days[34], '提升', 28, 165);
  add('lift', last, '深蹲', [40, 60, 80], [1.2, 1, 0.8], 0.4);
  add(
    'force',
    last,
    70,
    100,
    arr(80, (i) => 700 + 500 * Math.sin(i / 12)),
  );
  add(
    'rr',
    last,
    arr(256, (i) => 750 + Math.round(30 * Math.sin(i / 5))),
  );
  add('event', days[43], '伤病', 4);
  add('event', last, '比赛', 1);
  add(
    'elite',
    last,
    arr(16, (i) => 160 + i * 2),
  );
  add(
    'work',
    last,
    70,
    arr(8, (i) => 10000 + i * 1000),
  );
  add(
    'pulse',
    last,
    arr(16, (i) => 148 + i),
  );
  add('wall', last, [20, 19, 17], [40, 42, 43]);
  add('flow', last, '跑步', '耐力', 45);
  add('flow', last, '划船', '耐力', 25);
  add('flow', last, '力量', '爆发', 25);
  add('tag', last, '核心', 5);
  add('tag', last, '拉伸', 3);
  add('countdown', last, 60);
  return { s, rows, last };
}
