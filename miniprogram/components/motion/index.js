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
// Only allow enumerated technical data. No raw errors, media or coordinates.
function faultText(d) {
  if (
    !d ||
    !['local33', 'visionkit'].includes(d.engine) ||
    !Number.isFinite(d.seconds) ||
    d.seconds < 0 ||
    d.seconds > 31 ||
    !Number.isInteger(d.seen) ||
    !Number.isInteger(d.valid) ||
    d.valid < 0 ||
    d.valid > d.seen ||
    d.seen > 7501
  )
    return '';
  const tags = {
    partial: '局部重叠',
    switch: '位置突变',
    crowded: '候选过多',
    unverified: '定位不稳',
    gap: '跟踪中断',
    multiple: '疑似多人',
    ambiguous: '待确认',
  };
  if (!Object.prototype.hasOwnProperty.call(tags, d.tag)) return '';
  return (
    (d.engine === 'local33' ? '本机 33 点' : '微信识别') +
    ' · ' +
    tags[d.tag] +
    ' · 约 ' +
    d.seconds.toFixed(2) +
    ' 秒 · 已读 ' +
    d.seen +
    ' 帧 · 有效 ' +
    d.valid +
    ' 帧'
  );
}
const empty = {
  rangeText: '',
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
    choosing: false,
    importing: false,
    canRetry: false,
    canReview: false,
    preferLocal: false,
    checking: false,
    checkStatus: '',
    previousFault: '',
    diagnostic: '',
    altPicker: false,
    stage: '',
    percent: 0,
    slow: false,
  },
  lifetimes: {
    attached() {
      this.active = true;
      this.hidden = false;
      this.engineChoices = Object.create(null);
      try {
        const pages = getCurrentPages();
        this.faultKey = pages[pages.length - 1].storageKey('running-world-video-fault');
        const d = wx.getStorageSync(this.faultKey);
        const age = Date.now() - d?.at;
        if (age >= 0 && age < 86400000) this.setData({ previousFault: faultText(d) });
        else if (d) wx.removeStorageSync(this.faultKey);
      } catch {}
      this.setData({
        hasLocal: !!vision.supportsLocal?.(wx),
        hasAltPicker: typeof wx.chooseVideo === 'function' && typeof wx.chooseMedia === 'function',
      });
      this.select(targetIndex(this.data.target), this.data.target === 'import');
    },
    ready() {
      this.readyToDraw = true;
      this.canvasSetup();
    },
    detached() {
      this.active = false;
      this.segment = null;
      this.videoFile = null;
      this.cancelVideo();
      this.stop();
      this.frames = null;
      this.stage = null;
    },
  },
  pageLifetimes: {
    hide() {
      this.hidden = true;
      this.pause();
      if (this.data.showClip) this.setData({ showClip: false });
      // Opening the native picker may hide this page. Keep its callback alive.
      clearTimeout(this.pickTimer);
      if (this.videoJob) this.cancelVideo();
    },
    show() {
      this.hidden = false;
      const token = this.videoToken;
      if (!token || !this.data.choosing) return;
      if (token.file) return this.analyzeVideo(token.file);
      this.watchPicker(token);
    },
  },
  methods: {
    select(index, showImport = false) {
      this.videoFile = null;
      this.cancelVideo();
      const option = options[index] || options[0];
      // Remember a deliberate choice for this exercise in this component only.
      const preferLocal = this.data.hasLocal && (this.engineChoices[option.id] ?? option.id === 'run');
      this.setData({ testIndex: index, option, angle: front(option.view), viewIndex: 0, preferLocal });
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
    clearFault() {
      try {
        if (this.faultKey) wx.removeStorageSync(this.faultKey);
      } catch {}
      this.setData({ previousFault: '' });
    },
    rememberFault(details) {
      const text = faultText(details);
      if (!text) return;
      this.setData({ previousFault: text });
      const { engine, tag, seconds, seen, valid } = details;
      try {
        if (this.faultKey)
          wx.setStorageSync(this.faultKey, { engine, tag, seconds, seen, valid, at: Date.now() });
      } catch {}
    },
    clear() {
      this.segment = null;
      this.videoFile = null;
      this.setData({ canRetry: false, canReview: false, altPicker: false, diagnostic: '' });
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
      if (this.hidden || this.data.loading || !this.stage || !this.length) return;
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
      clearTimeout(this.pickTimer);
      if (this.videoJob) this.videoJob.cancel();
      this.videoJob = null;
      if (this.active)
        this.setData({
          loading: false,
          detecting: false,
          checking: false,
          choosing: false,
          importing: false,
          percent: 0,
          stage: '',
          canRetry: !!this.videoFile,
          canReview: !!this.videoFile && this.data.canReview,
          altPicker: false,
        });
    },
    reviewClip() {
      if (this.data.clip) this.setData({ showClip: !this.data.showClip });
    },
    watchPicker(token) {
      clearTimeout(this.pickTimer);
      // This clock only runs while the page is visible, never in the album.
      this.pickTimer = setTimeout(
        () => {
          if (this.hidden || this.videoToken !== token || token.file) return;
          if (token.importing) {
            this.cancelVideo();
            this.setData({ error: token.reading ? '读取动捕文件超时，请重试' : '未收到动捕文件，请重试' });
          } else this.pickFailed(token, { errMsg: 'timeout' });
        },
        token.reading ? 15000 : 90000,
      );
    },
    pickFailed(token, err) {
      if (this.videoToken !== token || !this.active || token.file) return;
      const msg = String(err?.errMsg || '');
      // A failed replacement must not present the previous clip as the new one.
      if (!/cancel/i.test(msg)) {
        this.videoFile = this.segment = null;
        this.setData({ rangeText: '' });
      }
      this.cancelVideo();
      if (/cancel/i.test(msg)) return;
      const denied = /auth|denied|permission|privacy/i.test(msg);
      const error = denied
        ? '请检查微信相册或相机权限'
        : /timeout|超时/i.test(msg)
          ? '微信未读到视频，请先在相册下载原片再重试'
          : '视频未读入，请检查原片是否保存在本机';
      this.setData({ error, altPicker: !denied && !token.alternate && typeof wx.chooseVideo === 'function' });
    },
    chooseVideo(e) {
      if (this.data.loading) return;
      if (!vision.available(wx)) return this.setData({ error: vision.unsupported });
      if (!(+this.data.height >= 60 && +this.data.height <= 250))
        return this.setData({ error: '身高需在 60 至 250 cm' });
      this.pause();
      const from = e.currentTarget.dataset.from;
      const alternate = from === 'compat' || typeof wx.chooseMedia !== 'function';
      const sourceType = [from === 'camera' ? 'camera' : 'album'];
      const token = (this.videoToken = { alternate });
      this.setData({
        loading: true,
        choosing: true,
        stage: from === 'camera' ? '正在打开相机' : '正在读取相册',
        error: '',
        diagnostic: '',
        showClip: false,
        altPicker: false,
        percent: 0,
      });
      this.watchPicker(token);
      const fail = (err) => this.pickFailed(token, err);
      const success = (response) => {
        if (!this.active || token !== this.videoToken || token.file) return;
        const file = response?.tempFiles?.[0] || response;
        if (!file?.tempFilePath) return fail({});
        clearTimeout(this.pickTimer);
        token.file = file;
        // Some clients return the file before the native picker dismisses.
        if (!this.hidden) return this.analyzeVideo(file);
      };
      const common = { sourceType, camera: 'back', maxDuration: 30, success, fail };
      try {
        const request = alternate
          ? wx.chooseVideo({ ...common, compressed: false })
          : wx.chooseMedia({ ...common, count: 1, mediaType: ['video'], sizeType: ['original'] });
        if (typeof request?.then === 'function') request.then((r) => r && success(r), fail);
      } catch (err) {
        fail(err);
      }
    },
    async checkDevice() {
      if (!this.active || this.data.loading || !this.data.hasLocal) return;
      this.pause();
      const token = (this.videoToken = {});
      const current = () => this.active && token === this.videoToken;
      this.setData({ checking: true, checkStatus: '', stage: '准备自检', loading: true, showClip: false });
      try {
        this.videoJob = vision.checkLocal(wx, (text) => {
          if (current()) this.setData({ stage: text });
        });
        const engine = await this.videoJob.run();
        if (current()) this.setData({ checkStatus: '已通过 · ' + engine + '，两项运算正常。' });
      } catch (e) {
        if (current())
          this.setData({
            checkStatus:
              e.modelStep || e.code === 'check_timeout' ? e.message : '设备自检未完成，请检查微信版本',
          });
      } finally {
        if (current()) this.cancelVideo();
      }
    },
    localMode(e) {
      if (!this.active || this.data.loading || !this.data.hasLocal) return;
      const preferLocal = !!e.detail.value;
      this.engineChoices[this.data.option.id] = preferLocal;
      this.setData({ preferLocal });
    },
    retryVideo() {
      if (this.data.canReview && this.data.preferLocal) return;
      return this.reprocess(false);
    },
    reviewVideo() {
      if (!this.data.canReview || !this.data.hasLocal) return;
      return this.reprocess(true);
    },
    reprocess(review) {
      if (!this.active || this.hidden || this.data.loading || !this.videoFile) return;
      if (!(+this.data.height >= 60 && +this.data.height <= 250))
        return this.setData({ error: '身高需在 60 至 250 cm', diagnostic: '' });
      return this.analyzeVideo(this.videoFile, review);
    },
    async analyzeVideo(file, review = false) {
      const { option, viewIndex, height, preferLocal } = this.data;
      const token = (this.videoToken = {});
      const current = () => this.active && token === this.videoToken;
      this.clear();
      this.videoFile = file;
      this.setData({
        loading: true,
        choosing: false,
        detecting: true,
        canReview: review,
        percent: 0,
        stage: review ? '正在从头复核视频' : '正在读取视频信息',
        diagnostic: '',
      });
      try {
        const job = vision.videoTask(
          wx,
          file,
          option.id,
          (percent, stage) => {
            if (current()) this.setData({ percent, stage });
          },
          review || preferLocal,
          true,
        );
        this.videoJob = job;
        const analysis = await job.run();
        if (!current()) return;
        this.finishAnalysis(analysis, file, option, height, viewIndex);
      } catch (err) {
        if (current()) {
          if (['unsupported', 'permission', 'duration', 'path'].includes(err.code)) this.videoFile = null;
          // Only an explicit tap may start a fresh local pass after a native
          // person-count rejection. A local model rejection stays terminal.
          this.rememberFault(err.details);
          const part = err.segment;
          const rangeText = part
            ? (part.from / 1000).toFixed(2) + '–' + (part.to / 1000).toFixed(2) + ' 秒'
            : '';
          this.segment = part || null;
          const canReview =
            this.data.hasLocal &&
            this.videoJob?.engine?.() === 'visionkit' &&
            ['multiple', 'ambiguous'].includes(err.code);
          this.setData({
            canReview,
            rangeText,
            error: err.message || '视频分析中断，请重试',
            diagnostic: this.videoJob?.diagnostic?.() || '',
          });
        }
      } finally {
        if (current()) this.cancelVideo();
      }
    },
    useSegment() {
      if (!this.active || this.hidden || this.data.loading || !this.segment || !this.videoFile) return;
      const { option, height, viewIndex, rangeText } = this.data;
      try {
        this.finishAnalysis(this.segment, this.videoFile, option, height, viewIndex, rangeText);
        this.setData({ canRetry: false });
      } catch (e) {
        this.setData({ error: e.message || '片段分析失败' });
      }
    },
    finishAnalysis({ frames, meta, coverage }, file, option, height, viewIndex, range = '') {
      const result = E.motionImport(
        JSON.stringify({ frames, meta }),
        'video.json',
        option.id,
        +height,
        views[viewIndex],
      );
      result.report.method = meta.local33 ? 'local33' : 'visionkit';
      result.report.coverage = coverage;
      if (meta.engine) result.report.engine = meta.engine;
      if (meta.compatible) result.report.converted = true;
      if (range) result.report.label += ' · 片段 ' + range;
      this.segment = null;
      this.videoFile = null;
      this.clearFault();
      this.setData({ clip: file.tempFilePath, canReview: false, rangeText: '', diagnostic: '' });
      this.show(
        result,
        (meta.local33 ? '本机 33 点' : '微信视频识别') +
          (meta.compatible ? ' · 已转码' : '') +
          ' · 有效帧 ' +
          coverage +
          '%',
      );
    },
    pickFile() {
      if (!this.active || this.data.loading) return;
      this.pause();
      // File, album and camera selection share one ownership token. A canceled
      // file read must never overwrite a newer video or a different exercise.
      const token = (this.videoToken = { importing: true });
      const { height, option, viewIndex, fps } = this.data;
      const current = () => this.active && this.videoToken === token;
      this.setData({
        loading: true,
        choosing: true,
        importing: true,
        showClip: false,
        error: '',
        stage: '正在选择动捕文件',
        diagnostic: '',
      });
      this.watchPicker(token);
      const fail = (message) => {
        if (!current()) return;
        this.cancelVideo();
        this.setData({ error: message });
      };
      const pickFailed = (e) => {
        if (!token.reading)
          fail(/cancel/i.test(e?.errMsg || '') ? '' : '无法打开文件，请从聊天中选择 JSON 或 CSV');
      };
      const selected = (response) => {
        if (!current() || token.reading) return;
        const f = response?.tempFiles?.[0];
        if (!f?.path) return fail('未选择动捕文件');
        if (f.size > 6 * 1024 * 1024) return fail('请选择 6 MB 内的动捕片段');
        token.reading = true;
        this.watchPicker(token);
        this.setData({ stage: '正在读取动捕文件' });
        const readFailed = () => fail('文件读取失败，请重新选择');
        const loaded = (file) => {
          if (!current()) return;
          if (typeof file?.data !== 'string') return readFailed();
          if (file.data.length > 6 * 1024 * 1024) return fail('请选择 6 MB 内的动捕片段');
          try {
            const result = E.motionImport(
              file.data,
              f.name || '',
              option.id,
              +height,
              views[viewIndex],
              +fps,
            );
            this.cancelVideo();
            this.clear();
            this.show(result, result.report.source === 'demo' ? '示例文件 · 仅预览' : result.detected);
          } catch (e) {
            fail(e.message || '请核对文件格式与测试项目');
          }
        };
        try {
          const op = wx
            .getFileSystemManager()
            .readFile({ filePath: f.path, encoding: 'utf8', fail: readFailed, success: loaded });
          if (typeof op?.then === 'function') op.then((r) => r && loaded(r), readFailed);
        } catch {
          readFailed();
        }
      };
      try {
        const op = wx.chooseMessageFile({
          count: 1,
          type: 'file',
          extension: ['json', 'csv', 'JSON', 'CSV'],
          fail: pickFailed,
          success: selected,
        });
        if (typeof op?.then === 'function') op.then((r) => r && selected(r), pickFailed);
      } catch (e) {
        pickFailed(e);
      }
    },
    save() {
      const r = this.data.report;
      if (this.data.loading || !r || this.pendingSave === r || this.data.saved || r.source !== 'import')
        return;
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
