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
