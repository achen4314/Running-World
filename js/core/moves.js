import { interiorAngle, median, mean, smoothArray } from './geom.js';

// Joint triplets and direction of the movement away from its start position.
export const patterns = {
  knee: [23, 25, 27, -1, '膝'],
  hip: [11, 23, 25, -1, '髋'],
  elbow: [11, 13, 15, -1, '肘'],
  extend: [11, 13, 15, 1, '肘'],
  raise: [23, 11, 13, 1, '肩'],
  bridge: [11, 23, 25, 1, '髋'],
};
export const moves = [
  ['airSquat', '徒手深蹲', 'knee', '下蹲与起身', '双脚站稳，保持髋、膝和脚踝完整入镜'],
  ['backSquat', '杠铃深蹲', 'knee', '下蹲与起身', '观察膝角变化和每次最低点'],
  ['deadlift', '杠铃硬拉', 'hip', '俯身与站直', '比较起始和结束的髋角'],
  ['rdl', '罗马尼亚硬拉', 'hip', '髋部后移与还原', '观察膝髋是否一起移动'],
  ['bench', '杠铃卧推', 'extend', '推起与下放', '从侧面记录肘部完整行程'],
  ['dbBench', '哑铃卧推', 'extend', '推起与下放', '双腕尽量都在画面中'],
  ['split', '保加利亚分腿蹲', 'knee', '单侧下蹲与起身', '固定相机朝向前腿'],
  ['lunge', '弓步蹲', 'knee', '下蹲与回位', '单侧连续录制，再换侧'],
  ['pistol', '单腿深蹲', 'knee', '单腿下蹲与还原', '跟踪支撑腿的膝角'],
  ['singleRdl', '单腿硬拉', 'hip', '俯身与还原', '关注支撑腿一侧的髋角'],
  ['pulldown', '高位下拉', 'elbow', '拉下与回放', '避免握把遮挡手腕'],
  ['cableRow', '坐姿划船', 'elbow', '拉近与回放', '从侧面观察肘部轨迹'],
  ['lateral', '侧平举', 'raise', '外展与下放', '正面拍摄，让手腕不出画'],
  ['glute', '臀桥', 'bridge', '抬髋与回落', '从侧面观察髋部位置'],
  ['thrust', '臀推', 'bridge', '抬髋与回落', '保持肩膝同时可见'],
  ['jump', '跳跃与落地', 'knee', '腾空与落地缓冲', '保留脚下地面及头顶空间'],
].map(([id, name, pattern, phase, note]) => {
  const view = ['lateral', 'pulldown'].includes(id) ? 'frontal' : 'sagittal';
  return {
    id,
    name,
    pattern,
    phase,
    view,
    duration: 15,
    desc: phase + ' · ' + patterns[pattern][4] + '角',
    cue:
      (view === 'frontal' ? '正面' : '侧面') + '固定机位。' + note + '。',
  };
});
export function motion(frames, d) {
  const [a, b, c, direction, joint] = patterns[d.pattern];
  const arms = [0, 1].map((side) =>
    frames.map(({ lm }) => {
      const pts = [a, b, c].map((k) => lm[k + side]);
      return pts.every((p) => p.v > 0.35) ? interiorAngle(...pts) : NaN;
    }),
  );
  const quality = arms.map((series) => series.filter(Number.isFinite).length / frames.length);
  const side = quality[0] >= quality[1] ? 0 : 1;
  const signal = smoothArray(arms[side], 3).map((x) => x * (d.id === 'deadlift' ? 1 : direction));
  const sorted = signal.filter(Number.isFinite).sort((a, b) => a - b);
  const base = sorted[Math.floor(sorted.length * 0.1)],
    top = sorted[Math.floor(sorted.length * 0.9)],
    span = top - base;
  const reps = [];
  let start = -1,
    peak = -1;
  const seconds = (a, b) => (frames[b].t - frames[a].t) / 1000;
  signal.forEach((v, i) => {
    if (!Number.isFinite(arms[side][i]) || span < 22 || (i && seconds(i - 1, i) > 0.4)) {
      start = peak = -1;
      return;
    }
    if (v <= base + (d.id === 'deadlift' ? 0.39 : 0.18) * span) {
      if (peak >= 0 && seconds(start, i) > 0.35) {
        let left = peak,
          right = peak;
        while (left > start && signal[left - 1] >= signal[peak] - 4) left--;
        while (right < i && signal[right + 1] >= signal[peak] - 4) right++;
        const arc = signal[peak] - Math.max(signal[start], v);
        reps.push({
          start,
          peak,
          end: i,
          arc,
          up: seconds(start, left),
          hold: seconds(left, right),
          down: seconds(right, i),
          score: Math.min(100, Math.round((100 * arc) / span)),
        });
      }
      start = i;
      peak = -1;
    } else if (start >= 0 && v >= base + (d.id === 'deadlift' ? 0.68 : 0.7) * span && (peak < 0 || v > signal[peak])) peak = i;
  });
  const interrupted=d.id==='backSquat'&&frames.some((f,i)=>i&&f.t-frames[i-1].t>500)
  if(interrupted)reps.length=0
  const valid = quality[side] >= 0.65 && reps.length > 0,
    score = valid ? mean(reps.map((x) => x.score)) : NaN;
  const metrics = [
    ['完整周期', reps.length, '次'],
    ['角度变化', median(reps.map((x) => x.arc)), '°'],
    ['周期用时', median(reps.map((x) => seconds(x.start, x.end))), '秒'],
  ].map(([label, value, unit]) => ({
    label,
    value,
    unit,
    ref: '本组',
    level: 'good',
    info: true,
    note: '依据可见侧动作估算',
  }));
  return {
    name: d.name,
    type: d.id,
    createdAt: Date.now(),
    view: d.view,
    valid,
    reps,
    side,
    score,
    metrics,
    level: valid ? 'good' : 'warn',
    levelText: valid ? '组内相对幅度' : '请重新拍摄',
    summary: valid
      ? '按' + (side ? '右' : '左') + joint + '角识别 ' + reps.length + ' 个周期。' + d.phase
      : interrupted?'关节遮挡 · 可用杠铃片计次':'请完整拍摄一次动作。',
    cause:
      '按起点、峰值和回位分段，幅度分用于组内对比。',
    chart: {
      title: '双侧' + joint + '角',
      unit: '°',
      series: arms.map((values, i) => ({
        values,
        label: (i ? '右' : '左') + joint,
        color: i ? '#b292ff' : '#439ff7',
      })),
    },
  };
}
// Projected skeletons for testing event segmentation; not instruction videos.
export function demoMotion(frames, d) {
  const id = d.id,
    rad = Math.PI / 180;
  const point = (x, y) => ({ x, y, v: 1, z: 0 });
  const at = (p, len, angle) => point(p.x + Math.cos(angle * rad) * len, p.y + Math.sin(angle * rad) * len);
  return frames.map(({ t, lm }, i) => {
    const f = 0.5 - 0.5 * Math.cos((i * Math.PI) / 30);
    const out = lm.map(() => point(NaN, NaN));
    out.forEach((p) => (p.v = 0));
    for (const s of [0, 1]) {
      const side = s ? 1 : -1;
      const x = 0.47 + side * (d.view === 'frontal' ? 0.075 : 0.012);
      let ankle = point(x, 0.87),
        knee = at(ankle, 0.165, -85),
        hip = at(knee, 0.174, -97),
        shoulder = at(hip, 0.235, -85);
      let elbow,
        wrist,
        headAngle = -88;
      if (d.pattern === 'knee') {
        const fly = id === 'jump' ? 0.1 * Math.max(0, 1 - Math.abs((i % 60) - 9) / 7) : 0;
        ankle = point(x, 0.87 - fly);
        knee = at(ankle, 0.165, -86 + 30 * f);
        hip = at(knee, 0.174, -95 - 72 * f);
        shoulder = at(hip, 0.24, -86 + 29 * f);
        if (s && id === 'pistol') {
          knee = at(hip, 0.174, 32 - 25 * f);
          ankle = at(knee, 0.165, 28 - 24 * f);
        }
        if (s && ['lunge', 'split'].includes(id)) {
          knee = at(hip, 0.174, 120 - 24 * f);
          ankle = at(knee, 0.165, id === 'split' ? 165 + 24 * f : 132 + 35 * f);
        }
        elbow = at(shoulder, 0.122, id === 'backSquat' ? 132 : 20 - 28 * f);
        wrist = at(elbow, 0.122, id === 'backSquat' ? -80 : 12 - 12 * f);
      } else if (d.pattern === 'hip') {
        const hinge = id === 'deadlift' ? 1-f : f;
        knee = at(ankle, 0.165, -86 + (id === 'deadlift' ? 18 : 4) * hinge);
        hip = at(knee, 0.174, -98 - (id === 'deadlift' ? 33 : 10) * hinge);
        shoulder = at(hip, 0.24, -86 + 70 * hinge);
        headAngle = -87 + 52 * hinge;
        if (s && id === 'singleRdl') {
          knee = at(hip, 0.174, 98 + 72 * f);
          ankle = at(knee, 0.165, 92 + 76 * f);
        }
        elbow = at(shoulder, 0.125, 87);
        wrist = at(elbow, 0.123, 85);
      } else if (d.pattern === 'bridge' || d.pattern === 'extend') {
        const lying = d.pattern === 'extend';
        shoulder = point(0.22 + s * 0.01, lying ? 0.56 : id === 'thrust' ? 0.65 : 0.81);
        headAngle = 185;
        hip = at(shoulder, 0.235, lying ? 0 : (id === 'thrust' ? 30 : 0) - 29 * f);
        ankle = point(0.62 + s * 0.01, 0.87);
        const dx = ankle.x - hip.x,
          dy = ankle.y - hip.y,
          len = Math.hypot(dx, dy);
        const height = Math.sqrt(Math.max(0, 0.18 ** 2 - len ** 2 / 4));
        knee = point(hip.x + dx / 2 + (height * dy) / len, hip.y + dy / 2 - (height * dx) / len);
        elbow = at(shoulder, 0.122, lying ? -8 - 78 * f : 0);
        wrist = at(elbow, 0.121, lying ? -90 : -20 * f);
      } else if (id === 'cableRow') {
        hip = point(0.29, 0.65);
        shoulder = at(hip, 0.24, -86);
        knee = at(hip, 0.17, -8);
        ankle = at(knee, 0.165, 24);
        elbow = at(shoulder, 0.12, 14 + 100 * f);
        wrist = at(elbow, 0.125, 8 - 9 * f);
      } else if (id === 'pulldown') {
        elbow = at(shoulder, 0.125, -90 + side * (10 + 122 * f));
        wrist = at(elbow, 0.125, -90 + side * 12);
      } else {
        elbow = at(shoulder, 0.125, 90 - side * (8 + 86 * f));
        wrist = at(elbow, 0.12, 90 - side * (10 + 86 * f));
      }
      for (const [k, p] of [
        [11, shoulder],
        [13, elbow],
        [15, wrist],
        [23, hip],
        [25, knee],
        [27, ankle],
        [29, at(ankle, 0.02, 140)],
        [31, at(ankle, 0.06, 14)],
        [7, at(shoulder, 0.065, headAngle)],
      ])
        out[k + s] = p;
      out[0] = at(shoulder, 0.082, headAngle + 12);
    }
    return { t, lm: out };
  });
}
