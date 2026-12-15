// Run after "npm --prefix tools/wechat run build" with "node --test tools/wechat/test.cjs".
// The page and compiled exercise engine execute as CommonJS, as in WeChat.
// Only platform APIs are substituted. No device storage or live network is used.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');

const root = path.resolve(__dirname, '../../miniprogram');
const main = path.join(root, 'pages/first/index.js');
const event = (dataset = {}, value) => ({ currentTarget: { dataset }, detail: { value } });
const blank = () => ({ logs: [], activities: [], favorites: [] });
function createApp(initial = blank(), extras = {}) {
  let now = +new Date(2026, 11, 15, 12);
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const platform = {
    confirm: true,
    storage: structuredClone(initial),
    extras: structuredClone(extras),
    notices: [],
    requests: [],
    advance: (seconds) => {
      now += seconds * 1000;
    },
  };
  const wx = {
    getMenuButtonBoundingClientRect: () => ({ top: 50, height: 32 }),
    pageScrollTo() {},
    vibrateShort() {},
    getStorageSync(key) {
      return key === 'running-world-v1'
        ? structuredClone(platform.storage)
        : structuredClone(platform.extras[key] ?? '');
    },
    setStorageSync(key, data) {
      if (platform.full || platform.blocked === key) throw Error('storage full');
      if (key === 'running-world-v1') platform.storage = structuredClone(data);
      else platform.extras[key] = structuredClone(data);
    },
    removeStorageSync(key) {
      delete platform.extras[key];
    },
    showToast: ({ title }) => platform.notices.push(title),
    showModal({ title, content, success }) {
      platform.notices.push(title + ' ' + content);
      success?.({ confirm: platform.confirm });
    },
    request({ url, data, method, header, success, fail }) {
      const route = new URL(url);
      const request = {
        path: route.pathname,
        query: route.searchParams,
        data: structuredClone(data),
        method,
        header,
      };
      platform.requests.push(request);
      if (!platform.respond) throw Error('Unexpected request to ' + route.pathname);
      const response = platform.respond(request);
      if (response === null) fail({ errMsg: 'offline' });
      else success({ statusCode: 200, data: structuredClone(response) });
    },
  };
  let page;
  const modules = new Map();
  function load(filename) {
    if (!filename.startsWith(root + path.sep)) throw Error('Unexpected dependency');
    if (modules.has(filename)) return modules.get(filename);
    const mod = { exports: {} };
    const requireLocal = (name) =>
      load(path.resolve(path.dirname(filename), name + (name.endsWith('.js') ? '' : '.js')));
    const execute = compileFunction(
      fs.readFileSync(filename, 'utf8'),
      ['module', 'exports', 'require', 'Page', 'wx', 'Date', 'setInterval', 'clearInterval'],
      { filename },
    );
    execute(
      mod,
      mod.exports,
      requireLocal,
      (options) => {
        page = options;
      },
      wx,
      Clock,
      () => 1,
      () => {},
    );
    modules.set(filename, mod.exports);
    return mod.exports;
  }
  load(main);
  page.setData = (changes, done) => {
    Object.assign(page.data, changes);
    done?.();
  };
  page.onLoad();
  page.onShow();
  return { page, platform, engine: load(path.join(root, 'engine.js')) };
}

test('every page binding points to an implemented method', () => {
  const { page } = createApp();
  const wxml = fs.readFileSync(main.replace(/\.js$/, '.wxml'), 'utf8');
  const methods = [...wxml.matchAll(/(?:bind|catch):?[\w-]+="(\w+)"/g)].map((m) => m[1]);
  assert.ok(methods.length > 20);
  for (const name of methods) assert.equal(typeof page[name], 'function', name);
});

test('every preset can be previewed, cancelled, adopted and read by the web snapshot parser', async () => {
  const { page, platform, engine } = createApp();
  const { restorePrefs } = await import('../../js/core/journey.js');
  const { schedule } = await import('../../js/core/training.js');
  for (const [i, lesson] of engine.lessons.entries()) {
    const old = structuredClone(platform.storage);
    page.pick(event({ i }));
    assert.equal(page.data.lesson.title, lesson.title);
    platform.confirm = false;
    await page.adopt();
    assert.deepEqual(platform.storage, old);
    platform.confirm = true;
    await page.adopt();
    const plan = restorePrefs({ training: platform.storage }).training.plan;
    assert.deepEqual(plan.ids, lesson.ids);
    assert.equal(page.data.calendar.length, 28);
    for (let n = 0; n < 28; n++) {
      const expected = schedule(plan, n);
      assert.equal(page.data.calendar[n].kind, expected.kind);
      assert.equal(page.data.calendar[n].day, expected.day);
    }
    assert.equal(page.data.lesson.budget.total, lesson.minutes * 60);
  }
});

test('a time change for today leaves the active cycle intact across reload and reset', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  const old = structuredClone(platform.storage.plan);
  page.ask(event({ q: '今天只有10分钟' }));
  assert.equal(page.data.draft, true);
  assert.equal(platform.storage.dayPlan, null);
  page.apply();
  const restored = createApp(platform.storage);
  assert.deepEqual(restored.page.state.plan, old);
  assert.equal(restored.page.data.lesson.minutes, 10);
  restored.page.resetToday();
  assert.equal(restored.page.data.lesson.minutes, old.minutes);
  assert.deepEqual(restored.platform.storage.plan, old);
});

test('the coach separates loads, set counts and equipment, requires confirmation and allows undo', () => {
  const { page, platform } = createApp();
  page.ask(event({ q: '记录徒手深蹲12次2组，哑铃卧推 12.5kg 8次3组' }));
  assert.equal(platform.storage.logs.length, 0);
  page.apply();
  const logs = platform.storage.logs;
  assert.deepEqual(
    logs.map((r) => [r.move, r.kg, r.reps]),
    [...Array(2).fill(['airSquat', null, 12]), ...Array(3).fill(['dbBench', 12.5, 8])],
  );
  assert.equal(new Set(logs.map((r) => r.id)).size, 5);
  assert.equal(page.data.weekly, 5);
  assert.equal(page.data.week.at(-1).n, 5);
  page.undo();
  assert.deepEqual(platform.storage, blank());
  page.ask(event({ q: '记录徒手深蹲 50kg 5次' }));
  assert.equal(page.data.draft, false);
  assert.equal(platform.storage.logs.length, 0);
});

