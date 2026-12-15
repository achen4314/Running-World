const { tracker, projection } = require('./tracker');
const { localDay } = require('../../engine');
const idle = {
  phase: 'idle',
  cameras: [],
  error: '',
  settings: false,
  status: '',
  feedback: '',
  ring: null,
  ready: false,
  fps: 0,
  result: null,
  saved: false,
  width: 510,
  height: 680,
};
const unsupported = '当前环境无法读取实时帧，请在手机微信中使用，或改用视频标记';
const denied = '请允许微信和小程序使用相机';
Component({
  data: { ...idle, diameter: '' },
  lifetimes: {
    attached() {
      this.alive = true;
      this.serial = 0;
    },
    detached() {
      this.alive = false;
      this.release();
    },
  },
  pageLifetimes: {
    hide() {
      if (this.running) this.exit('相机已关闭，返回后请重新点选');
    },
  },
  methods: {
    edit(e) {
      if (!this.running) this.setData({ diameter: e.detail.value.trim(), error: '' });
    },
    release() {
      this.running = false;
      this.serial++;
      clearInterval(this.watch);
      this.watch = null;
      const listener = this.listener;
      this.listener = null;
      this.track = null;
      this.geometry = null;
      if (listener)
        try {
          listener.stop();
        } catch {}
    },
    exit(error = '', settings = false) {
      this.release();
      if (this.alive) this.setData({ ...idle, error, settings });
    },
    close() {
      this.exit();
    },
    reset() {
      this.exit();
    },
    permissions() {
      if (wx.openSetting) wx.openSetting({});
    },
    open() {
      if (!this.alive || this.running) return;
      const input = this.data.diameter;
      if (!/^\d{1,2}(\.\d{1,2})?$/.test(input) || +input < 10 || +input > 80)
        return this.setData({ error: '请填写实测外径，范围 10–80 cm' });
      if (typeof wx.createCameraContext !== 'function' || typeof wx.authorize !== 'function')
        return this.exit(unsupported);
      this.cm = +input;
      this.running = true;
      const id = ++this.serial;
      this.setData({ ...idle, phase: 'asking' });
      const asking = () => this.running && id === this.serial && this.data.phase === 'asking';
      const fail = () => {
        if (asking()) this.exit(denied, true);
      };
      const success = () => {
        if (!asking()) return;
        this.lastFrame = Date.now();
        this.setData({ phase: 'preview', cameras: [{ id }], status: '正在打开后置相机…' });
      };
      const requested = Date.now();
      this.watch = setInterval(() => {
        if (id !== this.serial) return;
        if (asking()) {
          if (Date.now() - requested >= 30000) this.exit('相机授权未返回，请重试', true);
        } else if (Date.now() - this.lastFrame > (this.track ? 2000 : 8000)) {
          this.exit('未收到相机画面，请确认权限并使用手机微信', true);
        }
      }, 500);
      try {
        const pending = wx.authorize({ scope: 'scope.camera', success, fail });
        if (typeof pending?.then === 'function') pending.then(success, fail);
      } catch {
        if (asking()) this.exit('无法发起相机授权，请重试', true);
      }
    },
    isCurrent(e) {
      const id = e?.currentTarget?.dataset?.session;
      return this.running && (id == null || Number(id) === this.serial);
    },
    init(e) {
      if (!this.isCurrent(e)) return;
      if (this.listener || this.data.phase !== 'preview') return;
      const id = this.serial;
      try {
        const camera = wx.createCameraContext();
        if (!camera || !camera.onCameraFrame) return this.exit(unsupported);
        this.listener = camera.onCameraFrame((frame) => {
          if (id !== this.serial) return;
          const t = Date.now();
          this.lastFrame = t;
          try {
            if (!this.track) {
              this.track = tracker(frame, this.cm);
              const { w, h } = this.track;
              const scale = Math.min(580 / w, 700 / h);
              this.setData({ width: Math.round(scale * w), height: Math.round(scale * h) });
            }
            const view = this.track.step(frame, t);
            if (!view) return;
            if (view.done) return this.finish();
            const { point, ...display } = view;
            const data = { ...display, ring: point && this.geometry ? this.geometry.ring(point) : null };
            if (Object.keys(data).some((k) => data[k] !== this.data[k])) this.setData(data);
          } catch (e) {
            this.exit(e.message || '取景中断，请重新拍摄');
          }
        });
        this.listener.start({
          fail: () => {
            if (id === this.serial) this.exit(unsupported);
          },
        });
      } catch {
        this.exit(unsupported);
      }
    },
    stopped(e) {
      if (this.isCurrent(e)) this.exit('相机已停止，请重新打开');
    },
    failed(e) {
      if (this.isCurrent(e)) this.exit('无法打开相机，请确认权限或关闭占用相机的应用', true);
    },
    select(e) {
      if (!this.isCurrent(e) || !this.track || this.data.phase !== 'preview') return;
      const track = this.track;
      const touch = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
      if (!touch) return;
      const { clientX, clientY } = touch;
      if (!Number.isFinite(clientX + clientY)) return;
      const request = (this.selection = {});
      this.createSelectorQuery()
        .select('.native')
        .boundingClientRect((rect) => {
          if (
            this.selection !== request ||
            !rect ||
            !rect.width ||
            !rect.height ||
            this.track !== track ||
            this.data.phase !== 'preview'
          )
            return;
          this.geometry = projection(rect, track.w, track.h);
          track.select(this.geometry.point(clientX, clientY));
          this.setData({ ready: false, ring: null, status: '正在定位外缘…' });
        })
        .exec();
    },
    start() {
      if (!this.track || this.data.phase !== 'preview' || !this.data.ready || !this.track.start(Date.now()))
        return;
      this.setData({ phase: 'count', ready: false, feedback: '3 秒后开始' });
    },
    finish() {
      if (!this.track || this.data.phase !== 'record') return;
      try {
        const result = this.track.finish();
        this.release();
        this.setData({ ...idle, phase: 'review', result });
      } catch (e) {
        this.exit(e.message);
      }
    },
    save() {
      const { result, saved } = this.data;
      if (!result || this.pendingSave === result || saved) return;
      const at = Date.now();
      this.pendingSave = result;
      this.triggerEvent('finish', { ...result, day: localDay(at), at, id: 'plate-' + at.toString(36) });
    },
    saveResult(ok) {
      const result = this.pendingSave;
      this.pendingSave = null;
      if (result && result === this.data.result) this.setData({ saved: ok === true });
    },
  },
});
