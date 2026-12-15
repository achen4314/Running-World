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
