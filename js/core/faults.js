// 错误跑姿识别规则库 + 校正处方
import { REFERENCE, bandScore } from './kinematics.js';

export const FAULT_DEFS = [
  {
    id: 'overstride',
    name: '过度跨步（触地点过于靠前）',
    category: 'sagittal',
    severityOf: (m) => (m.overstridePct > 15 ? 3 : m.overstridePct > 10 ? 2 : m.overstridePct > 8 ? 1 : 0),
    value: (m) => m.overstridePct,
    unit: '% 腿长',
    threshold: '> 8%',
    mechanism:
      '触地点落在重心前方，膝关节在接近伸直的位置承受冲击，膝伸展力矩的力臂变长；同时产生明显的向后的制动力分量。',
    cue: '「脚下踩自己」——感受脚落在髋部正下方而不是身体前面。',
    drills: [
      { name: '原地小步跑 → 渐进前移', dosage: '3 × 40 秒', how: '先原地以 180 spm 踏步，保持步频不变让身体缓慢前移，脚自然落在髋下。' },
      { name: '节拍器步频 +8%', dosage: '4 × 60 秒', how: '节拍器设为当前步频 +8%，刻意缩短步幅，允许配速暂时下降。' },
      { name: '下坡改平路对照', dosage: '各 2 组 × 200 m', how: '下坡易诱发跨步，跑完立刻回到平路体会落点差异。' },
    ],
  },
  {
    id: 'lowCadence',
    name: '步频偏低（步幅过大）',
    category: 'general',
    severityOf: (m) => (m.cadence < 150 ? 3 : m.cadence < 158 ? 2 : m.cadence < 164 ? 1 : 0),
    value: (m) => m.cadence,
    unit: 'spm',
    threshold: '< 164 spm',
    mechanism:
      '步频偏低通常伴随步幅过大与更长的腾空时间，落地时垂直速度更高，冲击负荷上升；同时单步支撑期相对占比变化，膝关节总冲量增加。',
    cue: '「快而轻」——提高步频不是加速，而是让每一步更小更轻。',
    drills: [
      { name: '节拍器渐进 +5%/+8%', dosage: '每次训练 6 × 45 秒', how: '以两周为一个台阶，先稳定在 +5%，适应后再到 +8%，不追求一次到位。' },
      { name: '30 秒计步自查', dosage: '每次跑前 1 组', how: '数 30 秒单侧触地次数 ×4 = 步频。' },
      { name: '跑步机设定固定速度 + 提高步频', dosage: '3 × 2 分钟', how: '固定速度下提高步频会自动缩短步幅，最容易建立新节奏。' },
    ],
  },
  {
    id: 'stiffKnee',
    name: '触地膝过直（直腿落地）',
    category: 'sagittal',
    severityOf: (m) => (m.kneeFlexTD < 8 ? 3 : m.kneeFlexTD < 11 ? 2 : m.kneeFlexTD < 14 ? 1 : 0),
    value: (m) => m.kneeFlexTD,
    unit: '°',
    threshold: '< 14°',
    mechanism:
      '膝关节在触地瞬间缺少屈曲缓冲，冲击力在极短时间内传递，加载率显著升高，是胫骨应力性损伤与髌腱病变的常见相关因素。',
    cue: '「软着地」——想象落地时膝盖微微「让一下」，而不是撑住。',
    drills: [
      { name: '原地弹跳落地缓冲', dosage: '3 × 10 次', how: '从 20 cm 落下，落地时膝屈曲约 25°，保持 2 秒再起。' },
      { name: '赤足草地慢跑', dosage: '4 × 60 秒', how: '足底反馈会自发降低冲击，注意仅作感知训练。' },
      { name: '单腿离心下蹲', dosage: '3 × 8 / 侧', how: '3 秒下、1 秒起，强化股四头肌离心控制。' },
    ],
  },
  {
    id: 'deepKnee',
    name: '触地/支撑期膝屈曲过深',
    category: 'sagittal',
    severityOf: (m) => {
      const v = Math.max(m.kneeFlexTD ?? 0, m.kneeFlexPeakStance ?? 0);
      return v > 58 ? 3 : v > 52 ? 2 : v > 48 ? 1 : 0;
    },
    value: (m) => Math.max(m.kneeFlexTD ?? 0, m.kneeFlexPeakStance ?? 0),
    unit: '°',
    threshold: '> 50°（支撑期）',
    mechanism:
      '深屈膝姿势会显著提高髌股关节接触压力（接触面积减小、股四头肌张力升高），常见于「坐着跑」或刻意压低重心的跑法。',
    cue: '「高一点、弹一点」——重心抬高，减少「坐」的感觉。',
    drills: [
      { name: '弹跳跑（pogo）', dosage: '3 × 20 次', how: '膝踝同步弹性发力，重心保持高位，触地时间尽量短。' },
      { name: '髋主导发力感知', dosage: '2 × 30 m', how: '强调髋伸展蹬地而非屈膝下沉。' },
    ],
  },
  {
    id: 'trunkLean',
    name: '躯干过度前倾（折腰跑）',
    category: 'sagittal',
    severityOf: (m) => (m.trunkLeanTD > 18 ? 3 : m.trunkLeanTD > 14 ? 2 : m.trunkLeanTD > 12 ? 1 : 0),
    value: (m) => m.trunkLeanTD,
    unit: '°',
    threshold: '> 12°',
    mechanism:
      '躯干前倾使重心前移，为维持平衡需要更靠前的落地点或更大的膝伸展力矩；若前倾来自「折腰」而非整体前倾，还会限制髋伸展。',
    cue: '「从脚踝整体前倾，像一根直板」——不要低头折腰。',
    drills: [
      { name: '靠墙直体前倾', dosage: '3 × 20 秒', how: '脚踝为轴整体前倾 5–10°，保持耳-肩-髋-踝一条线。' },
      { name: '核心抗伸展', dosage: '3 × 30 秒', how: '平板支撑配合呼吸，避免跑步中塌腰。' },
    ],
  },
  {
    id: 'trunkBack',
    name: '躯干后仰',
    category: 'sagittal',
    severityOf: (m) => (m.trunkLeanTD < -8 ? 3 : m.trunkLeanTD < -3 ? 2 : m.trunkLeanTD < 0 ? 1 : 0),
    value: (m) => m.trunkLeanTD,
    unit: '°',
    threshold: '< 0°',
    mechanism: '后仰使重心落在支撑面后方，制动分量增大，膝关节被迫承担更多吸收功。',
    cue: '「胸口向前送一点点」',
    drills: [
      { name: '髋屈肌拉伸', dosage: '2 × 45 秒 / 侧', how: '半跪姿骨盆后倾，拉伸髂腰肌。' },
      { name: '送髋跑', dosage: '3 × 30 m', how: '有意识让髋部领先于肩部。' },
    ],
  },
  {
    id: 'vertOsc',
    name: '垂直振幅过大（上下起伏明显）',
    category: 'sagittal',
    severityOf: (m) => (m.vertOscCm > 12 ? 3 : m.vertOscCm > 10.5 ? 2 : m.vertOscCm > 9.5 ? 1 : 0),
    value: (m) => m.vertOscCm,
    unit: 'cm',
    threshold: '> 9.5 cm',
    mechanism: '重心上下起伏越大，落地时垂直速度越高，垂直地面反作用力的峰值与加载率随之上升，能量也更多浪费在竖直方向。',
    cue: '「往前跑，不要往上跳」',
    drills: [
      { name: '贴地跑（低振幅）', dosage: '4 × 30 秒', how: '想象头顶有天花板，减小上下起伏。' },
      { name: '核心稳定 + 步频微调', dosage: '每次 5 分钟', how: '步频 +3% 通常可直接降低振幅。' },
    ],
  },
  {
    id: 'heelStrike',
    name: '足跟重着地',
    category: 'sagittal',
    severityOf: (m) => (m.footStrikeAngle > 22 ? 3 : m.footStrikeAngle > 17 ? 2 : m.footStrikeAngle > 12 ? 1 : 0),
    value: (m) => m.footStrikeAngle,
    unit: '°',
    threshold: '> 12°',
    mechanism:
      '足跟先着地时踝关节处于背屈位、落地瞬间缺乏小腿三头肌的预激活，冲击瞬态（impact transient）与加载率更高。注意：着地方式本身不是损伤的充分原因，需结合负荷量与适应程度判断。',
    cue: '「轻放」——让脚掌更快与地面「贴合」，而不是「拍」下去。',
    drills: [
      { name: '原地前掌轻落地练习', dosage: '3 × 20 秒', how: '赤足或极简鞋在软地，感受足中部先接触。' },
      { name: '步频 +5% 后观察着地角变化', dosage: '2 × 2 分钟', how: '步频提高后落点前移，着地角通常自然减小。' },
    ],
  },
  {
    id: 'valgus',
    name: '动态膝内扣（膝外翻塌陷）',
    category: 'frontal',
    severityOf: (m) => (m.valgusDeg > 18 ? 3 : m.valgusDeg > 12 ? 2 : m.valgusDeg > 7 ? 1 : 0),
    value: (m) => m.valgusDeg,
    unit: '°',
    threshold: '> 7°',
    mechanism:
      '支撑期膝关节向内侧偏移，使髌股关节外侧压力升高、髋外展肌负荷增加，是髌股疼痛与前交叉韧带损伤风险的常见相关特征。',
    cue: '「膝盖对着第二个脚趾」',
    drills: [
      { name: '侧向弹力带行走', dosage: '3 × 12 步 / 方向', how: '弹力带置于膝上或踝部，保持膝不内扣。' },
      { name: '单腿硬拉 + 控制', dosage: '3 × 8 / 侧', how: '下放时观察膝盖是否内塌。' },
      { name: '落地控制训练', dosage: '3 × 10', how: '双脚跳起落地，主动外展髋避免膝内扣。' },
    ],
  },
  {
    id: 'pelvicDrop',
    name: '对侧骨盆下沉（Trendelenburg）',
    category: 'frontal',
    severityOf: (m) => (m.pelvicDropDeg > 12 ? 3 : m.pelvicDropDeg > 8 ? 2 : m.pelvicDropDeg > 5 ? 1 : 0),
    value: (m) => m.pelvicDropDeg,
    unit: '°',
    threshold: '> 5°',
    mechanism: '支撑侧臀中肌力量不足时骨盆向摆动侧下沉，常与膝内扣伴发，共同增加膝关节内侧与髌股关节负荷。',
    cue: '「骨盆保持水平，像端着一杯水」',
    drills: [
      { name: '单腿站立骨盆控制', dosage: '3 × 30 秒 / 侧', how: '对侧骨盆保持水平，可对镜自查。' },
      { name: '侧卧髋外展', dosage: '3 × 15 / 侧', how: '控制离心，避免代偿。' },
    ],
  },
  {
    id: 'asymmetry',
    name: '左右不对称',
    category: 'general',
    severityOf: (m) => (m.asymPct > 15 ? 3 : m.asymPct > 10 ? 2 : m.asymPct > 7 ? 1 : 0),
    value: (m) => m.asymPct,
    unit: '%',
    threshold: '> 7%',
    mechanism: '两侧支撑时间或关节角度差异明显时，一侧下肢承担更多累积负荷，是过度使用性损伤的常见背景因素。',
    cue: '「弱侧多练一组」',
    drills: [
      { name: '单侧力量补差', dosage: '弱侧多做 1–2 组', how: '以单腿蹲、单腿提踵为主。' },
      { name: '单侧节奏跑', dosage: '4 × 30 秒', how: '刻意关注弱侧的触地声与节奏。' },
    ],
  },
];

