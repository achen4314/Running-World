const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');
const source = (file) => readFileSync(join(__dirname, '../../miniprogram/components/motion', file), 'utf8');

const fixture = { tempFilePath: 'synthetic.mp4' };
const rejected = (code = 'multiple') => Object.assign(Error('疑似多人'), { code });
const completed = { frames: [], coverage: 96, meta: { local33: true, engine: 'mock' } };
function mount(hasLocal = true) {
  const jobs = [],
    picks = [],
    events = [];
  const wx = {
    chooseMedia(options) {
      picks.push(options);
    },
    chooseVideo(options) {
      picks.push(options);
    },
  };
  const E = {
    motionOptions: ['run', 'squat', 'curl'].map((id) => ({ id, name: id, view: 'sagittal' })),
    motionImport(raw, file, id) {
      return { report: { type: id, source: 'import' }, summary: '', chart: {} };
    },
    localDay: () => '2026-12-16',
  };
  const api = {
    available: () => true,
    supportsLocal: () => hasLocal,
    videoTask(_wx, file, id, progress, local) {
      let done, fail;
      const output = new Promise((resolve, reject) => {
        done = resolve;
        fail = reject;
      });
      const job = {
        id,
        file,
        progress,
        local,
        done,
        fail,
        actual: local ? 'local33' : 'visionkit',
        engine: () => job.actual,
        diagnostic: () => job.actual + ' · synthetic',
        run: () => output,
        cancel() {
          job.canceled = true;
        },
      };
      jobs.push(job);
      return job;
    },
  };
  let config;
  compileFunction(source('index.js'), ['Component', 'wx', 'require'])(
    (c) => {
      config = c;
    },
    wx,
    (name) => (name === '../../engine' ? E : name === './vision' ? api : {}),
  );
  const c = {
    ...config.methods,
    data: { ...config.data, target: 'import' },
    setData(delta) {
      Object.assign(this.data, delta);
    },
    triggerEvent(event, row) {
      events.push(row);
    },
  };
  config.lifetimes.attached.call(c);
  const change = (value) => c.localMode({ detail: { value } });
  const choose = () => c.chooseVideo({ currentTarget: { dataset: { from: 'album' } } });
  const pick = (file = fixture) => {
    choose();
    return picks.at(-1).success({ tempFiles: [file] });
  };
  return {
    c,
    jobs,
    picks,
    events,
    change,
    choose,
    pick,
    project: (value) => c.project({ detail: { value } }),
    hide: () => config.pageLifetimes.hide.call(c),
    show: () => config.pageLifetimes.show.call(c),
  };
}

async function nativeRejection(ctx, code = 'multiple') {
  ctx.change(false);
  const first = ctx.pick();
  assert.equal(ctx.jobs.at(-1).local, false);
  ctx.jobs.at(-1).fail(rejected(code));
  await first;
}
test('4.1.5 review is explicitly bound and distinct from retry', () => {
  const { c } = mount();
  const wxml = source('index.wxml');
  assert.match(wxml, /4\.1\.5/);
  assert.match(wxml, /bindtap="reviewVideo">用 33 点复核此视频/);
  assert.match(wxml, /bindtap="retryVideo">重试微信识别/);
  assert.equal(typeof c.reviewVideo, 'function');
});
test('only running defaults to local and remembers each choice until this component is replaced', () => {
  const { c, project, change } = mount();
  assert.equal(c.data.preferLocal, true);
  project(1);
  assert.equal(c.data.preferLocal, false);
  change(true);
  project(2);
  assert.equal(c.data.preferLocal, false);
  project(0);
  change(false);
  project(1);
  assert.equal(c.data.preferLocal, true);
  project(0);
  assert.equal(c.data.preferLocal, false);
  assert.equal(mount().c.data.preferLocal, true);
});
for (const code of ['multiple', 'ambiguous'])
  test(
    'native ' +
      code +
      ' requires an explicit review, reloads the original once and cannot save a rejected run',
    async () => {
      const ctx = mount(),
        { c, picks, jobs, events } = ctx;
      await nativeRejection(ctx, code);
      assert.equal(jobs.length, 1);
      assert.equal(c.data.canReview, true);
      c.save();
      assert.equal(events.length, 0);
      const second = c.reviewVideo();
      c.reviewVideo();
      c.retryVideo();
      ctx.change(true);
      assert.equal(jobs.length, 2);
      assert.equal(picks.length, 1);
      assert.equal(jobs[1].file, fixture);
      assert.equal(jobs[1].local, true);
      assert.equal(c.data.diagnostic, '');
      jobs[1].done(completed);
      await second;
      assert.equal(c.data.preferLocal, false);
      assert.equal(c.data.report.method, 'local33');
      assert.equal(c.data.canReview, false);
      assert.equal(c.data.canRetry, false);
      assert.equal(c.data.error, '');
      c.save();
      assert.equal(events.length, 1);
      assert.equal(events[0].method, 'local33');
      assert.ok(!JSON.stringify(events).includes('synthetic.mp4'));
    },
  );
test('ordinary retry honors native selection; a switched or local rejection never creates another review', async () => {
  const ctx = mount(),
    { c, jobs, events } = ctx;
  await nativeRejection(ctx);
  const retry = c.retryVideo();
  assert.equal(jobs[1].local, false);
  jobs[1].actual = 'local33';
  jobs[1].fail(rejected());
  await retry;
  c.reviewVideo();
  c.save();
  assert.equal(c.data.canReview, false);
  assert.equal(jobs.length, 2);
  assert.equal(events.length, 0);
});
test('no local support or permission to run yields no review action', async () => {
  const ctx = mount(false);
  ctx.change(true);
  assert.equal(ctx.c.data.preferLocal, false);
  await nativeRejection(ctx);
  ctx.c.reviewVideo();
  assert.equal(ctx.jobs.length, 1);
  assert.equal(ctx.c.data.canReview, false);
  const denied = mount();
  await nativeRejection(denied, 'permission');
  assert.equal(denied.c.data.canRetry, false);
  assert.equal(denied.c.data.canReview, false);
});
test('review cancellation, replacement and stale callbacks cannot leak the previous clip or warning', async () => {
  const ctx = mount(),
    { c, picks, jobs } = ctx;
  await nativeRejection(ctx);
  const review = c.reviewVideo();
  ctx.hide();
  ctx.show();
  assert.ok(jobs[1].canceled);
  assert.equal(c.data.canReview, true);
  ctx.choose();
  picks.at(-1).fail({ errMsg: 'chooseMedia:fail auth denied' });
  assert.equal(c.data.canReview, false);
  assert.equal(c.data.canRetry, false);
  assert.equal(c.data.diagnostic, '');
  assert.match(c.data.error, /权限/);
  jobs[1].done(completed);
  await review;
  assert.equal(c.data.report, null);
  c.reviewVideo();
  assert.equal(jobs.length, 2);
  const next = ctx.pick({ tempFilePath: 'replacement.mp4' });
  assert.equal(c.data.canReview, false);
  assert.equal(jobs[2].local, false);
  jobs[2].fail(rejected());
  await next;
  ctx.project(2);
  assert.equal(c.data.canReview, false);
  assert.equal(c.data.diagnostic, '');
  assert.equal(c.videoFile, null);
});
