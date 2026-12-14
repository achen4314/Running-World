import { catalog, localDay } from './training.js';
import { types } from './gym.js';

// Keep the original test IDs. Additional lifts resolve to their exercise-library IDs.
const moves = [
  ['airSquat', '徒手深蹲', '徒手', '自重深蹲', '无负重深蹲', '空气深蹲', 'air squat', 'bodyweight squat'],
  ['backSquat', '杠铃深蹲', '杠铃', '杠铃后蹲', '后蹲', 'back squat', 'barbell squat'],
  ['og-0413', '哑铃深蹲', '哑铃', 'dumbbell squat'],
  ['og-1760', '哑铃高脚杯深蹲', '哑铃', '高脚杯深蹲', '高脚杯蹲', 'goblet squat'],
  ['og-0534', '壶铃高脚杯深蹲', '壶铃', '壶铃高脚杯蹲'],
  ['og-0770', '史密斯深蹲', '史密斯机', '史密斯机深蹲'],
  ['og-0042', '杠铃前蹲', '杠铃', '前蹲', '颈前深蹲', 'front squat'],
  ['squat', '过头深蹲', null, '过顶深蹲', 'overhead squat'],
  ['pistol', '单腿深蹲', null, '手枪蹲', '单腿蹲', 'pistol squat'],
  [
    'split',
    '保加利亚分腿蹲',
    null,
    '保加利亚分腿深蹲',
    '保加利亚蹲',
    '保加利亚深蹲',
    '保加利亚分腿',
    '保加利亚分腿式蹲',
  ],
  ['deadlift', '杠铃硬拉', '杠铃', '硬拉', '传统硬拉', 'deadlift'],
  ['rdl', '罗马尼亚硬拉', '杠铃', '杠铃罗马尼亚硬拉', '罗马硬拉', 'rdl'],
  ['og-0300', '哑铃硬拉', '哑铃', 'dumbbell deadlift'],
  ['og-1459', '哑铃罗马尼亚硬拉', '哑铃', '哑铃rdl'],
  ['singleRdl', '单腿硬拉', null, '单腿罗马尼亚硬拉'],
  ['bench', '杠铃卧推', '杠铃', '卧推', '平板杠铃卧推', 'bench press'],
  ['dbBench', '哑铃卧推', '哑铃', '平板哑铃卧推', 'dumbbell bench press'],
  ['pushup', '俯卧撑', '徒手', '伏地挺身', '徒手俯卧撑', 'push-up', 'pushup', 'push up'],
  ['situp', '仰卧起坐', '徒手', 'sit-up', 'situp'],
  ['pullup', '引体向上', '徒手', '引体', 'pull-up', 'pullup'],
  ['og-0027', '杠铃划船', '杠铃', '杠铃俯身划船'],
  ['og-0031', '杠铃弯举', '杠铃'],
  ['row', '哑铃划船', '哑铃', '单臂哑铃划船'],
  ['press', '哑铃推举', '哑铃', '哑铃肩推'],
  ['curl', '哑铃弯举', '哑铃'],
  ['lunge', '弓步蹲', null, '弓箭步', '弓步'],
  ['calf', '提踵测试', null, '提踵'],
  ['jump', '跳跃与落地', null, '跳跃'],
  ['auto', '深蹲', null, 'squat'],
];
const aliases = new Map(catalog.map((m) => [m.name, [m.id, m.name, null]]));
for (const move of moves) for (const alias of [move[1], ...move.slice(3)]) aliases.set(alias, move);
const pattern = [...aliases.keys()]
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const normalize = (s) =>
  s
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/(徒手|自重|杠铃|哑铃|壶铃|史密斯机?)\s+(?=[\u4e00-\u9fff])/g, '$1');
export function namedMove(s) {
  const hit = normalize(s).match(new RegExp(pattern, 'u'));
  if (!hit) return;
  const [id, name, gear] = aliases.get(hit[0] === '深蹲' || hit[0] === 'squat' ? '徒手深蹲' : hit[0]);
  if (/(?:杠铃|哑铃|史密斯|壶铃|徒手|自重)$/.test(hit.input.slice(0, hit.index))) return;
  return { id, name, gear };
}
const tags = { 热身: 'warmup', 正式: 'normal', 递减: 'drop', 力竭: 'failure' };
const strip = (s) =>
  s.replace(
    /(?:帮我|请|今天|刚才|记录|记下|添加|保存|做了|完成了|然后|以及|还有|和|与|再|加上|并|每组|各|[\s，、,。;；:：+])/gu,
    '',
  );