test('a new change invalidates a stale coach preview and guards undo', () => {
  const { page, platform } = createApp();
  const draft = () => page.ask(event({ q: '记录伏地挺身10次' }));
  draft();
  page.star(event({ id: 'pushup' }));
  page.apply();
  assert.equal(platform.storage.logs.length, 0);
  draft();
  page.apply();
  page.star(event({ id: 'airSquat' }));
  page.undo();
  assert.equal(platform.storage.logs.length, 1);
  assert.deepEqual(platform.storage.favorites, ['pushup', 'airSquat']);
});

test('exercise shards, gear filters, pagination, search and favorites survive a reload', () => {
  const { page, platform } = createApp();
  page.switchTab(1);
  assert.ok(page.data.matches > 1300);
  const first = page.data.library.length;
  page.expandList();
  assert.ok(page.data.library.length > first);
  page.group(event({ group: '徒手' }));
  page.search(event({}, '徒手深蹲'));
  assert.deepEqual(
    page.data.library.map((x) => x.id),
    ['airSquat'],
  );
  page.star(event({ id: 'airSquat' }));
  const fresh = createApp(platform.storage).page;
  fresh.switchTab(1);
  fresh.group(event({ group: '收藏' }));
  assert.deepEqual(
    fresh.data.library.map((x) => x.id),
    ['airSquat'],
  );
});

test('elapsed work excludes pauses and rest, including when the mini program is hidden', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  page.open('airSquat');
  page.toggle();
  platform.advance(4);
  page.toggle();
  platform.advance(10);
  page.toggle();
  page.onHide();
  platform.advance(3);
  page.onShow();
  page.field(event({ field: 'reps' }, '15'));
  page.kind(event({}, 0));
  page.record();
  page.record();
  assert.equal(platform.storage.logs.length, 1);
  const row = platform.storage.logs[0];
  assert.equal(row.seconds, 7);
  assert.equal(row.reps, 15);
  assert.equal(row.planId, platform.storage.plan.id);
  assert.equal(row.move, 'airSquat');
  assert.equal(page.data.resting, true);
  page.onHide();
  platform.advance(180);
  page.onShow();
  assert.equal(page.data.resting, false);
  assert.equal(platform.storage.logs.length, 1);
  page.onUnload();
});

test('invalid manual sets and full storage never change the underlying record', async () => {
  const { page, platform } = createApp();
  page.open('airSquat');
  for (const [kg, reps] of [
    ['30', '10'],
    ['', '0'],
    ['', '-1'],
    ['', '1.25'],
    ['', '1000'],
  ]) {
    page.setData({ kg, reps });
    page.record();
    assert.equal(platform.storage.logs.length, 0);
  }
  page.setData({ kg: '', reps: '10' });
  platform.full = true;
  page.record();
  assert.equal(page.data.total, 0);
  assert.equal(platform.storage.logs.length, 0);
  platform.full = false;
  page.record();
  assert.equal(platform.storage.logs.length, 1);
  const id = platform.storage.logs[0].id;
  platform.confirm = false;
  await page.remove(event({ id }));
  assert.equal(platform.storage.logs.length, 1);
  platform.confirm = true;
  await page.remove(event({ id }));
  assert.equal(platform.storage.logs.length, 0);
});

test('a timer that crosses midnight never writes a set into the wrong day', () => {
  const { page, platform } = createApp();
  page.open('pushup');
  platform.advance(24 * 3600);
  page.record();
  assert.equal(platform.storage.logs.length, 0);
});

test('a pause blocks training and applying a new plan', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  await page.pause();
  const old = structuredClone(platform.storage.plan);
  page.start();
  assert.ok(!page.data.active);
  page.pick(event({ i: 1 }));
  await page.adopt();
  assert.deepEqual(platform.storage.plan, old);
  await page.pause();
  page.current();
  page.start();
  assert.ok(page.data.active);
});

test('the work shown on the first screen can complete the calendar entry', async () => {
  const { page } = createApp();
  await page.adopt();
  for (const task of page.data.lesson.tasks) {
    for (let n = 0; n < task.sets; n++) {
      page.open(task.id);
      page.record();
      page.close();
    }
  }
  assert.ok(page.data.lesson.tasks.every((t) => t.complete));
  assert.equal(page.data.calendar[0].done, true);
});

test('rest and retest days have no active workout when selecting a task on the home page', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  for (const elapsed of [1, 5]) {
    platform.advance(elapsed * 86400);
    page.onShow();
    page.switchTab(0);
    assert.equal(page.data.lesson.ready, false);
    page.exercise(event({ id: 'airSquat' }));
    assert.ok(!page.data.active, page.data.lesson.kind);
  }
});

test('a temporary gear override changes the exercises and labels, while preserving the plan', async () => {
  const { page } = createApp();
  await page.adopt();
  page.ask(event({ q: '今天只有哑铃，练10分钟' }));
  page.apply();
  assert.equal(page.state.plan.gear, '徒手');
  assert.equal(page.data.lesson.gear, '哑铃');
  assert.ok(page.data.lesson.tasks.some((task) => task.id === 'dbBench'));
});

// Local contract fixture for the same snapshot format the web app uses.
async function connect(app, snapshot, operation = 'login') {
  const { page, platform } = app;
  const service = { snapshot };
  platform.respond = ({ path, method, data }) => {
    if (path === '/auth/v1/token' || path === '/auth/v1/signup')
      return { user: { id: 'fixture' }, expires_at: 4102444800, access_token: 'offline-fixture' };
    if (path === '/rest/v1/achen_backups') {
      if (method === 'GET') return service.snapshot ? [{ payload: service.snapshot }] : [];
      service.snapshot = data.payload;
      return [{ owner: data.owner }];
    }
    throw Error('Unexpected operation ' + path);
  };
  page.field(event({ field: 'username' }, 'Runner_12'));
  page.passwordInput(event({}, 'fixture-only'));
  await page.account(event({ op: operation }));
  assert.equal(page.data.logged, 'runner_12');
  assert.equal(page.data.busy, false);
  return service;
}

