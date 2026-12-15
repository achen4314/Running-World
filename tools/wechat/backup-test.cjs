// node --test tools/wechat/backup-test.cjs (after the WeChat build)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../../miniprogram');
const target = '/local/running-world.json';
const date = '2026-12-15';
const row = { id: 'set1', move: 'airSquat', seconds: 35, day: date, at: Date.parse(date), reps: 5 };
const empty = () => ({ logs: [], activities: [], favorites: [] });
const record = () => ({
  id: 'run1',
  at: row.at,
  kind: 'run',
  view: 'sagittal',
  frames: Array.from({ length: 15 }, (_, i) => ({
    t: i / 30,
    lm: Array.from({ length: 33 }, () => [0.1, 0.2, null, 0.95]),
  })),
});
const input = () => ({
  app: 'Achen Running',
  version: 4,
  records: [],
  prefs: {
    training: {
      ...empty(),
      logs: [row],
      reports: [{ id: 'jump', at: row.at, metrics: [{ label: '跳高', value: 17 }] }],
    },
    'lab.v1': [{ key: 'pain', v: ['膝', 1], day: date }],
    profile: { goal: '力量训练', gear: '徒手' },
    graph: { notes: [{ title: '练习', parent: 'train' }], styles: {} },
  },
});
function platform() {
  const cfg = {
    files: new Map(),
    storage: {},
    notice: [],
    dialogs: [],
    shares: [],
    agreed: [],
    privacy: true,
    chosen: { name: 'example.json', path: '/chat', size: 1024 },
  };
  const files = cfg.files;
  const manager = {
    accessSync(file) {
      if (!files.has(file)) throw Error('missing');
    },
    writeFileSync(file, text) {
      if (cfg.noSpace) throw Error('full');
      files.set(file, text);
    },
    readFileSync(file) {
      this.accessSync(file);
      return files.get(file);
    },
    unlinkSync(file) {
      this.accessSync(file);
      files.delete(file);
    },
    renameSync(a, b) {
      this.accessSync(a);
      if (a.endsWith('.new') && cfg.cannotRename) throw Error('full');
      files.set(b, files.get(a));
      files.delete(a);
    },
  };
  const wx = {
    env: { USER_DATA_PATH: '/local' },
    getFileSystemManager: () => manager,
    getPrivacySetting({ success }) {
      success({ needAuthorization: !cfg.privacy });
    },
    shareFileMessage({ success, filePath, fileName }) {
      cfg.shares.push({ filePath, fileName });
      success({});
    },
    chooseMessageFile({ success, fail }) {
      if (!cfg.chosen) return fail({ errMsg: 'cancel' });
      success({ tempFiles: [cfg.chosen] });
    },
    showModal({ title, content, success }) {
      cfg.dialogs.push({ title, content });
      success({ confirm: cfg.agreed.shift() === true });
    },
    showToast({ title }) {
      cfg.notice.push(title);
    },
    getStorageSync: (k) => structuredClone(cfg.storage[k] || ''),
    setStorageSync(k, v) {
      if (cfg.failKey === k) throw Error('full');
      cfg.storage[k] = structuredClone(v);
    },
    removeStorageSync: (k) => delete cfg.storage[k],
    getMenuButtonBoundingClientRect: () => ({ top: 50, height: 32 }),
    pageScrollTo() {},
  };
  let definition;
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    compileFunction(fs.readFileSync(file + '.js', 'utf8'), ['require', 'module', 'wx', 'Page'], {
      filename: file + '.js',
    })(
      (key) => load(path.resolve(path.dirname(file), key)),
      module,
      wx,
      (obj) => (definition = obj),
    );
    cache.set(file, module.exports);
    return module.exports;
  }
  const backup = load(root + '/pages/first/backup');
  load(root + '/pages/first/index');
  const page = {
    ...definition,
    ...backup.methods,
    setData(updates) {
      Object.assign(this.data, updates);
    },
  };
  page.onLoad();
  return { page, cfg, wx, backup };
}
test('website v4, WeChat and cloud payloads round-trip without login data', () => {
  const { backup, page, cfg } = platform();
  const doc = input();
  const secret = 'excluded';
  page.auth = { access_token: secret };
  page.password = secret;
  page.state = { ...doc.prefs.training, password: secret, account: secret, webRecords: [record()] };
  page.state.logs = [
    {
      ...row,
      apiKey: secret,
      refresh_token: secret,
      userId: secret,
      metadata: { private_key: secret, cookie: secret },
    },
  ];
  cfg.storage['running-world-atlas'] = doc.prefs.graph;
  cfg.storage['running-world-profile'] = { ...doc.prefs.profile, email: secret, nickname: secret };
  cfg.storage['running-world-lab'] = [{ ...doc.prefs['lab.v1'][0], secret }];
  const file = backup.snapshot(page);
  assert.equal(JSON.stringify(file).includes(secret), false);
  assert.equal(file.prefs['lab.v1'][0].key, 'pain');
  assert.equal(file.prefs.training.reports[0].id, 'jump');
  assert.equal(file.prefs.training.webRecords, undefined);
  assert.deepEqual(file.records, [record()]);
  assert.deepEqual(backup.read('\uFEFF' + JSON.stringify(file)), file);
  assert.deepEqual(backup.read(JSON.stringify({ owner: secret, payload: file })), file);
});
test('rejects empty, malformed, wrong-version, corrupt graph, chart, analysis and training input', () => {
  const { backup } = platform();
  for (const mutate of [
    (s) => (s.app = 'other'),
    (s) => (s.version = 8),
    (s) => (s.prefs = { training: empty(), 'lab.v1': [] }),
    (s) => (s.prefs = { graph: { notes: [], styles: {} }, profile: { nickname: 'ignore' } }),
    (s) => (s.prefs.training.logs = [{}]),
    (s) => (s.prefs.training.reports = [{}]),
    (s) => (s.prefs.graph.notes = [null]),
    (s) => (s.prefs['lab.v1'][0].v = ['膝', 100]),
    (s) => (s.records = [null]),
    (s) => (s.records = [record(), record()]),
  ]) {
    const doc = input();
    mutate(doc);
    assert.throws(() => backup.read(JSON.stringify(doc)));
  }
  assert.throws(() => backup.read('not-json'));
});
test('local save works without privacy consent, sharing requires consent and user confirmation', async () => {
  const { page, cfg, wx } = platform();
  page.state = input().prefs.training;
  cfg.privacy = false;
  await page.exportBackup();
  assert.ok(cfg.files.has(target));
  assert.equal(cfg.shares.length, 0);
  assert.equal(cfg.dialogs.length, 0);
  cfg.privacy = true;
  cfg.agreed = [true, false];
  await page.exportBackup();
  assert.equal(cfg.shares.length, 0);
  cfg.agreed = [true, true];
  await page.exportBackup();
  assert.deepEqual(cfg.shares, [{ filePath: target, fileName: 'running-world.json' }]);
  delete wx.getPrivacySetting;
  cfg.agreed = [true, true];
  await page.exportBackup();
  assert.equal(cfg.shares.length, 1);
  assert.equal(page.data.busy, false);
});
test('failed replacement restores prior file and empty exports cannot erase it', async () => {
  const { page, cfg } = platform();
  cfg.files.set(target, 'prior');
  cfg.agreed = [true, true, true];
  await page.exportBackup();
  assert.equal(cfg.files.get(target), 'prior');
  page.state = input().prefs.training;
  cfg.noSpace = true;
  await page.exportBackup();
  assert.equal(cfg.files.get(target), 'prior');
  cfg.noSpace = false;
  cfg.cannotRename = true;
  await page.exportBackup();
  assert.deepEqual([...cfg.files], [[target, 'prior']]);
});
test('both confirmations are required. Empty fields and unrelated local keys are kept', async () => {
  const { page, cfg } = platform();
  cfg.files.set('/chat', JSON.stringify(input()));
  page.state = { ...empty(), favorites: ['calf'] };
  for (const answers of [[false], [true, false]]) {
    cfg.agreed = answers;
    await page.importBackup();
    assert.deepEqual(cfg.storage, {});
  }
  cfg.agreed = [true, true];
  await page.importBackup();
  assert.deepEqual(page.state.logs, [row]);
  assert.deepEqual(page.state.favorites, ['calf']);
  assert.equal(cfg.storage['running-world-lab'][0].key, 'pain');
  assert.equal(cfg.storage['running-world-profile'].goal, '力量训练');
  assert.equal(cfg.storage['running-world-atlas'].notes[0].title, '练习');
  assert.equal(page.data.busy, false);
  cfg.files.set(target, JSON.stringify(input()));
  cfg.agreed = [true, true];
  await page.restoreBackup();
  assert.equal(cfg.notice.at(-1), '已恢复本机数据');
});
test('invalid file, oversized selection and cancelled chooser never reach a restore prompt', async () => {
  const { page, cfg } = platform();
  cfg.files.set('/chat', '{');
  await page.importBackup();
  cfg.files.set('/chat', JSON.stringify(input()));
  cfg.chosen.size = 40 * 1024 * 1024;
  await page.importBackup();
  cfg.chosen = null;
  await page.importBackup();
  assert.deepEqual(cfg.dialogs, []);
  assert.deepEqual(cfg.storage, {});
  assert.equal(page.data.busy, false);
});
test('a failed storage key rolls back prior writes through the real Page', async () => {
  for (const key of [
    'running-world-lab',
    'running-world-atlas',
    'running-world-profile',
    'running-world-v1',
  ]) {
    const { page, cfg } = platform();
    cfg.storage = { 'running-world-v1': empty(), 'running-world-profile': { gear: '器械' }, unrelated: 'ok' };
    const before = structuredClone(cfg.storage);
    cfg.files.set('/chat', JSON.stringify(input()));
    cfg.failKey = key;
    cfg.agreed = [true, true];
    await page.importBackup();
    assert.deepEqual(cfg.storage, before, key);
    assert.deepEqual(page.state, empty());
    assert.equal(page.data.busy, false);
    assert.ok(!cfg.notice.includes('已恢复本机数据'));
  }
});
test('all date-indexed measurements, races and goals survive a local or website export', async () => {
  const { backup, page, cfg } = platform();
  const values = {
    wellness: [7, 52, 43, null, 8, null],
    effort: [25, 4],
    feelings: [4, 4, 2, 2, 5],
    races: Array(16).fill(60),
    labSpeeds: [
      [0.4, 0.5],
      [0.4, 0.6],
    ],
    labPace: [350, 380],
    labScores: [55, 60, null, 77],
  };
  const state = { ...empty(), goals: [30, 24, 120, 5], raceGoal: [78, 5] };
  for (const [key, v] of Object.entries(values)) state[key] = { [date]: v };
  page.state = state;
  const raw = JSON.stringify(backup.snapshot(page));
  assert.deepEqual(backup.read(raw).prefs.training, state);
  const { validateBackup } = await import('../../js/io/archive.js');
  const doc = JSON.parse(raw);
  doc.records = [record()];
  assert.equal(validateBackup(doc, []).length, 1);
  cfg.files.set('/chat', JSON.stringify(doc));
  cfg.agreed = [true, true];
  let captured;
  const save = page.restoreAll.bind(page);
  page.restoreAll = (training, prefs, records) => {
    captured = records;
    return save(training, prefs, records);
  };
  await page.importBackup();
  assert.deepEqual(captured, doc.records);
});

