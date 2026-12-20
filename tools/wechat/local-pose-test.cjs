// These fixtures use the actual packaged ONNX bytes and mocked native inference.
// They exercise the adapter and geometry, not device support or model accuracy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { brotliDecompressSync } = require('node:zlib');

const root = join(__dirname, '../../miniprogram');
const source = readFileSync(join(root, 'components/motion/local-pose.js'), 'utf8');
const build = compileFunction(source, ['module', 'require']);
const specs = {
  person: {
    bytes: 11963540,
    input: 'input_1:0',
    shape: [1, 3, 224, 224],
    sha: '29edcfaf7fdda9e12559b4c0e5c003efad6c576cde9f7f77d77184549688e643',
  },
  pose: {
    bytes: 5024183,
    input: 'input_1',
    shape: [1, 256, 256, 3],
    sha: '03e98847db1ebfad3ddb0254174ef48d8f32115a9a66d953bb699a3a11594872',
  },
};
const tensor = (shape, fill = 0) => ({
  shape,
  type: 'float32',
  data: new Float32Array(shape.reduce((a, b) => a * b, 1)).fill(fill).buffer,
});
function boxes({ empty = false, second, point = [0, -56] } = {}) {
  const scores = tensor([1, 2254, 1], -10),
    features = tensor([1, 2254, 12]);
  function add(i, x, y) {
    // The first two detector anchors both have centre (4,4) on the 224-square input.
    new Float32Array(scores.data)[i] = 5 - i;
    const dx = x - 4,
      dy = y - 4;
    new Float32Array(features.data).set([dx, dy, 40, 40, dx, dy, dx + point[0], dy + point[1]], i * 12);
  }
  if (!empty) add(0, 112, 112);
  if (second) add(1, ...second);
  return { 'Identity_1:0': scores, 'Identity:0': features };
}
function landmarks(confidence = 0.9) {
  const points = tensor([1, 195]),
    coords = new Float32Array(points.data);
  for (let i = 0; i < 39; i++) coords.set([128, 128, 0, 6, 6], 5 * i);
  coords[0] = 192;
  coords[6] = 64;
  coords[10] = 2500;
  coords[18] = -20;
  return { Identity_1: tensor([1, 1], confidence), Identity: points, Identity_4: tensor([1, 117]) };
}
function image(width = 224, height = 112) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pixels.set([x, y, 255, 255], 4 * (y * width + x));
  return { width, height, frameBuffer: pixels.buffer };
}
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-5, `${x} should equal ${y}`);

