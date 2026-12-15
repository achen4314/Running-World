const E = require('../../engine');
const M = require('./metrics');
const { paint } = require('./plot');
const STORAGE = 'running-world-lab';
const groups = [
  ['', '全部'],
  ['P', '个人'],
  ['T', '趋势'],
  ['H', 'HYROX'],
  ['E', '成就'],
].map(([key, label]) => ({ key, label }));
const today = () => E.localDay(Date.now());
const fmt = (n) => (Number.isFinite(n) ? String(+n.toFixed(3)) : '—');
const pageSize = 12;
const toast = (title) => wx.showToast({ title, icon: 'none' });
const confirm = (title, content) =>
  new Promise((resolve) =>
    wx.showModal({ title, content, success: (r) => resolve(r.confirm), fail: () => resolve(false) }),
  );
const summarize = (v) =>
  v
    .map((a) =>
      Array.isArray(a)
        ? a.length > 5
          ? a.slice(0, 4).join(' ') + '… 共 ' + a.length + ' 项'
          : a.join(' ')
        : (a ?? '—'),
    )
    .join(' · ')
    .slice(0, 180);
// Only an omitted key means guest storage. A malformed account key must
// never fall back to another user's charts or access unrelated app state.
function storageKey(key = STORAGE) {
  if (typeof key !== 'string' || !/^running-world-lab(?::[a-zA-Z0-9_-]+)?$/.test(key))
    throw Error('图表账号标识无效，请重新登录');
  return key;
}
function read(key) {
  const saved = wx.getStorageSync(storageKey(key)) || [];
  if (!Array.isArray(saved)) throw Error('本机专项数据不可读，请先恢复备份');
  return saved.map((r) => E.validate(r.key, r.day, r.v, r.start));
}
function renderSeries(panel, i, offset) {
  const data = panel.data,
    labels = panel.labels;
  const values = data.map((row) => row[i + 1]).filter(Number.isFinite);
  let hi = 0,
    lo = 0;
  for (const n of values) {
    hi = Math.max(n, hi);
    lo = Math.min(n, lo);
  }
  const len = hi - lo || 1,
    base = (-lo * 100) / len;
  const start = Math.max(0, Math.min(offset, data.length - 1));
  const rows = data.slice(start, start + pageSize).map((row, j) => {
    const n = row[i + 1],
      pct = Number.isFinite(n) ? (n * 100) / len : 0;
    return {
      key: start + j,
      label: String(row[0]),
      text: fmt(n),
      negative: pct < 0,
      span: Math.abs(pct),
      left: base + Math.min(pct, 0),
    };
  });
  return {
    series: i,
    seriesLabels: labels.map(String),
    barBase: base,
    points: rows,
    offset: start,
    count: data.length,
    maximum: values.length ? fmt(values.reduce((a, b) => Math.max(a, b))) : '—',
    minimum: values.length ? fmt(values.reduce((a, b) => Math.min(a, b))) : '—',
    unit: panel.unit || '',
    panelNote: panel.note || '',
    from: start + 1,
    to: start + rows.length,
  };
}
Component({
  properties: {
    storageKey: { type: String, value: STORAGE },
    target: {
      type: String,
      value: '',
      observer(id) {
        if (this.readyToDraw) this.navigate(id);
      },
    },
    training: {
      type: Object,
      value: null,
      observer() {
        if (this.readyToDraw && this.data.detail && !this.data.source)
          this.detail(this.data.detail.id, this.data.raceDates?.[this.data.raceIndex]);
      },
    },
  },
  data: {
    groups,
    group: '',
    q: '',
    limit: 24,
    list: [],
    count: 0,
    panels: [],
    source: '',
    detail: null,
    mode: 'single',
    fields: [],
    values: [],
    error: '',
    date: '',
    batch: '',
    recent: [],
  },
  lifetimes: {
    attached() {
      this.readyToDraw = true;
      this.filter();
      if (this.properties.target) this.navigate(this.properties.target);
    },
    ready() {
      this.canPaint = true;
      this.draw();
    },
    detached() {
      this.readyToDraw = false;
    },
  },
  methods: {
    navigate(id) {
      const target = String(id || '')
        .trim()
        .toUpperCase();
      if (M.catalog.some((c) => c.id === target)) this.detail(target);
      else this.home();
    },
    search(e) {
      this.setData({ q: e.detail.value, limit: 24 });
      this.filter();
    },
    group(e) {
      this.setData({ group: e.currentTarget.dataset.key, limit: 24 });
      this.filter();
    },
    more() {
      this.setData({ limit: this.data.limit + 32 });
      this.filter();
    },
    filter() {
      const { group, q, limit } = this.data;
      const filtered = M.catalog.filter(
        (c) =>
          (!group || c.id[0] === group) &&
          [c.id, c.title, c.subtitle, c.note].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
      );
      this.setData({
        list: filtered.slice(0, limit).map(({ id, title, subtitle }) => ({ id, title, subtitle })),
        count: filtered.length,
      });
    },
    home() {
      this.results = [];
      this.setData({ source: '', detail: null, error: '', panels: [] });
      this.filter();
    },
    select(e) {
      this.detail(e.currentTarget.dataset.id);
      wx.pageScrollTo?.({ scrollTop: 0, duration: 120 });
    },
    racePick(e) {
      this.detail(this.data.detail.id, this.data.raceDates[+e.detail.value]);
    },
    detail(id, raceDate) {
      const detail = M.catalog.find((c) => c.id === id);
      if (!detail) return;
      try {
        let state = this.properties.training || {};
        const raceDates =
          detail.sources.some((s) => s.key === 'races') && id.startsWith('H')
            ? Object.keys(state.races || {})
                .sort()
                .reverse()
            : [];
        const raceIndex = Math.max(0, raceDates.indexOf(raceDate));
        if (raceIndex > 0)
          state = {
            ...state,
            races: Object.fromEntries(raceDates.slice(raceIndex).map((day) => [day, state.races[day]])),
          };
        this.setData({ raceDates, raceIndex });
        this.results = M.panels(id, state, read(this.properties.storageKey)).filter((p) => p.data.length);
        this.setData({ detail, source: '', panels: this.results.map((p) => p.title), error: '' });
        if (this.results.length) this.show(0);
      } catch (err) {
        this.results = [];
        this.setData({ detail, source: '', panels: [], error: err.message });
      }
    },
    draw() {
      if (
        !this.canPaint ||
        !this.readyToDraw ||
        !this.results?.length ||
        this.data.source ||
        !this.data.detail
      )
        return;
      const p = this.results[this.data.panel],
        series = this.data.series,
        request = (this.request || 0) + 1;
      if (!p) return;
      this.request = request;
      this.createSelectorQuery()
        .select('#lab-plot')
        .fields({ node: true, size: true })
        .exec(([box]) => {
          if (
            !this.readyToDraw ||
            this.request !== request ||
            this.data.source ||
            this.results?.[this.data.panel] !== p
          )
            return;
          if (!box?.node || !box.width || !box.height) {
            this.setData({ plotError: true });
            return;
          }
          try {
            const canvas = box.node,
              ratio = Math.min(3, wx.getWindowInfo?.().pixelRatio || 2);
            canvas.width = Math.round(box.width * ratio);
            canvas.height = Math.round(box.height * ratio);
            const ctx = canvas.getContext('2d');
            ctx.scale(canvas.width / 320, canvas.height / 200);
            paint(ctx, p, series, M.axes);
          } catch {
            this.setData({ plotError: true });
          }
        });
    },
    show(index) {
      const p = this.results[index];
      const first = p.labels.findIndex((_, i) => p.data.some((row) => Number.isFinite(row[i + 1])));
      this.setData(
        {
          panel: index,
          plotError: false,
          ...renderSeries(p, Math.max(0, first), Math.max(0, p.data.length - pageSize)),
        },
        () => this.draw(),
      );
    },
    panelPick(e) {
      this.show(+e.detail.value);
    },
    seriesPick(e) {
      this.setData(
        {
          plotError: false,
          ...renderSeries(this.results[this.data.panel], +e.detail.value, this.data.offset),
        },
        () => this.draw(),
      );
    },
    turn(e) {
      const next = e.currentTarget.dataset.next;
      const offset =
        next === 'first'
          ? 0
          : next === 'last'
            ? Math.max(0, this.data.count - pageSize)
            : next === 'prev'
              ? Math.max(0, this.data.offset - pageSize)
              : this.data.to;
      this.setData(renderSeries(this.results[this.data.panel], this.data.series, offset));
    },
    inspect(e) {
      const p = this.results[this.data.panel],
        a = p.data[e.currentTarget.dataset.index];
      wx.showModal({
        title: String(a[0]).slice(0, 28),
        content: p.labels.map((label, i) => label + '　' + fmt(a[i + 1]) + ' ' + (p.unit || '')).join('\n'),
        showCancel: false,
      });
    },
    edit(e) {
      const key = e.currentTarget.dataset.key;
      if (key === 'sessions') {
        this.triggerEvent('train');
        return;
      }
      const spec = M.spec(key);
      const fields = spec.slice(1).map(([label, lo, hi, n], i) => ({
        label,
        options: typeof lo === 'string' ? spec[i + 1].slice(1) : null,
        placeholder:
          lo == null
            ? '填写名称'
            : n != null
              ? (n ? '共 ' + n + ' 个数' : '多个读数') + '，空格分隔'
              : lo + ' 至 ' + hi,
      }));
      const single = key === 'goals' || key === 'raceGoal';
      const defaults = key === 'goals' ? [15, 20, 60, 3] : ['', 10];
      const values = fields.map((f, i) =>
        single ? String(this.properties.training?.[key]?.[i] ?? defaults[i]) : f.options?.[0] || '',
      );
      const hints = {
        wellness: '可只填写本次实际测量的指标。',
        labScores: '手动记录 0–100 分。未测项目留空。',
        labPace: '按顺序填写每个完整公里用时，至少两段。',
        effort: '休息日请两项均填 0。',
        labSpeeds: '同一组测量与参考速度按顺序一一对应，至少两次。',
      };
      this.setData({
        source: key,
        sourceTitle: spec[0],
        fields,
        values,
        choice: values.map(() => 0),
        mode: 'single',
        date:
          this.data.detail.id[0] === 'H' && key !== 'races'
            ? this.data.raceDates?.[this.data.raceIndex] || today()
            : today(),
        batch: '',
        error: '',
        hint: E.instructions[key] || hints[key] || '',
        local: !!E.schemas[key],
        allowCSV: !single,
        recent: [],
      });
      this.rows = [];
      if (!single) this.history(key);
      this.reportSamples();
      wx.pageScrollTo?.({ scrollTop: 0, duration: 120 });
    },
    reportSamples() {
      const { source, date } = this.data;
      this.samples = M.captures(this.properties.training || {}, source, date);
      this.setData({ sampleCount: this.samples.length });
    },
    takeSamples() {
      if (!this.samples?.length) return;
      this.changeField({ currentTarget: { dataset: { i: 0 } }, detail: { value: this.samples.join(' ') } });
    },
    history(key) {
      try {
        this.rows = E.schemas[key]
          ? read(this.properties.storageKey).filter((r) => r.key === key)
          : M.entries(this.properties.training?.[key]).map((r) => ({
              ...r,
              id: r.day,
              v: ['races', 'labPace'].includes(key) ? [r.v] : r.v,
            }));
        this.rows.sort((a, b) => b.day.localeCompare(a.day));
        this.setData({
          recent: this.rows
            .slice(0, 40)
            .map((r, i) => ({ i, day: r.day, value: summarize(r.v), editable: r.start == null })),
        });
      } catch (err) {
        this.setData({ error: err.message });
      }
    },
    fill(e) {
      const row = this.rows[+e.currentTarget.dataset.i];
      wx.pageScrollTo?.({ scrollTop: 0, duration: 120 });
      const values = this.data.fields.map((_, i) =>
        Array.isArray(row.v[i]) ? row.v[i].join(' ') : String(row.v[i] ?? ''),
      );
      this.setData({
        date: row.day,
        mode: 'single',
        values,
        choice: this.data.fields.map((f, i) => f.options?.indexOf(values[i]) || 0),
        batch: '',
        error: '',
      });
      this.reportSamples();
    },
    back() {
      this.detail(this.data.detail.id, this.data.raceDates?.[this.data.raceIndex]);
    },
    changeDate(e) {
      this.setData({ date: e.detail.value, error: '' });
      this.reportSamples();
    },
    changeField(e) {
      const i = +e.currentTarget.dataset.i,
        values = this.data.values.slice(),
        v = e.detail.value;
      values[i] = this.data.fields[i].options?.[+v] ?? v;
      const choice = this.data.choice.slice();
      if (this.data.fields[i].options) choice[i] = +v;
      this.setData({ values, choice, error: '' });
    },
    inputCSV(e) {
      this.setData({ batch: e.detail.value, error: '' });
    },
    mode() {
      this.setData({ mode: this.data.mode === 'single' ? 'csv' : 'single', error: '' });
    },
    saveResult(ok) {
      const op = this.pendingSave;
      this.pendingSave = null;
      if (!op || !this.readyToDraw || this.data.detail?.id !== op.id || this.data.source !== op.key) return;
      if (!ok) {
        this.setData({ error: '保存失败，已保留输入，请重试' });
        return;
      }
      this.detail(op.id, op.date);
    },
    commit(key, records, remove = false) {
      if (E.schemas[key]) {
        const scope = storageKey(this.properties.storageKey);
        const all = new Map(read(scope).map((r) => [r.id, r]));
        for (const row of records) {
          if (remove) all.delete(row.id);
          else all.set(row.id, row);
        }
        wx.setStorageSync(scope, Array.from(all.values()));
      } else {
        const single = key === 'raceGoal' || key === 'goals';
        const value = single ? records[0].v : { ...this.properties.training?.[key] };
        if (!single)
          for (const row of records) {
            if (remove) delete value[row.day];
            else value[row.day] = row.v;
          }
        // Parent owns training storage. Sending a snapshot here could overwrite
        // newer logs. Stay on the editor until the parent confirms persistence.
        this.pendingSave = {
          id: this.data.detail.id,
          key,
          date: single
            ? this.data.raceDates?.[this.data.raceIndex]
            : records.length === 1
              ? records[0].day
              : null,
        };
        try {
          this.triggerEvent('save', { [key]: value });
        } catch {
          this.saveResult(false);
        }
        return;
      }
      this.detail(this.data.detail.id, records.length === 1 ? records[0].day : null);
    },
    async save() {
      if (this.pending || this.pendingSave) return;
      this.pending = true;
      try {
        const scope = storageKey(this.properties.storageKey);
        const { source: key, date, mode, batch, values } = this.data;
        const records = mode === 'csv' ? M.parseBatch(key, batch) : [M.validate(key, date, values)];
        const saved = new Set(this.rows.map((r) => r.id));
        const replace = records.filter((r) => saved.has(r.id)).length;
        if (
          (replace || records.length > 1) &&
          !(await confirm('确认保存', '共 ' + records.length + ' 条，将更新 ' + replace + ' 条同项记录。'))
        )
          return;
        if (!this.readyToDraw || this.data.source !== key || storageKey(this.properties.storageKey) !== scope)
          return;
        this.commit(key, records);
        if (E.schemas[key]) toast('已保存 ' + records.length + ' 条');
      } catch (err) {
        this.setData({ error: err.message || '保存失败，请检查本机空间' });
      } finally {
        this.pending = false;
      }
    },
    async remove(e) {
      if (this.pending || this.pendingSave) return;
      const scope = this.properties.storageKey;
      const { source: key } = this.data,
        row = this.rows[e.currentTarget.dataset.i];
      if (!row || !(await confirm('删除这条记录？', row.day + ' · ' + summarize(row.v)))) return;
      if (
        !this.readyToDraw ||
        this.pendingSave ||
        this.properties.storageKey !== scope ||
        this.data.source !== key ||
        this.rows[e.currentTarget.dataset.i] !== row
      )
        return;
      try {
        this.commit(key, [row], true);
      } catch (err) {
        this.setData({ error: err.message || '删除失败' });
      }
    },
  },
});
