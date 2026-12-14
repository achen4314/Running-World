export const parts = {
  'upper-legs': '臀腿',
  'lower-legs': '小腿',
  waist: '核心',
  chest: '胸部',
  back: '背部',
  shoulders: '肩部',
  'upper-arms': '上臂',
  'lower-arms': '前臂',
  neck: '颈部',
  cardio: '有氧',
  'full-body': '全身',
};
export const types = {
  normal: '正式',
  warmup: '热身',
  drop: '递减',
  failure: '力竭',
  restPause: '暂停组',
  cluster: '集群组',
};
const zh = {
  'body weight': '自重',
  dumbbell: '哑铃',
  barbell: '杠铃',
  kettlebell: '壶铃',
  band: '弹力带',
  cable: '绳索',
  'leverage machine': '固定器械',
  glutes: '臀肌',
  quads: '股四头肌',
  abs: '腹肌',
  pectorals: '胸肌',
  calves: '小腿肌',
  hamstrings: '腘绳肌',
  biceps: '肱二头肌',
  triceps: '肱三头肌',
  lats: '背阔肌',
  'upper back': '上背',
  forearms: '前臂',
  obliques: '腹斜肌',
  'cardiovascular system': '心肺',
  spine: '竖脊肌',
  delts: '三角肌',
  squat: '深蹲',
  lunge: '弓步',
  deadlift: '硬拉',
  row: '划船',
  'push-up': '俯卧撑',
  'bench press': '卧推',
  'pull-up': '引体向上',
  plank: '平板支撑',
  curl: '弯举',
  bridge: '桥式',
};
export const label = (k) => (Object.hasOwn(zh, k) ? zh[k] : k);
export function expand(part, rows) {
  return rows.map(([key, name, equipment, target]) => ({
    id: 'og-' + key,
    name,
    bodyPart: part.replaceAll('-', ' '),
    group: parts[part],
    equipment,
    target,
    cue: [parts[part], label(target), label(equipment)].join(' · '),
    test: false,
  }));
}
export function filterMoves(rows, q = '', gear = '') {
  const words = q.trim().toLowerCase().split(/\s+/);
  return rows.filter(
    (m) =>
      (!gear || gear === m.equipment) &&
      words.every((w) =>
        [
          m.name,
          m.target,
          m.equipment,
          m.cue,
          ...Object.keys(zh)
            .filter((k) => m.name.includes(k))
            .map(label),
        ]
          .join(' ')
          .includes(w),
      ),
  );
}
export function suggest(rows) {
  const ranked = rows
    .slice()
    .sort(
      (a, b) =>
        Number(b.equipment === 'body weight') - Number(a.equipment === 'body weight') ||
        a.name.length - b.name.length,
    );
  const seen = new Set();
  const unique = ranked.filter((m) => !seen.has(m.target) && seen.add(m.target));
  return [...new Set([...unique, ...ranked])].slice(0, 3);
}
