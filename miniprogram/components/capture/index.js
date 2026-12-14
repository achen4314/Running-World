const { profiles, measure } = require('./measure');
const toast = (title) => wx.showToast({ title, icon: 'none' });
const sec = (ms) => (ms / 1000).toFixed(3);
const emptyMarks = () => ({
  a: null,
  b: null,
  aText: '—',
  bText: '—',
  field: '',
  result: null,
  hint: '',
  saved: false,
});
const cleared = () => ({
  path: '',
  duration: 0,
  cursor: 0,
  time: '0.000',
  total: '0.000',
  playing: false,
  slow: false,
  ...emptyMarks(),
});

Component({
  data: { profiles, profile: profiles[0], loading: false, ...cleared() },
  lifetimes: {
    attached() {
      this.alive = true;
    },
    detached() {
      this.alive = false;
      this.player = null;
    },
  },
  pageLifetimes: {
    hide() {
      if (this.player) this.player.pause();
    },
  },
  methods: {
    reset() {
      if (this.player) this.player.stop();
      this.player = null;
      this.setData(cleared());
    },
    mode(e) {
      const profile = profiles[Number(e.currentTarget.dataset.index)];
      if (profile && profile.kind !== this.data.profile.kind) {
        if (this.player) this.player.pause();
        this.setData({ profile, ...emptyMarks() });
      }
    },
    choose(e) {
      if (this.data.loading) return;
      this.setData({ loading: true });
      wx.chooseMedia({
        count: 1,
        mediaType: ['video'],
        sourceType: [e.currentTarget.dataset.from],
        maxDuration: 60,
        camera: 'back',
        sizeType: ['original'],
        success: (r) => {
          if (!this.alive) return;
          const file = r.tempFiles && r.tempFiles[0];
          if (!file || !file.tempFilePath) return toast('未读到视频，请重试');
          this.reset();
          this.setData({ path: file.tempFilePath }, () => {
            if (this.alive && this.data.path) this.player = wx.createVideoContext('rw-replay', this);
          });
        },
        fail: (e) => {
          if (this.alive && !/cancel/i.test(e.errMsg || '')) {
            toast('无法读取视频，请检查相机或相册权限');
          }
        },
        complete: () => {
          if (this.alive) this.setData({ loading: false });
        },
      });
    },
    metadata(e) {
      const duration = Math.round(Number(e.detail.duration) * 1000);
      if (!this.data.path) return;
      if (!(duration > 0 && Number.isFinite(duration))) return this.failed();
      this.setData({ duration, total: sec(duration) });
    },
    failed() {
      if (!this.data.path) return;
      this.reset();
      toast('视频无法播放，请换一段视频');
    },
    onPlay() {
      this.setData({ playing: true });
    },
    onPause() {
      this.setData({ playing: false });
    },
    onEnd() {
      this.setData({ playing: false, cursor: this.data.duration, time: this.data.total });
    },
    clock(e) {
      if (!this.data.playing || !this.data.duration) return;
      const ms = Math.round(Number(e.detail.currentTime) * 1000);
      if (!Number.isFinite(ms)) return;
      const cursor = Math.max(0, Math.min(this.data.duration, ms));
      this.setData({ cursor, time: sec(cursor) });
    },
    toggle() {
      if (!this.player || !this.data.duration) return;
      if (this.data.playing) this.player.pause();
      else {
        if (this.data.cursor >= this.data.duration) this.player.seek(0);
        this.player.play();
      }
    },
    rate() {
      if (!this.player) return;
      const slow = !this.data.slow;
      this.player.playbackRate(slow ? 0.5 : 1);
      this.setData({ slow });
    },
    seek(ms) {
      if (!this.player || !this.data.duration || !Number.isFinite(ms)) return;
      const cursor = Math.max(0, Math.min(this.data.duration, Math.round(ms)));
      this.player.pause();
      this.setData({ playing: false, cursor, time: sec(cursor) });
      this.player.seek(cursor / 1000);
    },
    scrub(e) {
      this.seek(Number(e.detail.value));
    },
    nudge(e) {
      this.seek(this.data.cursor + Number(e.currentTarget.dataset.step));
    },
    mark(e) {
      if (!this.player || !this.data.duration) return;
      const key = e.currentTarget.dataset.key;
      const cursor = this.data.cursor;
      this.seek(cursor);
      this.setData({ [key]: cursor, [key + 'Text']: sec(cursor), saved: false });
      this.compute();
    },
    input(e) {
      this.setData({ field: e.detail.value.trim(), saved: false });
      this.compute();
    },
    compute() {
      const { a, b, duration, profile, field } = this.data;
      if (a === null || b === null) return;
      try {
        const result = measure(profile.kind, a, b, duration, field);
        this.setData({ result, hint: '' });
      } catch (err) {
        this.setData({ result: null, hint: err.message });
      }
    },
    save() {
      if (!this.data.result || this.pendingSave === this.data.result || this.data.saved) return;
      const now = new Date();
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('-');
      const at = now.getTime();
      this.pendingSave = this.data.result;
      this.triggerEvent('finish', { ...this.data.result, day, at, id: 'manual-' + at.toString(36) });
    },
    saveResult(ok) {
      const result = this.pendingSave;
      this.pendingSave = null;
      if (result && result === this.data.result) this.setData({ saved: ok === true });
    },
  },
});
