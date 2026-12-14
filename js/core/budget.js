// The clock budget includes warm-up, work sets, rests, changing moves and cooling down.
export function budget(minutes, ids) {
  if (!Number.isInteger(minutes) || minutes < 2 || minutes > 180 || !ids.length || ids.length > 6)
    throw Error('训练时间或动作数量无效');
  const total = minutes * 60,
    n = ids.length;
  const warm = Math.floor(total * 0.1),
    cool = Math.floor(total * 0.08);
  const change = Math.min(20, Math.floor((total * 0.1) / (n + 1)));
  const available = total - warm - cool - change * (n + 1);
  const rounds = Math.max(1, Math.ceil(available / (n * 135)));
  const rest = rounds > 1 ? Math.min(90, Math.floor((available * 0.48) / (n * (rounds - 1)))) : 0;
  const work = available - rest * n * (rounds - 1),
    seconds = Math.floor(work / (n * rounds));
  const remainder = work - n * seconds * rounds;
  return { minutes, total, warm: warm + remainder, cool, change, rounds, rest, seconds };
}
export function timedSession(day, ids, minutes) {
  const b = budget(minutes, ids);
  const blocks = [
    { id: 'march', sets: 1, seconds: b.warm, rest: 0 },
    ...ids.map((id) => ({ id, sets: b.rounds, seconds: b.seconds, rest: b.rest })),
    { id: 'walk', sets: 1, seconds: b.cool, rest: 0 },
  ];
  return { day, kind: '训练', ids: blocks.map((x) => x.id), blocks, seconds: b.seconds, budget: b };
}
export function describeBudget(b) {
  return (
    b.minutes +
    ' 分钟 · 热身 ' +
    b.warm +
    ' 秒 · 每项 ' +
    b.rounds +
    ' 组 × ' +
    b.seconds +
    ' 秒' +
    (b.rest ? ' · 组间 ' + b.rest + ' 秒' : '') +
    ' · 换项 ' +
    b.change +
    ' 秒 · 放松 ' +
    b.cool +
    ' 秒'
  );
}
export function completedSets(logs, day, move) {
  return logs.reduce((sum, l) => sum + Number(l.day === day && l.move === move), 0);
}
export function planDiff(old, next, findMove) {
  const describe = (p) =>
    p
      ? [
          p.title,
          p.start + ' 起',
          '每周 ' + p.days + ' 天',
          p.minutes ? p.minutes + ' 分钟/次' : '单项 ' + p.seconds + ' 秒',
          p.ids.map((id) => findMove(id)?.name).join('、'),
        ].join(' · ')
      : '暂无计划';
  return (
    '当前　' +
    describe(old) +
    '\n新计划　' +
    describe(next) +
    (old ? '\n确认后重启四周周期，保留训练记录，清除临时安排与调休。' : '')
  );
}
