#!/usr/bin/env node
/**
 * 全量自检：跑步四组示例 + 七项动作测试
 *   node tools/test-all.mjs
 */
import { analyzeSession } from '../js/core/analyze.js';
import { synthesizeGait, DEMO_PRESETS } from '../js/core/demoGait.js';
import { analyzeTest, TESTS } from '../js/core/tests.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { normalizeFrames } from '../js/core/landmarks.js';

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

console.log(`\n== 结果：${pass} 通过，${fail} 失败 ==`);
process.exit(fail ? 1 : 0);
