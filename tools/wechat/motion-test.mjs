import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
const root = process.cwd() + '/miniprogram/';
const E = await import(pathToFileURL(root + 'motion-entry.js'));
const source = (name) => readFileSync(root + 'components/motion/' + name, 'utf8');
const unit = { exports: {} };
vm.runInNewContext(source('character.js'), { module: unit });
const { draw, frameBox } = unit.exports;
const visionModule = { exports: {} };
vm.runInNewContext(source('vision.js'), { module: visionModule, setTimeout, clearTimeout });
const vision = visionModule.exports;
const c = new Proxy(
  {},
  {
    get:
      (_, name) =>
      (...args) => {
        if (!args.every(Number.isFinite)) throw Error(name + ' received ' + args);
      },
  },
);
const instances = [];
for (const m of E.motionOptions) {
  for (const preset of m.id === 'run' ? [0, 1, 2, 3] : [1]) {
    const s = E.motionSession(m.id, preset);
    assert.equal(s.report.source, 'demo');
    assert.ok(Number.isFinite(s.report.score));
    assert.ok(s.chart.curves.length);
    const box = frameBox(s.frames, 340, 210);
    for (let i = 0; i < 13; i++)
      draw(
        c,
        340,
        210,
        box,
        E.motionSample(s.frames, (i * s.frames.at(-1).t) / 12),
        m.id,
        s.report.view === 'frontal',
      );
    instances.push(m.id);
  }
}
console.log('PASS', instances.length, 'motion presets, charts and', instances.length * 13, 'cartoon frames');
const sample = readFileSync('samples/demo_pose_33landmarks.json', 'utf8');
assert.equal(E.motionImport(sample, 'a.json', 'run', 172).report.source, 'demo');
const plain = JSON.stringify({ frames: E.motionSession('curl').frames });
const res = E.motionImport(plain, 'fixture.json', 'curl', 172);
assert.equal(res.report.type, 'curl');
assert.equal(res.report.metrics[1].value, 5);
assert.throws(() => E.motionImport('bad', 'bad.json', 'run', 172));
assert.throws(() => E.motionImport('{"frames":[]}', 'missing.json', 'run', 172));
assert.throws(() =>
  E.motionImport(
    '{"frames":' + JSON.stringify(E.motionSession('curl').frames.map((f) => ({ ...f, t: 0 }))) + '}',
    'invalid.json',
    'curl',
    172,
  ),
);
const csv = JSON.parse(plain)
  .frames.map((f) => f.lm.flatMap((p) => [p.x, p.y, p.z || 0, p.v || 0]).join(','))
  .join('\n');
const csvResult = E.motionImport(csv, 'example.csv', 'curl', 172, 'auto', 30);
assert.equal(csvResult.report.metrics[1].value, 5);
console.log('PASS demo isolation, JSON, CSV, malformed input, invalid clock');
let config,
  selector,
  content,
  interval,
  events = [];
const wx = {
  chooseMessageFile({ success }) {
    success({ tempFiles: [{ name: 'fixture.json', size: content.length, path: 'mock' }] });
  },
  getFileSystemManager() {
    return {
      readFile({ success }) {
        success({ data: content });
      },
    };
  },
  getWindowInfo() {
    return { pixelRatio: 2 };
  },
};
vm.runInNewContext(source('index.js'), {
  Component: (x) => (config = x),
  require: (path) =>
    path === '../../engine'
      ? { ...E, localDay: () => '2026-12-15' }
      : path === './vision'
        ? vision
        : unit.exports,
  wx,
  setTimeout,
  clearTimeout,
  setInterval: (fn) => {
    interval = fn;
    return 1;
  },
  clearInterval: () => {
    interval = null;
  },
});
const comp = {
  ...config.methods,
  data: { ...config.data, target: 'strength' },
  setData(x, cb) {
    Object.assign(this.data, x);
    cb?.();
  },
  createSelectorQuery: () => ({
    select() {
      return this;
    },
    fields() {
      return this;
    },
    exec(fn) {
      fn([{ width: 320, height: 210, node: { getContext: () => c } }]);
    },
  }),
  triggerEvent: (name, detail) => events.push([name, detail]),
};
config.lifetimes.attached.call(comp);
config.lifetimes.ready.call(comp);
assert.equal(comp.data.option.id, 'press');
interval();
comp.toggle();
assert.equal(interval, null);
comp.scrub({ detail: { value: 560 } });
assert.equal(comp.data.progress, 560);
comp.save();
assert.equal(events.length, 0);
config.properties.target.observer.call(comp, 'curl');
content = plain;
comp.pickFile();
comp.save();
comp.save();
assert.equal(events.length, 1);
assert.equal(events[0][0], 'finish');
assert.equal(events[0][1].type, 'curl');
assert.equal(typeof events[0][1].frames, 'number');
config.properties.target.observer.call(comp, 'demo');
content = sample;
comp.pickFile();
comp.save();
assert.equal(events.length, 1);
config.lifetimes.detached.call(comp);
for (const [, name] of source('index.wxml').matchAll(/bind\w+="(\w+)"/g))
  assert.equal(typeof comp[name], 'function', name);
