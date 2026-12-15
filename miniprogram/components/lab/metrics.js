const E = require('../../engine');
const entries = (obj) =>
  Object.entries(obj || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ day, v }));
const axes = ['跑姿', '平衡', '深蹲', '俯卧撑', '引体', '提踵', '体态', '仰卧起坐'];
const axisKeys = ['run', 'balance', 'squat', 'pushup', 'pullup', 'calf', 'posture', 'situp'];
function eligibleReports(state) {
  return (state.reports || []).filter(
    (r) =>
      r &&
      !['demo', 'sample', 'synthetic', 'example'].includes(r.source) &&
      !String(r.id).startsWith('demo:') &&
      r.valid !== false &&
      r.result?.valid !== false &&
      r.quality?.sufficient !== false &&
      r.result?.quality?.sufficient !== false &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.day),
  );
}
function captures(state, key, day) {
  const kind = key === 'jump' ? 'jump' : key === 'labSpeeds' ? 'speed' : null;
  if (!kind) return [];
  const unit = kind === 'jump' ? 'cm' : 'm/s';
  return eligibleReports(state)
    .filter((r) => r.day === day && r.method === 'manual' && r.kind === kind)
    .sort((a, b) => a.at - b.at)
    .map((r) => r.metrics?.find((m) => m.unit === unit)?.value)
    .filter((v) => Number.isFinite(v) && v > 0);
}
function importScores(state, method) {
  const scores = {};
  for (const r of eligibleReports(state)
    .filter((r) => r.method === method && r.source === 'import')
    .sort((a, b) => a.at - b.at)) {
    const i = axisKeys.indexOf(r.type);
    if (i < 0 || !Number.isFinite(r.score) || r.score < 0 || r.score > 100) continue;
    if (!scores[r.day]) scores[r.day] = axes.map(() => null);
    scores[r.day][i] = r.score;
  }
  return scores;
}
const health = ['睡眠', '静息心率', 'HRV', '体重'];
const weekLabels = ['里程 km', '组数', '计时 min', '天数'];
const seq = (n) => Array.from({ length: n }, (_, i) => i);
const extra = {
  wellness: [
    '恢复指标',
    ['睡眠 h', 0.01, 24],
    ['静息心率 bpm', 1, 250],
    ['HRV ms', 0.01, 500],
    ['体重 kg', 0.01, 500],
    ['卧床 h', 0.01, 24],
    ['体脂率 %', 0.01, 99.99],
  ],
  feelings: ['五项体感', ...['睡眠差', '疲劳', '压力', '酸痛', '情绪低落'].map((s) => [s + ' 1–7', 1, 7])],
  effort: ['训练负荷', ['训练分钟', 0, 1440], ['主观用力 0–10', 0, 10]],
  races: ['HYROX 分段', ['16 段秒数 · 跑段与站点交替', 1, 86400, 16]],
  labScores: ['能力评分', ...axes.map((s) => [s + ' 0–100', 0, 100])],
  labSpeeds: ['测速对照', ['测量速度 m/s', 0.01, 5, 0], ['参考速度 m/s', 0.01, 5, 0]],
  raceGoal: ['目标完赛', ['目标分钟', 1, 1440], ['分段缩短 %', 1, 50]],
  goals: [
    '每周目标',
    ['里程 km', 0.1, 10000],
    ['训练组', 1, 10000],
    ['计时分钟', 1, 10000],
    ['记录日', 1, 7],
  ],
  labPace: ['分段配速', ['每公里用时 秒', 1, 86400, 0]],
};
const direct = {
  P01: 'labScores',
  T33: 'labScores',
  P02: 'wellness',
  P18: 'wellness',
  P29: 'wellness',
  T18: 'wellness',
  T20: 'wellness',
  T32: 'wellness',
  T04: 'effort',
  T05: 'effort',
  T30: 'labSpeeds',
  T40: 'labSpeeds',
  H20: 'races',
};
const keyFor = (id, key) =>
  direct[id] ||
  { feel: 'feelings', well: 'wellness', eff: 'effort', race: 'races', pace: 'labPace', strength: 'wellness' }[
    key
  ] ||
  (E.schemas[key] ? key : id.startsWith('H') ? 'races' : 'sessions');