function fixture(options = {}) {
  const pending = new Map(),
    files = new Map(),
    created = [],
    removed = [],
    calls = [],
    reads = [];
  const fs = {
    readCompressedFileSync({ filePath, compressionAlgorithm }) {
      assert.equal(compressionAlgorithm, 'br');
      assert.match(filePath, /^\/(?:person|pose)[12]\/data\.br$/);
      reads.push(filePath);
      const bytes = brotliDecompressSync(readFileSync(join(root, filePath)));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    writeFileSync(file, data) {
      assert.ok(!files.has(file));
      files.set(file, [data]);
    },
    appendFileSync(file, data) {
      if (options.diskFull) throw Error('fixture storage full');
      files.get(file).push(data);
    },
    unlinkSync(file) {
      removed.push(file);
      files.delete(file);
    },
  };
  const wx = {
    env: { USER_DATA_PATH: '/private-fixture' },
    getFileSystemManager: () => fs,
    createInferenceSession(config) {
      const name = config.model.endsWith('-person.onnx') ? 'person' : 'pose';
      const row = { config, name, destroyed: 0 };
      created.push(row);
      return {
        onLoad(done) {
          pending.set(name, { done, fail: row.fail });
          if (options.failLoad === name) row.fail(Error('fixture load failed'));
          else if (!options.manual) done();
        },
        onError(fail) {
          row.fail = fail;
        },
        offLoad() {},
        offError() {},
        destroy() {
          row.destroyed++;
        },
        async run(inputs) {
          calls.push({ name, inputs });
          if (options.failRun === name) throw Error('fixture inference failed');
          if (options.inference) return options.inference(name);
          return name === 'person' ? boxes(options) : landmarks(options.confidence);
        },
      };
    },
  };
  const requireModule = () => {
    throw Error('model must load lazily');
  };
  requireModule.async = async (path) => {
    const file = join(root, 'components/motion', path);
    const mod = {};
    compileFunction(readFileSync(file, 'utf8'), ['module', 'wx'])(mod, wx);
    return mod.exports;
  };
  const mod = {};
  build(mod, requireModule);
  const local = mod.exports;
  // Small fake chunk handles for lifecycle tests. The full pack roundtrip uses the
  // default loaders instead, exercising readCompressedFileSync for all four chunks.
  const loaders = Object.fromEntries(
    Object.entries(specs).map(([name, { bytes }]) => [
      name,
      [0, 1].map((i) => async () => ({
        read: () => ({ byteLength: i ? Math.floor(bytes / 2) : Math.ceil(bytes / 2) }),
      })),
    ]),
  );
  const runner = local.localPose(wx, options.real ? undefined : loaders);
  const start = () => runner.start(() => {});
  function verifyCleanup() {
    runner.dispose();
    runner.dispose();
    assert.equal(files.size, 0);
    assert.equal(new Set(removed).size, removed.length);
    for (const row of created) assert.equal(row.destroyed, 1);
  }
  return { local, runner, wx, loaders, created, removed, files, reads, calls, start, pending, verifyCleanup };
}

test('packaged Brotli chunks restore the exact model files before inference and are cleaned up', async () => {
  const f = fixture({ real: true });
  assert.ok(f.local.supported(f.wx));
  assert.equal(f.local.supported({}), false);
  assert.equal(f.reads.length, 0);
  await f.start();
  assert.deepEqual(f.reads, ['/person1/data.br', '/person2/data.br', '/pose1/data.br', '/pose2/data.br']);
  assert.equal(f.files.size, 2);
  for (const { name, config } of f.created) {
    const chunks = f.files.get(config.model);
    assert.equal(chunks.length, 2);
    const original = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    assert.equal(original.length, specs[name].bytes);
    assert.equal(createHash('sha256').update(original).digest('hex'), specs[name].sha);
  }
  const lm = await f.runner.detect(image());
  assert.equal(lm.length, 33);
  assert.equal(f.files.size, 2);
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ['person', 'pose'],
  );
  for (const { name, inputs } of f.calls) {
    const { input, shape } = specs[name];
    assert.deepEqual(Object.keys(inputs), [input]);
    assert.deepEqual(inputs[input].shape, shape);
    assert.equal(inputs[input].type, 'float32');
    assert.equal(inputs[input].data.byteLength, shape.reduce((a, b) => a * b) * 4);
  }
  f.verifyCleanup();
  await assert.rejects(f.runner.detect(image()), /取消/);
});

test('letterbox coordinates, RGB channel order and 90 degree crop invert correctly', () => {
  const { local } = fixture();
  const detector = new Float32Array(local.sample(image()));
  const n = 224 * 224,
    k = 224 * 56 + 127;
  assert.equal(detector[0], 0);
  close(detector[k], 127 / 127.5 - 1);
  close(detector[k + n], -1);
  close(detector[k + 2 * n], 1);
  const pose = new Float32Array(
    local.sample(image(256, 256), { cx: 128, cy: 128, side: 256, cos: 0, sin: 1 }),
  );
  close(pose[0], 1);
  close(pose[1], 0);
  close(pose[2], 1);
  const roi = local.region(boxes({ point: [56, 0] }), 224, 112);
  close(roi.cx, 112);
  close(roi.cy, 56);
  close(roi.side, 112);
  close(roi.cos, 0);
  close(roi.sin, 1);
  const lm = local.recover(landmarks(), roi, 224, 112);
  close(lm[0][0], 0.5);
  close(lm[0][1], 0.75);
  close(lm[1][0], 0.625);
  close(lm[1][1], 0.5);
  assert.equal(lm[2], null);
  assert.equal(lm[3], null);
});

