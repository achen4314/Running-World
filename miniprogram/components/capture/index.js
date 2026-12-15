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
  clips: [],
  duration: 0,
  cursor: 0,
  time: '0.000',
  total: '0.000',
  playing: false,
  slow: false,
  ...emptyMarks(),
});

Component({
  properties: {
    initialKind: {
      type: String,
      value: 'speed',
      observer(value) {
        const profile = profiles.find((p) => p.kind === value);
        if (profile && !this.data.path && profile.kind !== this.data.profile.kind)
          this.setData({ profile, ...emptyMarks() });
      },
    },
  },
  data: { profiles, profile: profiles[0], loading: false, ...cleared() },
  lifetimes: {
    attached() {
      this.alive = true;
      this.clipId = 0;
      this.hidden = false;
    },
    detached() {
      this.alive = false;
      this.picker = null;
      clearTimeout(this.pickTimer);
      clearTimeout(this.readTimer);
      this.player = null;
    },
  },
  pageLifetimes: {
    hide() {
      this.hidden = true;
      clearTimeout(this.pickTimer);
      clearTimeout(this.readTimer);
      this.pausePlayback();
    },
    show() {
      this.hidden = false;
      if (this.picker) this.watchPicker(this.picker);
      if (this.data.path && !this.data.duration) this.watchMetadata();
    },
  },
  methods: {
    pausePlayback(force = false) {
      const shouldPause = force || this.playRequested || this.data.playing;
      this.playRequested = false;
      if (this.data.playing) this.setData({ playing: false });
      if (this.player && shouldPause) this.player.pause();
    },
    reset() {
      this.clipId++;
      this.playRequested = false;
      clearTimeout(this.readTimer);
      if (this.player) this.player.stop();
      this.player = null;
      this.setData(cleared());
    },
    mode(e) {
      const profile = profiles[Number(e.currentTarget.dataset.index)];
      if (profile && profile.kind !== this.data.profile.kind) {
        this.pausePlayback();
        this.setData({ profile, ...emptyMarks() });
      }
    },
    cancelPick() {
      this.picker = null;
      clearTimeout(this.pickTimer);
      this.setData({ loading: false });
    },
    watchPicker(request) {
      clearTimeout(this.pickTimer);
      this.pickTimer = setTimeout(() => {
        if (!this.hidden && this.picker === request) {
          this.cancelPick();
          toast('未收到选片结果，请重试');
        }
      }, 90000);
    },
    watchMetadata() {
      clearTimeout(this.readTimer);
      const id = this.clipId;
      this.readTimer = setTimeout(() => {
        if (!this.hidden && this.alive && this.clipId === id && this.data.path && !this.data.duration) {
          this.reset();
          toast('视频读取超时，请检查本机原片');
        }
      }, 15000);
    },
    choose(e) {
      if (!this.alive || this.picker) return;
      if (this.playRequested || this.data.playing) this.pausePlayback();
      const request = (this.picker = {});
      this.setData({ loading: true });
      this.watchPicker(request);
      const current = () => this.alive && this.picker === request;
      const fail = (error) => {
        if (!current()) return;
        this.cancelPick();
        const message = String(error?.errMsg || '');
        if (/cancel/i.test(message)) return;
        toast(
          /auth|permission|denied|privacy/i.test(message)
            ? '请检查相机或相册权限'
            : '未读到视频，请检查本机原片',
        );
      };
      const success = (response) => {
        if (!current()) return;
        const file = response?.tempFiles?.[0];
        if (!file?.tempFilePath) return fail();
        this.cancelPick();
        this.reset();
        const id = this.clipId;
        this.watchMetadata();
        this.setData({ path: file.tempFilePath, clips: [{ id }] }, () => {
          if (this.alive && this.clipId === id) {
            try {
              this.player = wx.createVideoContext('rw-replay', this);
              if (!this.player) this.failed();
            } catch {
              this.failed();
            }
          }
        });
      };
      try {
        const pending = wx.chooseMedia({
          count: 1,
          mediaType: ['video'],
          sourceType: [e.currentTarget.dataset.from],
          maxDuration: 60,
          camera: 'back',
          sizeType: ['original'],
          success,
          fail,
          complete: () => {
            if (current()) fail();
          },
        });
        if (typeof pending?.then === 'function') pending.then((r) => r && success(r), fail);
      } catch (error) {
        fail(error);
      }
    },
    // A replacing player can still receive metadata or time updates for the
    // discarded file. Bind each mounted native node to its own generation.
    isCurrent(e) {
      const id = e?.currentTarget?.dataset?.clip;
      return this.alive && !!this.data.path && (id == null || Number(id) === this.clipId);
    },
    metadata(e) {
      if (!this.isCurrent(e)) return;
      clearTimeout(this.readTimer);
      const duration = Math.round(Number(e.detail.duration) * 1000);
      if (!(duration > 0 && Number.isFinite(duration))) return this.failed();
      this.setData({ duration, total: sec(duration) });
      if (this.data.cursor > duration) this.seek(duration);
      if (this.data.a > duration || this.data.b > duration) this.compute();
    },
    failed(e) {
      if (!this.isCurrent(e)) return;
      this.reset();
      toast('视频无法播放，请换一段视频');
    },
    onPlay(e) {
      if (!this.isCurrent(e)) return;
      if (this.hidden || !this.playRequested) return this.pausePlayback(true);
      this.setData({ playing: true });
    },
    onPause(e) {
      if (!this.isCurrent(e)) return;
      this.playRequested = false;
      this.setData({ playing: false });
    },
    onEnd(e) {
      if (!this.isCurrent(e) || !this.playRequested) return;
      this.playRequested = false;
      this.setData({ playing: false, cursor: this.data.duration, time: this.data.total });
    },
    clock(e) {
      if (!this.isCurrent(e) || !this.data.playing || !this.data.duration) return;
      const ms = Math.round(Number(e.detail.currentTime) * 1000);
      if (!Number.isFinite(ms)) return;
      const cursor = Math.max(0, Math.min(this.data.duration, ms));
      this.setData({ cursor, time: sec(cursor) });
    },
    toggle() {
      if (!this.player || !this.data.duration) return;
      if (this.data.playing || this.playRequested) this.pausePlayback();
      else {
        if (this.data.cursor >= this.data.duration) this.seek(0);
        this.playRequested = true;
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
      this.pausePlayback();
      this.setData({ cursor, time: sec(cursor) });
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