test('account backup files, recovery copies and sharing are isolated from each other and from guest', async () => {
  const { page, cfg } = platform();
  const owners = ['', 'Runner_1-X', 'runner_1-x'];
  for (const [i, owner] of owners.entries()) {
    page.owner = owner;
    page.state = { ...empty(), logs: [{ ...row, reps: i + 1 }] };
    cfg.agreed = [true, true];
    await page.exportBackup();
  }
  assert.equal(cfg.files.size, 3);
  assert.ok(cfg.files.has(target));
  assert.deepEqual(
    cfg.shares.map((f) => f.fileName),
    owners.map(() => 'running-world.json'),
  );
  assert.equal(new Set(cfg.shares.map((f) => f.filePath.toLowerCase())).size, 3);
  for (const [i, owner] of owners.entries()) {
    const path = cfg.shares[i].filePath;
    if (owner) assert.ok(!cfg.files.get(path).includes(owner));
    page.owner = owner;
    page.state = empty();
    cfg.agreed = [true, true];
    let restored;
    page.restoreAll = (training) => {
      restored = training;
      return true;
    };
    await page.restoreBackup();
    assert.equal(restored.logs[0].reps, i + 1);
  }
  const path = cfg.shares[1].filePath;
  cfg.files.set(path + '.old', cfg.files.get(path));
  cfg.files.delete(path);
  page.owner = 'no_previous';
  const n = cfg.dialogs.length;
  await page.restoreBackup();
  assert.equal(cfg.dialogs.length, n);
  assert.match(cfg.notice.at(-1), /暂无/);
  page.owner = owners[1];
  let fromOld;
  page.restoreAll = (training) => {
    fromOld = training;
    return true;
  };
  cfg.agreed = [true, true];
  await page.restoreBackup();
  assert.equal(fromOld.logs[0].reps, 2);
});