test('separate people are rejected before pose inference while duplicate boxes are tolerated', async () => {
  const multiple = fixture({ second: [185, 112] });
  await multiple.start();
  await assert.rejects(multiple.runner.detect(image()), /多人/);
  assert.deepEqual(
    multiple.calls.map((c) => c.name),
    ['person'],
  );
  multiple.verifyCleanup();
  const duplicate = fixture({ second: [114, 112] });
  await duplicate.start();
  assert.equal((await duplicate.runner.detect(image())).length, 33);
  duplicate.verifyCleanup();
});

test('no person and low pose confidence do not produce simulated points', async () => {
  for (const options of [{ empty: true }, { confidence: 0.3 }]) {
    const f = fixture(options);
    await f.start();
    assert.equal(await f.runner.detect(image()), null);
    if (options.empty) assert.equal(f.calls.length, 1);
    f.verifyCleanup();
  }
});
test('invalid tensor length and data type are rejected', () => {
  const { local } = fixture();
  const features = boxes();
  features['Identity_1:0'].type = 'int32';
  assert.throws(() => local.region(features, 224, 112));
  const wrong = landmarks();
  wrong.Identity = tensor([1, 194]);
  assert.throws(() => local.recover(wrong, local.region(boxes(), 224, 112), 224, 112));
});
test('invalid chunk, lost storage, and failed load or inference release all acquired resources', async () => {
  for (const options of [
    { short: true },
    { diskFull: true },
    { failLoad: 'person' },
    { failLoad: 'pose' },
    { failRun: 'person' },
    { failRun: 'pose' },
  ]) {
    const f = fixture(options);
    if (options.short) f.loaders.pose[1] = async () => ({ read: () => new ArrayBuffer(16) });
    if (options.failRun) {
      await f.start();
      await assert.rejects(f.runner.detect(image()), /fixture inference failed/);
    } else {
      await assert.rejects(f.start());
      assert.ok(f.created.length < 2 || options.failLoad === 'pose');
    }
    f.verifyCleanup();
  }
});
test('disposing during a delayed subpackage load does not create a session or write a file', async () => {
  const f = fixture();
  let deliver;
  f.loaders.person[0] = () =>
    new Promise((resolve) => {
      deliver = resolve;
    });
  const pending = f.start();
  await new Promise((resolve) => setImmediate(resolve));
  f.runner.dispose();
  deliver({ read: () => new ArrayBuffer(32) });
  await assert.rejects(pending, /取消/);
  assert.equal(f.created.length, 0);
  assert.equal(f.removed.length, 0);
});

