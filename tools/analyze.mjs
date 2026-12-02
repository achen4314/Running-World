#!/usr/bin/env node
/**
 * 命令行自检 / 离线分析工具
 *   node tools/analyze.mjs --self-test
 *   node tools/analyze.mjs --preset faultySagittal
 *   node tools/analyze.mjs --input pose_session.json
 */
import fs from 'node:fs';
import { analyzeSession } from '../js/core/analyze.js';
import { synthesizeGait, DEMO_PRESETS } from '../js/core/demoGait.js';
import { normalizeFrames } from '../js/core/landmarks.js';

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};

function run(params, view, height) {
  const { frames } = synthesizeGait(params);
  return analyzeSession(frames, { view, heightCm: height, source: 'demo' });
}

function report(name, r) {
  const m = r.metrics;
  const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  console.log(`\n=== ${name} ===`);
  console.log(`周期数 L/R: ${r.quality.cyclesLeft}/${r.quality.cyclesRight}  可见率 ${(r.quality.coverage * 100).toFixed(0)}%`);
  console.log(`步频 ${f(m.cadence, 0)} spm | 触地 ${f(m.contactTimeMs, 0)} ms | 腾空 ${f(m.flightTimeMs, 0)} ms | 占空比 ${f(m.dutyFactor, 2)}`);
  console.log(`跨步 ${f(m.overstridePct)} %腿长 | 触地膝屈 ${f(m.kneeFlexTD)}° | 支撑峰值膝屈 ${f(m.kneeFlexPeakStance)}°`);
  console.log(`躯干前倾 ${f(m.trunkLeanTD)}° | 垂直振幅 ${f(m.vertOscCm)} cm | 足倾角 ${f(m.footStrikeAngle)}°`);
  console.log(`膝内扣 ${f(m.valgusDeg)}° | 骨盆下沉 ${f(m.pelvicDropDeg)}° | 不对称 ${f(m.asymPct)}%`);
  console.log(`步幅 ${f(m.strideLenM, 2)} m | 速度 ${f(m.speedMs, 2)} m/s`);
  console.log(`负荷 KLI ${f(r.load.kli, 0)} | PFI ${f(r.load.pfi, 0)} | IMP ${f(r.load.imp, 0)}`);
  console.log(`相对理想: KLI ${f(r.summary.kliDeltaPct, 0)}%  PFI ${f(r.summary.pfiDeltaPct, 0)}%  IMP ${f(r.summary.impDeltaPct, 0)}%`);
  console.log(`评分 ${f(r.score, 0)} / 100`);
  console.log(`问题: ${r.faults.map((x) => `${x.name}(${x.severity})`).join(' · ') || '无'}`);
}

if (args.includes('--self-test')) {
  const checks = [];
  const expect = (name, cond, detail) => checks.push({ name, ok: !!cond, detail });

  for (const key of ['faultySagittal', 'optimalSagittal', 'faultyFrontal', 'optimalFrontal']) {
    const preset = DEMO_PRESETS[key];
    const r = run(preset.params, preset.params.view, 172);
    report(preset.name, r);

    const P = preset.params;
    if (key === 'faultySagittal') {
      expect('错误侧视：跨步与设定一致（±3%）', Math.abs(r.metrics.overstridePct - P.overstridePct) < 3, `跨步=${r.metrics.overstridePct?.toFixed(1)} vs ${P.overstridePct}`);
      expect('错误侧视：步频与设定一致（±4）', Math.abs(r.metrics.cadence - P.cadence) < 4, `步频=${r.metrics.cadence?.toFixed(1)} vs ${P.cadence}`);
      expect('错误侧视：触地膝屈与设定一致（±4）', Math.abs(r.metrics.kneeFlexTD - P.kneeFlexTD) < 4, `膝屈=${r.metrics.kneeFlexTD?.toFixed(1)} vs ${P.kneeFlexTD}`);
      expect('错误侧视：负荷高于理想', r.load.kli > r.load.ideal.kli * 1.15, `KLI=${r.load.kli.toFixed(0)} vs ${r.load.ideal.kli.toFixed(0)}`);
      expect('错误侧视：评分低于 60', r.score < 60, `score=${r.score.toFixed(0)}`);
      expect('错误侧视：至少 3 个问题', r.faults.length >= 3, `${r.faults.length}`);
    }
    if (key === 'optimalSagittal') {
      expect('良好侧视：跨步 <6%', Math.abs(r.metrics.overstridePct) < 6, `跨步=${r.metrics.overstridePct?.toFixed(1)}`);
      expect('良好侧视：负荷接近理想', Math.abs(r.load.kli - r.load.ideal.kli) < 12, `KLI=${r.load.kli.toFixed(0)}`);
      expect('良好侧视：评分 > 80', r.score > 80, `score=${r.score.toFixed(0)}`);
      expect('良好侧视：问题 ≤1 个', r.faults.length <= 1, `${r.faults.length}`);
    }
    if (key === 'faultyFrontal') {
      expect('错误正面：膝内扣 >10°', r.metrics.valgusDeg > 10, `valgus=${r.metrics.valgusDeg?.toFixed(1)}`);
      expect('错误正面：骨盆下沉 >6°', r.metrics.pelvicDropDeg > 6, `drop=${r.metrics.pelvicDropDeg?.toFixed(1)}`);
      expect('错误正面：检出膝内扣问题', r.faults.some((x) => x.id === 'valgus'));
    }
    if (key === 'optimalFrontal') {
      expect('良好正面：膝内扣 <7°', r.metrics.valgusDeg < 8, `valgus=${r.metrics.valgusDeg?.toFixed(1)}`);
      expect('良好正面：骨盆下沉 <6°', r.metrics.pelvicDropDeg < 6, `drop=${r.metrics.pelvicDropDeg?.toFixed(1)}`);
    }
  }

  console.log('\n=== 自检结果 ===');
  let fail = 0;
  for (const c of checks) {
    if (!c.ok) fail++;
    console.log(`${c.ok ? '✓' : '✗'} ${c.name}  (${c.detail})`);
  }
  console.log(`\n${checks.length - fail}/${checks.length} 通过`);
  process.exit(fail ? 1 : 0);
} else if (getArg('--input')) {
  const raw = JSON.parse(fs.readFileSync(getArg('--input'), 'utf8'));
  const frames = normalizeFrames(raw.frames);
  const r = analyzeSession(frames, {
    view: raw.view || 'sagittal',
    heightCm: raw.meta?.heightCm || 172,
    source: raw.source || 'import',
  });
  report('导入文件', r);
  console.log(JSON.stringify(r.load, null, 2));
} else {
  const preset = DEMO_PRESETS[getArg('--preset', 'faultySagittal')];
  const r = run(preset.params, preset.params.view, 172);
  report(preset.name, r);
}
