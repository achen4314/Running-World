const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = (file) =>
  fs.readFileSync(path.resolve(__dirname, '../../miniprogram/components/motion', file), 'utf8');

// Advance only the adapter's requested timers. No real camera, gallery or network.
function clock() {
  const timers = new Map();
  let now = 0,
    serial = 0;
  const set = (fn, ms) => {
    timers.set(++serial, { fn, at: now + ms });
    return serial;
  };
  const clear = (key) => timers.delete(key);
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  async function advance(ms) {
    const stop = now + ms;
    await flush();
    while (timers.size) {
      const [id, task] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (task.at > stop) break;
      now = task.at;
      clear(id);
      task.fn();
      await flush();
    }
    now = stop;
  }
  return { set, clear, now: () => now, advance, timers };
}
const sample = { tempFilePath: 'fixture.mp4', duration: 2 };
function fixture(options = {}) {
  const time = clock(),
    mod = { exports: {} },
    stages = [],
    modes = [];
  vm.compileFunction(src('vision.js'), ['module', 'Date', 'setTimeout', 'clearTimeout'])(
    mod,
    { now: time.now },
    time.set,
    time.clear,
  );
  let created = 0,
    removed = 0,
    destroyed = 0,
    frameIndex = 0,
    infoCalls = 0;
  const person = {
    score: 0.94,
    confidence: Array(23).fill(0.98),
    points: Array.from({ length: 23 }, () => ({ x: 0.42, y: 0.53 })),
  };
  const wx = {
    chooseMedia() {},
    getVideoInfo({ success }) {
      infoCalls++;
      if (options.hangInfo && infoCalls === 1) return;
      if (options.promiseInfo) return Promise.resolve({ fps: 30, duration: 2 });
      success({ fps: 30, duration: 2 });
    },
    createVKSession() {
      const n = ++created;
      let update;
      return {
        on(name, fn) {
          if (name === 'updateAnchors') update = fn;
        },
        off() {},
        destroy() {
          destroyed++;
        },
        stop() {},
        start(cb) {
          if (!options.hangInit || n !== 1) cb(options.status || 0);
        },
        detectBody({ frameBuffer, sourceType }) {
          assert.equal(new Uint8Array(frameBuffer)[0], frameIndex - 1);
          if (options.syncError) throw Error('private/device/temp-file.mp4');
          if (options.late && n === 1) {
            time.set(() => update([person, person]), 12005);
            return;
          }
          if (options.late) {
            assert.equal(sourceType, 1);
            time.set(() => update([person]), 10);
            return;
          }
          update([person]);
        },
      };
    },
    createVideoDecoder() {
      let end, mode;
      return {
        on(name, fn) {
          if (name === 'ended') end = fn;
        },
        off() {},
        remove() {
          removed++;
        },
        start(args) {
          mode = args.mode;
          modes.push(mode);
        },
        getFrameData() {
          if (options.noFastStart && mode === 1) return null;
          if (time.now() < (options.delay || 0) || frameIndex === options.stallAt) return null;
          if (frameIndex === 60) {
            if (!options.missingEnd) end();
            return null;
          }
          const data = new Uint8Array(64 * 64 * 4);
          data[0] = frameIndex;
          return { width: 64, height: 64, data: data.buffer, pkPts: 3000 * frameIndex++ };
        },
      };
    },
  };
  const job = mod.exports.videoTask(wx, sample, 'run', (p, label) => stages.push([p, label]));
  const outcome = job.run().then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  const finish = async () => {
    await time.advance(120000);
    const out = await outcome;
    assert.equal(destroyed, created);
    assert.equal(removed, modes.length);
    assert.equal(time.timers.size, 0);
    return out;
  };
  return { time, job, finish, modes, stages, calls: () => ({ created, infoCalls, frameIndex }) };
}

