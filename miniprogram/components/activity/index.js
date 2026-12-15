const E = require('../../engine');
const records = require('./records');
const heart = require('./heart');
const clock = (t) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((v) => String(v).padStart(2, '0')).join(':');
const getTime = (t) => [t.getHours(), t.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':');
const idle = { preview: null, error: '', saved: false };
Component({
  data: {
    ...idle,
    modes: ['导入文件', '手动记录', '心率带'],
    mode: 0,
    day: '',
    today: '',
    time: '',
    name: '跑步',
    km: '',
    min: '',
    sec: '',
    hr: '',
    busy: false,
    phase: '',
    devices: [],
    live: '—',
    elapsed: '00:00:00',
  },
  lifetimes: {
    attached() {
      this.active = true;
      const now = new Date(),
        day = E.localDay(now.getTime());
      this.setData({ day, today: day, time: getTime(now) });
    },
    detached() {
      this.active = false;
      this.selection = null;
      clearTimeout(this.readTimer);
      this.stop();
    },
  },
  pageLifetimes: {
    hide() {
      this.stop();
    },
  },
  methods: {
    mode(e) {
      const mode = +e.currentTarget.dataset.mode;
      if (this.data.busy || this.monitor || mode === this.data.mode) return;
      this.record = null;
      this.setData({ ...idle, mode });
    },
    field(e) {
      this.record = null;
      this.setData({ ...idle, [e.currentTarget.dataset.field]: e.detail.value });
    },
    issue(error) {
      if (this.active) this.setData({ error });
    },
    show(record) {
      const { activity: a, streams, notice } = record;
      const when = new Date(a.at);
      const preview = {
        name: a.name,
        at: E.localDay(a.at) + ' ' + getTime(when),
        km: +a.km.toFixed(3),
        hasDistance: a.distanceRecorded ?? a.km > 0,
        duration: clock(a.seconds),
        hr: a.hr,
        channels: streams.map((s) => s.v[0]).join(' · '),
        splits: a.splits.length,
        notice,
      };
      this.record = { activity: a, streams };
      this.setData({ ...idle, preview });
    },
    check() {
      try {
        this.show(records.manual(this.data));
      } catch (e) {
        this.issue(e.message);
      }
    },
    cancelPick() {
      if (!this.selection) return;
      this.selection = null;
      clearTimeout(this.readTimer);
      this.setData({ busy: false, error: '' });
    },
    pick() {
      if (this.data.busy) return;
      const token = (this.selection = {});
      this.setData({ busy: true, error: '' });
      const current = () => this.active && this.selection === token;
      const done = (error = '') => {
        if (!current()) return;
        clearTimeout(this.readTimer);
        this.selection = null;
        this.setData({ busy: false, error });
      };
      const readFailed = () => done('文件读取失败，请重新选择');
      const selected = (r) => {
        if (!current() || token.reading) return;
        token.reading = true;
        this.record = null;
        this.setData(idle);
        const f = r?.tempFiles?.[0];
        if (!f?.path || !f.name) return done('没有找到活动文件');
        if (f.size > 16 * 1024 * 1024) return done('请选择 16 MB 以内的文件');
        if (!/\.(fit|gpx|tcx)$/i.test(f.name)) return done('请选择 FIT、GPX 或 TCX');
        this.readTimer = setTimeout(() => done('文件读取超时，请重新选择'), 30000);
        try {
          wx.getFileSystemManager().readFile({
            filePath: f.path,
            ...(/\.fit$/i.test(f.name) ? {} : { encoding: 'utf8' }),
            fail: readFailed,
            success: (res) => {
              if (!current()) return;
              try {
                this.show(records.fromFile(res.data, f.name));
                done();
              } catch (e) {
                done(e instanceof RangeError ? '文件不完整，请重新导出' : e.message || '请核对文件格式');
              }
            },
          });
        } catch {
          readFailed();
        }
      };
      const fail = (e) => {
        if (!token.reading) done(/cancel/i.test(e?.errMsg || '') ? '' : '请从微信聊天中选择活动文件');
      };
      try {
        wx.chooseMessageFile({
          count: 1,
          type: 'file',
          extension: ['fit', 'gpx', 'tcx', 'FIT', 'GPX', 'TCX'],
          success: selected,
          fail,
        });
      } catch {
        fail();
      }
    },
    scan() {
      if (this.monitor) return;
      this.record = null;
      const points = [];
      this.setData({ ...idle, phase: '正在搜索', devices: [], live: '—', elapsed: '00:00:00' });
      this.monitor = heart.start({
        found: (names) =>
          this.setData({ devices: names.map((name, index) => ({ index, name })), phase: '选择心率带' }),
        ready: () => {
          if (!points.length) this.setData({ phase: '等待心率' });
        },
        issue: (m) => this.issue(m),
        sample: (p) => {
          if (points.length && p.t <= points[points.length - 1].t) return;
          points.push(p);
          this.setData({
            live: p.hr,
            elapsed: clock(Math.floor((p.t - points[0].t) / 1000)),
            phase: '记录中',
            error: '',
          });
          if (points.length >= 86400) this.stop();
        },
        end: (message) => {
          this.monitor = null;
          if (!this.active) return;
          this.setData({ devices: [], phase: '' });
          if (points.length) {
            try {
              this.show(records.sensor(points));
            } catch (e) {
              return this.issue(e.message);
            }
          }
          this.issue(message);
        },
      });
      this.monitor.scan();
    },
    connect(e) {
      if (!this.monitor) return;
      this.setData({ devices: [], phase: '连接中' });
      this.monitor.connect(+e.currentTarget.dataset.index);
    },
    stop() {
      if (this.monitor) this.monitor.close();
    },
    save() {
      if (
        !this.record ||
        this.pendingSave === this.record ||
        this.data.saved ||
        this.data.busy ||
        this.monitor
      )
        return;
      this.pendingSave = this.record;
      this.triggerEvent('finish', this.record);
    },
    saveResult(ok) {
      const record = this.pendingSave;
      this.pendingSave = null;
      if (record && record === this.record) this.setData({ saved: ok === true });
    },
  },
});
