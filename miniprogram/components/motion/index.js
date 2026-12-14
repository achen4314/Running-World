const E = require('../../engine');
const { frameBox, draw } = require('./character');
const vision = require('./vision');
const options = E.motionOptions;
const labels = options.map((o) => o.name);
const front = (v) => (v === 'frontal' ? '正面' : v === 'oblique' ? '斜侧' : '侧面');
const seconds = (ms) => (ms / 1000).toFixed(1);
const views = ['auto', 'sagittal', 'frontal', 'oblique'];
const targetIndex = (key) => {
  const i = options.findIndex((o) => o.id === key);
  return i >= 0
    ? i
    : key === 'strength'
      ? options.findIndex((o) => o.id === 'press')
      : key === 'test'
        ? 1
        : 0;
};
const empty = {
  report: null,
  chart: null,
  summary: '',
  error: '',
  saved: false,
  playing: false,
  start: false,
  origin: '',
  time: '0.0',
  duration: '0.0',
  progress: 0,
  clip: '',
  showClip: false,
};
Component({
  properties: {
    target: {
      type: String,
      value: 'run',
      observer(key) {
        if (this.active) this.select(targetIndex(key), key === 'import');
      },
    },
  },
  data: {
    ...empty,
    options: labels,
    presets: E.motionPresets,
    testIndex: 0,
    preset: 1,
    option: options[0],
    angle: '侧面',
    views: ['自动判断', '侧面', '正面', '斜侧'],
    viewIndex: 0,
    height: '172',
    fps: '30',
    loading: false,
    detecting: false,
    percent: 0,
    slow: false,
  },
  lifetimes: {
    attached() {
      this.active = true;
      this.select(targetIndex(this.data.target), this.data.target === 'import');
    },
    ready() {
      this.readyToDraw = true;
      this.canvasSetup();
    },
    detached() {
      this.active = false;
      this.cancelVideo();
      this.stop();
      this.frames = null;
      this.stage = null;
    },
  },
  pageLifetimes: {
    hide() {
      this.pause();
      if (this.data.showClip) this.setData({ showClip: false });
      if (this.videoJob) this.cancelVideo();
    },
  },
  methods: {
    select(index, showImport = false) {
      this.cancelVideo();
      const option = options[index] || options[0];
      this.setData({ testIndex: index, option, angle: front(option.view), viewIndex: 0 });
      if (showImport) this.clear();
      else this.demo();
    },
    project(e) {
      this.select(+e.detail.value, this.data.target === 'import');
    },
    preset(e) {
      this.setData({ preset: +e.detail.value });
      this.demo();
    },
    field(e) {
      this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    view(e) {
      this.setData({ viewIndex: +e.detail.value });
    },
    clear() {
      this.stop();
      this.frames = null;
      this.stage = null;
      this.elapsed = 0;
      this.setData(empty);
    },
    demo() {
      this.clear();
      try {
        const id = this.data.option.id;
        const session = E.motionSession(id, this.data.preset, +this.data.height);
        this.frames = session.frames;
        this.length = this.frames[this.frames.length - 1].t - this.frames[0].t;
        this.show(session, '示例 · 合成动作');
        this.setData({ start: true, duration: seconds(this.length) }, () => this.canvasSetup());
      } catch (e) {
        this.setData({ error: e.message });
      }
    },
    show(session, origin) {
      const { report, chart, summary } = session;
      this.setData({ report, chart, summary, origin, angle: front(report.view), saved: false, error: '' });
    },
    canvasSetup() {
      if (!this.active || !this.readyToDraw || !this.frames) return;
      const frames = this.frames;
      this.createSelectorQuery()
        .select('.stage')
        .fields({ node: true, size: true })
        .exec((rows) => {
          if (!this.active || this.frames !== frames) return;
          const rect = rows && rows[0];
          if (!rect || !rect.node || !rect.width || !rect.height) return;
          const canvas = rect.node,
            w = rect.width,
            h = rect.height;
          const ratio = Math.min(2, wx.getWindowInfo ? wx.getWindowInfo().pixelRatio || 1 : 1);
          canvas.width = Math.round(w * ratio);
          canvas.height = Math.round(h * ratio);
          const c = canvas.getContext('2d');
          c.scale(ratio, ratio);
          this.stage = { c, w, h, box: frameBox(frames, w, h) };
          this.resume();
        });
    },
    paint() {
      if (!this.stage || !this.frames) return;
      const { c, w, h, box } = this.stage;
      draw(
        c,
        w,
        h,
        box,
        E.motionSample(this.frames, this.elapsed),
        this.data.option.id,
        this.data.report.view === 'frontal',
      );
    },
    stop() {
      clearInterval(this.timer);
      this.timer = null;
    },
    pause() {
      this.stop();
      if (this.active) this.setData({ playing: false });
    },
    resume() {
      if (!this.stage || !this.length) return;
      this.stop();
      this.setData({ playing: true });
      let last = Date.now(),
        redraw = 0;
      this.paint();
      this.timer = setInterval(() => {
        const now = Date.now();
        this.elapsed = (this.elapsed + (now - last) * (this.data.slow ? 0.5 : 1)) % this.length;
        last = now;
        this.paint();
        if (now - redraw > 150) {
          this.setData({
            progress: Math.round((this.elapsed / this.length) * 1000),
            time: seconds(this.elapsed),
          });
          redraw = now;
        }
      }, 50);
    },
    toggle() {
      this.data.playing ? this.pause() : this.resume();
    },
    slow() {
      this.setData({ slow: !this.data.slow });
    },
    scrub(e) {
      this.pause();
      this.elapsed = (this.length * e.detail.value) / 1000;
      this.paint();
      this.setData({ progress: e.detail.value, time: seconds(this.elapsed) });
    },
    cancelVideo() {
      this.videoToken = null;
      if (this.videoJob) this.videoJob.cancel();
      this.videoJob = null;
      if (this.active) this.setData({ loading: false, detecting: false, percent: 0 });
    },
    reviewClip() {
      if (this.data.clip) this.setData({ showClip: !this.data.showClip });
    },
    chooseVideo(e) {
      if (this.data.loading) return;
      if (!vision.available(wx)) return this.setData({ error: vision.unsupported });
      const { option, viewIndex, height } = this.data;
      if (!(+height >= 60 && +height <= 250)) return this.setData({ error: '身高需在 60 至 250 cm' });
      this.pause();
      const token = (this.videoToken = {});
      const current = () => this.active && this.videoToken === token;
      this.setData({ loading: true, error: '', percent: 0 });
      wx.chooseMedia({
        count: 1,
        mediaType: ['video'],
        sourceType: [e.currentTarget.dataset.from],
        camera: 'back',
        maxDuration: 30,
        sizeType: ['original'],
        fail: (err) => {
          if (!current()) return;
          this.cancelVideo();
          if (!/cancel/i.test(err.errMsg || '')) this.setData({ error: '请选择视频，或检查微信媒体权限' });
        },
        success: async (response) => {
          if (!current()) return;
          this.clear();
          this.setData({ detecting: true });
          try {
            const job = vision.videoTask(wx, response.tempFiles?.[0], option.id, (percent) => {
              if (current()) this.setData({ percent });
            });
            this.videoJob = job;
            const { frames, meta, coverage } = await job.run();
            if (!current()) return;
            const result = E.motionImport(
              JSON.stringify({ frames, meta }),
              'video.json',
              option.id,
              +height,
              views[viewIndex],
            );
            result.report.method = 'visionkit';
            result.report.coverage = coverage;
            this.setData({ clip: response.tempFiles[0].tempFilePath });
            this.show(result, '微信视频识别 · 有效帧 ' + coverage + '%');
          } catch (err) {
            if (current()) this.setData({ error: err.message || '视频分析中断，请更换片段或导入动捕文件' });
          } finally {
            if (current()) this.cancelVideo();
          }
        },
      });
    },
    pickFile() {
      if (this.data.loading) return;
      this.pause();
      this.setData({ loading: true, error: '' });
      const fail = (message) => {
        if (this.active) this.setData({ loading: false, error: message });
      };
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['json', 'csv', 'JSON', 'CSV'],
        fail: (e) => fail(/cancel/.test(e.errMsg || '') ? '' : '无法打开文件，请从聊天中选择 JSON 或 CSV'),
        success: (r) => {
          if (!this.active) return;
          const f = r.tempFiles && r.tempFiles[0];
          if (!f || !f.path) return fail('未选择动捕文件');
          if (f.size > 6 * 1024 * 1024) return fail('请选择 6 MB 内的动捕片段');
          wx.getFileSystemManager().readFile({
            filePath: f.path,
            encoding: 'utf8',
            fail: () => fail('文件读取失败，请重新选择'),
            success: (file) => {
              if (!this.active) return;
              const { height, option, viewIndex, fps } = this.data;
              try {
                this.clear();
                const s = E.motionImport(file.data, f.name || '', option.id, +height, views[viewIndex], +fps);
                this.show(s, s.report.source === 'demo' ? '示例文件 · 仅预览' : s.detected);
                this.setData({ loading: false });
              } catch (e) {
                fail(e.message || '请核对文件格式与测试项目');
              }
            },
          });
        },
      });
    },
    save() {
      const r = this.data.report;
      if (!r || this.pendingSave === r || this.data.saved || r.source !== 'import') return;
      const at = Date.now();
      this.pendingSave = r;
      this.triggerEvent('finish', { ...r, id: 'pose-' + at.toString(36), day: E.localDay(at), at });
    },
    saveResult(ok) {
      const report = this.pendingSave;
      this.pendingSave = null;
      if (report && report === this.data.report) this.setData({ saved: ok === true });
    },
  },
});