for (const scenario of ['delay', 'noFastStart', 'hangInfo', 'hangInit', 'missingEnd', 'late']) {
  test('video handles ' + scenario + ' without losing frames or changing timing', async () => {
    const ctx = fixture({ [scenario]: scenario === 'delay' ? 5100 : true });
    assert.ok(ctx.stages[0][0] > 0 && ctx.stages[0][1]);
    const { value, error } = await ctx.finish();
    assert.ifError(error);
    assert.equal(value.frames.length, 60);
    assert.ok(Math.abs(value.frames[59].t - 59000 / 30) < 0.001);
    assert.ok(ctx.stages.every(([p], i) => !i || p >= ctx.stages[i - 1][0]));
    assert.deepEqual(ctx.modes, scenario === 'noFastStart' ? [1, 0] : [1]);
    assert.equal(ctx.calls().created, ['late', 'hangInit'].includes(scenario) ? 2 : 1);
    assert.equal(ctx.calls().infoCalls, scenario === 'hangInfo' ? 2 : 1);
  });
}
test('an incomplete clip stalls without generating a partial report', async () => {
  const ctx = fixture({ stallAt: 34 });
  const { value, error } = await ctx.finish();
  assert.equal(value, undefined);
  assert.equal(error.code, 'decode_frame_timeout');
  assert.deepEqual(ctx.modes, [1]);
});
test('native exception is neither disclosed nor mislabeled a timeout', async () => {
  const ctx = fixture({ syncError: true });
  const { error } = await ctx.finish();
  assert.equal(error.code, 'detect');
  assert.match(error.message, /首帧/);
  assert.doesNotMatch(error.message, /超时|private|mp4/);
  assert.equal(ctx.calls().created, 2);
});
test('permission refusal is terminal and does not start a decoder', async () => {
  const ctx = fixture({ status: 112 });
  const { error } = await ctx.finish();
  assert.equal(error.code, 'permission');
  assert.equal(ctx.calls().created, 1);
  assert.deepEqual(ctx.modes, []);
});
test('cancel during first-frame buffering prevents all recovery work', async () => {
  const ctx = fixture({ delay: 7000 });
  await ctx.time.advance(100);
  ctx.job.cancel();
  ctx.job.cancel();
  assert.equal(ctx.time.timers.size, 0);
  const { error } = await ctx.finish();
  assert.equal(error.code, 'cancelled');
  assert.deepEqual(ctx.modes, [1]);
  assert.equal(ctx.calls().frameIndex, 0);
});

function mount() {
  const time = clock();
  const requests = [],
    jobs = [],
    wx = {
      chooseMedia(o) {
        requests.push(o);
      },
      chooseVideo(o) {
        requests.push(o);
      },
    };
  let config;
  const api = {
    available: () => true,
    videoTask(_, file, id, progress) {
      let done, fail;
      const promise = new Promise((resolve, reject) => {
        done = resolve;
        fail = reject;
      });
      const job = {
        file,
        progress,
        done,
        fail,
        run: () => promise,
        cancel() {
          this.stopped = true;
        },
      };
      jobs.push(job);
      return job;
    },
  };
  const engine = {
    motionOptions: [{ id: 'run', name: '跑姿分析' }],
    motionImport: () => ({ report: { source: 'import' }, chart: {}, summary: '' }),
  };
  vm.compileFunction(src('index.js'), ['Component', 'require', 'wx', 'setTimeout', 'clearTimeout'])(
    (c) => {
      config = c;
    },
    (name) => (name === '../../engine' ? engine : name === './vision' ? api : {}),
    wx,
    time.set,
    time.clear,
  );
  const c = {
    ...config.methods,
    data: { ...config.data, target: 'import' },
    setData(delta) {
      Object.assign(this.data, delta);
    },
  };
  config.lifetimes.attached.call(c);
  return {
    c,
    wx,
    time,
    jobs,
    requests,
    hide: () => config.pageLifetimes.hide.call(c),
    show: () => config.pageLifetimes.show.call(c),
    select: (from = 'album') => c.chooseVideo({ currentTarget: { dataset: { from } } }),
  };
}
test('picker callback arriving while hidden starts once on return, even with duplicate events', async () => {
  const { c, select, hide, show, requests, jobs, time } = mount();
  select();
  select();
  assert.equal(requests.length, 1);
  assert.ok(c.data.choosing && c.data.stage);
  hide();
  await time.advance(120000);
  requests[0].success({ tempFiles: [sample] });
  assert.equal(jobs.length, 0);
  show();
  show();
  requests[0].success({ tempFiles: [sample] });
  assert.equal(jobs.length, 1);
  assert.equal(c.data.detecting, true);
  jobs[0].done({ frames: [], coverage: 98, meta: {} });
  await time.advance(1);
  assert.equal(c.data.report.method, 'visionkit');
  assert.equal(c.data.canRetry, false);
  assert.equal(c.data.loading, false);
});
test('cancel or failed analysis preserves this clip for retry and ignores stale results', async () => {
  const { c, select, requests, jobs, time } = mount();
  select();
  requests[0].success({ tempFiles: [sample] });
  c.cancelVideo();
  c.retryVideo();
  c.retryVideo();
  assert.equal(jobs.length, 2);
  jobs[0].progress(90, '过期任务');
  jobs[0].done({ frames: [], coverage: 98, meta: {} });
  await time.advance(1);
  assert.equal(c.data.report, null);
  assert.equal(c.data.detecting, true);
  assert.notEqual(c.data.stage, '过期任务');
  jobs[1].fail(Error('识别首帧失败'));
  await time.advance(1);
  assert.equal(c.data.canRetry, true);
  const retry = c.retryVideo();
  assert.equal(jobs[2].file, sample);
  assert.equal(requests.length, 1);
  jobs[2].done({ frames: [], coverage: 95, meta: { compatible: true } });
  await retry;
  assert.equal(c.data.report.converted, true);
  assert.equal(c.data.clip, sample.tempFilePath);
  assert.equal(c.data.canRetry, false);
});
test('picker failure unlocks the alternative picker, permission denial does not', async () => {
  const { c, select, requests, jobs, time } = mount();
  select();
  requests[0].fail({ errMsg: 'chooseMedia:fail auth deny' });
  assert.equal(c.data.altPicker, false);
  select();
  await time.advance(91000);
  assert.equal(c.data.loading, false);
  assert.equal(c.data.altPicker, true);
  select('compat');
  assert.equal(requests[2].compressed, false);
  requests[1].success({ tempFiles: [{ tempFilePath: 'expired.mp4' }] });
  assert.equal(jobs.length, 0);
  requests[2].success(sample);
  assert.equal(jobs[0].file, sample);
  c.cancelVideo();
});

