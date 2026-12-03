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
import { normalizeFrames, smoothFrames, preprocess, detectView } from '../js/core/landmarks.js';
import { computeFrameAngles } from '../js/core/kinematics.js';
import { dist, median } from '../js/core/geom.js';
import { reportHTML, reportMarkdown } from '../js/ui/reportview.js';
import { hydrate, diffBlock, chartFor, frameIndexAt } from '../js/ui/compare.js';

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

console.log('\n== 斜向视角（45°）==');
{
  // 1) 只看投影宽度能否反推出机位角度
  const fakePre = (w) => ({ loc: [{ 23: { x: -w / 2 }, 24: { x: w / 2 }, 11: { x: -w * 0.45 }, 12: { x: w * 0.45 } }] });
  const d45 = detectView(fakePre(0.3 * Math.cos(Math.PI / 4)));
  ok('45° 投影判为斜向', d45.view === 'oblique', d45.view);
  ok('反推角度接近 45°', Math.abs(d45.yawDeg - 45) <= 5, `${d45.yawDeg}°`);
  ok('窄投影判为侧面', detectView(fakePre(0.05)).view === 'sagittal');
  ok('宽投影判为正面', detectView(fakePre(0.29)).view === 'frontal');

  // 2) 水平压缩 = 斜向投影；反投影后角度必须回到原值
  const realRandom = Math.random;
  let seed = 20261204;
  Math.random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const { frames } = synthesizeGait(DEMO_PRESETS.faultySagittal.params);
  Math.random = realRandom;
  const raw = normalizeFrames(frames);
  const cos45 = Math.cos(Math.PI / 4);
  const proj = raw.map((f) => ({ t: f.t, lm: f.lm.map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) * cos45 })) }));
  const kneeMedian = (fr, o) => median(
    computeFrameAngles(preprocess(fr, { fps: 30, ...o })).map((a) => a.sides.left.kneeFlex).filter(Number.isFinite),
  );
  const k0 = kneeMedian(raw);
  const kProj = kneeMedian(proj);
  const kFixed = kneeMedian(proj, { xScale: 1 / cos45 });
  ok('投影后膝角明显被压小', kProj < k0 - 5, `${k0.toFixed(1)}° → ${kProj.toFixed(1)}°`);
  ok('反投影后回到原值（±1°）', Math.abs(kFixed - k0) < 1, `${kFixed.toFixed(1)}°`);

  // 3) 斜向仍然要能出报告，而不是拒绝分析
  const r = analyzeSession(raw, { view: 'oblique', heightCm: 172, source: 'demo' });
  ok('斜向仍能切出周期', r.quality.cycles >= 2, `${r.quality.cycles}`);
  ok('标记为斜向并记录角度', r.quality.oblique === true && Number.isFinite(r.quality.viewYawDeg), `${r.quality.viewYawDeg}°`);
  ok('斜向给出矢状面指标', Number.isFinite(r.metrics.kneeFlexTD) && Number.isFinite(r.metrics.overstridePct),
    `${f(r.metrics.kneeFlexTD)}° / ${f(r.metrics.overstridePct)}%`);
  ok('斜向不冒充正面（膝内扣为空）', !Number.isFinite(r.metrics.valgusDeg));
  ok('提示已做投影校正', r.quality.warnings.some((w) => w.includes('斜向')), '');
  ok('斜向评分在 0–100', r.score >= 0 && r.score <= 100, f(r.score, 0));
}

console.log('\n== 报告：测试逐项指标 ==');
{
  const t = analyzeTest(TEST_DEMOS.squat({}), { type: 'squat', view: 'frontal', heightCm: 172 });
  const ctx = { run: null, prev: null, tests: { squat: t }, height: 172, dateStr: '2026/12/03', chartWidth: 600 };
  const html = reportHTML(ctx);
  ok('报告有指标表头', html.includes('<th>参考</th>') && html.includes('评价'));
  ok('每个指标都出现在报告里', t.metrics.every((m) => html.includes(m.label)), `${t.metrics.length} 项`);
  ok('报告里有方向性评价', html.includes('正常') || html.includes('留意') || html.includes('偏差'));
  const md = reportMarkdown(ctx);
  ok('文字版也有逐项指标', t.metrics.every((m) => md.includes(m.label)));
  ok('文字版保留结论', md.includes(t.summary.slice(0, 8)));
}

console.log('\n== 两次对比 ==');
{
  const mkRec = (key, at) => {
    const pr = DEMO_PRESETS[key];
    const { frames } = synthesizeGait({ ...pr.params, heightCm: 172 });
    return {
      id: key, at, label: pr.name, view: pr.params.view, score: 0, height: 172,
      frames: frames.slice(0, 260).map((fr) => ({
        t: Math.round(fr.t),
        lm: fr.lm.map((q) => [+q.x.toFixed(4), +q.y.toFixed(4)]),
      })),
    };
  };
  const a = hydrate(mkRec('faultySagittal', Date.now() - 86400000));
  const b = hydrate(mkRec('optimalSagittal', Date.now()));
  ok('历史记录能重新分析', !!(a && b && a.result.quality.cycles >= 2 && b.result.quality.cycles >= 2),
    `${a?.result.quality.cycles} / ${b?.result.quality.cycles}`);
  ok('优化后评分更高', b.result.score > a.result.score, `${a.result.score.toFixed(0)} → ${b.result.score.toFixed(0)}`);
  ok('优化后膝负荷更低', b.result.load.kli < a.result.load.kli, `${a.result.load.kli.toFixed(0)} → ${b.result.load.kli.toFixed(0)}`);

  const block = diffBlock(a, b);
  ok('差异表含评分与膝负荷', block.includes('跑姿评分') && block.includes('膝负荷'));
  ok('差异表给出方向判断', /更省力|差别不大|不如上一次/.test(block));
  const ch = chartFor(a, b, 'knee', 600);
  ok('对比曲线可生成', !!ch.svg && ch.svg.startsWith('<svg'), ch.title);
  ok('相位映射单调', frameIndexAt(b, 100) > frameIndexAt(b, 0), `${frameIndexAt(b, 0)} → ${frameIndexAt(b, 100)}`);

  const fa = hydrate(mkRec('faultyFrontal', Date.now() - 7200000));
  const fb = hydrate(mkRec('optimalFrontal', Date.now() - 3600000));
  ok('正面记录不画矢状曲线', !!chartFor(fa, fb, 'knee', 600).empty);
  ok('正面记录仍可对比评分', fb.result.score > fa.result.score, `${fa.result.score.toFixed(0)} → ${fb.result.score.toFixed(0)}`);
}

console.log('\n== 视角自动识别 ==');
for (const key of ['faultySagittal', 'optimalSagittal', 'faultyFrontal', 'optimalFrontal']) {
  const preset = DEMO_PRESETS[key];
  const { frames } = synthesizeGait({ ...preset.params, heightCm: 172 });
  const r = analyzeSession(normalizeFrames(frames), { view: 'auto', heightCm: 172, source: 'demo' });
  ok(`${preset.name} 判为${preset.params.view === 'frontal' ? '正面' : '侧面'}`,
    r.quality.detectedView === preset.params.view,
    `${r.quality.detectedView} ${r.quality.detectedYawDeg}°`);
  ok('自动模式下分析视角与判定一致', r.view === r.quality.detectedView);
  ok('判定角度可读', Number.isFinite(r.quality.detectedYawDeg), `${r.quality.detectedYawDeg}°`);
}

console.log(`\n== 结果：${pass} 通过，${fail} 失败 ==`);
process.exit(fail ? 1 : 0);
