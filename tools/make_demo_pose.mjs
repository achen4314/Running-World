// 生成一份可直接用于「导入动捕」演示的样例文件
import fs from 'node:fs';
import { synthesizeGait, DEMO_PRESETS } from '../js/core/demoGait.js';

const { frames, meta } = synthesizeGait({ ...DEMO_PRESETS.faultySagittal.params, seconds: 4 });
const payload = {
  format: 'runform-pose-v1',
  createdAt: new Date().toISOString(),
  source: 'demo',
  view: 'sagittal',
  meta: { heightCm: 172, fps: 30, label: '示例·导入用', synthetic: true },
  frames: frames.map((f) => ({
    t: Math.round(f.t),
    lm: f.lm.map((p) => [Number.isFinite(p.x) ? +p.x.toFixed(6) : null, Number.isFinite(p.y) ? +p.y.toFixed(6) : null, 0, +(p.v ?? 1).toFixed(2)]),
  })),
};
fs.writeFileSync('samples/demo_pose_33landmarks.json', JSON.stringify(payload));
console.log('wrote samples/demo_pose_33landmarks.json', (JSON.stringify(payload).length / 1024).toFixed(0) + 'KB');