test('a rejecting picker and dual callback / Promise bridges settle only once', async () => {
  const { c, wx, select, jobs, time } = mount();
  wx.chooseMedia = () => Promise.reject({ errMsg: 'chooseMedia:fail timeout' });
  select();
  await time.advance(1);
  assert.equal(c.data.altPicker, true);
  assert.equal(c.data.loading, false);
  wx.chooseVideo = ({ success }) => {
    success(sample);
    return Promise.resolve(sample);
  };
  select('compat');
  await time.advance(1);
  assert.equal(jobs.length, 1);
  c.cancelVideo();
  select();
  await time.advance(1);
  assert.equal(c.data.canRetry, false, 'the previous clip cannot be mistaken for a failed selection');
});

test('promise-only video metadata advances immediately without a duplicate read', async () => {
  const ctx = fixture({ promiseInfo: true });
  const { value, error } = await ctx.finish();
  assert.ifError(error);
  assert.equal(value.frames.length, 60);
  assert.equal(ctx.calls().infoCalls, 1);
});

const fileSelection = { tempFiles: [{ path: 'data.json', name: 'data.json', size: 30 }] };
test('file picker and delayed file reads are cancelable without losing the previous report', async () => {
  const { c, wx, time, hide, show } = mount();
  const report = { source: 'import', label: 'fixture' };
  c.data.report = report;
  let picker, read;
  wx.chooseMessageFile = (o) => {
    picker = o;
  };
  wx.getFileSystemManager = () => ({
    readFile: (o) => {
      read = o;
    },
  });
  c.pickFile();
  assert.equal(c.data.importing, true);
  assert.ok(c.data.choosing && c.data.stage);
  hide();
  await time.advance(180000);
  assert.equal(c.data.loading, true);
  show();
  await time.advance(91000);
  assert.equal(c.data.loading, false);
  assert.match(c.data.error, /未收到动捕/);
  c.pickFile();
  picker.success(fileSelection);
  hide();
  await time.advance(180000);
  assert.equal(c.data.loading, true);
  show();
  await time.advance(16000);
  assert.equal(c.data.loading, false);
  assert.match(c.data.error, /文件超时/);
  read.success({ data: '{}' });
  assert.equal(c.data.report, report);
  assert.equal(time.timers.size, 0);
});

test('canceled file callbacks cannot replace a camera task or its retry clip', async () => {
  const { c, wx, time, select, requests, jobs } = mount();
  let input;
  wx.chooseMessageFile = (o) => o.success(fileSelection);
  wx.getFileSystemManager = () => ({
    readFile: (o) => {
      input = o;
    },
  });
  c.pickFile();
  c.cancelVideo();
  select('camera');
  requests[0].success({ tempFiles: [sample] });
  jobs[0].progress(46, '正在分析动作');
  input.success({ data: '{}' });
  input.fail({});
  assert.equal(c.data.report, null);
  assert.equal(c.data.percent, 46);
  assert.equal(c.data.loading, true);
  assert.equal(c.data.detecting, true);
  jobs[0].fail(Error('mock detection failed'));
  await time.advance(1);
  assert.equal(c.data.canRetry, true);
  assert.equal(c.videoFile, sample);
});

test('rejected and throwing file APIs unlock the form; duplicate results are ignored', async () => {
  const { c, wx, time } = mount();
  wx.chooseMessageFile = () => {
    throw Error('private/path');
  };
  c.pickFile();
  assert.equal(c.data.loading, false);
  assert.doesNotMatch(c.data.error, /private/);
  wx.chooseMessageFile = () => Promise.reject({ errMsg: 'user cancel' });
  c.pickFile();
  await time.advance(1);
  assert.equal(c.data.error, '');
  assert.equal(c.data.loading, false);
  wx.chooseMessageFile = () => Promise.resolve(fileSelection);
  wx.getFileSystemManager = () => {
    throw Error('private/file');
  };
  c.pickFile();
  await time.advance(1);
  assert.equal(c.data.loading, false);
  assert.match(c.data.error, /读取失败/);
  let reads = 0;
  wx.chooseMessageFile = ({ success }) => {
    success(fileSelection);
    return Promise.resolve(fileSelection);
  };
  wx.getFileSystemManager = () => ({
    readFile: () => {
      reads++;
      return Promise.resolve({ data: '{}' });
    },
  });
  c.pickFile();
  await time.advance(1);
  assert.equal(reads, 1);
  assert.equal(c.data.report.source, 'import');
  assert.equal(c.data.loading, false);
  assert.equal(time.timers.size, 0);
});
