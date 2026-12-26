import { comparisonIssue } from './comparison.js';
import { timedSession } from './budget.js';
import { TESTS } from './tests.js';

const extra = [
  ['march', '原地踏步', '两脚交替离地，保持自然摆臂。', '热身'],
  ['circle', '踝关节绕环', '坐姿抬起一脚，缓慢画圈，换向后换脚。', '热身'],
  ['arm', '原地摆臂', '站稳后交替前后摆臂，留意肩部起伏。', '技术'],
  ['step', '小步节奏练习', '保持舒适的小步幅，数一数左右脚的总步数。', '技术'],
  ['wall', '靠墙重心转移', '双手轻扶墙，小幅左右转移重心。', '控制'],
  ['hip', '站姿髋外展', '扶稳支撑物，向侧面小幅抬腿，交替练习。', '控制'],
  ['reach', '站姿上举', '自然站立，缓慢举起双臂再放回体侧。', '放松'],
  ['walk', '慢走放松', '放松双肩，以自己舒适的步速慢走。', '放松'],
  ['swing', '扶墙前后摆腿', '单手扶墙，小范围摆动远离墙面的腿，换侧。', '热身'],
  ['toe', '坐姿抬脚尖', '双脚落地，脚跟不动，抬起脚尖再放下。', '控制'],
];
export const catalog = [
  { ...TESTS.find(d=>d.id==='airSquat'),group:'自重与哑铃',test:true },
  ...extra.map(([id, name, cue, group]) => ({ id, name, cue, group })),
  ...TESTS.filter(d=>d.id!=='airSquat').map((d, i) => ({ ...d, group: i < 4 ? '评估' : i < 10 ? '自重与哑铃' : '专项力量', test: true })),
];
export const findMove = (id) => catalog.find((m) => m.id === id);
export const topics = [
  [
    '跑步生物力学',
    '步频与跨步',
    '步频统计一分钟内双脚触地的总次数。对照同一速度的两段侧面视频，暂停在触地帧，比较脚踝相对髋的位置。',
    'step',
  ],
  [
    '运动学',
    '左右对照',
    '正面片段适合观察两侧轨迹。先确认镜头位于正中，再对照相同动作阶段。斜向拍摄会影响左右投影。',
    'balance',
  ],
  [
    '运动生理学',
    '训练与恢复',
    '把每次训练的主观感受和完成时间一起保存。回顾一周时，分开看训练时长与感受，避免只依赖单次分数。',
    'walk',
  ],
  [
    '运动营养',
    '记录训练前后的感受',
    '在训练备注中写下训练时段、进食间隔和饮水情况。比较时优先看距离和天气相近的记录，单次相关性不能说明因果。',
    'march',
  ],
  [
    '力量训练',
    '分次节奏',
    '先确定动作起点。观察去程、顶点停留和回程三段时间，比较同一组的前后变化。不同动作的参考幅度不可直接比较。',
    'curl',
  ],
  [
    '视频测量',
    '平面标定',
    '固定相机，将已知长度放在器械所在平面。选择清晰的固定标记，回放时检查跟踪点是否滑动。镜头变焦、透视和运动模糊都会改变速度估算。',
    'press',
  ],
  [
    '跑步专项',
    '复测设计',
    '复测时记录鞋、机位、配速和地面条件。每次只变动一个主要条件，分别比较步频、落点与左右差异。',
    'posture',
  ],
];
export const localDay = (d) => {
  const t = new Date(d);
  return [t.getFullYear(), String(t.getMonth()+1).padStart(2,'0'), String(t.getDate()).padStart(2,'0')].join('-');
};
export function schedule(plan, offset, temporary) {
  const slot = plan.order?.[offset] ?? offset;
  const weekday = slot % 7;
  const date = new Date(plan.start + 'T12:00:00');
  date.setDate(date.getDate() + offset);
  const day = localDay(date),
    week = Math.floor(slot / 7);
  if (temporary?.day === day && temporary.planId === (plan.id || plan.start))
    return { ...timedSession(day, temporary.ids, temporary.minutes), temporary: true };
  if (weekday === 6) return { day, kind: '复测', ids: ['retest'] };
  if (![0, 2, 4, 5].slice(0, plan.days).includes(weekday)) return { day, kind: '休息', ids: [] };
  if (plan.minutes) return timedSession(day, plan.ids, plan.minutes);
  const ids = ['march', ...plan.ids, 'walk'];
  return { day, kind: '训练', ids, seconds: plan.seconds + week * 5 };
}
export const templates = {
  动作控制: ['wall', 'balance', 'hip'],
  跑步节奏: ['arm', 'step', 'calf'],
  基础力量: ['airSquat', 'glute', 'calf'],
  轻松活动: ['reach', 'circle', 'toe'],
};
export function recommend(run, goal, logs) {
  const keys = run?.result?.faults?.map((f) => f.id) || [];
  if (['吃力', '不适'].includes(logs[0]?.feel)) return '轻松活动';
  if (goal === '力量训练') return '基础力量';
  if (goal === '动作评估') return '动作控制';
  if (keys.some((k) => /cadence|overstride/i.test(k))) return '跑步节奏';
  if (keys.length || goal === '改善跑姿') return '动作控制';
  return goal === '养成运动习惯' ? '轻松活动' : '跑步节奏';
}
export function explain(question, runs, logs, activities) {
  const r = runs[0],
    metric = /步频/.test(question) ? 'cadence' : 'score',
    prev = runs.find((x) => x.id !== r?.id && !comparisonIssue(x, r, metric));
  const last = logs[0],
    km = activities.reduce((s, a) => s + a.km, 0);
  if (/完成|多久|周报|里程|跑量/.test(question))
    return (
      '共记录 ' +
      logs.length +
      ' 项训练，累计 ' +
      Math.round(logs.reduce((n, x) => n + x.seconds, 0) / 60) +
      ' 分钟。导入活动 ' +
      activities.length +
      ' 次，共 ' +
      km.toFixed(1) +
      ' 公里。'
    );
  if (/练|任务|计划/.test(question))
    return last?.feel === '不适'
      ? '上次反馈为不适，请先暂停训练。如仍有不适请咨询专业人员。'
      : '推荐从「' +
          recommend(r, '', logs) +
          '」模板开始。' +
          (last ? '上次记录的感受是「' + last.feel + '」。' : '可以先做一次跑姿分析，补充基线。');
  if (!r) return '还没有有效的个人跑步记录。请在跑姿分析中拍摄或导入视频，示例不用于个人建议。';
  const text = (label, key, unit) => {
    if (!Number.isFinite(r[key])) return '本次记录没有可用的' + label + '数据。';
    const delta = r[key] - prev?.[key];
    return (
      label +
      '为 ' +
      r[key].toFixed(1) +
      unit +
      '。' +
      (Number.isFinite(delta)
        ? '与上次可比记录相比' +
          (delta >= 0 ? '增加 ' : '减少 ') +
          Math.abs(delta).toFixed(1) +
          unit +
          '。请同时核对配速与拍摄距离。'
        : (comparisonIssue(r, r, metric) ? '样本条件不足，暂不比较。' : '请保持同机位、同跑速复测。'))
    );
  };
  if (/步频/.test(question)) return text('步频', 'cadence', ' 步/分');
  if (/膝|负荷/.test(question))
    return text('膝负荷估算指数', 'kli', '') + '这是姿态推算值，无法代表实测受力。';
  if (/机位|可见/.test(question))
    return (
      '最近视频可见率 ' +
      Math.round((r.result?.quality.coverage || 0) * 100) +
      '%。正面适合看左右，侧面适合看落点。'
    );
  return text('最近评分', 'score', ' 分') + (r.result?.faults?.[0]?.cue || '优先保证拍摄条件一致。');
}