test('invalid account values cannot be used to read or overwrite the guest file', async () => {
  for (const owner of ['../account', 'x:y', 'a/b', 'a b', 'a.json', undefined, null, 123]) {
    const { page, cfg } = platform();
    page.owner = owner;
    page.state = input().prefs.training;
    cfg.files.set(target, JSON.stringify(input()));
    cfg.agreed = [true, true, true, true];
    await page.exportBackup();
    await page.restoreBackup();
    assert.equal(cfg.dialogs.length, 0);
    assert.equal(cfg.shares.length, 0);
    assert.equal(cfg.files.size, 1);
    assert.equal(cfg.files.get(target), JSON.stringify(input()));
    assert.deepEqual(cfg.storage, {});
  }
});

test('invalid training cache blocks export and partial imports, including a plan without moves', async () => {
  const { page, cfg } = platform();
  page.owner = '';
  page.invalidCache = true;
  page.state = input().prefs.training;
  cfg.files.set(target, 'last good');
  cfg.agreed = Array(30).fill(true);
  await page.exportBackup();
  assert.equal(cfg.files.get(target), 'last good');
  assert.equal(cfg.shares.length, 0);
  let writes = 0;
  page.restoreAll = () => {
    writes++;
    return true;
  };
  for (const training of [
    undefined,
    empty(),
    { logs: [row] },
    { ...empty(), favorites: ['calf'] },
    { ...empty(), goals: [30, 20, 10, 2] },
    { ...empty(), effort: { [date]: [10, 5] } },
    { ...empty(), plan: { start: date, ids: [] } },
    {
      ...empty(),
      reports: [{ id: 'sample', source: 'demo', at: row.at, metrics: [{ label: '评分', value: 100 }] }],
    },
  ]) {
    const partial = input();
    partial.prefs.training = training;
    cfg.files.set('/chat', JSON.stringify(partial));
    await page.importBackup();
  }
  assert.equal(writes, 0);
  assert.equal(cfg.dialogs.length, 0);
  assert.equal(page.invalidCache, true);
});
test('only a confirmed recovery with actual training content may repair a damaged cache', async () => {
  const { page, cfg } = platform();
  page.invalidCache = true;
  cfg.files.set('/chat', JSON.stringify(input()));
  const calls = [];
  page.restoreAll = (...args) => {
    calls.push(args);
    return true;
  };
  cfg.agreed = [true, false];
  await page.importBackup();
  assert.match(cfg.dialogs.at(-1).content, /异常|损坏/);
  assert.equal(calls.length, 0);
  cfg.agreed = [true, true];
  await page.importBackup();
  assert.equal(calls[0][3], true);
  page.invalidCache = false;
  cfg.agreed = [true, true];
  await page.importBackup();
  assert.equal(calls[1][3], false);
});