test('account validation occurs before any request, sign-up and login use one account id', async () => {
  const a = createApp();
  a.page.field(event({ field: 'username' }, 'name'));
  a.page.passwordInput(event({}, 'short'));
  await a.page.account(event({ op: 'signup' }));
  assert.equal(a.platform.requests.length, 0);
  await connect(a, null, 'signup');
  const b = createApp();
  await connect(b, null);
  assert.equal(a.platform.requests[0].path, '/auth/v1/signup');
  assert.equal(b.platform.requests[0].path, '/auth/v1/token');
  assert.equal(a.platform.requests[0].data.email, b.platform.requests[0].data.email);
  assert.equal(a.platform.requests[0].data.email, a.engine.accountId('runner_12'));
  await a.page.account(event({ op: 'logout' }));
  assert.equal(a.page.data.logged, '');
  assert.doesNotMatch(JSON.stringify(a.platform.storage), /fixture-only|offline-fixture/);
});

test('cloud snapshot round trip preserves web-only content, mixed sets, plan, gear and activities', async () => {
  const { restorePrefs } = await import('../../js/core/journey.js');
  const a = createApp({ ...blank(), activities: [{ at: 1731959103300, km: 3.5 }] });
  const base = {
    app: 'Achen Running',
    version: 4,
    prefs: { theme: 'dark', training: blank(), profile: { goal: '力量训练' }, 'lab.v1': [] },
    records: [{ id: 'web-run' }],
  };
  const remote = await connect(a, structuredClone(base));
  a.page.ask(event({ q: '生成哑铃四周训练计划，每次15分钟，每周3天' }));
  a.page.apply();
  assert.equal(a.page.state.plan.gear, '哑铃');
  a.page.ask(event({ q: '记录徒手深蹲12次2组，哑铃卧推12.5kg 8次3组' }));
  a.page.apply();
  a.platform.confirm = false;
  await a.page.account(event({ op: 'up' }));
  assert.deepEqual(remote.snapshot, base);
  a.platform.confirm = true;
  await a.page.account(event({ op: 'up' }));
  const stored = a.platform.extras['running-world-v1:fixture'];
  assert.deepEqual(stored, a.page.state);
  assert.deepEqual(a.platform.storage.logs, [], 'the original guest records remain unchanged');
  const expected = { ...base, prefs: { ...base.prefs, training: stored } };
  assert.deepEqual(remote.snapshot, expected);
  assert.equal(a.platform.requests.at(-1).data.owner, 'fixture');
  assert.equal(restorePrefs(remote.snapshot.prefs).training.logs.length, 5);
  const b = createApp();
  await connect(b, remote.snapshot);
  b.platform.confirm = false;
  await b.page.account(event({ op: 'down' }));
  assert.deepEqual(b.platform.storage, blank());
  b.platform.confirm = true;
  await b.page.account(event({ op: 'down' }));
  assert.deepEqual(b.platform.storage, blank());
  assert.deepEqual(b.platform.extras['running-world-v1:fixture'], stored);
  assert.deepEqual(b.page.state, stored);
  assert.equal(b.page.data.weekly, 5);
  assert.equal(b.page.data.calendar.length, 28);
  assert.equal(b.page.data.lesson.gear, '哑铃');
});

test('empty, malformed or unavailable backups never replace local work', async () => {
  const app = createApp();
  const remote = await connect(app, null);
  const { page, platform } = app;
  page.ask(event({ q: '记录徒手深蹲10次' }));
  page.apply();
  const before = structuredClone(platform.storage);
  const down = async () => {
    await page.account(event({ op: 'down' }));
    assert.equal(page.data.busy, false);
    assert.deepEqual(platform.storage, before);
  };
  await down();
  remote.snapshot = {
    app: 'Achen Running',
    version: 4,
    prefs: { training: { ...blank(), plan: { start: '2026-12-15', ids: ['unknown'] } } },
  };
  await down();
  platform.respond = () => null;
  await down();
  assert.match(platform.notices.at(-1), /网络|域名/);
});

test('rest skip and calendar rollover keep a saved exercise attached to its original date', async () => {
  const a = createApp();
  await a.page.adopt();
  a.page.open('pushup');
  a.page.record();
  a.page.next();
  assert.equal(a.page.data.active.id, 'pushup');
  const log = a.platform.storage.logs[0];
  assert.match(log.sessionId, new RegExp(log.day + '$'));
  assert.equal(log.setId, log.id);
  a.page.close();
  a.platform.advance(86400);
  a.page.onShow();
  assert.equal(a.page.data.week.at(-1).n, 0);
  assert.equal(a.page.data.week.at(-2).n, 1);
});

test('knowledge cards open matching exercise timers, with cancellation and no permission requests', () => {
  const { page, platform, engine } = createApp();
  page.switchTab(3);
  platform.confirm = false;
  page.read(event({ i: 0 }));
  assert.ok(!page.data.active);
  platform.confirm = true;
  for (const [i, topic] of engine.topics.entries()) {
    page.read(event({ i }));
    assert.equal(page.data.active.id, topic[3]);
    assert.equal(page.data.active.name, engine.findMove(topic[3]).name);
    page.close();
  }
  assert.deepEqual(platform.storage, blank());
  assert.equal(platform.requests.length, 0);
});

test('legacy single-interval plans and rearranged calendars keep their day-specific durations', () => {
  const s = blank();
  s.plan = {
    id: 'legacy',
    start: '2026-12-15',
    title: '原计划',
    ids: ['glute'],
    days: 3,
    seconds: 35,
    order: Array.from({ length: 28 }, (_, i) => i),
  };
  [s.plan.order[0], s.plan.order[14]] = [14, 0];
  const { page } = createApp(s);
  page.current();
  const t = page.data.lesson.tasks.find((x) => x.id === 'glute');
  assert.equal(t.sets, 1);
  assert.equal(t.seconds, 45);
  page.open(t.id);
  assert.equal(page.data.active.seconds, t.seconds);
});

test('all supported manual set types persist the correct decimal load and exercise name', () => {
  const { page, platform } = createApp();
  page.switchTab(1);
  for (const [i, type] of ['normal', 'warmup', 'drop', 'failure'].entries()) {
    page.open('dbBench');
    page.field(event({ field: 'reps' }, '7'));
    page.field(event({ field: 'kg' }, '12.75'));
    page.kind(event({}, i));
    page.record();
    page.close();
    const row = platform.storage.logs[0];
    assert.equal(row.kg, 12.75);
    assert.equal(row.reps, 7);
    assert.equal(row.exerciseName, '哑铃卧推');
    assert.equal(row.setType, type);
  }
  assert.equal(page.data.week.at(-1).n, 4);
});

