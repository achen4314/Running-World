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
function snapshot(page) {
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
const path = () => wx.env.USER_DATA_PATH + '/' + FILE;
function exists(fs, file) {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}
function saveFile(fs, json) {
  const target = path(),
    next = target + '.new',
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
    await operation();
  } catch (err) {
    if (!/cancel/i.test(err?.errMsg || '')) notice(err instanceof Error ? err.message : '操作失败，请重试');
  } finally {
    page.setData({ busy: false });
  }
}
async function restore(page, source) {
  const { prefs, records } = read(source);
  const t = prefs.training;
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
  if (
    !(await confirm(
      '确认恢复到本机？',
      '备份中的非空项目将替换本机对应数据。未包含和空白项目会保留。',
      '确认恢复',
    ))
  )
    return;
  const training = { ...page.state };
  for (const [key, value] of Object.entries(t || {})) {
    if (Array.isArray(value) && !value.length) continue;
    training[key] = value;
  }
  prefs.training = training;
  if (prefs.profile) prefs.profile = { ...page.data.prefs, ...prefs.profile };
  if (page.restoreAll(training, prefs, records)) {
    page.preview = undefined;
    page.refresh();
    notice('已恢复本机数据');
  }
}
const methods = {
  exportBackup() {
    return run(this, async () => {
      const fs = wx.getFileSystemManager();
      const json = JSON.stringify(snapshot(this));
      if (
        exists(fs, path()) &&
        !(await confirm('更新本机备份？', '将替换上一次保存的本机 JSON 备份。', '更新备份'))
      )
        return;
      saveFile(fs, json);
      if (typeof wx.shareFileMessage !== 'function' || !(await allowed())) return notice('已保存本机备份');
      if (!(await confirm('备份已保存', '文件含个人训练数据，是否选择微信联系人转发？', '选择好友'))) return;
      if (!(await allowed())) return notice('已保存本机备份');
      try {
        await call('shareFileMessage', { filePath: path(), fileName: FILE });
      } catch {
        notice('未转发，已保存本机备份');
      }
    });
  },
  restoreBackup() {
    return run(this, async () => {
      const fs = wx.getFileSystemManager();
      const file = exists(fs, path()) ? path() : path() + '.old';
      if (!exists(fs, file)) throw Error('暂无本机备份');
      await restore(this, fs.readFileSync(file, 'utf8'));
    });
  },
  importBackup() {
    return run(this, async () => {
      const res = await call('chooseMessageFile', { count: 1, type: 'file', extension: ['json', 'JSON'] });
      const file = res.tempFiles?.[0];
      if (!file || !file.path || !/\.json$/i.test(file.name)) invalid();
      if (file.size > MAX_BYTES) throw Error('请选择 32 MB 以内的 JSON 备份');
      await restore(this, wx.getFileSystemManager().readFileSync(file.path, 'utf8'));
    });
  },
};
module.exports = { methods, snapshot, read };
