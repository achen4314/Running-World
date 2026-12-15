import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

const rev = '48b10fa505aeb51fbd127fc60a5c660040e823b7';
const models = [
  [
    'person',
    'person_detection_mediapipe',
    '47fd5599d6fa17608f03e0eb0ae230baa6e597d7e8a2c8199fe00abea55a701f',
  ],
  ['pose', 'pose_estimation_mediapipe', '9d89c599319a18fb7d2e28451a883476164543182bafca5f09eb2cf767ed2f3f'],
];
const here = fileURLToPath(new URL('.', import.meta.url));
const cache = here + '.cache/';
const digest = (b) => createHash('sha256').update(b).digest('hex');
function getModel(name, path, sha) {
  const filename = cache + name + '.onnx';
  if (fs.existsSync(filename)) {
    const existing = fs.readFileSync(filename);
    if (digest(existing) === sha) return existing;
  }
  const url =
    'https://media.githubusercontent.com/media/opencv/opencv_zoo/' +
    rev +
    '/models/' +
    path +
    '/' +
    path +
    '_2023mar.onnx';
  const data = execFileSync(
    'curl',
    ['--proto', '=https', '--proto-redir', '=https', '--max-time', '120', '--retry', '2', '-fsSL', url],
    { maxBuffer: 14000000 },
  );
  if (digest(data) !== sha) throw Error('模型文件校验失败 ' + name);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(filename, data);
  return data;
}
// Each layout contains only references to unchanged byte ranges in the
// pinned model and small literal protobuf fields. No executable patches.
function compatible(name, original) {
  const layout = JSON.parse(fs.readFileSync(here + name + '.json', 'utf8'));
  const data = Buffer.concat(
    layout.parts.map((part) => {
      if (typeof part === 'string') return Buffer.from(part, 'base64');
      const [start, length] = part;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(length) ||
        start < 0 ||
        length < 1 ||
        start + length > original.length
      )
        throw Error('Invalid model range');
      return original.subarray(start, start + length);
    }),
  );
  if (data.length !== layout.size || digest(data) !== layout.sha256) throw Error('模型结构校验失败 ' + name);
  return data;
}
export function packModels(root) {
  const notice =
    fs.readFileSync(here + 'NOTICE.md', 'utf8') + '\n' + fs.readFileSync(here + 'LICENSE', 'utf8');
  for (const [name, path, sha] of models) {
    const original = compatible(name, getModel(name, path, sha));
    const middle = Math.ceil(original.length / 2);
    const chunks = [original.subarray(0, middle), original.subarray(middle)];
    const restored = [];
    for (const [idx, part] of chunks.entries()) {
      const dir = name + (idx + 1);
      const out = root + '/' + dir;
      fs.mkdirSync(out, { recursive: true });
      const data = brotliCompressSync(part, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
      if (data.length > 1900000) throw Error('微信模型分包过大 ' + dir);
      fs.writeFileSync(out + '/data.br', data);
      // Each lazy subpackage reads only its own resource.
      const text = `module.exports = {
        read() {
          const fs = wx.getFileSystemManager();
          const options = {filePath:"/${dir}/data.br",compressionAlgorithm:"br"};
          if (typeof fs.readCompressedFileSync === 'function') {
            try { return fs.readCompressedFileSync(options); }
            catch (err) { if (typeof fs.readCompressedFile !== 'function') throw err; }
          }
          return new Promise((resolve, reject) => fs.readCompressedFile({
            ...options, success: result => resolve(result.data), fail: reject
          }));
        },
        notice: ${JSON.stringify(notice)}
      };\n`;
      fs.writeFileSync(out + '/index.js', text);
      restored.push(brotliDecompressSync(fs.readFileSync(out + '/data.br')));
    }
    if (digest(Buffer.concat(restored)) !== digest(original)) throw Error('微信模型分片损坏 ' + name);
  }
}