test('the atlas opens graph nodes, locates every chart and resets the target on direct library navigation', () => {
  const { page, engine } = createApp();
  assert.equal(page.data.tab, 'atlas');
  assert.ok(page.data.nodes.length > 10);
  assert.ok(page.data.lines.length);
  for (const node of page.data.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    if (node.icon) assert.ok(fs.existsSync(path.join(root, node.icon)), node.icon);
  }
  page.setMode(event({ mode: 'full' }));
  assert.equal(page.data.nodes.length, engine.base.length);
  for (const [node] of engine.base) {
    page.tapNode(event({ node }));
    assert.ok(page.data.title && page.data.navId, node);
    assert.notEqual(page.data.tab, 'atlas');
    page.visit('home');
  }
  for (const [id] of [...engine.legacy, ...engine.charts]) {
    page.searchAtlas(event({}, id.toLowerCase()));
    assert.ok(
      page.data.results.some((r) => r.id === 'chart:' + id),
      id,
    );
    page.result(event({ node: 'chart:' + id }));
    assert.equal(page.data.tab, 'lab');
    assert.equal(page.data.chartTarget, id);
    page.visit('home');
  }
  page.visit('lab');
  assert.equal(page.data.chartTarget, '');
});
test('graph supports dragging, preventing accidental taps, notes, delete cancellation and persisted skins', () => {
  const { page, platform } = createApp();
  const begin = { target: { dataset: { node: 'run' } }, touches: [{ clientX: 180, clientY: 280 }] };
  page.touchStart(begin);
  page.dragMap({ touches: [{ clientX: 155, clientY: 220 }] });
  page.endDrag();
  assert.ok(page.graph.positions.homerun);
  page.tapNode(event({ node: 'run' }));
  assert.equal(page.data.tab, 'atlas');
  platform.advance(1);
  page.tapNode(event({ node: 'run' }));
  assert.equal(page.data.tab, 'run');
  page.visit('home');
  page.editNode(event());
  page.setData({ editTitle: '跑步笔记', editBody: '热身', editParent: 0 });
  page.saveNode();
  page.skinNext();
  const second = createApp(platform.storage, platform.extras);
  assert.equal(second.page.data.skin, 1);
  assert.equal(second.page.graph.notes.length, 1);
  second.page.searchAtlas(event({}, '跑步笔记'));
  second.page.result(event({ node: 'note0' }));
  assert.equal(second.page.data.editBody, '热身');
  second.platform.confirm = false;
  second.page.deleteNode();
  assert.equal(second.page.graph.notes.length, 1);
  second.platform.confirm = true;
  second.page.deleteNode();
  assert.equal(second.page.graph.notes.length, 0);
});
test('graph, sensor streams and profile survive cloud upload and restore with rollback on storage failure', async () => {
  const a = createApp();
  a.page.skinNext();
  const day = '2025-02-02',
    at = Date.parse(day + 'T12:00:00');
  const stream = a.engine.validate('stream', day, ['心率 bpm', [121, 123, 124]], at);
  const activity = { at, name: '测试', seconds: 3, km: 0.01, splits: [] };
  a.page.activityResult({ detail: { activity, streams: [stream] } });
  a.page.activityResult({ detail: { activity, streams: [stream] } });
  assert.equal(a.platform.storage.activities.length, 1);
  assert.deepEqual(a.platform.extras['running-world-lab'], [stream]);
  const before = structuredClone(a.platform.storage);
  a.page.activityResult({ detail: { activity: { ...activity, seconds: 35 }, streams: [] } });
  assert.deepEqual(a.platform.storage, before);
  a.platform.extras['running-world-profile'] = { goal: '改善跑姿' };
  const remote = await connect(a, null);
  await a.page.account(event({ op: 'up' }));
  assert.deepEqual(remote.snapshot.prefs['lab.v1'], [stream]);
  assert.equal(remote.snapshot.prefs.graph.skin, 1);
  const b = createApp(blank(), { 'running-world-profile': { goal: '力量训练' } });
  await connect(b, remote.snapshot);
  b.platform.blocked = b.page.storageKey('running-world-v1');
  await b.page.account(event({ op: 'down' }));
  assert.deepEqual(b.platform.extras, { 'running-world-profile': { goal: '力量训练' } });
  assert.deepEqual(b.platform.storage, blank());
  b.platform.blocked = null;
  await b.page.account(event({ op: 'down' }));
  assert.deepEqual(b.platform.storage, blank());
  assert.deepEqual(b.platform.extras[b.page.storageKey('running-world-v1')], before);
  assert.deepEqual(b.page.state, before);
  for (const key of ['running-world-profile', 'running-world-lab', 'running-world-atlas']) {
    assert.deepEqual(b.platform.extras[b.page.storageKey(key)], a.platform.extras[a.page.storageKey(key)]);
  }
  assert.equal(b.platform.extras['running-world-profile'].goal, '力量训练');
  assert.equal(b.page.data.skin, 1);
});
test('motion reports reject demos, deduplicate, calculate only comparable values, and honor deletion cancellation', async () => {
  const { page, platform } = createApp();
  const report = {
    id: 'a',
    kind: 'test',
    type: 'squat',
    source: 'import',
    method: 'pose',
    view: 'sagittal',
    day: '2025-01-01',
    label: '深蹲',
    metrics: [{ label: '参考评分', unit: '分', value: 70 }],
  };
  page.captureResult({ detail: { ...report, source: 'demo' } });
  assert.equal(page.data.reports.length, 0);
  for (const id of ['a', 'a', 'b', 'c']) {
    page.captureResult({
      detail: {
        ...report,
        id,
        type: id === 'b' ? 'pushup' : 'squat',
        metrics: [{ ...report.metrics[0], value: id === 'c' ? 75 : 70 }],
      },
    });
  }
  assert.equal(page.data.reports.length, 3);
  assert.equal(page.data.summary.metrics[0].delta, '+5');
  platform.confirm = false;
  await page.deleteReport();
  assert.equal(page.data.reports.length, 3);
  platform.confirm = true;
  await page.deleteReport();
  assert.equal(page.data.reports.length, 2);
  assert.equal(page.data.summary, null);
});
test('manual plans validate fields, prompt for replacement, retain log history and support calendar swaps', async () => {
  const { page, platform } = createApp();
  page.editPlan();
  page.setData({ chosen: [], planName: '自选', editDays: '3', editMinutes: '12' });
  await page.submitPlan();
  assert.ok(!page.state.plan);
  page.chooseMove(event({ id: 'airSquat' }));
  platform.confirm = false;
  await page.submitPlan();
  assert.ok(!page.state.plan);
  platform.confirm = true;
  await page.submitPlan();
  assert.equal(page.state.plan.title, '自选');
  assert.equal(page.data.lesson.minutes, 12);
  const before = page.data.calendar.map((d) => d.kind);
  await page.swap(event({ i: 1 }));
  await page.swap(event({ i: 2 }));
  assert.equal(page.data.calendar[2].kind, before[1]);
  assert.equal(page.data.calendar[1].kind, before[2]);
  page.open('airSquat');
  page.record();
  page.close();
  await page.swap(event({ i: 0 }));
  assert.ok(!page.data.swapFrom);
  assert.equal(page.state.logs.length, 1);
});

