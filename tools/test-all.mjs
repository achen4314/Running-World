#!/usr/bin/env node
/**
 * 全量自检：跑步四组示例 + 七项动作测试
 *   node tools/test-all.mjs
 */
import { analyzeSession } from '../js/core/analyze.js';
import { synthesizeGait, DEMO_PRESETS } from '../js/core/demoGait.js';
import { analyzeTest, TESTS } from '../js/core/tests.js';
import { detectContacts } from '../js/core/gait.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { normalizeFrames, smoothFrames, preprocess } from '../js/core/landmarks.js';
import { computeFrameAngles } from '../js/core/kinematics.js';
import { dist } from '../js/core/geom.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? `  (${detail})` : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `  (${detail})` : ''}`); }
};
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

console.log('== 跑步分析 ==');
for (const key of Object.keys(DEMO_PRESETS)) {
  const preset = DEMO_PRESETS[key];
  const { frames } = synthesizeGait({ ...preset.params, heightCm: 172 });
  const r = analyzeSession(normalizeFrames(frames), { view: preset.params.view, heightCm: 172, source: 'demo' });
  const m = r.metrics;
  console.log(`\n[${preset.name}] 周期 ${r.quality.cycles} · 评分 ${f(r.score, 0)} · KLI ${f(r.load.kli, 0)}`);
  ok('检出步态周期', r.quality.cycles >= 2, `${r.quality.cycles}`);
  ok('评分在 0–100', r.score >= 0 && r.score <= 100, f(r.score, 0));
  if (key.startsWith('faulty')) {
    ok('负荷高于参考', r.load.kli > r.load.ideal.kli + 10, `+${f(r.load.kli - r.load.ideal.kli, 0)}%`);
    ok('至少检出 3 个问题', r.faults.length >= 3, `${r.faults.length}`);
  } else {
    ok('负荷接近参考', Math.abs(r.load.kli - r.load.ideal.kli) < 15, f(r.load.kli - r.load.ideal.kli, 0));
    ok('问题不超过 1 个', r.faults.length <= 1, `${r.faults.length}`);
  }
  if (preset.params.view === 'frontal') {
    ok('额状面指标可用', Number.isFinite(m.valgusDeg) && Number.isFinite(m.pelvicDropDeg), `${f(m.valgusDeg)}° / ${f(m.pelvicDropDeg)}°`);
    ok('矢状面指标已置空', !Number.isFinite(m.overstridePct), '—');
  } else {
    ok('矢状面指标可用', Number.isFinite(m.overstridePct) && Number.isFinite(m.kneeFlexTD), `${f(m.overstridePct)}% / ${f(m.kneeFlexTD)}°`);
  }
}

console.log('\n== 动作测试 ==');
for (const t of TESTS) {
  const frames = TEST_DEMOS[t.id]({});
  const r = analyzeTest(frames, { type: t.id, view: t.view, heightCm: 172 });
  console.log(`\n[${t.name}] 评分 ${f(r.score, 0)} · ${r.levelText}`);
  ok('指标数量 ≥ 3', r.metrics.length >= 3, `${r.metrics.length}`);
  ok('评分在 0–100', r.score >= 0 && r.score <= 100, f(r.score, 0));
  ok('有结论与原因', !!r.summary && !!r.cause, '');
  ok('曲线数据存在', !!(r.chart && r.chart.series && r.chart.series.length), r.chart?.title || '—');
  for (const m of r.metrics) {
    if (!Number.isFinite(m.value)) { ok(`指标「${m.label}」为有限值`, false); }
  }
  if (['pushup', 'pullup', 'situp'].includes(t.id)) {
    const reps = r.metrics.find((m) => m.key === 'reps');
    ok('动作计数 > 0', reps && reps.value > 0, `${reps?.value} 次`);
  }
}

console.log('\n== 关键点平滑 ==');
{
  // 示例生成器带随机抖动，这里固定随机数种子，避免断言在边界上抖动
  const realRandom = Math.random;
  let seed = 20261203;
  Math.random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const { frames } = synthesizeGait(DEMO_PRESETS.faultySagittal.params);
  Math.random = realRandom;
  const raw = normalizeFrames(frames);

  const kneeAtTD = (fr) => {
    const pre = preprocess(fr, { fps: 30 });
    const ang = computeFrameAngles(pre);
    const cs = detectContacts(pre, 'left');
    return { n: cs.length, td: cs.map((c) => c.tdIdx), knee: cs.map((c) => ang[c.tdIdx].sides.left.kneeFlex) };
  };

  const base = smoothFrames(raw);
  ok('平滑不改变帧数', base.frames.length === raw.length, `${base.frames.length}`);

  // 保形：触地时刻与触地膝角不能被滤波器带偏
  const a0 = kneeAtTD(raw);
  const a1 = kneeAtTD(base.frames);
  ok('触地次数不变', a1.n === a0.n, `${a0.n} → ${a1.n}`);
  const maxShift = Math.max(...a0.td.map((v, i) => Math.abs(v - (a1.td[i] ?? v))));
  ok('触地时刻不漂移', maxShift <= 1, `最大位移 ${maxShift} 帧`);
  const maxKneeDiff = Math.max(...a0.knee.map((v, i) => Math.abs(v - (a1.knee[i] ?? v))));
  ok('触地膝角不失真', maxKneeDiff <= 4, `最大差 ${maxKneeDiff.toFixed(1)}°`);

  // 跳变修复
  const bad = raw.map((f) => ({ t: f.t, lm: f.lm.map((p) => ({ ...p })) }));
  const mid = Math.floor(bad.length / 2);
  bad[mid].lm[25] = { x: raw[mid].lm[25].x + 0.22, y: raw[mid].lm[25].y - 0.18, z: 0, v: 0.9 };
  const fixed = smoothFrames(bad);
  ok('检出跳变', fixed.jumps >= 1, `jumps=${fixed.jumps}`);
  ok('跳变点被拉回合理位置', dist(fixed.frames[mid].lm[25], raw[mid].lm[25]) < 0.08,
    `${dist(fixed.frames[mid].lm[25], raw[mid].lm[25]).toFixed(3)}`);

  // 绘制用的轻 EMA 才是负责"降抖"的那一层
  const step = (fr) => {
    const a = computeFrameAngles(preprocess(fr, { fps: 30 }));
    let m = 0;
    for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i].sides.left.kneeFlex - a[i - 1].sides.left.kneeFlex));
    return m;
  };
  const show = smoothFrames(raw, { ema: 0.5 }).frames;
  ok('绘制层平滑能压住单帧跳变', step(show) < step(raw) * 0.85, `${step(raw).toFixed(1)}° → ${step(show).toFixed(1)}°`);

  // 平滑后仍应通过同一套分析
  const r = analyzeSession(base.frames, { view: 'sagittal', heightCm: 172, source: 'demo' });
  ok('平滑后仍能切出周期', r.quality.cycles >= 2, `${r.quality.cycles}`);
  ok('平滑后负荷仍高于参考', r.load.kli > r.load.ideal.kli + 10, `+${(r.load.kli - r.load.ideal.kli).toFixed(0)}%`);
}

console.log(`\n== 结果：${pass} 通过，${fail} 失败 ==`);
process.exit(fail ? 1 : 0);