export function parseSets(input, now = Date.now()) {
  const q = normalize(input);
  if (!/记录|记下|添加|保存/.test(q) || /不要|取消|删除|不用|别记|未完成/.test(q)) return;
  const hits = [...q.matchAll(new RegExp(pattern, 'gu'))];
  if (!hits.length) return;
  const errors = (message) => ({ error: message + '。本次未记录，请核对后重试。' });
  const starts = hits.map((hit) => {
    const prefix = q
      .slice(0, hit.index)
      .match(/(?:^|[，,、；;。\n]|和|然后|再)\s*((?:热身|正式|递减|力竭)组?\s*)$/);
    return hit.index - (prefix?.[1].length || 0);
  });
  const head = strip(q.slice(0, starts[0]));
  if (head && !Object.hasOwn(tags, head.replace(/组$/, ''))) return errors('请确认动作或器械名称');
  const result = [],
    lines = [];
  for (const [i, hit] of hits.entries()) {
    let [move, name, equipment] = aliases.get(hit[0]);
    let body =
      (i === 0 ? head : '') +
      q.slice(starts[i], hit.index) +
      q.slice(hit.index + hit[0].length, starts[i + 1]);
    body = body
      .replace(/(\d+)\s*组?\s*[x×*]\s*(\d+)\s*次?/g, '$1组$2次')
      .replace(/(\d+)\s*次\s*[x×*]\s*(\d+)\s*组?/g, '$1次$2组');
    const counts = [...body.matchAll(/(\d+)\s*组/g)],
      reps = [...body.matchAll(/(\d+)\s*次/g)],
      loads = [...body.matchAll(/(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)/g)];
    const kinds = [...body.matchAll(/(热身|正式|递减|力竭)组?/g)];
    if (counts.length > 1 || reps.length !== 1 || loads.length > 1 || kinds.length > 1)
      return errors(name + ' 的次数、重量或组数不明确');
    for (const token of [...counts, ...reps, ...loads, ...kinds].sort((a, b) => b.index - a.index))
      body = body.slice(0, token.index) + body.slice(token.index + token[0].length);
    if (strip(body)) return errors(name + ' 附近有未识别的动作或单位');
    const count = Number(counts[0]?.[1] || 1),
      rep = Number(reps[0][1]),
      kg = loads.length ? Number(loads[0][1]) : null;
    if (count < 1 || count > 30 || rep < 1 || rep > 999 || kg > 1000 || result.length + count > 100)
      return errors('请检查重量、次数和组数');
    if (move === 'auto') {
      [move, name, equipment] = aliases.get(kg > 0 ? '杠铃深蹲' : '徒手深蹲');
    }
    if (equipment === '徒手' && kg > 0) return errors(name + ' 与负重冲突，请写明器械');
    const setType = tags[kinds[0]?.[1]] || 'normal';
    lines.push(
      [
        name,
        kg != null ? kg + ' kg' : equipment === '徒手' ? '自重' : '未填重量',
        rep + ' 次 × ' + count + ' 组',
        types[setType],
      ].join(' · '),
    );
    for (let k = 0; k < count; k++) {
      const id = crypto.randomUUID();
      result.push({
        id,
        setId: id,
        move,
        exerciseId: move,
        exerciseName: name,
        equipment,
        at: now,
        day: localDay(now),
        seconds: 0,
        kg,
        reps: rep,
        setType,
        source: 'manual',
        feel: '',
        note: '',
      });
    }
  }
  return { rows: result, text: lines.join('\n') };
}