test('cancelling a muscle session clears the queue before a manually selected exercise', () => {
  const { page } = createApp();
  page.muscleTrain({ detail: { ids: ['situp', 'calf', 'pushup'] } });
  assert.equal(page.data.active.id, 'situp');
  page.record();
  page.next();
  assert.equal(page.data.active.id, 'calf');
  page.close();
  page.open('dbBench');
  page.record();
  page.next();
  assert.equal(page.data.active.id, 'dbBench');
});
test('a stale or paused custom plan cannot replace a current cycle', async () => {
  const { page } = createApp();
  await page.adopt();
  const before = structuredClone(page.state.plan);
  page.editPlan();
  page.setData({ planName: '原草稿' });
  page.star(event({ id: 'squat' }));
  await page.submitPlan();
  assert.deepEqual(page.state.plan, before);
  await page.pause();
  page.editPlan();
  page.setData({ planName: '暂停中' });
  await page.submitPlan();
  assert.deepEqual(page.state.plan, before);
});
test('selecting a different motion or the same recording clears a previous comparison', () => {
  const row = {
    kind: 'test',
    type: 'squat',
    method: 'pose',
    view: 'sagittal',
    metrics: [{ label: '评分', value: 89, unit: '分' }],
  };
  const { page } = createApp({
    ...blank(),
    reports: [
      { ...row, id: 'a' },
      { ...row, id: 'b' },
      { ...row, id: 'c', view: 'frontal' },
    ],
  });
  page.comparePick(event({ side: 'leftIndex', i: 0 }));
  page.comparePick(event({ side: 'rightIndex', i: 1 }));
  assert.equal(page.data.summary.metrics[0].delta, '0');
  page.comparePick(event({ side: 'rightIndex', i: 2 }));
  assert.equal(page.data.summary, null);
  page.comparePick(event({ side: 'rightIndex', i: 1 }));
  page.comparePick(event({ side: 'rightIndex', i: 0 }));
  assert.equal(page.data.summary, null);
});
test('a day already used for training cannot be swapped by a pending earlier selection', async () => {
  const { page } = createApp();
  await page.adopt();
  const before = structuredClone(page.state.plan);
  await page.swap(event({ i: 0 }));
  page.open('pushup');
  page.record();
  page.close();
  await page.swap(event({ i: 1 }));
  assert.deepEqual(page.state.plan, before);
});

test('return from background keeps selected report and comparison IDs stable when deleting', async () => {
  const reports = ['late', 'early', 'older'].map((id, i) => ({
    id,
    at: 900 - i,
    kind: 'test',
    type: 'squat',
    view: 'sagittal',
    method: 'pose',
    metrics: [{ label: '评分', value: 85 - i }],
  }));
  const { page, platform } = createApp({ ...blank(), reports });
  page.comparePick(event({ side: 'leftIndex', i: 1 }));
  page.comparePick(event({ side: 'rightIndex', i: 2 }));
  page.viewReport(event({ i: 1 }));
  page.onHide();
  page.onShow();
  assert.equal(page.data.report.id, 'early');
  await page.deleteReport();
  assert.deepEqual(
    platform.storage.reports.map((r) => r.id),
    ['late', 'older'],
  );
  assert.equal(page.data.rightIndex, 1);
  assert.equal(page.data.leftIndex, -1);
  assert.equal(page.data.summary, null);
});

test('malformed snapshots or failing refresh keep previous training, report and graph intact', () => {
  const { page, platform } = createApp();
  page.open('pushup');
  page.record();
  page.close();
  const before = structuredClone(platform.storage);
  for (const prefs of [
    { graph: { notes: [], styles: {}, mobile: { run: 'bad' } } },
    { training: { ...blank(), reports: [{ id: 'bad', metrics: {} }] } },
  ]) {
    assert.equal(page.restoreAll(prefs.training || blank(), prefs), false);
    assert.deepEqual(platform.storage, before);
    assert.deepEqual(page.state, before);
  }
  const refresh = page.refresh;
  page.refresh = () => {
    page.refresh = refresh;
    throw Error('fixture');
  };
  assert.equal(page.restoreAll(blank(), { graph: { notes: [], styles: {} } }), false);
  assert.deepEqual(platform.storage, before);
  assert.equal(platform.extras['running-world-atlas'], undefined);
  assert.deepEqual(page.state, before);
});

test('an imported web recording is analyzed once and existing local reports survive repeated restores', () => {
  const existing = { id: 'local', at: 1234, method: 'manual', metrics: [{ label: '高度', value: 12 }] };
  const { page, engine } = createApp({ ...blank(), reports: [existing] });
  const { frames } = engine.motionSession('squat');
  const record = {
    id: 'web-squat',
    kind: 'test',
    type: 'squat',
    at: 8900000,
    source: 'video',
    frames: JSON.parse(JSON.stringify(frames)),
    view: 'sagittal',
  };
  for (let i = 0; i < 2; i++) {
    assert.equal(page.restoreAll(blank(), {}, [record]), true);
    assert.deepEqual(
      page.state.reports.map((r) => r.id),
      ['web-squat', 'local'],
    );
    assert.ok(page.state.reports[0].metrics.length);
    assert.equal(page.state.webRecords.length, 1);
    assert.equal(page.data.labState.webRecords, undefined);
  }
});