console.log(
  'PASS component targeting, animation lifecycle, scrub, import/save, duplicate prevention, non-persistence of demo',
);

// Synthetic model output is injected only here. Production code must ask the
// native decoder and detector for each frame and must never fall back to demo.
const mapping = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, null, null, 31, 32, 29, 30];
const anchor = (f) => {
  const points = mapping.map((i) => f.lm[i] || { x: 0, y: 0, v: 0 });
  return { points, score: 0.95, confidence: points.map((p) => p.v) };
};
const file = { tempFilePath: 'clip.mp4' };
function mockVideo(id, opts = {}) {
  const { frames } = E.motionSession(id);
  let index = 0,
    update,
    end,
    destroyed = 0,
    removed = 0,
    media;
  const api = {
    chooseMedia(o) {
      media = o;
    },
    getVideoInfo({ success }) {
      success({ fps: 30, duration: frames.length / 30, orientation: 'up', width: 80, height: 80 });
    },
    createVideoDecoder() {
      return {
        on(key, f) {
          assert.equal(key, 'ended');
          end = f;
        },
        off() {
          end = null;
        },
        start({ source, mode, abortAudio }) {
          assert.equal(source, file.tempFilePath);
          assert.equal(mode, 1);
          assert.equal(abortAudio, true);
        },
        getFrameData() {
          if (index >= frames.length) {
            end();
            return null;
          }
          const i = index++;
          return {
            width: 80,
            height: 80,
            data: new ArrayBuffer(4 * 80 * 80),
            pkPts: opts.badClock ? 0 : 30000 + i * 3000,
          };
        },
        remove() {
          removed++;
        },
      };
    },
    createVKSession({ track }) {
      assert.equal(track.body.mode, 2);
      return {
        on(key, f) {
          assert.equal(key, 'updateAnchors');
          update = f;
        },
        off() {
          update = null;
        },
        start(cb) {
          cb(opts.status || 0);
        },
        stop() {},
        destroy() {
          destroyed++;
        },
        detectBody({ frameBuffer, width, height, sourceType }) {
          assert.equal(frameBuffer.byteLength, width * height * 4);
          assert.equal(sourceType, 0);
          if (opts.stall) return;
          const a = anchor(frames[index - 1]);
          update(opts.multiple ? [a, a] : opts.missing ? [] : [a]);
        },
      };
    },
  };
  return { api, media: () => media, closed: () => [destroyed, removed] };
}
for (const { id } of E.motionOptions) {
  const mock = mockVideo(id);
  const task = vision.videoTask(mock.api, file, id, () => {});
  const { frames, meta, coverage } = await task.run();
  const session = E.motionImport(JSON.stringify({ frames, meta }), 'video.json', id, 172);
  assert.equal(session.report.type, id);
  assert.ok(Math.abs(session.report.fps - 30) < 1);
  assert.equal(session.report.source, 'import');
  assert.ok(coverage >= 70);
  assert.deepEqual(mock.closed(), [1, 1]);
}
console.log(
  'PASS mocked VisionKit and decoder → real analysis for 26 activities, normalized frame times and cleanup',
);
for (const [options, error] of [
  [{ missing: true }, /可见帧/],
  [{ multiple: true }, /多人/],
  [{ badClock: true }, /时间戳/],
  [{ status: 112 }, /授权/],
]) {
  const mock = mockVideo('run', options);
  await assert.rejects(vision.videoTask(mock.api, file, 'run', () => {}).run(), error);
  assert.deepEqual(mock.closed(), [1, options.status ? 0 : 1]);
}
const stalled = mockVideo('run', { stall: true });
const stalledJob = vision.videoTask(stalled.api, file, 'run', () => {});
const pending = stalledJob.run();
await new Promise((resolve) => setImmediate(resolve));
stalledJob.cancel();
await assert.rejects(pending, /取消/);
assert.deepEqual(stalled.closed(), [1, 1]);
const raw = new Uint32Array(64 * 48);
raw[0] = 12345;
const rotated = vision.image(
  { width: 64, height: 48, data: raw.buffer },
  { width: 64, height: 48, orientation: 'right' },
);
assert.equal(rotated.width, 48);
assert.equal(rotated.height, 64);
assert.equal(new Uint32Array(rotated.frameBuffer)[47], 12345);
assert.throws(() => vision.image({ width: 64, height: 48, data: new ArrayBuffer(8) }, {}));
assert.equal(vision.available({}), false);
console.log(
  'PASS missing/multiple bodies, refusal, cancellation, frame orientation, malformed buffer and timestamp rejection',
);
const mock = mockVideo('curl');
Object.assign(wx, mock.api);
config.lifetimes.attached.call(comp);
config.properties.target.observer.call(comp, 'curl');
comp.chooseVideo({ currentTarget: { dataset: { from: 'album' } } });
assert.equal(mock.media().sourceType[0], 'album');
await mock.media().success({ tempFiles: [file] });
assert.equal(comp.data.loading, false);
assert.equal(comp.data.report.method, 'visionkit');
assert.equal(comp.data.report.metrics[1].value, 5);
comp.reviewClip();
assert.equal(comp.data.showClip, true);
assert.equal(comp.data.clip, 'clip.mp4');
config.pageLifetimes.hide.call(comp);
assert.equal(comp.data.showClip, false);
comp.save();
assert.equal(events.at(-1)[1].method, 'visionkit');
assert.ok(!JSON.stringify(events.at(-1)).includes('clip.mp4'));
config.lifetimes.detached.call(comp);
console.log('PASS album selection, pose estimation report, temporary video review and no video persisted');