// Run the normal video task with synthetic camera callbacks. Each frame has a
// distinct red value, so the second pass must read the original sequence.
function videoFixture(options = {}) {
  const f = fixture(options);
  const counts = { native: 0, closed: 0, submitted: 0, decoders: 0, removed: 0, models: 0 };
  const timers = new Map();
  let timer = 0;
  const set = (fn, ms) => {
    timers.set(++timer, { fn, ms });
    return timer;
  };
  const clear = (key) => timers.delete(key);
  const bridge = {};
  const importer = (path) => {
    assert.equal(path, './local-pose');
    return {
      ...f.local,
      localPose(wx) {
        counts.models++;
        return f.local.localPose(wx, f.loaders);
      },
    };
  };
  compileFunction(readFileSync(join(root, 'components/motion/vision.js'), 'utf8'), [
    'module',
    'require',
    'setTimeout',
    'clearTimeout',
  ])(bridge, importer, set, clear);
  const anchor = {
    points: Array.from({ length: 23 }, () => ({ x: 0.125, y: 0.375 })),
    confidence: Array(23).fill(0.98),
    score: 0.98,
  };
  Object.assign(f.wx, {
    chooseMedia() {},
    getVideoInfo({ success }) {
      success({ width: 64, height: 64, fps: 24, duration: 1 });
    },
    createVideoDecoder() {
      counts.decoders++;
      let index = 0,
        ended;
      return {
        on(event, fn) {
          if (event === 'ended') ended = fn;
        },
        off() {},
        start() {
          return Promise.resolve();
        },
        getFrameData() {
          if (index === 24) {
            ended();
            return null;
          }
          const bytes = new Uint8Array(64 * 64 * 4).fill(index);
          return { width: 64, height: 64, pkPts: 3000 + index++ * 40, data: bytes.buffer };
        },
        remove() {
          counts.removed++;
        },
      };
    },
    createVKSession() {
      counts.native++;
      let update;
      return {
        on(name, cb) {
          if (name === 'updateAnchors') update = cb;
        },
        start(cb) {
          cb(options.status || 0);
        },
        detectBody() {
          counts.submitted++;
          if (counts.submitted === options.stallOn) return;
          update([anchor]);
        },
        off() {},
        stop() {},
        destroy() {
          counts.closed++;
        },
      };
    },
  });
  const task = (preferLocal = false) =>
    bridge.exports.videoTask(f.wx, { tempFilePath: 'synthetic.mp4' }, 'run', () => {}, preferLocal);
  function cleaned() {
    assert.equal(timers.size, 0);
    assert.equal(counts.closed, counts.native);
    assert.equal(counts.removed, counts.decoders);
    assert.equal(f.files.size, 0);
    for (const s of f.created) assert.equal(s.destroyed, 1);
  }
  return { ...f, task, counts, cleaned, timers };
}

test('permission denial never starts the local inference path or decodes video', async () => {
  for (const status of [112, 2003001, 2003002]) {
    const f = videoFixture({ status });
    await assert.rejects(f.task().run(), { code: 'permission' });
    assert.equal(f.counts.native, 1);
    assert.equal(f.counts.models, 0);
    assert.equal(f.created.length, 0);
    assert.equal(f.counts.decoders, 0);
    f.cleaned();
  }
});

test('mid-video timeout restarts at the first frame and discards the native prefix', async () => {
  const f = videoFixture({ stallOn: 6 });
  const task = f.task();
  const output = task.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.counts.submitted, 6);
  assert.equal(f.timers.size, 1);
  const timeout = [...f.timers.values()][0];
  timeout.fn();
  const result = await output;
  assert.equal(f.counts.decoders, 2);
  assert.equal(f.counts.models, 1);
  assert.equal(result.meta.local33, true);
  assert.equal(result.coverage, 100);
  assert.equal(result.frames.length, 24);
  const detected = f.calls.filter((row) => row.name === 'person');
  assert.equal(detected.length, 24);
  result.frames.forEach(({ lm, t }, index) => {
    close(t, (index * 1000) / 24);
    close(lm[11][0], 0.5);
    close(lm[11][1], 0.5);
    const data = detected[index].inputs[specs.person.input].data;
    close(new Float32Array(data)[112 * 224 + 112], index / 127.5 - 1);
  });
  f.cleaned();
});

test('the explicit local option loads only the 33-point pipeline', async () => {
  const f = videoFixture();
  const result = await f.task(true).run();
  assert.equal(result.meta.local33, true);
  assert.equal(result.frames.length, 24);
  assert.equal(f.counts.native, 0);
  assert.equal(f.counts.decoders, 1);
  assert.equal(f.counts.models, 1);
  f.cleaned();
});

test('cancel during native model creation, ignore a late load, then retry with a new model', async () => {
  const options = { manual: true };
  const f = videoFixture(options);
  const first = f.task(true),
    loading = first.run();
  await new Promise((resolve) => setImmediate(resolve));
  const stale = f.pending.get('person');
  assert.ok(stale);
  first.cancel();
  await assert.rejects(loading, { code: 'cancelled' });
  f.cleaned();
  options.manual = false;
  const retry = f.task(true).run();
  stale.done();
  const result = await retry;
  assert.equal(f.counts.models, 2);
  assert.equal(f.counts.decoders, 1);
  assert.equal(result.frames.length, 24);
  assert.equal(f.created.length, 3);
  f.cleaned();
});

