import { analyzeTest, TESTS } from '../js/core/tests.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
for (const t of TESTS) {
  const frames = TEST_DEMOS[t.id]({});
  const r = analyzeTest(frames, { type: t.id, view: t.view, heightCm: 172 });
  console.log(`\n=== ${t.name} score=${r.score.toFixed(0)} ${r.levelText}`);
  for (const m of r.metrics) console.log(`  ${m.level.padEnd(4)} ${m.label}: ${m.value.toFixed(1)}${m.unit}  (${m.ref})`);
  console.log('  结论:', r.summary);
}
