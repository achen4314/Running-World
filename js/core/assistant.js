import { catalog, localDay, explain, findMove, schedule } from './training.js';
import { real, baseline, linksFor, proposePlan, planDay } from './journey.js';
import { charts, legacy } from './lab-data.js';
import { velocityStats } from './performance.js';

const round = (n) => (Number.isFinite(n) ? +n.toFixed(2) : null);
export function period(data, n, now = Date.now()) {
  const end = localDay(now),
    d = new Date(now);
  d.setDate(d.getDate() - n + 1);
  const start = localDay(d),
    active = (x) => x >= start && x <= end;
  const logs = data.logs.filter((l) => active(l.day)),
    activities = data.activities.filter((a) => active(localDay(a.at)));
  return {
    start,
    end,
    sets: logs.length,
    minutes: round(logs.reduce((s, l) => s + l.seconds, 0) / 60),
    km: round(activities.reduce((s, a) => s + a.km, 0)),
    days: new Set([...logs.map((l) => l.day), ...activities.map((a) => localDay(a.at))]).size,
  };
}
export function draftSets(q, now = Date.now()) {
  const name =
    q.includes('深蹲') && !q.includes('过头') && !q.includes('单腿')
      ? 'backSquat'
      : q.includes('硬拉') && !/单腿|罗马尼亚/.test(q)
        ? 'deadlift'
        : null;
  const m = name
    ? findMove(name)
    : catalog.filter((m) => q.includes(m.name)).sort((a, b) => b.name.length - a.name.length)[0];
  const kg = q.match(/(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)/i),
    rep = q.match(/(\d+)\s*次/),
    sets = q.match(/(\d+)\s*组/);
  if (
    !m ||
    !rep ||
    !/(记录|记下|添加|保存)/.test(q) ||
    /-\s*\d|负\s*\d|\d+\.\d+\s*[次组]/.test(q) ||
    /不要|取消|删除/.test(q)
  )
    return;
  const count = Number(sets?.[1] || 1),
    reps = Number(rep[1]),
    weight = kg ? Number(kg[1]) : null;
  if (count < 1 || count > 30 || reps < 1 || reps > 999 || weight > 1000) return;
  const day = localDay(now),
    setType = q.includes('热身')
      ? 'warmup'
      : q.includes('递减')
        ? 'drop'
        : q.includes('力竭')
          ? 'failure'
          : 'normal';
  return Array.from({ length: count }, () => {
    const id = crypto.randomUUID();
    return {
      move: m.id,
      exerciseId: m.id,
      exerciseName: m.name,
      id,
      setId: id,
      at: now,
      day,
      seconds: 0,
      kg: weight,
      reps,
      setType,
      source: 'manual',
      feel: '',
      note: '',
    };
  });
}
export function summarizeRecord(r) {
  if (!real(r)) return null;
  const speeds = r.speeds?.map((x) => round(x.speed)).filter((x) => x > 0) || [];
  return {
    day: localDay(r.at),
    type: r.type || 'run',
    view: r.view,
    score: round(r.score),
    cadence: round(r.cadence),
    kli: round(r.kli),
    weight: r.weight,
    quality: r.capture?.percent,
    speeds: speeds.slice(0, 20),
    metrics: r.result?.metrics
      ?.filter?.((m) => Number.isFinite(m.value))
      .slice(0, 6)
      .map((m) => [m.label || m.key, round(m.value), m.unit]),
  };
}
export function coachData({ records, data, profile, prefs, context, lab }, history) {
  const recent = records.filter(real),
    selected = recent.find((r) => context?.recordId === r.id);
  const last = (obj) =>
    Object.entries(obj || {})
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 4);
  const sensors = lab
    .filter((r) => r.key === 'stream')
    .sort((a, b) => b.start - a.start)
    .slice(0, 4)
    .map(({ day, v }) => ({
      day,
      unit: v[0],
      samples: v[1].length,
      mean: round(v[1].reduce((a, b) => a + b, 0) / v[1].length),
    }));
  return {
    goal: profile.goal,
    gear: prefs.gear,
    minutes: prefs.minutes,
    days: prefs.days,
    week: period(data, 7),
    month: period(data, 30),
    paused: !!data.paused,
    plan: data.plan && {
      start: data.plan.start,
      days: data.plan.days,
      ids: data.plan.ids,
      seconds: data.plan.seconds,
    },
    records: recent.slice(0, 7).map(summarizeRecord),
    selected: summarizeRecord(selected),
    previous: selected ? summarizeRecord(baseline(recent, selected)) : null,
    training: data.logs.slice(0, 10).map(({ day, move, seconds, feel, reps, kg, setType }) => ({
      day,
      move,
      seconds,
      feel,
      reps,
      kg,
      setType,
    })),
    sensors,
    wellness: last(data.wellness),
    effort: last(data.effort),
    feelings: last(data.feelings),
    chart: context?.chart,
    history: history.slice(-3).map(([q, a]) => [q.slice(0, 200), a.slice(0, 300)]),
  };
}
export function coachReply(q, env) {
  const { data, profile, context, prefs } = env;
  const records = env.records.filter(real),
    runs = records.filter((r) => r.kind !== 'test');
  const today = localDay(Date.now());
  const rows = draftSets(q);
  if (rows) {
    const x = rows[0];
    return {
      text: `${x.exerciseName} · ${x.kg == null ? '未填重量' : x.kg + ' kg'} · ${x.reps} 次 × ${rows.length} 组`,
      patch: { logs: [...rows.map((r) => ({ ...r, ...linksFor(data.plan, today, r.move) })), ...data.logs] },
      action: '确认记录',
    };
  }
  if (/记录|记下/.test(q) && /次|组/.test(q))
    return { text: '请写明动作、次数和组数，如「记录深蹲 80kg 5次 3组」。', to: 'library' };
  if (/(?:生成|创建|制定|安排|调整|做).*计划|只有.*分钟|安排训练/.test(q)) {
    if (data.paused) return { text: '训练计划已暂停。', to: 'train' };
    const minutes = Math.min(180, Math.max(2, Number(q.match(/(\d+)\s*分钟/)?.[1]) || prefs.minutes || 15));
    const days = Math.min(4, Math.max(1, Number(q.match(/每周\s*(\d+)/)?.[1]) || prefs.days || 3));
    const plan = proposePlan(
      /力量|深蹲/.test(q) ? '力量训练' : profile.goal,
      runs,
      data,
      minutes,
      days,
      today,
    );
    return {
      text: `${plan.title} · 每周 ${days} 天 · 单项 ${plan.seconds} 秒。${plan.ids.map((id) => findMove(id).name).join('、')}。从今天开始四周${data.plan ? '，将替换当前安排' : ''}。`,
      patch: { plan },
      action: '应用计划',
    };
  }
  if (/安排.*复测|下次复测/.test(q)) {
    const n = planDay(data.plan, today);
    if (!(n >= 0 && n < 28)) return { text: '先创建四周计划，每周安排一次复测。', to: 'plan' };
    for (let i = n; i < 28; i++) {
      const d = schedule(data.plan, i);
      if (d.kind === '复测' && !runs.some((r) => localDay(r.at) === d.day))
        return { text: '下次复测在 ' + d.day + '，可以在四周日历调换日期。', to: 'plan' };
    }
    return { text: '本周期复测已完成。', to: 'summary' };
  }
  if (/周报|月报|本月|近\s*\d+\s*天/.test(q)) {
    const p = period(
      data,
      Math.max(1, Math.min(365, Number(q.match(/近\s*(\d+)\s*天/)?.[1]) || (/月/.test(q) ? 30 : 7))),
    );
    return {
      text: `${p.start} 至 ${p.end} 共训练 ${p.days} 天，记录 ${p.sets} 组，计时 ${p.minutes} 分钟，导入里程 ${p.km} km。`,
      to: 'summary',
    };
  }
  if (/没有杠铃|替代/.test(q))
    return { text: '可查看徒手深蹲或分腿蹲示范，确认场地和器械是否合适。', test: 'squat' };
  if (/打开|开始|进入|查看/.test(q)) {
    const chart = [...charts, ...legacy].find(
      ([id, title]) => q.toUpperCase().includes(id) || q.includes(title),
    );
    if (chart) return { text: chart[1], chartId: chart[0] };
    const move = catalog.find((m) => m.test && q.includes(m.name));
    if (move) return { text: move.cue, test: move.id };

    if (/跳跃|纵跳/.test(q)) return { text: '先看跳跃示范，再按提示拍摄。', test: 'jump' };
    if (/测速|深蹲|VBT/i.test(q))
      return { text: '从侧面拍摄，开启杠铃片测速并填写实测直径。', test: 'backSquat' };
    if (/跑姿/.test(q)) return { text: '选择拍摄或导入视频。', to: 'run' };
  }
  if (/今天|本周练|当前计划/.test(q)) {
    const n = planDay(data.plan, today),
      task = n >= 0 && n < 28 ? schedule(data.plan, n) : null;
    return {
      text: data.paused
        ? '训练已暂停。'
        : task
          ? task.kind +
            '日 · ' +
            (task.ids.map((id) => findMove(id)?.name || '跑姿复测').join('、') || '没有计划内任务')
          : '打开今日训练查看推荐，也可以让我生成计划。',
      to: 'train',
    };
  }
  if (context?.chart && /图|变化|解读|数据|原因/.test(q)) {
    const { title, summary } = context.chart;
    return { text: title + ' · ' + (summary || '还没有可比较的数据，请补充对应记录。'), chart: true };
  }
  const r =
    records.find((r) => r.id === context?.recordId) ||
    (/速度|杠铃|vbt/i.test(q) ? records.find((r) => r.speeds?.length) : null);
  if (r) {
    const prev = baseline(records, r),
      current = velocityStats(r.speeds?.map((p) => p.speed) || []),
      prior = velocityStats(prev?.speeds?.map((p) => p.speed) || []);
    const line = current
      ? `均速 ${current.avg.toFixed(2)} m/s，末次较最快下降 ${current.loss.toFixed(1)}%。`
      : Number.isFinite(r.score)
        ? `评分 ${round(r.score)}。`
        : '';
    const diff =
      current && prior
        ? '同负重、同机位均速变化 ' + (current.avg - prior.avg).toFixed(2) + ' m/s。'
        : !current && Number.isFinite(prev?.score) && Number.isFinite(r.score)
          ? '同机位评分变化 ' + (r.score - prev.score).toFixed(1) + '。'
          : '缺少同条件对照。';
    return { text: localDay(r.at) + ' · ' + (r.label || '跑姿') + '。' + line + diff, origin: r };
  }
  if (/速度|vbt/i.test(q)) return { text: '尚无有效杠铃测速记录。', test: 'backSquat' };
  return { text: explain(q, runs, data.logs, data.activities), to: runs.length ? 'me' : 'run' };
}