test('a failed model load releases the first session before retrying the same clip', async () => {
  const options = { failLoad: 'pose' };
  const f = videoFixture(options);
  const task = f.task(true);
  await assert.rejects(task.run(), (err) => {
    assert.doesNotMatch(err.message, /private-fixture|synthetic\.mp4|fixture load failed/);
    return true;
  });
  assert.equal(f.calls.length, 0);
  assert.equal(f.counts.decoders, 0);
  f.cleaned();
  options.failLoad = null;
  const retried = await f.task(true).run();
  assert.equal(retried.meta.local33, true);
  assert.equal(retried.frames.length, 24);
  assert.equal(f.counts.models, 2);
  f.cleaned();
});

test('model output axes cannot silently transpose the 2254 proposals', () => {
  const f = fixture();
  const results = boxes();
  results['Identity:0'].shape = [1, 12, 2254];
  assert.throws(() => f.local.region(results, 224, 224), /维度/);
});
test('duplicate start shares loading, dispose cancels the pending native session', async () => {
  const f = fixture({ manual: true });
  const a = f.start(),
    b = f.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a, b);
  assert.equal(f.created.length, 1);
  const stale = f.pending.get('person');
  f.runner.dispose();
  await assert.rejects(a, /取消/);
  stale.done();
  f.verifyCleanup();
});
test('device check runs both graphs without running the video decoder or writing a score', async () => {
  const f = fixture();
  const stages = [];
  await f.start();
  await f.runner.verify((t) => stages.push(t));
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ['person', 'pose'],
  );
  assert.equal(stages.length, 2);
  for (const row of f.calls)
    assert.ok(new Float32Array(Object.values(row.inputs)[0].data).every((n) => n === 0));
  f.verifyCleanup();
});
test('failed initialization identifies the model and stage without leaking native details', async () => {
  for (const [options, code] of [
    [{ diskFull: true }, 'D3.2'],
    [{ failLoad: 'person' }, 'D6'],
    [{ failLoad: 'pose' }, 'P6'],
  ]) {
    const f = fixture(options);
    await assert.rejects(f.start(), (e) => e.modelStep === code && !/fixture|private|\.onnx/.test(e.message));
    f.verifyCleanup();
  }
});

// Purely synthetic geometry: two anchors can predict opposite orientations
// for a single runner. Neither the highest score nor the small box alone
// identifies the person.
function pairedProposals({
  hip = [113, 112],
  head = [112, 178],
  upper = [113, 146],
  direction = [0, 56],
  stronger = false,
} = {}) {
  const out = boxes();
  const score = new Float32Array(out['Identity_1:0'].data);
  const v = new Float32Array(out['Identity:0'].data);
  v[8] = 108;
  v[9] = 80;
  score[1] = stronger ? 6 : 1;
  v.set(
    [
      head[0] - 4,
      head[1] - 4,
      40,
      40,
      hip[0] - 4,
      hip[1] - 4,
      hip[0] - 4 + direction[0],
      hip[1] - 4 + direction[1],
      upper[0] - 4,
      upper[1] - 4,
      0,
      0,
    ],
    12,
  );
  return out;
}
test('running chooses the continuous upright track over a higher-scored reversed proposal', () => {
  const { local } = fixture();
  const prev = local.region(boxes(), 224, 224, 'run');
  for (const stronger of [true, false]) {
    const sample = pairedProposals({ stronger });
    assert.equal(local.region(sample, 224, 224, 'run'), null, 'no prior lock means skip ambiguous frame');
    const target = local.region(sample, 224, 224, 'run', prev);
    assert.ok(target && target.cos > 0.99);
    assert.equal(target.cx, 112);
    assert.equal(target.cy, 112);
    assert.equal(local.region(sample, 224, 224, 'run', { ...prev, cx: 28 }), null);
    assert.throws(() => local.region(sample, 224, 224, 'pushup', prev), { code: 'multiple' });
  }
});
test('two close face boxes cannot mask distinct bodies or a second upright subject', () => {
  const { local } = fixture();
  const prev = local.region(boxes(), 224, 224, 'run');
  for (const other of [
    { head: [112, 112], hip: [173, 112], upper: [173, 81], direction: [0, -56] },
    { head: [120, 176], hip: [160, 120], upper: [160, 147] },
    { head: [160, 140], hip: [113, 112], upper: [167, 85], direction: [0, -56] },
    { head: [114, 179], hip: [111, 111], direction: [0, 22] },
  ])
    assert.throws(() => local.region(pairedProposals(other), 224, 224, 'run', prev), { code: 'multiple' });
});
test('same orientation and coincident torso can survive small-box drift', () => {
  const { local } = fixture();
  const target = local.region(
    pairedProposals({ head: [142, 112], upper: [112, 85], direction: [0, -55] }),
    224,
    224,
    'run',
  );
  assert.equal(target.cos, 1);
});

