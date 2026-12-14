import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parts, expand, suggest, filterMoves } from '../js/core/gym.js';
import { catalog } from '../js/core/training.js';
import { parseGym, backup } from '../js/io/gym.js';
const all = Object.keys(parts).flatMap((part) =>
  expand(part, JSON.parse(readFileSync('js/data/' + part + '.json'))),
);
test('original movements and all shards retain unique IDs', () => {
  assert.equal(catalog.length, 36);
  assert.equal(new Set([...catalog, ...all].map((m) => m.id)).size, 1358);
  assert.ok(all.every((m) => m.equipment && m.bodyPart && m.name && m.target && !m.test));
});
test('filter and compose without duplicate movements', () => {
  const matches = filterMoves(all, '深蹲', 'barbell');
  assert.ok(matches.length >= 3 && matches.every((m) => m.name.includes('squat')));
  assert.equal(new Set(suggest(matches)).size, 3);
  assert.deepEqual(suggest([]), []);
});
test('CSV quoted notes and repeated sets keep stable distinct IDs', () => {
  const row = '2026-12-13,"fly, low",5,30,drop,"a""b\nc"\r\n';
  const s = 'date,exercise,reps,weight_kg,set_type,note\r\n' + row + row;
  const a = parseGym(s);
  assert.equal(a[0].note, 'a"b\nc');
  assert.notEqual(a[0].id, a[1].id);
  assert.deepEqual(parseGym(s), a);
  assert.throws(() => parseGym(s.replace('12-13', '02-31')));
  assert.throws(() => parseGym(s.replace('30', '-2')));
});
test('GymMane compact backup and openGym completed sets', () => {
  const gm = parseGym(
    JSON.stringify({
      sessions: [{ d: '2026-12-12T10:00:00', ex: [{ n: '原地踏步', s: [{ r: 20, w: 0, k: 1 }] }] }],
    }),
  );
  assert.equal(gm[0].setType, 'warmup');
  assert.equal(gm[0].exerciseId, 'march');
  const og = JSON.stringify({
    state: {
      unit: 'kg',
      workouts: [
        { d: '2026-12-12', entries: [{ id: '0001', sets: [{ r: 8, done: true }, { done: false }] }] },
      ],
    },
  });
  assert.equal(parseGym(og, all).length, 1);
  assert.equal(parseGym(og, all)[0].exerciseId, 'og-0001');
  assert.throws(() => parseGym(og.replace('kg', 'lb')));
});
test('invalid archives never produce rows', async () => {
  await assert.rejects(backup(new Blob(['invalid'])));
});
