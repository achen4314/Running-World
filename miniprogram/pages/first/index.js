const E = require('../../engine');
const shards = require('../../shards');
const all = [...E.catalog, ...Object.keys(shards).flatMap((key) => E.expand(key, shards[key]))];
const day = () => E.localDay(Date.now());
const empty = () => ({ logs: [], activities: [], favorites: [] });
const STORE = 'running-world-v1';
const TRAINING_FIELDS = [
  'logs',
  'activities',
  'favorites',
  'reports',
  'routine',
  'wellness',
  'feelings',
  'effort',
  'races',
  'goals',
  'raceGoal',
  'labScores',
  'labSpeeds',
  'labPace',
];
function hasTraining(data) {
  return !!(data?.plan || data?.dayPlan || TRAINING_FIELDS.some((k) => Object.keys(data?.[k] || {}).length));
}
function dataCounts(state) {
  return (
    (state?.logs?.length || 0) +
    ' 组训练 · ' +
    (state?.activities?.length || 0) +
    ' 条活动 · ' +
    (state?.reports?.length || 0) +
    ' 份报告'
  );
}
const isMeasured = (r) =>
  !!r && !['demo', 'sample', 'synthetic'].includes(r.source) && !String(r.id).startsWith('demo:');
function comparable(a, b) {
  return !!(
    a &&
    b &&
    a.id !== b.id &&
    (a.weight ?? null) === (b.weight ?? null) &&
    a.kind === b.kind &&
    a.type === b.type &&
    a.view === b.view &&
    a.method === b.method
  );
}
function reportDate(row) {
  const stamp = new Date(row.at);
  const day = row.day || (Number.isFinite(row.at) ? E.localDay(row.at) : '');
  return Number.isFinite(stamp.getTime())
    ? day +
        ' ' +
        String(stamp.getHours()).padStart(2, '0') +
        ':' +
        String(stamp.getMinutes()).padStart(2, '0')
    : day;
}
function coachRoute(q) {
  const phrase = q.replace(/[？?！!。]/g, '').trim();
  const command = phrase.replace(/^(?:请帮我|帮我|请)?(?:打开|进入|查看|前往|去)\s*/, '');
  const direct = E.base.find(([, name]) => name === command);
  if (direct) return { to: direct[0], text: '打开' + direct[1] };
  if (/^(?:杠铃片?|实时|力量)?(?:测速|vbt)$/i.test(command))
    return { to: 'plate', text: '先标定杠铃片直径，再开启实时测速。' };
  if (/^(?:拍摄|拍视频|录像)$/.test(command)) return { to: 'camera', text: '选择项目并查看拍摄机位。' };
  if (/^(?:图表库|运动图表库|图表)$/.test(command)) return { to: 'lab', text: '打开运动图表库' };
  if (/^(?:首页|图谱|运动图谱|知识图谱)$/.test(command)) return { to: 'home', text: '回到运动图谱' };
  if (
    /^(?:怎么做|如何做)|(?:怎么做|怎么练|如何做|示范|教程)$/.test(phrase) &&
    !/记录|计划|安排|替换/.test(phrase)
  )
    return { query: '查看' + phrase };
}
const toast = (title) => wx.showToast({ title, icon: 'none', duration: 2300 });
const confirm = (title, content) =>
  new Promise((resolve) =>
    wx.showModal({ title, content, success: (r) => resolve(r.confirm), fail: () => resolve(false) }),
  );