test('previewing a different plan never creates a set linked to the current plan', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  const plan = platform.storage.plan;
  page.pick(event({ i: 1 }));
  assert.notEqual(page.data.lesson.title, plan.title);
  platform.confirm = false;
  await page.start();
  await page.exercise(event({ id: 'march' }));
  assert.ok(!page.data.active);
  page.visit('home');
  page.visit('train');
  assert.equal(page.data.lesson.title, plan.title);
  assert.equal(platform.storage.logs.length, 0);
});

test('a muscle queue finishes at its last item, and repeat runs a complete round', () => {
  const { page } = createApp();
  page.muscleTrain({ detail: { ids: ['situp', 'calf'] } });
  page.record();
  page.next();
  page.record();
  assert.equal(page.data.active, null);
  for (const task of page.data.lesson.tasks)
    for (let n = 0; n < task.sets; n++) {
      page.open(task.id);
      page.record();
      page.close();
    }
  const count = page.state.logs.length;
  const tasks = page.data.lesson.tasks.flatMap((t) => Array(t.sets).fill(t.id));
  page.start();
  tasks.forEach((id, i) => {
    assert.equal(page.data.active.id, id);
    page.record();
    if (i < tasks.length - 1) page.next();
  });
  assert.equal(page.data.active, null);
  assert.equal(page.state.logs.length, count + tasks.length);
});
test('component receives success only after the parent has persisted its report or activity', () => {
  const { page, platform } = createApp();
  const calls = [];
  page.selectComponent = (sel) => ({ saveResult: (ok) => calls.push([sel, ok]) });
  const capture = {
    currentTarget: { id: 'motion' },
    detail: { id: 'report', at: 15, source: 'import', metrics: [{ label: '高度', value: 80 }] },
  };
  const activity = {
    currentTarget: { id: 'activity' },
    detail: { activity: { at: 1732000000000, km: 3.5, seconds: 900 } },
  };
  for (const full of [true, false]) {
    platform.full = full;
    page.captureResult(capture);
    page.activityResult(activity);
  }
  assert.deepEqual(calls, [
    ['#motion', false],
    ['#activity', false],
    ['#motion', true],
    ['#activity', true],
  ]);
});
test('graph recent report shortcuts are deduplicated, survive a restart and open the intended record', () => {
  const reports = ['a', 'b', 'c'].map((id, i) => ({
    id,
    day: '2026-12-15',
    label: i === 2 ? '步频' : '蹲起',
    kind: 'test',
    type: i === 2 ? 'cadence' : 'squat',
    metrics: [{ label: '评分', value: 90 }],
  }));
  const { page } = createApp({ ...blank(), reports });
  assert.equal(page.data.nodes.filter((n) => n.id.startsWith('recent:')).length, 2);
  page.tapNode(event({ node: 'recent:c' }));
  assert.equal(page.data.report.id, 'c');
  page.onShow();
  assert.equal(page.data.report.id, 'c');
  page.searchAtlas(event({}, '蹲起'));
  assert.ok(page.data.results.find((m) => m.id === 'recent:b'));
  page.result(event({ node: 'recent:b' }));
  assert.equal(page.data.report.id, 'b');
});
test('coach sends only an approved summary, never a write draft, notes, graph, media or raw sessions', async () => {
  const { page, platform } = createApp();
  page.visit('coach');
  page.auth = { expires_at: Date.now() / 1000 + 9999999, access_token: 'fixture' };
  page.toggleCloud(event({}, true));
  page.ask(event({ q: '记录徒手深蹲12次2组' }));
  assert.equal(page.data.draft, true);
  assert.equal(platform.requests.length, 0);
  page.apply();
  platform.confirm = false;
  page.toggleCloud(event({}, true));
  await page.ask(event({ q: '训练周报' }));
  assert.equal(platform.requests.length, 0);
  platform.confirm = true;
  platform.respond = () => ({ text: '本周记录 2 组' });
  page.toggleCloud(event({}, true));
  await page.ask(event({ q: '训练周报' }));
  const req = platform.requests.at(-1);
  assert.equal(req.path, '/functions/v1/achen');
  assert.equal(req.data.week.sets, 2);
  assert.deepEqual(
    Object.keys(req.data).sort(),
    ['action', 'question', 'week', 'month', 'records', 'paused', 'plan'].sort(),
  );
  assert.equal(page.data.reply, '本周记录 2 组');
  assert.equal(page.data.cloudOnce, false);
  assert.equal(page.data.asking, false);
});

test('measurement routes open their own controls, including manual re-tests', () => {
  const { page } = createApp();
  const template = fs.readFileSync(main.replace(/\.js$/, '.wxml'), 'utf8');
  for (const id of ['camera', 'tips', 'plate', 'video']) {
    page.visit(id);
    assert.equal(page.data.tab, 'capture');
    assert.equal(page.data.destination, id);
  }
  assert.match(template, /<capture wx:if="[^"]*destination==='tips'/);
  assert.match(template, /<liveplate wx:if="[^"]*destination==='plate'/);
  assert.match(template, /<motion wx:if="[^"]*destination==='video'/);
});

test('a changed coach instruction cannot apply the previous workout draft', () => {
  const { page } = createApp();
  page.ask(event({ q: '记录徒手深蹲12次2组' }));
  assert.ok(page.data.draft);
  page.field(event({ field: 'question' }, '记录哑铃卧推12次3组'));
  assert.equal(page.data.draft, false);
  page.apply();
  assert.equal(page.state.logs.length, 0);
  page.ask(event());
  page.apply();
  assert.equal(page.state.logs.length, 3);
  assert.ok(page.state.logs.every((l) => l.move === 'dbBench'));
});

