// The local file uses the same envelope as the website and the cloud. Never
// serialize a Page, authentication state or the whole WeChat storage area.
const E = require('../../engine');
const FILE = 'running-world.json';
const MAX_BYTES = 32 * 1024 * 1024;
const measures = ['wellness', 'feelings', 'effort', 'races', 'labScores', 'labSpeeds', 'labPace'];
const goals = ['goals', 'raceGoal'];
const trainingKeys = [
  'plan',
  'dayPlan',
  'paused',
  'logs',
  'activities',
  'favorites',
  'reports',
  'routine',
  'sessionId',
  ...measures,
  ...goals,
];
const graphKeys = [
  'notes',
  'styles',
  'positions',
  'mobile',
  'desktop',
  'simple',
  'personal',
  'focus',
  'mode',
  'skin',
];
const profileKeys = ['goal', 'gear', 'height', 'mass'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => {
  throw Error('备份格式不正确，请选择 Running World JSON 备份');
};
function pick(value, names) {
  if (!isObject(value)) invalid();
  const output = {};
  for (const key of names) if (Object.hasOwn(value, key) && value[key] != null) output[key] = value[key];
  return output;
}
function scrub(key, value) {
  const normalized = key.replace(/[-_.\s]/g, '').toLowerCase();
  if (
    /(?:password|passphrase|secret|authkey|apikey|apitoken|sessiontoken|privatekey|clientkey|accesskey|accesstoken|refreshtoken|accountid|userid|openid|unionid|useremail|mobilephone|passwordhash)/.test(
      normalized,
    )
  )
    return undefined;
  if (
    /^(?:proto|prototype|constructor|owner|auth|authentication|authorization|connection|account|user|userid|username|nickname|avatar|identity|session|credentials|cookie|openid|unionid|email|mobilephone|phone|address|fullname|uid|login)$|(?:pass(?:word|wd)?|pwd|secret|token|key|密码|密钥)$/.test(
      normalized,
    )
  )
    return undefined;
  if (
    typeof value === 'string' &&
    /^(?:sb_(?:publishable|secret)_|sk-[a-z0-9]|Bearer\s+|eyJ[\w-]+\.[\w-]+\.)/i.test(value.trim())
  )
    return undefined;
  return value;
}
function strip(value) {
  return JSON.parse(JSON.stringify(value, scrub));
}
function sanitize(input) {
  const file = input?.payload || input;
  if (
    !isObject(file) ||
    file.app !== 'Achen Running' ||
    file.version !== 4 ||
    !Array.isArray(file.records) ||
    !isObject(file.prefs)
  )
    invalid();
  const src = file.prefs,
    prefs = {};
  if (src.training != null) prefs.training = strip(pick(src.training, trainingKeys));
  if (src.graph != null) prefs.graph = strip(pick(src.graph, graphKeys));
  if (src.profile != null) {
    const fields = strip(pick(src.profile, profileKeys));
    if (Object.values(fields).some((v) => !['string', 'number'].includes(typeof v))) invalid();
    if (Object.keys(fields).length) prefs.profile = fields;
  }
  if (src['lab.v1'] != null) {
    if (!Array.isArray(src['lab.v1'])) invalid();
    // key here identifies a chart schema. The engine validates each row.
    prefs['lab.v1'] = src['lab.v1'].map((r) => pick(r, ['key', 'day', 'v', 'start']));
  }
  const checked = E.restorePrefs(prefs);
  const t = checked.training;
  if (t) {
    for (const field of ['reports', 'routine', 'favorites'])
      if (t[field] != null && !Array.isArray(t[field])) invalid();
    // These chart series live inside training, separate from lab.v1 rows.
    for (const key of goals)
      if (
        t[key] != null &&
        (!Array.isArray(t[key]) ||
          !t[key].every(Number.isFinite) ||
          t[key].length !== (key === 'goals' ? 4 : 2))
      )
        invalid();
    for (const key of measures)
      if (t[key] != null) {
        if (!isObject(t[key])) invalid();
        if (!Object.keys(t[key]).length) {
          delete t[key];
          continue;
        }
        for (const [date, v] of Object.entries(t[key])) {
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date ||
            !Array.isArray(v) ||
            !v.length
          )
            invalid();
          if (key === 'labSpeeds') {
            if (
              v.length !== 2 ||
              !v.every((a) => Array.isArray(a) && a.every(Number.isFinite)) ||
              v[0].length !== v[1].length
            )
              invalid();
          } else if (!v.every((n) => n == null || Number.isFinite(n))) invalid();
        }
      }
    if (
      t.reports?.some(
        (r) =>
          !isObject(r) ||
          typeof r.id !== 'string' ||
          !Number.isFinite(r.at) ||
          !Array.isArray(r.metrics) ||
          r.metrics.some((m) => typeof m?.label !== 'string' || !Number.isFinite(m.value)),
      )
    )
      invalid();
  }
  if (!checked['lab.v1']?.length) delete checked['lab.v1'];
  const g = checked.graph;
  if (
    g &&
    !g.notes.length &&
    !['styles', 'positions', 'mobile', 'desktop'].some((k) => Object.keys(g[k] || {}).length) &&
    !g.personal &&
    !g.simple &&
    !g.skin &&
    (!g.mode || g.mode === 'home') &&
    (!g.focus || g.focus === 'run')
  )
    delete checked.graph;
  const records = strip(file.records);
  const ids = new Set();
  for (const r of records) {
    if (
      !isObject(r) ||
      typeof r.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(r.id) ||
      ids.has(r.id) ||
      !Number.isFinite(new Date(r.at).getTime()) ||
      !Number.isFinite(r.at) ||
      (r.kind &&
        r.kind !== 'run' &&
        !(r.kind === 'test' && E.motionOptions.some((m) => m.id === r.type && m.id !== 'run'))) ||
      !['frontal', 'sagittal', 'oblique'].includes(r.view) ||
      !Array.isArray(r.frames) ||
      r.frames.length < 15 ||
      r.frames.some(
        (f) =>
          !Number.isFinite(f?.t) ||
          !Array.isArray(f.lm) ||
          f.lm.length !== 33 ||
          f.lm.some(
            (p) =>
              !Array.isArray(p) ||
              ![2, 4].includes(p.length) ||
              p.some((v) => v !== null && !Number.isFinite(v)),
          ),
      )
    )
      invalid();
    ids.add(r.id);
  }
  if (
    !t?.plan &&
    !t?.dayPlan &&
    !['logs', 'activities', 'favorites', 'reports', 'routine', ...goals].some((k) => t?.[k]?.length) &&
    !measures.some((k) => t?.[k]) &&
    !checked['lab.v1'] &&
    !checked.graph &&
    !checked.profile &&
    !records.length
  )
    throw Error('备份中没有可恢复的数据');
  return { app: 'Achen Running', version: 4, records, prefs: checked };
}
// A validated but empty snapshot (e.g. a profile-only export) has no
// training data with which to replace a damaged store. Check the original
// snapshot before merging local defaults, for both cloud and JSON restores.
function canRepair(training) {
  if (!isObject(training) || !Array.isArray(training.logs) || !Array.isArray(training.activities))
    return false;
  try {
    const t = E.restorePrefs({ training: { ...training } }).training;
    const measured = (r) =>
      !['demo', 'sample', 'synthetic'].includes(r.source) && !String(r.id || '').startsWith('demo:');
    return (
      t.logs.some((r) => measured(r) && r.move.trim() && r.seconds >= 0) ||
      t.activities.some((a) => measured(a) && a.km >= 0 && Number.isFinite(a.seconds) && a.seconds > 0) ||
      !!t.reports?.some((r) => measured(r) && Number.isFinite(r.at) && r.metrics.length > 0) ||
      !!(
        t.plan?.ids?.length &&
        Number.isInteger(t.plan.days) &&
        t.plan.days > 0 &&
        (t.plan.minutes > 0 || t.plan.seconds > 0)
      )
    );
  } catch {
    return false;
  }
}
function snapshot(page) {
  if (page.invalidCache) throw Error('训练缓存异常，请先恢复完整训练备份');
  return sanitize({
    app: 'Achen Running',
    version: 4,
    records: page.state.webRecords || [],
    prefs: { ...page.extraPrefs(), training: page.state },
  });
}
function read(text) {
  if (typeof text !== 'string' || text.length > MAX_BYTES) invalid();
  try {
    return sanitize(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (err) {
    if (err.message === '备份中没有可恢复的数据') throw err;
    invalid();
  }
}
function backupPath(owner) {
  if (typeof owner !== 'string' || (owner !== '' && !/^[A-Za-z0-9_-]+$/.test(owner)))
    throw Error('备份账号无效，请重新登录');
  // Encode ASCII IDs so accounts that differ only by case stay isolated even
  // on case-insensitive file systems. The historical guest filename is unchanged.
  const suffix = Array.from(owner, (c) => c.charCodeAt(0).toString(16)).join('');
  return wx.env.USER_DATA_PATH + '/' + (suffix ? 'running-world-' + suffix + '.json' : FILE);
}
function exists(fs, file) {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}
function saveFile(fs, target, json) {
  const next = target + '.new',
    old = target + '.old';
  try {
    fs.writeFileSync(next, json, 'utf8');
    if (fs.readFileSync(next, 'utf8') !== json) throw Error();
    if (exists(fs, target)) {
      if (exists(fs, old)) fs.unlinkSync(old);
      fs.renameSync(target, old);
    }
    fs.renameSync(next, target);
  } catch {
    try {
      if (!exists(fs, target) && exists(fs, old)) fs.renameSync(old, target);
    } catch {}
    try {
      if (exists(fs, next)) fs.unlinkSync(next);
    } catch {}
    throw Error('未保存备份，请检查本机空间');
  }
  try {
    if (exists(fs, old)) fs.unlinkSync(old);
  } catch {}
}
function call(api, options = {}) {
  return new Promise((resolve, reject) => wx[api]({ ...options, success: resolve, fail: reject }));
}
async function confirm(title, content, confirmText) {
  const result = await call('showModal', { title, content, confirmText });
  return result.confirm === true;
}
async function allowed() {
  if (typeof wx.getPrivacySetting !== 'function') return false;
  try {
    return (await call('getPrivacySetting')).needAuthorization === false;
  } catch {
    return false;
  }
}
const notice = (title) => wx.showToast({ title, icon: 'none', duration: 2500 });
async function run(page, operation) {
  if (page.data.busy) return;
  page.setData({ busy: true });
  try {
    const owner = page.owner,
      state = page.state,
      damaged = !!page.invalidCache;
    const check = () => {
      if (page.owner !== owner || page.state !== state || !!page.invalidCache !== damaged)
        throw Error('账号或训练数据已变更，请重新操作');
    };
    await operation(backupPath(owner), check);
  } catch (err) {
    if (!/cancel/i.test(err?.errMsg || '')) notice(err instanceof Error ? err.message : '操作失败，请重试');
  } finally {
    page.setData({ busy: false });
  }
}
async function restore(page, source, check) {
  const { prefs, records } = read(source);
  const t = prefs.training;
  const repair = !!page.invalidCache;
  if (repair && !canRepair(t)) throw Error('训练缓存异常，需要完整训练备份');
  const summary = [
    t?.logs.length && t.logs.length + ' 组训练',
    t?.activities.length && t.activities.length + ' 条活动',
    t?.reports?.length && t.reports.length + ' 份报告',
    t?.favorites.length && t.favorites.length + ' 项收藏',
    (t?.plan || t?.dayPlan) && '训练计划',
    measures.some((k) => t?.[k]) && '每日运动指标',
    goals.some((k) => t?.[k]) && '目标',
    prefs['lab.v1'] && prefs['lab.v1'].length + ' 条图表数据',
    prefs.graph && '运动图谱',
    prefs.profile && '运动偏好',
    records.length && records.length + ' 条网页分析',
  ]
    .filter(Boolean)
    .join('、');
  if (!(await confirm('核对备份内容', summary || '训练设置', '下一步'))) return;
  check();
  if (
    !(await confirm(
      '确认恢复到本机？',
      repair
        ? '训练缓存损坏。确认用备份替换损坏的训练数据及备份所含项目？'
        : '备份中的非空项目将替换本机对应数据。未包含和空白项目会保留。',
      '确认恢复',
    ))
  )
    return;
  check();
  const training = repair ? { ...t } : { ...page.state };
  for (const [key, value] of Object.entries(t || {})) {
    if (Array.isArray(value) && !value.length) continue;
    training[key] = value;
  }
  prefs.training = training;
  if (prefs.profile) prefs.profile = { ...page.data.prefs, ...prefs.profile };
  if (page.restoreAll(training, prefs, records, repair)) {
    page.preview = undefined;
    page.refresh();
    notice('已恢复本机数据');
  }
}
const methods = {
  exportBackup() {
    return run(this, async (target, check) => {
      const fs = wx.getFileSystemManager();
      const json = JSON.stringify(snapshot(this));
      if (
        (exists(fs, target) || exists(fs, target + '.old')) &&
        !(await confirm('更新本机备份？', '将替换上一次保存的本机 JSON 备份。', '更新备份'))
      )
        return;
      check();
      saveFile(fs, target, json);
      if (typeof wx.shareFileMessage !== 'function' || !(await allowed())) return notice('已保存本机备份');
      check();
      if (!(await confirm('备份已保存', '文件含个人训练数据，是否选择微信联系人转发？', '选择好友'))) return;
      check();
      if (!(await allowed())) return notice('已保存本机备份');
      check();
      try {
        await call('shareFileMessage', { filePath: target, fileName: FILE });
      } catch {
        notice('未转发，已保存本机备份');
      }
    });
  },
  restoreBackup() {
    return run(this, async (target, check) => {
      const fs = wx.getFileSystemManager();
      const file = exists(fs, target) ? target : target + '.old';
      if (!exists(fs, file)) throw Error('暂无本机备份');
      await restore(this, fs.readFileSync(file, 'utf8'), check);
    });
  },
  importBackup() {
    return run(this, async (target, check) => {
      const res = await call('chooseMessageFile', { count: 1, type: 'file', extension: ['json', 'JSON'] });
      check();
      const file = res.tempFiles?.[0];
      if (!file || !file.path || !/\.json$/i.test(file.name)) invalid();
      if (file.size > MAX_BYTES) throw Error('请选择 32 MB 以内的 JSON 备份');
      await restore(this, wx.getFileSystemManager().readFileSync(file.path, 'utf8'), check);
    });
  },
};
module.exports = { methods, snapshot, read, canRepair };
