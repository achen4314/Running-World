// Load the exact modules and weights sent to WeChat. Only the wx file and
// module-resolution bridges are simulated. Numerical answers are from ORT CPU.
const test = require('node:test'),
  assert = require('node:assert/strict');
const { readFileSync } = require('node:fs'),
  { join } = require('node:path');
const { compileFunction } = require('node:vm'),
  { brotliDecompressSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const root = join(__dirname, '../../miniprogram');
const blobs = (name) => readFileSync(join(root, 'kernels', name + '.wasm'));
const weights = (name) =>
  Buffer.concat([1, 2].map((i) => brotliDecompressSync(readFileSync(join(root, name + i + '/data.br')))));
function fixture(kind) {
  const hits = [],
    files = [];
  const wasm = {
    async instantiate(path, imports) {
      if (kind === 'scalar' && path.includes('simd')) throw Error('unsupported');
      const src = readFileSync(join(root, path));
      assert.equal(WebAssembly.Module.imports(new WebAssembly.Module(src)).length, 0);
      hits.push(path);
      return WebAssembly.instantiate(src, imports);
    },
  };
  const wx = {
    env: { USER_DATA_PATH: '/unused' },
    getFileSystemManager() {
      return {
        readCompressedFileSync({ filePath }) {
          files.push(filePath);
          return Uint8Array.from(brotliDecompressSync(readFileSync(join(root, filePath)))).buffer;
        },
        writeFileSync() {
          throw Error('No model file needed');
        },
      };
    },
    createInferenceSession() {
      throw Error('Unexpected native session 2004001');
    },
  };
  const load = (path) => {
    const mod = {};
    compileFunction(readFileSync(join(root, path), 'utf8'), ['module', 'require', 'WXWebAssembly', 'wx'])(
      mod,
      lib,
      wasm,
      wx,
    );
    return mod.exports;
  };
  const lib = (k) => load('components/motion/' + k.slice(2) + '.js');
  lib.async = async (k) => load(k.split('../../')[1]);
  return { wx, hits, files, lib, wasm };
}
const reference = {
  person: [
    [-216.066803, -41.2002945, -58.876],
    [-12.928257, -13.249074, 0.8588842],
  ],
  pose: [
    [122.0140076, -74.0823364, -2.0325611],
    [-1e-7, -1e-7, -1e-7],
  ],
};
for (const variant of ['simd', 'scalar']) {
  test(variant + ' executes both sessions in memory without using native inference', async () => {
    const { lib, wx, hits, files } = fixture(variant);
    const local = lib('./local-pose').localPose(wx);
    try {
      await local.start();
      assert.equal(hits.length, 2);
      assert.ok(hits.every((x) => x.endsWith('/' + variant + '.wasm')));
      assert.equal(files.length, 4);
      await local.verify(() => {});
      const empty = { width: 160, height: 160, frameBuffer: new Uint8Array(160 * 160 * 4).fill(128).buffer };
      assert.equal(await local.detect(empty), null);
    } finally {
      local.dispose();
    }
  });
  for (const name of ['person', 'pose'])
    test(variant + ' ' + name + ' reproduces reference output axes, values and repeatability', async () => {
      const { lib } = fixture(variant);
      const graph = lib('./graphs/' + name);
      const model = weights(name);
      assert.equal(createHash('sha256').update(model).digest('hex'), graph.sha256);
      const api = (await WebAssembly.instantiate(blobs(variant), {})).instance.exports;
      const runner = lib('./portable').graphRunner(graph, Uint8Array.from(model).buffer, {
        api,
        file: variant,
      });
      const input = graph.tensors[graph.inputs[0]];
      const x = { [input.name]: { data: new ArrayBuffer(input.bytes) } };
      const out = await runner.run(x);
      for (const [i, id] of graph.outputs.entries()) {
        const spec = graph.tensors[id],
          tensor = out[spec.name];
        assert.deepEqual(tensor.shape, spec.shape);
        const values = new Float32Array(tensor.data);
        assert.ok(values.every(Number.isFinite));
        for (const [j, at] of [0, Math.floor(values.length / 2), values.length - 1].entries()) {
          // Raw activations have different scales; allow FP32 accumulation error.
          const expected = reference[name][i][j];
          assert.ok(
            Math.abs(values[at] - expected) < Math.max(0.003, Math.abs(expected) * 0.0001),
            values[at] + ' vs ' + expected,
          );
        }
      }
      const checksum = (result) =>
        createHash('sha256')
          .update(Buffer.from(Object.values(result)[0].data))
          .digest('hex');
      const original = checksum(out);
      new Float32Array(x[input.name].data).fill(0.6);
      const other = await runner.run(x);
      assert.notEqual(checksum(other), original);
      assert.equal(checksum(out), original);
      new Float32Array(x[input.name].data).fill(0);
      assert.equal(checksum(await runner.run(x)), original);
      runner.destroy();
      await assert.rejects(runner.run(x));
    });
}

// Run real kernels and corrupt just the selected output in the adapter.
function injected(fault) {
  const f = fixture('simd');
  const loader = (path) => {
    const lib = f.lib(path);
    if (path !== './portable') return lib;
    const open = lib.open;
    lib.open = async (...args) => {
      const runner = await open(...args);
      const run = runner.run.bind(runner);
      let i = 0;
      runner.run = async (input) => {
        const result = await run(input);
        fault(args[0], runner.file, ++i, result, input);
        return result;
      };
      return runner;
    };
    return lib;
  };
  loader.async = f.lib.async;
  const mod = {};
  compileFunction(readFileSync(join(root, 'components/motion/local-pose.js'), 'utf8'), [
    'module',
    'require',
    'WXWebAssembly',
  ])(mod, loader, f.wasm);
  return mod.exports.localPose(f.wx);
}
for (const mode of ['exception', 'zero', 'NaN', 'shape'])
  test('D7 startup recovers with a verified scalar graph after ' + mode, async () => {
    const log = [];
    const local = injected((name, file, i, out) => {
      if (name !== 'person') return;
      log.push(file);
      if (file !== 'simd') return;
      if (mode === 'exception') throw Error('private device detail');
      if (mode === 'shape') Object.values(out)[0].shape = [99];
      else for (const x of Object.values(out)) new Float32Array(x.data).fill(mode === 'zero' ? 0 : NaN);
    });
    try {
      await local.start();
      await local.verify(() => {});
      assert.equal(local.engine(), '通用计算');
      assert.deepEqual(log, ['simd', 'scalar', 'scalar']);
    } finally {
      local.dispose();
    }
  });
test('a mid-clip trap replays the same pixels once and leaves subsequent frames on scalar', async () => {
  const log = [];
  const local = injected((name, file, i, out, input) => {
    if (name !== 'person') return;
    const x = new Float32Array(Object.values(input)[0].data);
    log.push([file, x[112 * 224 + 112]]);
    if (file === 'simd' && i === 2) throw Error('trap');
  });
  try {
    await local.start();
    const image = { width: 128, height: 128, frameBuffer: new Uint8Array(128 * 128 * 4).fill(165).buffer };
    await local.detect(image, 'run');
    await local.detect(image, 'run');
    assert.deepEqual(
      log.map((x) => x[0]),
      ['simd', 'simd', 'scalar', 'scalar', 'scalar'],
    );
    assert.notEqual(log[1][1], 0);
    assert.equal(log[1][1], log[3][1]);
    assert.equal(log[2][1], 0);
  } finally {
    local.dispose();
  }
});
for (const fault of ['person', 'pose'])
  test('both engines failing ' + fault + ' cannot pass or expose native error data', async () => {
    const local = injected((name, file, i, out) => {
      if (name !== fault) return;
      if (fault === 'person') throw Error('private detail');
      for (const obj of Object.values(out)) new Float32Array(obj.data).fill(NaN);
    });
    await assert.rejects(
      local.start(),
      (e) => e.modelStep === (fault === 'person' ? 'D7.1' : 'P7.2') && !e.message.includes('private'),
    );
    await assert.rejects(local.start(), /取消/);
  });