const uid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const format = (t) => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
const { graphData, methods } = require('./atlas');
const { canRepair } = require('./backup');
const tabs = {
  train: 0,
  library: 1,
  plan: 2,
  learn: 3,
  profile: 4,
  home: 'atlas',
  backup: 'cloud',
  calendar: 2,
  summary: 4,
  trend: 4,
  compare: 'compare',
  me: 'me',
  report: 'report',
  coach: 'coach',
  cloud: 'cloud',
  activity: 'activity',
  lab: 'lab',
};
const names = {
  atlas: '运动图谱',
  motion: '动作测试',
  run: '跑姿分析',
  capture: '拍摄分析',
  coach: '智能教练',
  cloud: '账号同步',
  lab: '图表库',
  activity: '运动导入',
  me: '历史记录',
  report: '分析报告',
  compare: '两次对比',
  0: '今日训练',
  1: '动作库',
  2: '训练计划',
  3: '运动科学',
  4: '个人中心',
};
const routes = {
  atlas: 'home',
  motion: 'test',
  run: 'run',
  capture: 'run',
  coach: 'train',
  cloud: 'profile',
  lab: 'profile',
  activity: 'me',
  me: 'me',
  report: 'report',
  compare: 'report',
  0: 'train',
  1: 'train',
  2: 'train',
  3: 'train',
  4: 'profile',
};
const shortcuts = [
  ['train', '今日训练'],
  ['camera', '拍摄分析'],
  ['library', '动作库'],
  ['lab', '图表库'],
];
const menu = [
  ['train', '训练'],
  ['plan', '计划'],
  ['library', '动作库'],
  ['summary', '总结'],
  ['learn', '运动科学'],
  ['activity', '导入'],
  ['coach', '教练'],
  ['cloud', '账号'],
];
const tags = Object.keys(E.types).slice(0, 4);
const trainingName = (id) => all.find((m) => m.id === id);
const dateAt = (i) => {
  const d = new Date();
  d.setDate(d.getDate() + i);
  return E.localDay(d);
};
const web = 'https://achen4314.github.io/Running-World/?v=4102#';
Page({
  ...methods,
  ...require('./backup').methods,
  data: {
    ...graphData,
    methodLabels: require('../../components/progress/model').methodLabels,
    menu,
    shortcuts,
    tab: 'atlas',
    navId: 'home',
    title: '运动图谱',
    top: 44,
    bar: 44,
    skin: 0,
    chartTarget: '',
    motionTarget: 'run',
    lessonList: E.lessons,
    topics: E.topics,
    types: tags.map((t) => E.types[t]),
    search: '',
    filter: '全部',
    groups: ['全部', '收藏', '徒手', '哑铃', '杠铃', '臀腿', '胸部', '背部', '核心'],
    family: 0,
    lesson: { tasks: [] },
    more: false,
    limit: 24,
    question: '',
    reply: '',
    draft: false,
    logged: '',
    username: '',
    busy: false,
    clip: '',
    prompts: ['记录徒手深蹲12次2组', '今天只有10分钟', '训练周报', '每周3天每次25分钟哑铃计划'],
  },
  onLoad() {
    this.searchMoves = all;
    const capsule = wx.getMenuButtonBoundingClientRect();
    if (capsule && capsule.top > 0) this.setData({ top: capsule.top, bar: capsule.height });
    this.loadSpace('');
  },
  storageKey(base) {
    return this.owner ? base + ':' + this.owner : base;
  },
  loadSpace(owner) {
    if (owner && !/^[A-Za-z0-9_-]+$/.test(owner)) throw Error('账号标识无效');
    this.spaceVersion = (this.spaceVersion || 0) + 1;
    this.owner = owner;
    this.invalidCache = false;
    this.preview = this.previous = this.pending = this.toEdit = null;
    this.password = '';
    this.close();
    this.setData({
      labKey: this.storageKey('running-world-lab'),
      question: '',
      reply: '',
      draft: false,
      undo: false,
      answerLink: '',
      answerMove: '',
      answerTimer: '',
      cloudOnce: false,
      asking: false,
      swapFrom: '',
      active: null,
      report: null,
      reports: [],
      leftIndex: -1,
      rightIndex: -1,
      planEdit: false,
      library: [],
      search: '',
      filter: '全部',
      historyLimit: 60,
      chosen: [],
      flags: {},
      choiceNames: '',
      planName: '',
      chartTarget: '',
      username: '',
      lastSync: '',
      captureTarget: 'run',
      manualKind: 'speed',
      kg: '',
      reps: '',
      afterName: '',
      atDay: '',
    });
    try {
      this.state = E.restorePrefs({
        training: wx.getStorageSync(this.storageKey(STORE)) || empty(),
      }).training;
      if (this.state.reports) this.state.reports = this.state.reports.filter(isMeasured);
    } catch {
      this.state = empty();
      this.invalidCache = true;
      toast('本机训练数据异常，请恢复备份');
    }
    this.setup();
    this.setData({
      prefs: this.loadProfile(),
      workouts: E.catalog
        .filter((m) => !['walk', 'march'].includes(m.id))
        .map((m) => ({ id: m.id, name: m.name })),
    });
    this.refresh();
  },
  loadProfile() {
    try {
      return (
        wx.getStorageSync(this.storageKey('running-world-profile')) || { goal: '改善跑姿', gear: '徒手' }
      );
    } catch {
      toast('个人设置暂时不可读取');
      return { goal: '改善跑姿', gear: '徒手' };
    }
  },
  onResize() {
    this.setup();
  },
  onShow() {
    if (this.state) {
      this.refresh();
      this.tick();
    }
  },
  onHide() {
    this.stopInterval();
  },
  onUnload() {
    this.spaceVersion++;
    this.auth = null;
    this.password = '';
    this.stopInterval();
  },
  save(next, restore = false) {
    if (this.invalidCache && !restore) {
      toast('请先恢复训练备份');
      return false;
    }
    try {
      wx.setStorageSync(this.storageKey(STORE), next);
    } catch {
      toast('保存失败，请检查设备空间');
      return false;
    }
    this.state = next;
    this.pending = null;
    this.setData({ draft: false, undo: false });
    this.refresh();
    return true;
  },
  refresh() {
    const s = this.state,
      lesson = E.todayView(s, this.preview);
    const dates = Array.from({ length: 7 }, (_, i) => dateAt(i - 6));
    const counts = dates.map((d) => s.logs.filter((r) => r.day === d).length);
    const week = dates.map((d, i) => ({
      d: d.slice(5),
      n: counts[i],
      h: Math.max(4, Math.round((100 * counts[i]) / Math.max(1, ...counts))),
    }));
    const runs = (s.reports || []).filter((r) => r.kind === 'run');
    const calendar = s.plan
      ? Array.from({ length: 28 }, (_, i) => {
          const t = E.schedule(s.plan, i, s.dayPlan);
          return {
            d: t.day.slice(5),
            day: t.day,
            kind: t.kind,
            now: t.day === day(),
            done:
              t.kind === '复测'
                ? !!E.retest(runs, t.day)
                : t.kind === '训练' &&
                  t.ids.every(
                    (id) =>
                      s.logs.filter((r) => r.day === t.day && r.move === id && E.countsForPlan(r, s.plan))
                        .length >= (t.blocks?.find((b) => b.id === id)?.sets || 1),
                  ),
          };
        })
      : [];
    const records = s.reports || [];
    const report = records.find((r) => r.id === this.data.report?.id) || records[0] || null;
    const selected = (i) => {
      const id = this.data.reports?.[i]?.id;
      return records.findIndex((r) => r.id === id);
    };
    const leftIndex = selected(this.data.leftIndex),
      rightIndex = selected(this.data.rightIndex);
    const comparing = this.data.leftIndex >= 0 || this.data.rightIndex >= 0;
    const summary = comparing ? this.diff(records[leftIndex], records[rightIndex]) : this.summary(records);
    const { webRecords, ...labState } = s;
    const distance = s.activities.reduce((sum, a) => sum + a.km, 0);
    this.setData({
      lesson,
      calendar,
      week,
      labState,
      activities: s.activities,
      km: distance.toFixed(1),
      reports: records,
      reportDates: records.map(reportDate),
      report,
      summary,
      leftIndex,
      rightIndex,
      paused: !!s.paused,
      planTitle: s.plan ? s.plan.title || '我的计划' : '',
      total: s.logs.length,
      weekly: counts.reduce((a, b) => a + b, 0),
      seconds: Math.round(s.logs.reduce((sum, l) => sum + l.seconds, 0) / 60),
      logs: s.logs.slice(0, this.data.historyLimit || 60).map((l) => ({
        id: l.id,
        name: l.exerciseName || trainingName(l.move)?.name || '训练',
        text: [
          l.day,
          E.types[l.setType],
          l.kg != null ? l.kg + ' kg' : '',
          l.reps ? l.reps + ' 次' : '',
          l.seconds ? l.seconds + ' 秒' : '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      budget: lesson.budget ? E.describeBudget(lesson.budget) : '',
    });
    if (this.data.tab === 1) this.list();
  },
  moreLogs() {
    this.setData({ historyLimit: (this.data.historyLimit || 60) + 60 });
    this.refresh();
  },
  openFromProfile(e) {
    this.visit(e.detail.id);
  },
  goTo(e) {
    this.visit(e.currentTarget.dataset.to);
  },
  visit(id) {
    if (this.data.busy && this.data.tab === 'cloud' && !['backup', 'cloud'].includes(id))
      return toast('同步操作进行中');
    if (id === 'camera') {
      const selected =
        this.data.tab === 'motion' ? this.selectComponent?.('#motion')?.data?.option?.id : null;
      const previous = this.data.tab === 'capture' ? this.data.captureTarget : null;
      this.setData({ captureTarget: selected || previous || 'run' });
    } else if (id === 'tips' || id === 'plate') {
      const selected =
        this.data.tab === 'capture' ? this.selectComponent?.('#video-motion')?.data?.option?.id : null;
      this.setData({ manualKind: 'speed', captureTarget: selected || this.data.captureTarget || 'run' });
    }
    if (id === 'compare' && this.data.tab === 'report') this.compareCurrent();
    if (this.preview != null) {
      this.preview = undefined;
      this.refresh();
    }
    this.setData({ destination: id, profileTarget: id });
    if (id === 'lab') this.setData({ chartTarget: '' });
    if (['camera', 'video', 'tips', 'plate'].includes(id)) return this.switchTab('capture');
    if (Object.prototype.hasOwnProperty.call(tabs, id)) return this.switchTab(tabs[id]);
    this.setData({ motionTarget: id });
    this.switchTab(['demo', 'run', 'import'].includes(id) ? 'run' : 'motion');
  },
  dismiss() {
    this.cancelEdit();
    this.cancelPlan();
  },
  change(e) {
    this.switchTab(Number(e.currentTarget.dataset.tab));
  },
  switchTab(tab) {
    if (tab !== 0 && this.preview != null) {
      this.preview = undefined;
      this.refresh();
    }
    if (tab === 'atlas') this.reflow();
    if (tab !== 'cloud') this.password = '';
    const title = {
      trend: '评分趋势',
      summary: '训练总结',
      calendar: '训练日历',
      backup: '备份恢复',
      tips: '机位指南',
      video: '导入视频',
      plate: '实时测速',
    }[this.data.destination];
    this.setData({
      tab,
      navId: routes[tab],
      title: title && (tab === 'capture' || tabs[this.data.destination] === tab) ? title : names[tab],
      showSearch: false,
      editing: false,
      guide: false,
    });
    if (tab === 1) this.list();
    wx.pageScrollTo({ scrollTop: 0, duration: 100 });
  },
  cycle() {
    this.preview = ((this.preview ?? 0) + 1) % E.lessons.length;
    this.refresh();
  },
  pick(e) {
    this.setData({ destination: 'train' });
    this.preview = Number(e.currentTarget.dataset.i);
    this.refresh();
    this.switchTab(0);
  },
  current() {
    this.preview = undefined;
    this.refresh();
    this.switchTab(0);
  },
  async adopt() {
    const next = E.createLesson(E.lessons[this.data.lesson.index]);
    if (this.state.paused) return toast('请先恢复计划');
    const original = this.state;
    if (!(await confirm('应用四周计划', E.planDiff(original.plan, next, E.findMove)))) return;
    if (this.state !== original) return toast('记录已变化，请重试');
    this.preview = undefined;
    if (this.save({ ...original, plan: next, dayPlan: null })) toast('已加入四周计划');
  },
  async pause() {
    if (await confirm('训练计划', this.state.paused ? '恢复训练？' : '暂停当前训练？'))
      this.save({ ...this.state, paused: !this.state.paused });
  },
  resetToday() {
    this.save({ ...this.state, dayPlan: null });
  },
  inspectDay(e) {
    const t = E.schedule(this.state.plan, Number(e.currentTarget.dataset.i), this.state.dayPlan);
    wx.showModal({
      title: t.day + ' · ' + t.kind,
      content:
        (t.ids.map((id) => trainingName(id)?.name || '跑姿复测').join('、') || '自由休息') +
        (t.budget ? '\n' + E.describeBudget(t.budget) : ''),
      showCancel: false,
    });
  },
  search(e) {
    this.setData({ search: e.detail.value, limit: 24 });
    this.list();
  },
  group(e) {
    this.setData({ filter: e.currentTarget.dataset.group, limit: 24 });
    this.list();
  },
  expandList() {
    this.setData({ limit: this.data.limit + 30 });
    this.list();
  },
  list() {
    const { filter, limit } = this.data,
      q = this.data.search.trim().toLowerCase();
    const fav = this.state.favorites;
    const rows = all.filter((m) => {
      if (filter === '收藏' && !fav.includes(m.id)) return false;
      if (
        filter === '徒手' &&
        !(
          m.equipment === 'body weight' ||
          ['airSquat', 'situp', 'pushup', 'pullup', 'glute', 'lunge', 'calf', 'pistol', 'split'].includes(
            m.id,
          )
        )
      )
        return false;
      if (!['全部', '收藏', '徒手'].includes(filter) && ![m.group, m.name, m.cue].join(' ').includes(filter))
        return false;
      return (
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.cue.includes(q) ||
        (m.equipment && E.filterMoves([m], q).length)
      );
    });
    this.setData({
      library: rows
        .slice(0, limit)
        .map((m) => ({ id: m.id, name: m.name, cue: m.cue, fav: fav.includes(m.id) })),
      matches: rows.length,
    });
  },
  star(e) {
    const id = e.currentTarget.dataset.id,
      f = this.state.favorites;
    this.save({ ...this.state, favorites: f.includes(id) ? f.filter((k) => k !== id) : [...f, id] });
  },
  start() {
    const l = this.data.lesson;
    if (!l.ready) return this.switchTab(2);
    if (this.preview != null) return this.adopt();
    if (!l.next) {
      const ids = l.tasks.flatMap((t) => Array(t.sets).fill(t.id));
      return this.beginQueue(ids, 'repeat');
    }
    this.open(l.next);
  },
  exercise(e) {
    if (this.preview != null) return this.adopt();
    if (this.data.tab === 0 && !this.data.lesson.ready) return this.switchTab(2);
    this.open(e.currentTarget.dataset.id);
  },
  open(id) {
    if (this.state.paused) return toast('请先在计划页恢复训练');
    const m = trainingName(id);
    if (!m) return toast('未找到动作，请在动作库重新选择');
    // A direct exercise from a muscle map or search is not plan adoption.
    if (this.preview != null) {
      this.preview = undefined;
      this.refresh();
    }
    const t = this.data.lesson.tasks.find((t) => t.id === id);
    const last = this.state.logs.find((l) => l.move === id);
    this.setData({
      active: { id, name: m.name, cue: m.cue, rest: t?.rest || 60, seconds: t?.seconds || 30 },
      kg: last?.kg == null ? '' : String(last.kg),
      reps: String(last?.reps || 10),
      setType: 0,
      atDay: day(),
    });
    this.resetTimer();
  },
  close() {
    this.nextId = null;
    this.queue = null;
    this.queueMode = null;
    this.stopInterval();
    this.until = 0;
    this.setData({ active: null, clip: '' });
  },
  resetTimer() {
    this.stopInterval();
    this.until = 0;
    this.left = this.data.active.seconds;
    this.setData({ clock: format(this.left), resting: false, running: false });
  },
  stopInterval() {
    clearInterval(this.handle);
    this.handle = null;
  },
  tick() {
    if (!this.until || !this.data.active) return;
    this.left = Math.max(0, Math.ceil((this.until - Date.now()) / 1000));
    this.setData({ clock: format(this.left) });
    if (!this.left) {
      this.stopInterval();
      this.until = 0;
      this.setData({ running: false });
      wx.vibrateShort({ type: 'light' });
      if (this.data.resting) this.next();
    } else if (!this.handle) this.handle = setInterval(() => this.tick(), 300);
  },
  toggle() {
    if (this.until) {
      this.tick();
      this.stopInterval();
      this.until = 0;
      this.setData({ running: false });
      return;
    }
    if (!this.left) this.resetTimer();
    this.until = Date.now() + this.left * 1000;
    this.setData({ running: true });
    this.tick();
  },
  field(e) {
    const field = e.currentTarget.dataset.field;
    if (field === 'question' && e.detail.value !== this.data.question) {
      this.pending = null;
      this.setData({ draft: false, reply: '', answerMove: '', answerTimer: '', answerLink: '', action: '' });
    }
    this.setData({ [field]: e.detail.value });
  },
  kind(e) {
    this.setData({ setType: Number(e.detail.value) });
  },
  record() {
    const { active: a, reps, kg, resting, setType } = this.data;
    if (!a || resting || this.preview != null) return;
    if (this.data.atDay !== day()) {
      this.close();
      return toast('日期已更新，请重新打开动作');
    }
    if (!/^\d{1,3}$/.test(reps) || +reps < 1 || (kg !== '' && (!/^\d+(\.\d{1,2})?$/.test(kg) || +kg > 1000)))
      return toast('请检查次数和重量');
    if (a.id === 'airSquat' && Number(kg) > 0) return toast('徒手深蹲请留空重量');
    if (this.until) this.tick();
    const id = uid(),
      row = {
        id,
        setId: id,
        move: a.id,
        exerciseId: a.id,
        exerciseName: a.name,
        day: day(),
        at: Date.now(),
        source: 'manual',
        feel: '',
        note: '',
        seconds: a.seconds - this.left,
        reps: +reps,
        kg: kg === '' ? null : +kg,
        setType: tags[setType],
        ...E.linksFor(this.state.plan, day(), a.id, this.state.dayPlan),
      };
    if (!this.save({ ...this.state, logs: [row, ...this.state.logs] })) return;
    this.stopInterval();
    this.until = 0;
    this.left = a.rest;
    const task = this.data.lesson.tasks.find((t) => t.id === a.id);
    this.nextId = task?.complete ? this.data.lesson.next : a.id;
    if (task?.complete) this.left = this.data.lesson.budget?.change || 15;
    if (this.queue) {
      this.nextId = this.queue.shift();
      this.left =
        this.queueMode === 'repeat'
          ? this.nextId === a.id
            ? a.rest
            : this.data.lesson.budget?.change || 15
          : 60;
      if (!this.nextId) {
        this.close();
        return toast('本轮训练已完成');
      }
    }
    if (!this.nextId) {
      this.close();
      return toast('今日任务已完成');
    }
    this.setData({ resting: true, afterName: trainingName(this.nextId)?.name || '本课完成', running: false });
    this.toggle();
  },
  next() {
    const id = this.nextId,
      queue = this.queue,
      mode = this.queueMode;
    this.close();
    this.queue = queue;
    this.queueMode = mode;
    if (id) this.open(id);
    else toast('本课完成');
  },
  async remove(e) {
    const id = e.currentTarget.dataset.id;
    if (id && (await confirm('删除这组记录？', '删除后重新计算本周统计。')))
      this.save({ ...this.state, logs: this.state.logs.filter((l) => l.id !== id) });
  },
  request(path, body, headers = {}) {
    return new Promise((resolve, reject) =>
      wx.request({
        url: E.builtin.url + path,
        method: body ? 'POST' : 'GET',
        data: body,
        timeout: 25000,
        header: {
          apikey: E.builtin.key,
          ...(this.auth ? { Authorization: 'Bearer ' + this.auth.access_token } : {}),
          ...headers,
        },
        success: (r) =>
          r.statusCode >= 200 && r.statusCode < 300
            ? resolve(r.data)
            : reject(
                Error(r.statusCode === 401 ? '请重新登录' : r.data?.msg || r.data?.message || '请求失败'),
              ),
        fail: () => reject(Error('网络不可用，请检查微信请求域名设置')),
      }),
    );
  },
  toggleCloud(e) {
    this.setData({ cloudOnce: !!e.detail.value });
  },
  async cloudQuery(q, info, r) {
    this.setData({ cloudOnce: false });
    if (!this.auth) {
      this.setData({ reply: r.text + '\n登录后可使用云端查询。', answerLink: 'cloud', answerMove: '' });
      return;
    }
    const state = this.state,
      version = this.spaceVersion;
    const summary = E.coachData(info, []);
    const body = {
      action: 'coach',
      question: q,
      week: summary.week,
      month: summary.month,
      plan: summary.plan,
      paused: summary.paused,
      records: summary.records.map(({ day, type, cadence, speeds }) => ({ day, type, cadence, speeds })),
    };
    if (!(await confirm('本次云端查询', '仅发送问题、训练周期、周月统计与最近七次的步频和测速摘要。')))
      return;
    if (this.state !== state || this.data.question !== q || this.data.tab !== 'coach') return;
    this.setData({ asking: true });
    try {
      if (this.auth.expires_at < Date.now() / 1000 + 60)
        this.auth = await this.request('/auth/v1/token?grant_type=refresh_token', {
          refresh_token: this.auth.refresh_token,
        });
      const res = await this.request('/functions/v1/achen', body);
      if (!res?.text?.trim()) throw Error('未收到云端回复');
      if (this.state === state && this.data.question === q) this.setData({ reply: res.text });
    } catch {
      if (this.spaceVersion === version && this.state === state && this.data.question === q)
        this.setData({ reply: r.text + '\n本次使用本地教练，云端查询未完成。' });
    } finally {
      this.setData({ asking: false });
    }
  },
  ask(e) {
    if (this.data.asking) return;
    const q = (e.currentTarget.dataset.q || this.data.question).trim();
    if (!q) return;
    const eligible = (this.state.reports || [])
      .filter(
        (r) =>
          (r.source === 'import' && ['pose', 'visionkit', 'local33'].includes(r.method)) ||
          r.method === 'plate',
      )
      .map((r) => ({
        ...r,
        kind: r.method === 'plate' ? 'test' : r.kind,
        cadence: r.metrics.find((m) => m.label === '步频')?.value,
        speeds: r.method === 'plate' ? r.reps : [],
        result: {
          metrics: r.metrics,
          quality: { coverage: Number.isFinite(r.coverage) ? r.coverage / 100 : undefined },
        },
      }));
    // The shared coach compares runs by view. Only pass compatible baselines.
    const latest = eligible.find((r) => r.kind !== 'test');
    const records = eligible.filter((r) => r.kind === 'test' || r === latest || comparable(latest, r));
    const info = {
      records,
      data: this.state,
      prefs: this.data.prefs,
      profile: this.data.prefs,
      lab: wx.getStorageSync(this.storageKey('running-world-lab')) || [],
    };
    const link = coachRoute(q);
    const r = link?.to ? link : E.coachReply(link?.query || q, info);
    this.pending = r.patch ? { query: q, patch: r.patch, before: this.state, day: day() } : null;
    this.setData({
      question: q,
      reply: r.text,
      draft: !!r.patch,
      action: r.action || '',
      answerLink: r.chartId ? 'chart:' + r.chartId : r.test || r.to || '',
      answerMove: r.libraryMove || '',
      answerTimer: r.timerMove?.id || '',
      undo: !r.patch && !!this.previous && this.previous.after === this.state,
    });
    if (this.data.cloudOnce && !link && !r.patch) return this.cloudQuery(q, info, r);
    this.setData({ cloudOnce: false });
  },
  apply() {
    const p = this.pending;
    if (!p || p.query !== this.data.question.trim() || this.state !== p.before || p.day !== day())
      return toast('请重新生成');
    this.preview = undefined;
    if (this.save({ ...this.state, ...p.patch })) {
      this.previous = { before: p.before, after: this.state };
      this.setData({ undo: true, reply: '已保存' });
    }
  },
  undo() {
    if (!this.previous || this.state !== this.previous.after) return toast('已有后续记录');
    if (this.save(this.previous.before)) this.setData({ undo: false, reply: '已撤销' });
  },
  read(e) {
    const t = E.topics[e.currentTarget.dataset.i];
    wx.showModal({
      title: t[1],
      content: t[2],
      confirmText: '练习',
      success: (r) => {
        if (r.confirm) this.open(t[3]);
      },
    });
  },
  repeatTest() {
    const r = this.data.report;
    if (!r) return this.visit('test');
    if (r.method === 'manual') {
      this.setData({ manualKind: r.kind, destination: 'tips' });
      return this.switchTab('capture');
    }
    if (r.method === 'plate') return this.visit('plate');
    this.visit(r.kind === 'run' ? 'run' : r.type || 'test');
  },
  compareCurrent() {
    const { reports, report } = this.data;
    if (!report) return;
    const leftIndex = reports.findIndex((row) => row.id === report.id);
    const rightIndex = reports.findIndex(
      (row, i) => i > leftIndex && comparable(report, row) && this.diff(report, row),
    );
    this.setData({ leftIndex, rightIndex, summary: this.diff(report, reports[rightIndex]) });
  },
  summary(rows) {
    const a = rows[0];
    for (const b of rows.slice(1)) {
      const match = this.diff(a, b);
      if (match) return match;
    }
    return null;
  },
  diff(a, b) {
    if (!comparable(a, b)) return null;
    const metrics = [];
    for (const x of a.metrics || []) {
      const y = b.metrics?.find((m) => m.label === x.label && m.unit === x.unit);
      if (!y || ![x.value, y.value].every(Number.isFinite)) continue;
      const delta = +(x.value - y.value).toFixed(2);
      metrics.push({
        label: x.label,
        value: x.value,
        previous: y.value,
        unit: x.unit || '',
        delta: (delta > 0 ? '+' : '') + delta,
      });
    }
    return metrics.length
      ? { a: reportDate(a), b: reportDate(b), label: a.label, method: a.method, metrics }
      : null;
  },
  comparePick(e) {
    const { i, side } = e.currentTarget.dataset;
    this.setData({ [side]: +i, summary: null });
    const a = this.data.reports[this.data.leftIndex],
      b = this.data.reports[this.data.rightIndex];
    if (!a || !b) return;
    if (a.id === b.id) return toast('请选择两份不同的报告');
    if (!comparable(a, b)) return toast('请选择同一动作、机位、负重及采集方法');
    const summary = this.diff(a, b);
    if (!summary) return toast('没有可对比的同单位指标');
    this.setData({ summary });
  },
  captureResult(e) {
    const r = e.detail,
      source = e.currentTarget?.id && this.selectComponent?.('#' + e.currentTarget.id);
    if (
      !r ||
      !r.id ||
      !isMeasured(r) ||
      !Array.isArray(r.metrics) ||
      !r.metrics.length ||
      r.metrics.some((m) => !Number.isFinite(m?.value) || typeof m.label !== 'string')
    ) {
      source?.saveResult(false);
      return toast('请使用实测记录');
    }
    const reports = this.state.reports || [];
    if (reports.some((x) => x.id === r.id)) {
      source?.saveResult(true);
      return toast('已保存');
    }
    const ok = this.save({ ...this.state, reports: [r, ...reports] });
    source?.saveResult(ok);
    if (ok) {
      this.setData({ report: r });
      this.switchTab('report');
      toast('已保存分析报告');
    }
  },
  viewReport(e) {
    this.setData({ report: this.data.reports[Number(e.currentTarget.dataset.i)] });
    this.switchTab('report');
  },
  async deleteReport() {
    const id = this.data.report?.id,
      previousState = this.state;
    if (!id) return;
    if ((await confirm('删除本条分析？', '该分析会从历史和对比中移除。')) && this.state === previousState)
      this.save({
        ...this.state,
        reports: this.state.reports.filter((r) => r.id !== id),
        ...(this.state.webRecords ? { webRecords: this.state.webRecords.filter((r) => r.id !== id) } : {}),
      });
  },
  muscleTrain(e) {
    this.beginQueue(e.detail.ids, 'muscle');
  },
  beginQueue(ids, mode) {
    if (this.state.paused || !ids.length || ids.some((id) => !trainingName(id)))
      return toast('请核对训练状态和动作');
    this.queue = ids.slice();
    this.queueMode = mode;
    this.open(this.queue.shift());
  },
  toTraining() {
    this.switchTab(0);
  },
  saveLab(e) {
    const ok = this.save({ ...this.state, ...e.detail });
    this.selectComponent?.('#lab')?.saveResult(ok);
  },
  activityResult(e) {
    const source = e.currentTarget?.id && this.selectComponent?.('#' + e.currentTarget.id);
    let ok = false;
    try {
      const { activity, streams } = e.detail;
      const merged = E.mergeActivity(
        this.state,
        wx.getStorageSync(this.storageKey('running-world-lab')) || [],
        activity,
        streams || [],
      );
      ok = this.restoreAll(merged.data, { 'lab.v1': merged.rows });
      if (ok) toast(merged.added ? '活动已导入' : merged.count ? '已补充传感器数据' : '这条活动已存在');
    } catch (err) {
      toast(err.message);
    } finally {
      source?.saveResult(ok);
    }
  },
  follow() {
    if (this.data.answerTimer) return this.open(this.data.answerTimer);
    if (this.data.answerMove) {
      this.setData({ search: this.data.answerMove, filter: '全部' });
      return this.switchTab(1);
    }
    this.result({ currentTarget: { dataset: { node: this.data.answerLink } } });
  },
  extraPrefs() {
    const result = {};
    for (const [field, key] of [
      ['graph', 'atlas'],
      ['lab.v1', 'lab'],
      ['profile', 'profile'],
    ]) {
      const value = wx.getStorageSync(this.storageKey('running-world-' + key));
      if (value) result[field] = value;
    }
    return result;
  },
  restoreAll(training, prefs, records, allowRepair = false) {
    const keys = {
        'lab.v1': this.storageKey('running-world-lab'),
        graph: this.storageKey('running-world-atlas'),
        profile: this.storageKey('running-world-profile'),
      },
      old = {};
    const before = this.state,
      previous = this.data.prefs,
      invalid = this.invalidCache;
    try {
      if (!training) throw Error('缺少训练快照');
      if (invalid && (!allowRepair || !canRepair(training)))
        throw Error('本机记录异常，请先恢复完整训练备份');
      if (Array.isArray(training.reports))
        training = { ...training, reports: training.reports.filter(isMeasured) };
      if (records !== undefined) {
        if (!Array.isArray(records)) throw Error('网页记录格式错误');
        const merge = (a, b) =>
          Array.from(new Map([...(b || []), ...(a || [])].map((r) => [r.id, r])).values()).sort(
            (x, y) => y.at - x.at,
          );
        const webRecords = merge(
          records.filter(
            (r) =>
              Array.isArray(r?.frames) &&
              r.frames.length >= 15 &&
              r.id &&
              Number.isFinite(r.at) &&
              !['demo', 'sample'].includes(r.source),
          ),
          before.webRecords,
        );
        const extra = webRecords
          .map((r) => {
            try {
              const id = r.kind === 'test' ? r.type : 'run';
              const info = E.motionImport(
                JSON.stringify({ frames: r.frames, meta: { aspect: r.aspect || 1 } }),
                'web.json',
                id,
                r.height || 172,
                r.view || 'auto',
                r.fps || 30,
              );
              return { ...info.report, at: r.at, id: r.id, day: E.localDay(r.at), fromWeb: true };
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        const reports = merge(training.reports, merge(before.reports, extra));
        training = { ...training };
        delete training.webRecords;
        if (webRecords.length) training.webRecords = webRecords;
        if (reports.length) training.reports = reports;
      }
      prefs = E.restorePrefs({ ...prefs, training });
      for (const [field, k] of Object.entries(keys))
        if (prefs[field] != null) {
          old[k] = wx.getStorageSync(k);
          wx.setStorageSync(k, prefs[field]);
        }
      old[this.storageKey(STORE)] = wx.getStorageSync(this.storageKey(STORE));
      if (!this.save(prefs.training, true)) throw Error('未写入训练数据');
      if (prefs.graph) this.setup();
      if (prefs.profile) this.setData({ prefs: prefs.profile });
      this.invalidCache = false;
      return true;
    } catch (err) {
      for (const [k, v] of Object.entries(old).reverse()) {
        try {
          if (v) wx.setStorageSync(k, v);
          else wx.removeStorageSync(k);
        } catch {}
      }
      this.state = before;
      this.invalidCache = invalid;
      try {
        this.setData({ prefs: previous });
        this.setup();
        this.refresh();
      } catch {}
      toast(err.message);
      return false;
    }
  },
  editPlan() {
    const p = this.state.plan || E.lessons[0];
    this.toEdit = this.state;
    this.setChoices(p.ids);
    this.setData({
      planEdit: true,
      editDays: p.days,
      editMinutes: p.minutes || 15,
      chosen: p.ids,
      planName: p.title || '我的计划',
    });
  },
  setChoices(ids) {
    this.setData({
      chosen: ids,
      choiceNames: ids.map((id) => E.findMove(id).name).join('、'),
      flags: Object.fromEntries(ids.map((id) => [id, true])),
    });
  },
  chooseMove(e) {
    const key = e.currentTarget.dataset.id;
    const list = this.data.chosen;
    if (list.length >= 6 && !list.includes(key)) return toast('最多选择六个动作');
    this.setChoices(list.includes(key) ? list.filter((id) => id !== key) : list.concat(key));
  },
  cancelPlan() {
    this.setData({ planEdit: false });
  },
  async submitPlan() {
    if (this.state.paused) return toast('请先恢复训练');
    if (this.toEdit !== this.state) return toast('当前状态已变化，请重新编辑');
    const days = Number(this.data.editDays),
      minutes = Number(this.data.editMinutes),
      ids = this.data.chosen;
    if (
      !Number.isInteger(days) ||
      days < 1 ||
      days > 4 ||
      !Number.isInteger(minutes) ||
      minutes < 2 ||
      minutes > 180 ||
      !ids.length
    )
      return toast('每周 1–4 天，每次 2–180 分钟，至少选一项');
    const next = E.createLesson({
      title: (this.data.planName || '').trim() || '我的计划',
      days,
      minutes,
      ids,
      gear: '自选动作',
    });
    if (await confirm('确认替换计划', E.planDiff(this.state.plan, next, E.findMove))) {
      this.preview = undefined;
      if (this.toEdit !== this.state) return toast('当前状态已变化，请重新编辑');
      if (this.save({ ...this.state, plan: next, dayPlan: null })) {
        this.cancelPlan();
        this.switchTab(0);
      }
    }
  },
  async swap(e) {
    const d = this.data.calendar[e.currentTarget.dataset.i];
    if (!d || !this.state.plan) return toast('请先查看最新训练日历');
    if (
      d.day < day() ||
      d.done ||
      this.state.dayPlan?.day === d.day ||
      this.state.logs.some((l) => l.day === d.day)
    )
      return toast('请选择未训练且没有临时安排的日期');
    if (!this.data.swapFrom) return this.setData({ swapFrom: d.day });
    const from = this.data.swapFrom;
    this.setData({ swapFrom: '' });
    if (
      from < day() ||
      this.data.calendar.find((c) => c.day === from)?.done ||
      this.state.dayPlan?.day === from ||
      this.state.logs.some((l) => l.day === from)
    )
      return toast('请重新选择日期');
    if (from === d.day) return;
    const prev = this.state;
    if ((await confirm('调换两天安排', from + ' ⇄ ' + d.day)) && this.state === prev)
      this.save({ ...this.state, plan: E.swapPlan(this.state.plan, from, d.day, day()) });
  },
  changeProfile() {
    const version = this.spaceVersion;
    const goals = ['改善跑姿', '力量训练', '动作评估', '养成运动习惯'];
    wx.showActionSheet({
      itemList: goals,
      success: ({ tapIndex }) => {
        if (version !== this.spaceVersion || !goals[tapIndex]) return;
        const prefs = { ...this.data.prefs, goal: goals[tapIndex] };
        try {
          wx.setStorageSync(this.storageKey('running-world-profile'), prefs);
        } catch {
          return toast('训练目标未保存，请检查本机空间');
        }
        this.setData({ prefs });
      },
    });
  },
  copy(e) {
    wx.setClipboardData({ data: web + (e.currentTarget.dataset.path || 'train') });
  },
  async account(e) {
    if (this.data.busy) return;
    const op = e.currentTarget.dataset.op;
    if (this.data.asking) return toast('请等待本次教练查询结束');
    const version = this.spaceVersion;
    this.setData({ busy: true });
    try {
      const request = this.request.bind(this);
      if (op === 'logout') {
        try {
          const closing = request('/auth/v1/logout', {});
          this.auth = null;
          this.loadSpace('');
          this.setData({ logged: '' });
          await closing;
        } catch {
          toast('本机已退出，网络不可用');
        }
        return;
      }
      if (op === 'login' || op === 'signup') {
        const name = this.data.username.trim().toLowerCase(),
          email = E.accountId(name),
          password = this.password || '';
        if (password.length < 8) throw Error('密码至少 8 位');
        const auth = await request('/auth/v1/' + (op === 'login' ? 'token?grant_type=password' : 'signup'), {
          email,
          password,
        });
        if (!auth?.user?.id || !auth.access_token) throw Error('请确认账号后重新登录');
        if (this.spaceVersion !== version) return;
        const owner = auth.user.id;
        if (!/^[a-zA-Z0-9_-]+$/.test(owner)) throw Error('账号标识无效，请重新登录');
        const guest =
          this.owner || this.invalidCache || this.invalidGraph
            ? null
            : { training: this.state, prefs: this.extraPrefs() };
        this.auth = auth;
        this.loadSpace(owner);
        this.setData({ logged: name });
        // Legacy storage remains on this device. Never silently assign it to an account.
        if (
          guest &&
          !this.invalidCache &&
          !this.invalidGraph &&
          !hasTraining(this.state) &&
          !Object.keys(this.extraPrefs()).length &&
          (hasTraining(guest.training) ||
            guest.prefs.graph?.notes?.length ||
            guest.prefs['lab.v1']?.length) &&
          (await confirm(
            '复制访客记录到当前账号？',
            dataCounts(guest.training) + '。仅复制属于你的记录，原件仍保留在访客区。取消可从云端恢复。',
          ))
        ) {
          this.restoreAll(guest.training, guest.prefs);
        }
        return;
      }
      if (!this.auth) throw Error('请先登录');
      if (this.auth.expires_at < Date.now() / 1000 + 60)
        this.auth = await request('/auth/v1/token?grant_type=refresh_token', {
          refresh_token: this.auth.refresh_token,
        });
      if (!this.auth?.user?.id || this.auth.user.id !== this.owner) throw Error('账号已变化，请重新登录');
      const before = this.state;
      const rows = await request('/rest/v1/achen_backups?select=owner,payload,updated_at&limit=1');
      if (this.spaceVersion !== version || this.state !== before) throw Error('本机记录已变化，请重新同步');
      if (!Array.isArray(rows) || (rows[0]?.owner && rows[0].owner !== this.owner))
        throw Error('无法核对云端记录归属');
      const old = rows[0]?.payload;
      if (old && (old.app !== 'Achen Running' || old.version !== 4 || !old.prefs))
        throw Error('云端备份格式不匹配，已保留原数据');
      if (op === 'down') {
        if (
          !old?.prefs?.training &&
          !old?.records?.length &&
          !old?.prefs?.graph &&
          !old?.prefs?.['lab.v1']?.length
        )
          throw Error('暂无训练快照');
        const restored = E.restorePrefs(old.prefs);
        const incoming = hasTraining(restored.training);
        if (
          !incoming &&
          !restored.graph?.notes?.length &&
          !restored['lab.v1']?.length &&
          !old.records?.length &&
          !restored.profile &&
          !restored.graph
        )
          throw Error('云端没有可恢复的记录');
        const training = incoming ? restored.training : this.state;
        if (this.invalidCache && !canRepair(restored.training)) throw Error('本机记录异常，需要完整训练备份');
        if (
          this.invalidCache &&
          !(await confirm('替换损坏的训练缓存？', '确认后将用这份云端训练备份替换当前无法读取的记录。'))
        )
          return;
        if (
          await confirm(
            '恢复训练？',
            '云端 ' +
              dataCounts(restored.training) +
              '\n本机 ' +
              dataCounts(this.state) +
              '\n恢复会替换对应内容，空训练快照保留本机训练。',
          )
        ) {
          if (this.spaceVersion !== version || before !== this.state) return toast('记录已变化，请重新同步');
          this.preview = undefined;
          if (this.restoreAll(training, restored, old.records || [], this.invalidCache)) {
            this.setData({ lastSync: '已恢复 · ' + reportDate({ at: Date.now() }) });
            toast('训练已恢复');
          }
        }
      } else if (
        op === 'up' &&
        (await confirm(
          '上传训练？',
          '本机 ' +
            dataCounts(this.state) +
            '\n云端 ' +
            dataCounts(old?.prefs?.training) +
            '\n上传会替换云端对应内容，保留网页视频分析。',
        ))
      ) {
        if (this.spaceVersion !== version || before !== this.state) return toast('记录已变化，请重新同步');
        if (this.invalidCache || this.invalidGraph) throw Error('请先恢复本机训练数据或图谱');
        const { webRecords = [], ...training } = this.state;
        if (!hasTraining(training) && hasTraining(old?.prefs?.training))
          throw Error('本机训练为空，已保留云端记录，请先恢复训练');
        const records = Array.from(
          new Map([...webRecords, ...(old?.records || [])].map((r) => [r.id, r])).values(),
        );
        const payload = {
          ...(old || { app: 'Achen Running', version: 4 }),
          records,
          prefs: { ...old?.prefs, ...this.extraPrefs(), training },
        };
        const res = await request(
          '/rest/v1/achen_backups?on_conflict=owner&select=owner',
          { owner: this.auth.user.id, updated_at: new Date().toISOString(), payload },
          { Prefer: 'resolution=merge-duplicates,return=representation' },
        );
        if (res?.[0]?.owner !== this.auth.user.id) throw Error('云端未确认');
        this.setData({ lastSync: '已上传 · ' + reportDate({ at: Date.now() }) });
        toast('训练已上传');
      }
    } catch (err) {
      wx.showModal({ title: '账号同步', content: err.message, showCancel: false });
    } finally {
      this.setData({ busy: false });
    }
  },
  passwordInput(e) {
    this.password = e.detail.value;
  },
});
