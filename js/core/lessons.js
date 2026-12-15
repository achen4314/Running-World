import { budget, timedSession } from './budget.js';
import { findMove, localDay, schedule, templates } from './training.js';
export const lessons = ['基础力量', '跑步节奏', '动作控制', '轻松活动'].map((title) => ({
  title,
  gear: '徒手',
  days: 3,
  minutes: 15,
  ids: templates[title],
}));
export function createLesson(l, day = localDay(Date.now())) {
  const { title, gear, days, minutes, ids } = l;
  return {
    title,
    gear,
    days,
    minutes,
    ids: ids.slice(),
    seconds: budget(minutes, ids).seconds,
    start: day,
    id: crypto.randomUUID(),
  };
}
// Earlier app versions did not record a plan ID. Do not count sets that
// explicitly belong to another cycle when a plan is replaced on the same day.
export function countsForPlan(row, plan) {
  return !plan || !row.planId || row.planId === (plan.id || plan.start);
}
export function todayView(data, preview, day = localDay(Date.now())) {
  const p = data.plan,
    n = p ? Math.round((Date.parse(day) - Date.parse(p.start)) / 86400000) : -1;
  const active = n >= 0 && n < 28;
  const t =
    data.dayPlan?.day === day && data.dayPlan.planId === (active ? p.id || p.start : null)
      ? data.dayPlan
      : null;
  const session = active ? schedule(p, n, t) : null;
  const custom = Number.isInteger(preview) && lessons[preview];
  const lesson = custom || (!active && !t ? lessons[0] : t ? { ...p, ...t, title: '今日调整' } : p);
  const timed = lesson.minutes ? timedSession(day, lesson.ids, lesson.minutes) : null;
  const logs = custom ? [] : data.logs.filter((l) => l.day === day && countsForPlan(l, active ? p : null));
  const tasks = (
    timed?.blocks ||
    ['march', ...lesson.ids, 'walk'].map((id) => ({
      id,
      seconds: session?.seconds || lesson.seconds,
      sets: 1,
      rest: 0,
    }))
  ).map(({ id, sets, seconds, rest }, i) => {
    const m = findMove(id),
      done = logs.filter((l) => l.move === id).length;
    return {
      id,
      name: m.name,
      cue: m.cue,
      num: String(i + 1).padStart(2, '0'),
      done,
      sets,
      seconds,
      rest,
      complete: done >= sets,
    };
  });
  const next = tasks.find((t) => !t.complete);
  const kind = custom ? '预览' : data.paused ? '已暂停' : session?.kind || '推荐';
  const ready = !data.paused && (!session || session.kind === '训练' || !!custom);
  return {
    title: lesson.title || '我的计划',
    gear: lesson.gear || '自选动作',
    days: lesson.days || 0,
    minutes: lesson.minutes || 0,
    kind,
    ready,
    adopt: !!custom || (!active && !t),
    index: custom ? preview : 0,
    lessonNo: !custom && active ? n + 1 : 1,
    count: logs.length,
    tasks,
    next: next?.id || '',
    budget: timed?.budget || null,
    temporary: !!t && !custom,
  };
}