// Synthetic joint positions inside the 112 px crop. Horizontal offsets are
// in image pixels, so different crops can resolve to the same physical torso.
function upright(dx = 0, partial = false) {
  const out = landmarks();
  const coords = new Float32Array(out.Identity.data);
  for (let i = 0; i < 33; i++) {
    const y = i < 23 ? 64 : i < 25 ? 128 : i < 27 ? 180 : 235;
    coords.set([128 + (dx * 256) / 112, y, 0, partial && i >= 27 ? -20 : 6, 6], i * 5);
  }
  return out;
}

test('running verifies a second crop in frame space and never merges independent poses', async () => {
  let poses = [upright(), upright(-32)];
  const f = fixture({
    inference: (name) => (name === 'person' ? boxes({ second: [144, 112] }) : poses.shift()),
  });
  await f.start();
  const frame = image(224, 224);
  const recovered = await f.runner.detect(frame, 'run');
  close(recovered[23][0], 0.5);
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ['person', 'pose', 'pose'],
  );
  poses = [upright(), upright()];
  await assert.rejects(f.runner.detect(frame, 'run'), { code: 'multiple' });
  f.verifyCleanup();
});

test('an oblique reversed crop without a pose does not make a second runner', async () => {
  const proposal = pairedProposals({ direction: [-8, 32] });
  const poses = [upright(), landmarks(0.1)];
  const f = fixture({ inference: (name) => (name === 'person' ? proposal : poses.shift()) });
  await f.start();
  const lm = await f.runner.detect(image(224, 224), 'run');
  assert.ok(lm[31]);
  assert.equal(poses.length, 0);
  f.verifyCleanup();
});

test('discard an isolated incomplete second track, stop on persistent ambiguity', async () => {
  let competing = true;
  let poses = [
    upright(),
    upright(0, true),
    upright(),
    upright(),
    upright(0, true),
    upright(),
    upright(0, true),
  ];
  const f = fixture({
    inference: (name) => (name === 'person' ? boxes(competing ? { second: [185, 112] } : {}) : poses.shift()),
  });
  await f.start();
  const detect = () => f.runner.detect(image(224, 224), 'run');
  assert.equal(await detect(), null);
  competing = false;
  assert.ok(await detect());
  competing = true;
  assert.equal(await detect(), null);
  await assert.rejects(detect(), { code: 'ambiguous' });
  f.verifyCleanup();
});

test('a missing box can reuse only the search area, with fresh evidence and bounded age', async () => {
  let empty = false;
  const poses = [upright(), upright(4), landmarks(0.1), upright(5)];
  const f = fixture({ inference: (name) => (name === 'person' ? boxes({ empty }) : poses.shift()) });
  await f.start();
  const detect = (ms) => f.runner.detect(image(224, 224), 'run', ms);
  close((await detect(50))[23][0], 0.5);
  empty = true;
  close((await detect(50))[23][0], 116 / 224);
  assert.equal(await detect(100), null);
  close((await detect(200))[23][0], 117 / 224);
  assert.equal(await detect(1), null);
  assert.equal(f.calls.filter((c) => c.name === 'pose').length, 4);
  f.verifyCleanup();
});