const spec = (k) => E.schemas[k] || extra[k];
const source = (k) => spec(k)?.[0] || '训练记录';
const catalog = [...E.charts, ...E.legacy]
  .map(([id, title, k]) => {
    const key = keyFor(id, k);
    const keys = new Set([key]);
    if (k === 'well') keys.add('feelings');
    if (k === 'strength' || key === 'sessions') keys.add('sessions');
    if (id === 'H20') keys.add('raceGoal');
    if (['P22', 'E01'].includes(id)) keys.add('goals');
    if (id === 'E02') keys.add('races');
    if (id.startsWith('H') && !['H11', 'H21', 'H22'].includes(id)) keys.add('races');
    if (id === 'H12') keys.add('rox');
    if (['event', 'score', 'phase', 'plan'].includes(k) || ['T18', 'T32'].includes(id)) keys.add('effort');
    if (id === 'T37') keys.add('wellness');
    const sources = [...keys].map((key) => ({ key, name: source(key) }));
    return {
      id,
      title,
      key,
      sources,
      subtitle: sources.map((a) => a.name).join(' · '),
      note: [
        E.instructions[k],
        k === 'pace' ? '记录每个完整公里的用时，或导入含分段的运动。' : E.sources[k]?.[1],
        ['P02', 'T20', 'P18', 'T18', 'T32'].includes(id) ? '至少 7 条有效历史记录，标准分需要不同读数。' : '',
        id === 'T12' ? '至少 300 秒连续功率。' : '',
        id === 'P11' ? '同日心率和速度或功率。' : '',
        id === 'H20' ? '按个人目标完赛时间等分 16 段。' : '',
        ['H09', 'H10', 'H12', 'H18', 'H07', 'H14'].includes(id) ? '请与比赛日期保持一致。' : '',
        ['H05', 'H13', 'H16', 'H17', 'H19', 'H23'].includes(id) ? '需要至少两场比赛记录。' : '',
        id === 'T04' ? '需要连续七天且有变化的负荷记录。' : '',
        id === 'T05' ? '需要连续 28 天的负荷记录，休息日请填 0。' : '',
        id === 'P24' ? '需要先应用训练计划。' : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
  })
  .sort((a, b) => 'PTHE'.indexOf(a.id[0]) - 'PTHE'.indexOf(b.id[0]) || a.id.localeCompare(b.id));

function validate(key, day, values) {
  if (E.schemas[key]) return E.validate(key, day, values);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day ||
    day > E.localDay(Date.now())
  )
    throw Error('请选择今天或更早的日期');
  const fields = extra[key].slice(1);
  if (values.length !== fields.length) throw Error('检查列数');
  const v = fields.map(([label, min, max, count], i) => {
    const num = (s) => {
      if (
        !['string', 'number'].includes(typeof s) ||
        !String(s).trim() ||
        !Number.isFinite(+s) ||
        +s < min ||
        +s > max
      )
        throw Error('检查「' + label + '」');
      return +s;
    };
    if (count === undefined) {
      if (
        ['wellness', 'labScores'].includes(key) &&
        (values[i] == null || (typeof values[i] === 'string' && !values[i].trim()))
      )
        return null;
      return num(values[i]);
    }
    const arr = (
      Array.isArray(values[i])
        ? values[i]
        : String(values[i])
            .trim()
            .split(/[|\s，,]+/)
    ).map(num);
    if ((count && arr.length !== count) || arr.length > 500) throw Error('检查「' + label + '」的数量');
    return arr;
  });
  if (key === 'goals' && !v.slice(1).every(Number.isInteger)) throw Error('组数、分钟和天数应为整数');
  if (key === 'feelings' && !v.every(Number.isInteger)) throw Error('请按 1 至 7 整数评分');
  if (v.every((x) => x == null)) throw Error('至少填写一项');
  if (key === 'wellness' && v[4] && v[0] > v[4]) throw Error('睡眠不能长于卧床时长');
  if (key === 'effort' && (v[0] === 0) !== (v[1] === 0)) throw Error('休息日请两项都填 0');
  if (key === 'labSpeeds' && (v[0].length < 2 || v[0].length !== v[1].length))
    throw Error('同一动作的速度至少两对，且一一对应');
  if (key === 'labPace' && v[0].length < 2) throw Error('至少两个完整公里');
  return { key, day, v: key === 'races' || key === 'labPace' ? v[0] : v, id: day };
}

function panels(id, state, rows, today = E.localDay(Date.now())) {
  const s = { logs: [], activities: [], ...state };
  if (E.charts.some((c) => c[0] === id)) {
    if (['P12', 'T15'].includes(id)) {
      s.activities = [
        ...s.activities,
        ...entries(s.labPace).map(({ day, v }) => ({
          at: Date.parse(day + 'T12:00:00'),
          name: day + ' 录入',
          splits: v.map((seconds) => ({ seconds, meters: 1000 })),
        })),
      ];
    }
    return E.labBuild(id, s, rows, today).map((p) =>
      p.kind === 'density' ? { ...p, note: '最近 7 组，箱体表示中间 50% 的读数。' } : p,
    );
  }
  const out = [];
  const add = (title, unit, labels, points, note = '') => {
    const data = points.filter((p) => p.slice(1).some(Number.isFinite));
    if (data.length) out.push({ id, title, unit, labels, data, note });
  };
  const now = new Date(today + 'T12:00:00');
  const w = entries(s.wellness),
    race = entries(s.races).filter((r) => E.raceStats(r.v));
  const latest = race.at(-1);
  const trend = E.loadTrend(s.effort || {});
  if (id === 'P01' || id === 'T33') {
    for (const [source, title] of [
      [importScores(s, 'local33'), '本机 33 点'],
      [importScores(s, 'visionkit'), '微信视频'],
      [importScores(s, 'pose'), '动捕导入'],
      [s.labScores, '手动评分'],
    ]) {
      const history = entries(source).reverse();
      const offsets = id === 'P01' ? [0] : [0, 30, 90];
      const series = offsets.map((offset) =>
        axes.map(
          (_, i) =>
            history.find(
              (r) => Date.parse(r.day) <= Date.parse(today) - offset * 86400000 && Number.isFinite(r.v[i]),
            )?.v[i],
        ),
      );
      add(
        '个人能力剖面 · ' + title,
        '分',
        offsets.map((n) => (n ? n + ' 天前' : '最近')),
        axes.map((a, i) => [a, ...series.map((r) => r[i])]),
        '截至所选时点各动作最近一次评分。未测项目留空。',
      );
    }
  }
  if (id === 'P02' || id === 'T20') {
    const t = w.map((r, i) => [r.day, ...health.map((_, k) => E.standardized(w, i, k)?.score)]);
    add('相对历史基线', 'T', health, id === 'P02' ? t.slice(-1) : t);
  }
  if (id === 'P18') {
    const list = w.map((r) => ({ day: r.day, y: r.v[1] }));
    add(
      '静息心率',
      'bpm',
      ['记录', '此前 60 日中位数'],
      list.map((p, i) => [p.day, p.y, E.rollingBaseline(list, i)]),
    );
  }
  if (id === 'P29')
    add(
      '身体成分',
      'kg',
      ['脂肪量', '去脂体重', '体重'],
      w.map((r) => [r.day, E.composition(r.v).fat, E.composition(r.v).lean, r.v[3]]),
    );
  if (id === 'T04' || id === 'T05') {
    const keys = id === 'T05' ? ['ratio'] : ['mono', 'strain'];
    add(
      '训练负荷',
      '',
      id === 'T05' ? ['急慢性负荷比'] : ['单调性', '应变'],
      trend.map((r) => [r.day, ...keys.map((k) => r[k])]),
      '需连续记录 7 天，负荷比需 28 天。',
    );
  }
  const load = (r, n) => {
    const d = new Date(Date.parse(r.day) - 86400000 * n).toISOString().slice(0, 10);
    const pair = s.effort?.[d];
    return pair ? pair[0] * pair[1] : null;
  };
  if (id === 'T18')
    add(
      '负荷与 HRV',
      'r',
      ['相关系数'],
      seq(8).map((i) => [
        i ? '前 ' + i + ' 天' : '同日',
        E.correlation(w.slice(-90).map((r) => [load(r, i), r.v[2]])),
      ]),
    );
  if (id === 'T32') {
    const labels = [...health, '前日负荷'],
      vals = w.slice(-90).map((r) => [...r.v.slice(0, 4), load(r, 1)]);
    add(
      '近 90 次相关性',
      'r',
      labels,
      labels.map((l, i) => [l, ...labels.map((_, j) => E.correlation(vals.map((v) => [v[i], v[j]])))]),
    );
  }
  if (id === 'T30' || id === 'T40') {
    const r = entries(s.labSpeeds).at(-1);
    if (r) {
      const [a, b] = r.v,
        agreement = E.agreement(a, b);
      if (id === 'T40')
        add(
          r.day + ' · 速度变异',
          '%',
          ['变异系数'],
          [
            ['测量', E.velocityStats(a)?.cv],
            ['参考', E.velocityStats(b)?.cv],
          ],
        );
      else if (agreement)
        add(
          r.day + ' · 测量与参考',
          'm/s',
          ['差值', '均值', '偏倚', '一致性下限', '一致性上限'],
          agreement.pairs.map((p, i) => [i + 1, p.y, p.x, agreement.bias, ...agreement.limits]),
        );
    }
  }
  if (id[0] === 'H' && latest) {
    const { day, v } = latest,
      stats = E.raceStats(v);
    const segments = v.map((_, i) => (i % 2 ? '站点 ' : '跑段 ') + (1 + (i >> 1)));
    if (id === 'H01')
      add(
        day,
        '秒',
        ['分段'],
        v.map((x, i) => [segments[i], x]),
      );
    if (id === 'H02')
      add(
        day,
        '秒',
        ['累计'],
        stats.cumulative.map((x, i) => [segments[i], x]),
      );
    if (id === 'H03')
      add(
        day,
        '秒',
        ['跑步', '与首段之差'],
        stats.runs.map((x, i) => ['跑段 ' + (i + 1), x, x - stats.runs[0]]),
      );
    if (id === 'H04')
      add(
        '多场比较',
        '秒',
        segments,
        race.map((r) => [r.day, ...r.v]),
      );
    if (id === 'H15')
      add(
        '跑段稳定性',
        '%',
        ['变异系数', '后 4 段衰减'],
        race.map((r) => [r.day, E.raceStats(r.v).cv, E.raceStats(r.v).fade]),
      );
    if (id === 'H20') {
      const p = E.racePlan(v, s.raceGoal?.[0], s.raceGoal?.[1] || 10);
      if (p)
        add(
          day,
          '秒',
          ['累计', '均分目标', '差值', '分段提速 ' + (s.raceGoal?.[1] || 10) + '% 可节约'],
          p.map((r) => [segments[r.i], r.total, r.target, r.delta, r.save]),
        );
    }
  }
  if (['E01', 'E02', 'E03', 'E07', 'E14', 'P21', 'P22', 'P24', 'T02'].includes(id)) {
    const { days, adherence, longest } = E.timeline(s, 366, now);
    if (id === 'P24')
      add(
        '计划完成率',
        '%',
        ['完成率'],
        adherence.map((p) => [p.day, p.percent]),
      );
    const tested = eligibleReports(s).some((r) => r.kind === 'test' && r.source === 'import');
    if (
      days.some((d) => d.sets || d.activities) ||
      (id === 'E02' && (race.length || tested || s.logs.length || s.activities.length))
    ) {
      const { current, prev } = E.weekly(days, now);
      if (id === 'E07')
        add(
          '周一至今天',
          '',
          ['本周', '上周同期'],
          weekLabels.map((label, i) => [label, current[i], prev[i]]),
        );
      if (id === 'E01' || id === 'P22')
        add(
          '本周进度',
          '%',
          ['完成率'],
          weekLabels.map((label, i) => [label, (current[i] * 100) / (s.goals?.[i] || [15, 20, 60, 3][i])]),
        );
      if (id === 'P21' || id === 'E14')
        add(
          '近一年训练',
          '',
          ['组数', '活动次数', '公里'],
          days.map((d) => [d.day, d.sets, d.activities, d.km]),
        );
      if (id === 'E03') {
        let run = 0;
        add(
          '连续训练 · 最长 ' + longest + ' 天',
          '天',
          ['连续天数'],
          days.map((d) => [d.day, (run = d.sets + d.activities ? run + 1 : 0)]),
        );
      }
      if (id === 'E02')
        add(
          '成就进度',
          '%',
          ['完成率'],
          [
            ['首次训练', s.logs.length ? 100 : 0],
            ['累计百组', Math.min(100, s.logs.length)],
            ['累计 50 km', Math.min(100, 2 * s.activities.reduce((n, a) => n + a.km, 0))],
            ['连续七天', 100 * Math.min(1, longest / 7)],
            ['动作测评', tested ? 100 : 0],
            ['完成比赛', race.length ? 100 : 0],
          ],
        );
      if (id === 'T02')
        add(
          '每日训练量',
          'kg',
          ['指数均值', '7 日均值'],
          E.moving(days.map((d) => d.kg)).map((v, i) => [days[i].day, v.ewma, v.avg]),
        );
    }
  }
  return out;
}
function parseBatch(key, text) {
  if (E.schemas[key]) return E.parseFile(key, text);
  const lines = text.trim().split(/\r?\n/);
  if (lines[0]?.startsWith('date,')) lines.shift();
  if (!lines.length || lines.length > 3000) throw Error('每次可录入 1 至 3000 行');
  const seen = new Set();
  return lines.map((line, i) => {
    try {
      const [day, ...fields] = line.split(',').map((v) => v.trim());
      const row = validate(key, day, fields);
      if (seen.has(row.id)) throw Error('同一日期只能录入一次');
      seen.add(row.id);
      return row;
    } catch (e) {
      throw Error('第 ' + (i + 1) + ' 条 · ' + e.message);
    }
  });
}
module.exports = { catalog, spec, entries, source, validate, panels, parseBatch, captures, axes };