test('assistant opens original modules, demonstrations, timers and unrelated training without adopting preview', () => {
  const { page } = createApp();
  const cases = [
    ['打开动作库', 1],
    ['打开图表库', 'lab'],
    ['打开拍摄', 'capture'],
    ['打开杠铃测速', 'capture'],
    ['俯卧撑怎么做', 'motion'],
    ['打开运动图谱', 'atlas'],
  ];
  for (const [q, tab] of cases) {
    page.visit('coach');
    page.ask(event({ q }));
    page.follow();
    assert.equal(page.data.tab, tab, q);
    if (q.includes('测速')) assert.equal(page.data.destination, 'plate');
    if (q.includes('俯卧撑')) assert.equal(page.data.motionTarget, 'pushup');
  }
  page.ask(event({ q: '打开哑铃深蹲' }));
  page.follow();
  assert.equal(page.data.active.id, 'og-0413');
  page.close();
  page.pick(event({ i: 1 }));
  page.muscleTrain({ detail: { ids: ['pushup'] } });
  page.record();
  assert.equal(page.state.logs.length, 1);
  assert.equal(page.state.logs[0].move, 'pushup');
  assert.equal(page.state.plan, undefined);
});
test('switching accounts isolates graph, reports, training, profile and lab without rewriting guest data', async () => {
  const { page, platform } = createApp();
  const op = async (op) => page.account(event({ op }));
  let uid = 'a';
  const remote = {};
  platform.respond = ({ path, data, method }) => {
    if (path === '/auth/v1/token')
      return { user: { id: uid }, access_token: 'fixture', expires_at: 4102444800 };
    if (path === '/auth/v1/logout') return {};
    if (method === 'GET') return remote[uid] ? [{ payload: remote[uid] }] : [];
    remote[uid] = data.payload;
    return [{ owner: uid }];
  };
  const login = async (id) => {
    uid = id;
    page.field(event({ field: 'username' }, 'tester' + id));
    page.passwordInput(event({}, 'fixture-only'));
    await op('login');
    assert.equal(page.owner, id);
  };
  await login('a');
  page.ask(event({ q: '记录徒手深蹲12次2组' }));
  page.apply();
  page.editNode(event());
  page.setData({ editTitle: 'A 的笔记' });
  page.saveNode();
  platform.extras[page.data.labKey] = [{ key: 'pain', day: '2026-12-15', v: ['膝', 1] }];
  platform.extras[page.storageKey('running-world-profile')] = { goal: 'A' };
  page.captureResult({
    detail: {
      id: 'a',
      at: Date.now(),
      kind: 'run',
      method: 'pose',
      metrics: [{ label: '步频', value: 170 }],
    },
  });
  await op('up');
  assert.equal(remote.a.prefs.training.logs.length, 2);
  await op('logout');
  assert.equal(page.state.logs.length, 0);
  assert.equal(page.data.report, null);
  await login('b');
  assert.equal(page.state.logs.length, 0);
  assert.equal(page.graph.notes.length, 0);
  assert.equal(page.data.question, '');
  assert.equal(page.data.reply, '');
  assert.equal(page.data.report, null);
  assert.equal(page.data.reports.length, 0);
  assert.deepEqual(page.extraPrefs(), {});
  assert.notEqual(page.data.prefs.goal, 'A');
  assert.equal(page.data.labKey, 'running-world-lab:b');
  page.ask(event({ q: '记录俯卧撑9次' }));
  page.apply();
  await op('up');
  assert.equal(remote.b.prefs.training.logs.length, 1);
  assert.equal(remote.b.prefs.training.logs[0].move, 'pushup');
  assert.equal(remote.b.prefs.graph, undefined);
  assert.equal(remote.b.prefs.training.reports, undefined);
  await op('logout');
  await login('a');
  assert.equal(page.state.logs.length, 2);
  assert.equal(page.data.report.id, 'a');
  assert.equal(page.graph.notes.length, 1);
  assert.equal(page.data.prefs.goal, 'A');
  assert.equal(page.extraPrefs()['lab.v1'].length, 1);
  assert.deepEqual(platform.storage, blank());
});
test('guest records only transfer when explicitly confirmed', async () => {
  const app = createApp();
  app.page.ask(event({ q: '记录徒手深蹲12次2组' }));
  app.page.apply();
  app.platform.confirm = false;
  await connect(app, null);
  assert.equal(app.page.state.logs.length, 0);
  assert.equal(app.platform.storage.logs.length, 2);
  await app.page.account(event({ op: 'logout' }));
  assert.equal(app.page.state.logs.length, 2);
});
test('an empty device or snapshot does not erase measurements on the other side', async () => {
  const app = createApp();
  const row = { id: 'fixture', day: '2025-11-10', at: 1234, seconds: 50, move: 'pushup' };
  const entry = {
    app: 'Achen Running',
    version: 4,
    records: [],
    prefs: { training: { ...blank(), logs: [row] } },
  };
  const remote = await connect(app, entry);
  await app.page.account(event({ op: 'up' }));
  assert.deepEqual(remote.snapshot, entry);
  await app.page.account(event({ op: 'down' }));
  assert.equal(app.page.state.logs.length, 1);
  remote.snapshot = { ...entry, prefs: { training: blank() } };
  await app.page.account(event({ op: 'down' }));
  assert.equal(app.page.state.logs.length, 1);
});
test('corrupt training storage cannot be overwritten by activity import or partial restore', () => {
  const damaged = { ...blank(), reports: [{ id: 'a', metrics: {} }] };
  const { page, platform } = createApp(damaged);
  const saved = [];
  page.selectComponent = () => ({ saveResult: (ok) => saved.push(ok) });
  assert.ok(page.invalidCache);
  page.activityResult({
    currentTarget: { id: 'activity' },
    detail: { activity: { at: 1732000000000, km: 3.5, seconds: 900 } },
  });
  assert.deepEqual(saved, [false]);
  assert.equal(page.restoreAll(blank(), { profile: { goal: '测试' } }), false);
  assert.deepEqual(platform.storage, damaged);
  assert.equal(page.invalidCache, true);
  assert.equal(platform.extras['running-world-lab'], undefined);
});
test('lab receives a write acknowledgement and patches do not discard other data', () => {
  const { page, platform } = createApp();
  const saved = [];
  page.selectComponent = (sel) => ({ saveResult: (ok) => saved.push([sel, ok]) });
  page.ask(event({ q: '记录徒手深蹲12次2组' }));
  page.apply();
  const detail = { goals: [15, 20, 60, 3] };
  platform.full = true;
  page.saveLab({ detail });
  assert.equal(page.state.goals, undefined);
  platform.full = false;
  page.saveLab({ detail });
  assert.deepEqual(page.state.goals, detail.goals);
  assert.equal(page.state.logs.length, 2);
  assert.deepEqual(saved, [
    ['#lab', false],
    ['#lab', true],
  ]);
});
test('same-day plan replacement does not inherit a previous cycle and genuine retests follow deletion', async () => {
  const { page, platform } = createApp();
  await page.adopt();
  const old = page.state.plan.id;
  const logs = page.data.lesson.tasks.flatMap((t) =>
    Array.from({ length: t.sets }, () => ({
      day: page.state.plan.start,
      move: t.id,
      seconds: 15,
      at: 1,
      planId: old,
    })),
  );
  page.save({ ...page.state, logs });
  assert.equal(page.data.calendar[0].done, true);
  page.pick(event({ i: 0 }));
  await page.adopt();
  assert.notEqual(page.state.plan.id, old);
  assert.equal(page.data.calendar[0].done, false);
  assert.equal(page.data.lesson.count, 0);
  assert.equal(page.state.logs.length, logs.length);
  platform.advance(6 * 86400);
  page.onShow();
  const r = {
    id: 'r1',
    kind: 'run',
    method: 'visionkit',
    at: Date.parse(page.data.calendar[6].day + 'T12:00:00'),
    metrics: [{ label: '步频', value: 171 }],
  };
  page.captureResult({ detail: { ...r, source: 'sample' } });
  assert.equal(page.data.reports.length, 0);
  page.captureResult({ detail: { ...r, id: 'strength', kind: 'speed' } });
  assert.equal(page.data.calendar[6].done, false);
  page.captureResult({ detail: r });
  assert.equal(page.data.calendar[6].done, true);
  await page.deleteReport();
  assert.equal(page.data.calendar[6].done, false);
});