export function detectFaults(metrics, opts = {}) {
  const { view = 'sagittal' } = opts;
  const faults = [];
  for (const def of FAULT_DEFS) {
    if (def.category === 'frontal' && view !== 'frontal') continue;
    if (def.category === 'sagittal' && view !== 'sagittal') continue;
    const v = def.value(metrics);
    if (!Number.isFinite(v)) continue;
    const sev = def.severityOf({ ...metrics, valgusDeg: metrics.valgusDeg, pelvicDropDeg: metrics.pelvicDropDeg });
    if (sev <= 0) continue;
    faults.push({
      order: FAULT_DEFS.indexOf(def),
      id: def.id,
      name: def.name,
      category: def.category,
      severity: sev,
      value: v,
      unit: def.unit,
      threshold: def.threshold,
      mechanism: def.mechanism,
      cue: def.cue,
      drills: def.drills,
    });
  }
  faults.sort((a, b) => b.severity - a.severity || a.order - b.order);
  return faults;
}

/** 4 周渐进方案：按严重度挑前 3 个问题，每两周一个台阶 */
export function buildPlan(faults, metrics) {
  const top = faults.slice(0, 3);
  if (!top.length) {
    return [
      { week: '第 1–2 周', focus: '维持与监控', items: ['保持当前技术，每周 1 次 30 秒自拍侧视复核', '记录周跑量变化不超过 10%'] },
      { week: '第 3–4 周', focus: '能力加固', items: ['每周 2 次髋外展与小腿力量训练', '每两周复测一次步频与触地时间'] },
    ];
  }
  const plan = [];
  plan.push({
    week: '第 1–2 周',
    focus: `建立感知：${top[0].name}`,
    items: [
      `每次跑前 3 分钟技术练习：${top[0].drills[0].name}（${top[0].drills[0].dosage}）`,
      `训练中提示口令：「${top[0].cue}」`,
      `周跑量维持不变，只改技术不改负荷`,
      `目标：把「${top[0].name}」相关指标改善 30%（当前 ${top[0].value.toFixed(1)}${top[0].unit}）`,
    ],
  });
  if (top[1]) {
    plan.push({
      week: '第 3 周',
      focus: `叠加第二优先级：${top[1].name}`,
      items: [
        `加入 ${top[1].drills[0].name}（${top[1].drills[0].dosage}）`,
        `复查 ${top[0].name} 是否稳定，若出现代偿则退回上一阶段`,
        `周跑量可增加 5–8%`,
      ],
    });
  }
  plan.push({
    week: '第 4 周',
    focus: '复测与固化',
    items: [
      '用同样机位、同样速度重新拍摄一次，对比负荷指数变化',
      top[2] ? `引入第三项：${top[2].name}（${top[2].drills[0].name}）` : '巩固前两项，不再增加新变量',
      '若膝关节出现疼痛，停止技术调整并咨询专业人员',
    ],
  });
  return plan;
}

/** 综合跑姿评分（0–100） */
export function overallScore(metrics, load, faults) {
  const w = [
    [metrics.cadence, REFERENCE.cadence],
    [metrics.contactTimeMs, REFERENCE.contactTimeMs],
    [metrics.overstridePct, REFERENCE.overstridePct],
    [metrics.kneeFlexTD, REFERENCE.kneeFlexTD],
    [metrics.trunkLeanTD, REFERENCE.trunkLeanTD],
    [metrics.vertOscCm, REFERENCE.vertOscCm],
  ];
  const scores = w.map(([v, b]) => bandScore(v, b)).filter(Number.isFinite);
  if (!scores.length) return NaN;
  const kinematic = scores.reduce((a, b) => a + b, 0) / scores.length;
  const loadPenalty = Math.max(0, (load.kli - 100) * 0.45) + Math.max(0, (load.imp - 100) * 0.25);
  const faultPenalty = faults.reduce((s, f) => s + f.severity * 2.2, 0);
  return Math.max(0, Math.min(100, kinematic - loadPenalty * 0.35 - faultPenalty));
}