test('unverified distant boxes never enter the report and time out in source time', async () => {
  for (const ms of [20, 40, 60]) {
    let pass = 0;
    const f = fixture({
      inference: (name) =>
        name === 'person' ? boxes({ second: [185, 112] }) : pass++ % 2 ? landmarks(0.1) : upright(),
    });
    await f.start();
    const detect = () => f.runner.detect(image(224, 224), 'run', ms);
    for (let t = ms; t < 120; t += ms) assert.equal(await detect(), null);
    await assert.rejects(detect(), { code: 'ambiguous' });
    f.verifyCleanup();
  }
});

test('an abrupt subject swap is never appended to the previous run', async () => {
  const poses = [upright(), upright(38), upright(42)];
  const f = fixture({ inference: (name) => (name === 'person' ? boxes() : poses.shift()) });
  await f.start();
  const detect = () => f.runner.detect(image(224, 224), 'run');
  assert.ok(await detect());
  assert.equal(await detect(), null);
  await assert.rejects(detect(), { code: 'ambiguous' });
  f.verifyCleanup();
});

test('multi-person diagnostics keep the actual engine, time and counts after cleanup', async () => {
  const f = videoFixture({
    inference: (name) => (name === 'person' ? boxes({ second: [185, 112] }) : upright()),
  });
  const task = f.task(true);
  await assert.rejects(task.run(), (e) => e.code === 'multiple' && /0\.00 秒处疑似多人/.test(e.message));
  assert.equal(task.engine(), 'local33');
  assert.equal(task.diagnostic(), '本机 33 点 · 1 帧已读 · 0 帧有效');
  f.cleaned();
  const native = videoFixture();
  const ok = native.task();
  await ok.run();
  assert.equal(ok.engine(), 'visionkit');
  native.cleaned();
});

test('an overcrowded proposal set needs a fresh single pose in the padded full frame', async () => {
  const many = boxes();
  const scores = new Float32Array(many['Identity_1:0'].data);
  const v = new Float32Array(many['Identity:0'].data);
  for (let i = 1; i <= 4; i++) {
    const x = [30, 70, 156, 196][i - 1] - (4 + 8 * Math.floor(i / 2));
    scores[i] = 1;
    v.set([x, 108, 16, 16, x, 108, x, 52, x, 80, 0, 0], 12 * i);
  }
  const results = [boxes(), many, boxes()];
  const f = fixture({ inference: (name) => (name === 'person' ? results.shift() : upright()) });
  await f.start();
  const frame = image(224, 224);
  assert.ok(await f.runner.detect(frame, 'run'));
  const rescued = await f.runner.detect(frame, 'run');
  assert.ok(rescued);
  close(rescued[23][0], 0.5);
  close(rescued[11][1], 0.5 - (28 * 1.125) / 224);
  assert.equal(results.length, 0);
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ['person', 'pose', 'person', 'person', 'pose'],
  );
  f.verifyCleanup();
});

test('a weak second proposal needs a matching full-frame rescan, never copied joints', async () => {
  const boxesByFrame = [boxes(), boxes({ second: [185, 112] }), boxes({ second: [185, 112] }), boxes()];
  const poses = [upright(), upright(), landmarks(0.1), upright(), landmarks(0.1), upright(2)];
  const f = fixture({ inference: (name) => (name === 'person' ? boxesByFrame.shift() : poses.shift()) });
  await f.start();
  const detect = () => f.runner.detect(image(224, 224), 'run', 50);
  assert.ok(await detect());
  assert.equal(await detect(), null);
  const result = await detect();
  close(result[23][0], (112 + 2 * 1.0625) / 224);
  assert.equal(poses.length, 0);
  f.verifyCleanup();
});