test('new owner during picker, confirmation or privacy checks cannot receive or share stale account data', async () => {
  for (const op of ['picker', 'confirm1', 'confirm2', 'replace', 'privacy1', 'privacy2', 'share']) {
    const { page, cfg, wx } = platform();
    page.owner = '';
    page.state = input().prefs.training;
    cfg.files.set('/chat', JSON.stringify(input()));
    if (op === 'replace') cfg.files.set(target, 'prior');
    let checks = 0,
      dialogs = 0,
      applied = 0;
    page.restoreAll = () => {
      applied++;
      return true;
    };
    wx.showModal = ({ success }) => {
      dialogs++;
      if (op === 'confirm' + dialogs || op === 'replace' || op === 'share') page.owner = 'different';
      success({ confirm: true });
    };
    wx.chooseMessageFile = ({ success }) => {
      if (op === 'picker') page.owner = 'different';
      success({ tempFiles: [cfg.chosen] });
    };
    wx.getPrivacySetting = ({ success }) => {
      if (op === 'privacy' + ++checks) page.owner = 'different';
      success({ needAuthorization: false });
    };
    if (op === 'picker' || op.startsWith('confirm')) await page.importBackup();
    else await page.exportBackup();
    assert.equal(applied, 0, op);
    assert.equal(cfg.shares.length, 0, op);
    if (op === 'replace') assert.equal(cfg.files.get(target), 'prior');
    if (op === 'picker' || op === 'privacy1') assert.equal(dialogs, 0, op);
    assert.equal(page.data.busy, false);
  }
});

