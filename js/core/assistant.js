import { parseSets, namedMove } from './sets.js';
import { budget, describeBudget, planDiff } from './budget.js';
import { localDay, explain, findMove, schedule } from './training.js';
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
  return parseSets(q, now)?.rows;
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
    gear: data.plan?.gear ?? prefs.gear,
    minutes:
      data.dayPlan?.day === localDay(Date.now()) ? data.dayPlan.minutes : data.plan?.minutes || prefs.minutes,
    days: data.plan?.days ?? prefs.days,
    week: period(data, 7),
    month: period(data, 30),
    paused: !!data.paused,
    plan: data.plan && {
      start: data.plan.start,
      days: data.plan.days,
      minutes: data.plan.minutes,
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
  const draft = parseSets(q),
    rows = draft?.rows;
  if (draft?.error) return { text: draft.error, to: 'library' };
  if (rows) {
    return {
      text: draft.text,
      patch: { logs: [...rows.map((r) => ({ ...r, ...linksFor(data.plan, today, r.move, data.dayPlan) })), ...data.logs] },
      action: '确认记录',
    };
  }
  if (/记录|记下/.test(q) && /次|组/.test(q))
    return { text: '请写明动作、次数和组数，如「记录深蹲 80kg 5次 3组」。', to: 'library' };
  q = q.normalize('NFKC');
  const timed = q.match(/(\d+)\s*分钟/);
  const scopeToday = /今天|今日|本次|这次|仅剩/.test(q);
  const scopeCycle = /每周|每次|四周|周期/.test(q);
  if ((scopeToday && scopeCycle && timed) || q.match(/\d+\s*分钟/g)?.length > 1)
    return { text: '请分开设置今天和周期的时长。', to: 'train' };
  if (scopeToday && !scopeCycle && !timed && /调整|修改|替换|安排.*计划/.test(q))
    return { text: '今天可以练几分钟？例如「今天只有 10 分钟」。', to: 'train' };
  const temporary = !!timed && (scopeToday || /只有/.test(q)) && !scopeCycle;
  if (
    temporary ||
    (timed && /周期|每次|四周/.test(q)) ||
    /(?:生成|创建|制定|安排|调整|做|替换|修改).*计划|安排训练|每周.*分钟/.test(q)
  ) {
    if (data.paused) return { text: '训练计划已暂停。', to: 'train' };
    if (/不要|取消|删除|不用|别改/.test(q)) return { text: '已保留原安排。', to: 'train' };
    const minutes = Number(timed?.[1] ?? data.plan?.minutes ?? prefs.minutes ?? 15);
    const days = Number(q.match(/每周\s*(\d+)/)?.[1] ?? data.plan?.days ?? prefs.days ?? 3);
    if (minutes < 2 || minutes > 180 || days < 1 || days > 4 || /[-.]\d+\s*(分钟|天)/.test(q))
      return { text: '每次可安排 2 至 180 分钟，每周 1 至 4 天。', to: 'plan' };
    const old = data.plan;
    const requested = q.replace(/(?:不用|不要用|没有|无)(?:杠铃|哑铃)/g, '');
    const gear = /无器械|自重|徒手/.test(requested)
      ? '徒手'
      : requested.match(/哑铃|杠铃/)?.[0] || (requested !== q ? '徒手' : undefined);
    const plan = proposePlan(
      gear || /力量|深蹲/.test(q) ? '力量训练' : profile.goal,
      runs,
      data,
      minutes,
      days,
      today,
      gear || old?.gear || prefs.gear,
    );
    if (old && !gear && !/力量|深蹲|生成|创建|替换/.test(q)) {
      plan.title = old.title;
      plan.ids = old.ids.slice();
      plan.seconds = budget(minutes, plan.ids).seconds;
    }
    if (temporary) {
      const n = planDay(old, today),
        active = n >= 0 && n < 28;
      const task = active ? schedule(old, n, data.dayPlan) : null;
      if (task && task.kind !== '训练')
        return { text: '今天是' + task.kind + '日，保留原安排。可以在日历调换日期。', to: 'plan' };
      const ids =
        !gear && data.dayPlan?.day === today ? data.dayPlan.ids : active && !gear ? old.ids : plan.ids;
      const before =
        !active && data.dayPlan?.day === today
          ? describeBudget(budget(data.dayPlan.minutes, data.dayPlan.ids))
          : task?.budget
            ? describeBudget(task.budget)
            : task
              ? '单项 ' + task.seconds + ' 秒'
              : '未安排定时训练';
      const dayPlan = { day: today, minutes, ids, gear: gear || (data.dayPlan?.day === today && data.dayPlan.gear) || plan.gear, planId: active ? old.id || old.start : null };
      return {
        text:
          '仅今天 · ' +
          today +
          '\n原安排　' +
          before +
          '\n调整后　' +
          describeBudget(budget(minutes, ids)) +
          '\n' +
          ids.map((id) => findMove(id).name).join('、') +
          '。明天恢复原安排。',
        action: '仅调整今天',
        patch: { dayPlan },
      };
    }
    return {
      text: planDiff(old, plan, findMove) + '\n' + describeBudget(budget(minutes, plan.ids)),
      patch: { plan, dayPlan: null },
      action: '应用计划',
    };
  }
  if (/安排.*复测|下次复测/.test(q)) {
    const n = planDay(data.plan, today);
    if (!(n >= 0 && n < 28)) return { text: '先创建四周计划，每周安排一次复测。', to: 'plan' };
    for (let i = n; i < 28; i++) {
      const d = schedule(data.plan, i, data.dayPlan);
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
  if (/没有杠铃|替代/.test(q)) return { text: '可选徒手深蹲或分腿蹲。', libraryMove: '徒手深蹲' };
  if (/打开|开始|进入|查看/.test(q)) {
    const chart = [...charts, ...legacy].find(
      ([id, title]) => q.toUpperCase().includes(id) || q.includes(title),
    );
    if (chart) return { text: chart[1], chartId: chart[0] };
    const alias = namedMove(q);
    const move = findMove(alias?.id);
    if (move?.id==='airSquat' && !/拍摄|分析|测量|测试|识别/.test(q))
      return {text:move.cue,libraryMove:move.name};
    if (move?.test) return { text: move.cue, test: move.id };
    if (alias && (!/测速|VBT/i.test(q) || /徒手|自重/.test(q)))
      return {
        text: alias.name + ' · ' + (move?.cue || alias.gear),
        libraryMove: move?.name,
        timerMove: move ? undefined : alias,
      };
    if (/壶铃|哑铃|史密斯/.test(q)) return { text: '请在动作库确认器械和动作。', to: 'library' };

    if (/跳跃|纵跳/.test(q)) return { text: '先看跳跃示范，再按提示拍摄。', test: 'jump' };
    if (/测速|VBT/i.test(q)) return { text: '从侧面拍摄，开启杠铃片测速并填写实测直径。', test: 'backSquat' };
    if (/跑姿/.test(q)) return { text: '选择拍摄或导入视频。', to: 'run' };
  }
  if (/今天|本周练|当前计划/.test(q)) {
    const n = planDay(data.plan, today),
      task =
        n >= 0 && n < 28
          ? schedule(data.plan, n, data.dayPlan)
          : data.dayPlan?.day === today
            ? { kind: '训练', ids: data.dayPlan.ids, budget: budget(data.dayPlan.minutes, data.dayPlan.ids) }
            : null;
    return {
      text: data.paused
        ? '训练已暂停。'
        : task
          ? (task.budget ? describeBudget(task.budget) + '\n' : '') +
            task.kind +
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