test('switching to camera keeps the chosen test, compare uses the selected history record, and repeat opens the original measurement', () => {
  const { page } = createApp();
  page.visit('test');
  page.selectComponent = (selector) =>
    selector === '#motion' ? { data: { option: { id: 'pushup' } } } : undefined;
  page.visit('camera');
  assert.equal(page.data.captureTarget, 'pushup');
  page.visit('home');
  page.visit('camera');
  assert.equal(page.data.captureTarget, 'run');
  const measure = (id, value, at, method = 'manual') => ({
    id,
    kind: 'jump',
    method,
    at,
    day: '2026-12-15',
    label: '跳跃',
    metrics: [{ label: '高度', value, unit: 'cm' }],
  });
  const reports = [
    measure('latest', 33, 3000),
    measure('selected', 30, 2000),
    measure('different', 20, 1500, 'other'),
    measure('previous', 27, 1000),
  ];
  page.save({ ...page.state, reports });
  page.viewReport(event({ i: 1 }));
  page.visit('compare');
  assert.equal(page.data.leftIndex, 1);
  assert.equal(page.data.rightIndex, 3);
  assert.equal(page.data.summary.metrics[0].delta, '+3');
  page.viewReport(event({ i: 1 }));
  page.repeatTest();
  assert.equal(page.data.destination, 'tips');
  assert.equal(page.data.manualKind, 'jump');
  assert.equal(
    page.diff(reports[0], { ...reports[1], metrics: [{ label: '高度', value: 0.3, unit: 'm' }] }),
    null,
  );
});
test('bad cloud owner or incomplete snapshot cannot overwrite a damaged training cache', async () => {
  const app = createApp();
  await connect(app, null);
  const { page, platform } = app;
  const key = page.storageKey('running-world-v1');
  const damaged = { ...blank(), reports: [{}] };
  platform.extras[key] = structuredClone(damaged);
  page.loadSpace('fixture');
  const r = {
    app: 'Achen Running',
    version: 4,
    prefs: { training: { ...blank(), favorites: ['pushup'] } },
    records: [],
  };
  platform.respond = () => [{ owner: 'fixture', payload: r }];
  await page.account(event({ op: 'down' }));
  assert.deepEqual(platform.extras[key], damaged);
  assert.ok(page.invalidCache);
  const log = { at: 1234, day: '2026-12-15', move: 'airSquat', seconds: 30 };
  r.prefs.training.logs = [log];
  platform.respond = () => [{ owner: 'other', payload: r }];
  await page.account(event({ op: 'down' }));
  assert.deepEqual(platform.extras[key], damaged);
  platform.respond = () => [{ owner: 'fixture', payload: r }];
  await page.account(event({ op: 'down' }));
  assert.equal(page.invalidCache, false);
  assert.deepEqual(platform.extras[key].logs, [log]);
});
test('an offline sign-out immediately drops account state and private exercise drafts', async () => {
  const app = createApp();
  await connect(app, null);
  app.page.ask(event({ q: '记录徒手深蹲10次' }));
  assert.ok(app.page.pending);
  app.platform.respond = () => null;
  const done = app.page.account(event({ op: 'logout' }));
  assert.equal(app.page.owner, '');
  assert.equal(app.page.auth, null);
  assert.equal(app.page.pending, null);
  assert.equal(app.page.data.question, '');
  await done;
});

test('local 33-point report history, coach and comparisons preserve the measurement method', () => {
  const row = (id, method, value, at) => ({
    id,
    method,
    source: 'import',
    type: 'run',
    kind: 'run',
    view: 'sagittal',
    day: '2026-12-15',
    label: '跑姿分析',
    at,
    coverage: 86,
    metrics: [{ label: '步频', value, unit: '步/分' }],
  });
  const reports = [
    row('a', 'local33', 173, 4000),
    row('b', 'visionkit', 145, 3000),
    row('c', 'pose', 137, 2000),
    row('d', 'local33', 170, 1000),
  ];
  const { page, platform } = createApp({ ...blank(), reports });
  assert.equal(page.data.methodLabels.local33, '本机 33 点');
  assert.notEqual(page.data.methodLabels.local33, page.data.methodLabels.visionkit);
  assert.equal(page.data.summary.method, 'local33');
  assert.equal(page.data.summary.metrics[0].delta, '+3');
  page.viewReport(event({ i: 0 }));
  page.visit('compare');
  assert.equal(page.data.rightIndex, 3);
  page.comparePick(event({ side: 'rightIndex', i: 1 }));
  assert.equal(page.data.summary, null);
  assert.match(platform.notices.at(-1), /采集方法/);
  page.comparePick(event({ side: 'rightIndex', i: 3 }));
  assert.equal(page.data.summary.metrics[0].delta, '+3');
  page.ask(event({ q: '我的步频变化' }));
  assert.match(page.data.reply, /173\.0.*增加 3\.0/);
  page.ask(event({ q: '最近视频可见率' }));
  assert.match(page.data.reply, /86%/);
  const template = fs.readFileSync(main.replace(/\.js$/, '.wxml'), 'utf8');
  assert.equal(template.match(/methodLabels\[item.method\]/g)?.length, 2);
  assert.match(template, /methodLabels\[report.method\]/);
});