test('repair requires established training data, not default arrays or empty reports', () => {
  const { backup } = platform();
  const ok = (extra) => backup.canRepair({ ...empty(), ...extra });
  assert.equal(backup.canRepair(undefined), false);
  assert.equal(ok({}), false);
  assert.equal(ok({ reports: [{ id: 'r', at: row.at, metrics: [] }] }), false);
  assert.equal(ok({ logs: [{ ...row, id: 'demo:run' }] }), false);
  assert.equal(ok({ activities: [{ at: row.at, km: 0, seconds: 10 }] }), true);
  assert.equal(ok({ reports: input().prefs.training.reports }), true);
  assert.equal(ok({ plan: { start: date, ids: ['airSquat'], days: 2, minutes: 10 } }), true);
  assert.equal(ok({ plan: { start: date, ids: ['airSquat'] } }), false);
});
test('confirmed repair replaces only the selected account cache, preserving the old guest file', async () => {
  const { page, cfg } = platform();
  const key = 'running-world-v1:scope_1';
  cfg.files.set(target, 'untouched');
  cfg.files.set('/chat', JSON.stringify(input()));
  cfg.storage[key] = { logs: 'damaged' };
  page.loadSpace('scope_1');
  assert.equal(page.invalidCache, true);
  cfg.agreed = [true, true];
  await page.importBackup();
  assert.equal(page.invalidCache, false);
  assert.deepEqual(cfg.storage[key].logs, [row]);
  assert.equal(cfg.storage['running-world-v1'], undefined);
  assert.equal(cfg.files.get(target), 'untouched');
  assert.equal(cfg.storage['running-world-lab:scope_1'][0].key, 'pain');
  assert.equal(cfg.storage['running-world-lab'], undefined);
});