// Exercise the actual adapter through MP4 compatibility fallback. The mock
// decoder refuses the original in both modes and only accepts its local copy.
function convertFixture(changes = {}) {
  const mock = mockVideo('run');
  const { getVideoInfo, createVideoDecoder } = mock.api;
  const modes = [];
  let conversions = 0;
  mock.api.getVideoInfo = ({ src, success }) => {
    getVideoInfo({ success: (info) => success(src === 'copy.mp4' ? { ...info, ...changes } : info) });
  };
  mock.api.createVideoDecoder = () => {
    const api = createVideoDecoder(),
      start = api.start;
    api.start = (args) => {
      modes.push([args.source, args.mode]);
      if (args.source === file.tempFilePath) return Promise.reject({ errCode: 88 });
      return start({ ...args, source: file.tempFilePath });
    };
    return api;
  };
  mock.api.compressVideo = ({ src, fps, success }) => {
    conversions++;
    assert.equal(src, file.tempFilePath);
    assert.equal(fps, 30);
    success({ tempFilePath: 'copy.mp4' });
  };
  return { mock, modes, conversions: () => conversions };
}
{
  const { mock, modes, conversions } = convertFixture();
  const job = vision.videoTask(mock.api, file, 'run');
  const first = job.run();
  assert.equal(job.run(), first);
  const result = await first;
  assert.equal(result.meta.compatible, true);
  assert.deepEqual(modes, [
    ['clip.mp4', 1],
    ['clip.mp4', 0],
    ['copy.mp4', 1],
  ]);
  assert.equal(conversions(), 1);
  assert.equal(result.coverage, 100);
  assert.deepEqual(mock.closed(), [1, 3]);
  assert.equal(JSON.stringify(result).includes('.mp4'), false);
}
for (const change of [{ fps: 25 }, { duration: 1 }]) {
  const { mock } = convertFixture(change);
  await assert.rejects(vision.videoTask(mock.api, file, 'run').run(), /帧率或时长改变/);
  assert.deepEqual(mock.closed(), [1, 2]);
}
{
  const pooled = new Uint8Array(4 * 48 * 64 + 11);
  const frame = pooled.subarray(3, 3 + 4 * 48 * 64);
  frame.set([77, 22, 4, 255]);
  const output = vision.image({ width: 64, height: 48, data: frame }, {});
  const turned = vision.image({ width: 64, height: 48, data: frame }, { orientation: 'right' });
  pooled.fill(0);
  assert.equal(output.frameBuffer.byteLength, 4 * 48 * 64);
  assert.deepEqual([...new Uint8Array(output.frameBuffer, 0, 4)], [77, 22, 4, 255]);
  assert.deepEqual([...new Uint8Array(turned.frameBuffer, 4 * 47, 4)], [77, 22, 4, 255]);
}
console.log(
  'PASS conversion fallback, unchanged cadence and duration, pooled RGBA offsets, release and deduplication',
);
