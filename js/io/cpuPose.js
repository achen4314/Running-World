// Independent WebAssembly fallback for browsers without usable WebGL.
// Reads upright RGBA, maps both model heads back to normalized full-frame coordinates.
import { person, pose } from './poseGraphs.js';
import { graphRunner } from './graphRunner.js';
import { group, resources } from './modelAssets.js';

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const anchors = [];
for (const [cells, count] of [
  [28, 2],
  [14, 2],
  [7, 6],
]) {
  for (let row = 0; row < cells; row++)
    for (let col = 0; col < cells; col++) {
      const x = ((col + 0.5) * 224) / cells,
        y = ((row + 0.5) * 224) / cells;
      for (let i = 0; i < count; i++) anchors.push([x, y]);
    }
}
function dataFor(outputs, count) {
  const tensor = Object.values(outputs || {}).find((o) => o?.data?.byteLength === count * 4);
  if (!tensor || (tensor.type && tensor.type !== 'float32')) throw Error('备用识别结果格式不兼容');
  // The proposal and coordinate axes
  // cannot be transposed: [12,2254] has the right byte count but wrong meaning.
  if (tensor.shape) {
    const axes = Array.from(tensor.shape).filter((n) => n !== 1);
    const expected = count === anchors.length * 12 ? [anchors.length, 12] : count === 1 ? [] : [count];
    if (axes.length !== expected.length || axes.some((n, i) => n !== expected[i]))
      throw Error('备用识别输出维度不兼容');
  }
  return new Float32Array(tensor.data);
}
// Sample pixel centres with bilinear interpolation. Keep aspect ratio and
// pad beyond the frame. Detector uses RGB [-1,1] NCHW; pose uses [0,1] NHWC.
function sample(input, roi, padding = 1) {
  const { width: w, height: h, frameBuffer } = input;
  const src = new Uint8Array(frameBuffer);
  const n = roi ? 256 : 224,
    pixels = n * n;
  const { cx, cy, side, cos, sin } = roi || {
    cx: w / 2,
    cy: h / 2,
    side: Math.max(w, h) * padding,
    cos: 1,
    sin: 0,
  };
  const stride = side / n;
  const out = new Float32Array(3 * pixels);
  for (let j = 0; j < n; j++) {
    const v = (j + 0.5 - n / 2) * stride;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5 - n / 2) * stride;
      const x = cx + u * cos - v * sin - 0.5,
        y = cy + u * sin + v * cos - 0.5;
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) continue;
      const x0 = Math.min(w - 2, Math.floor(x)),
        y0 = Math.min(h - 2, Math.floor(y));
      const a = x - x0,
        b = y - y0,
        idx = (y0 * w + x0) * 4;
      const dest = j * n + i;
      for (let ch = 0; ch < 3; ch++) {
        const p = idx + ch,
          q = p + w * 4;
        const value = ((1 - a) * src[p] + a * src[p + 4]) * (1 - b) + ((1 - a) * src[q] + a * src[q + 4]) * b;
        if (roi) out[3 * dest + ch] = value / 255;
        else out[dest + ch * pixels] = value / 127.5 - 1;
      }
    }
  }
  return out.buffer;
}
function overlap(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}
function proposals(outputs, width, height, padding = 1) {
  const score = dataFor(outputs, anchors.length),
    features = dataFor(outputs, anchors.length * 12);
  const candidates = [];
  for (let i = 0; i < anchors.length; i++) {
    if (!(score[i] >= 0) || !Number.isFinite(score[i])) continue;
    const k = 12 * i,
      [x, y] = anchors[i],
      w = features[k + 2],
      h = features[k + 3];
    if (!(w > 0 && h > 0) || ![w, h, features[k], features[k + 1]].every(Number.isFinite)) continue;
    const dx = features[k + 6] - features[k + 4],
      dy = features[k + 7] - features[k + 5];
    const radius = Math.hypot(dx, dy);
    if (!(radius > 0 && radius <= 224)) continue;
    const scale = (Math.max(width, height) * padding) / 224;
    const cx = width / 2 + (x + features[k + 4] - 112) * scale,
      cy = height / 2 + (y + features[k + 5] - 112) * scale;
    if (![cx, cy].every(Number.isFinite) || cx < 0 || cy < 0 || cx > width || cy > height) continue;
    candidates.push({
      x: x + features[k] - w / 2,
      y: y + features[k + 1] - h / 2,
      w,
      h,
      score: score[i],
      shoulderX: width / 2 + (x + features[k + 8] - 112) * scale,
      shoulderY: height / 2 + (y + features[k + 9] - 112) * scale,
      roi: { cx, cy, side: radius * 2 * scale, cos: -dy / radius, sin: dx / radius },
    });
  }
  // Proposals are face boxes. Validate spatially distinct crops with the
  // landmark head before treating any of them as a second subject.
  const selected = [];
  for (const p of candidates.sort((a, b) => b.score - a.score)) {
    if (selected.some((s) => overlap(p, s) > 0.3 ||
        (Math.hypot(s.roi.cx-p.roi.cx, s.roi.cy-p.roi.cy) < 0.08*Math.min(s.roi.side,p.roi.side) &&
         s.roi.cos*p.roi.cos+s.roi.sin*p.roi.sin > 0.9))) continue;
    selected.push(p);
    if (selected.length === 3) break;
  }
  return selected.map((p) => p.roi);
}

function recover(outputs, roi, w, h) {
  const confidence = dataFor(outputs, 1)[0];
  if (confidence < 0.55 || confidence > 1) return null;
  const c = dataFor(outputs, 195);
  return Array.from({ length: 33 }, (_, i) => {
    const k = i * 5, u = (c[k]-128) * roi.side / 256, v = (c[k+1]-128) * roi.side / 256;
    const x = (roi.cx + u * roi.cos - v * roi.sin) / w;
    const y = (roi.cy + u * roi.sin + v * roi.cos) / h;
    return {
      x, y, z: c[k+2] * roi.side / (256*w),
      visibility: Math.min(sigmoid(c[k+3]),sigmoid(c[k+4])),
    };
  });
}

async function head(graph, bytes, kernel, file) {
  if (resources[graph.name][2] !== graph.sha256) throw Error('参数与计算图不匹配');
  const { instance } = await WebAssembly.instantiate(kernel);
  const runner = graphRunner(graph, bytes.buffer, { api: instance.exports, file });
  const input = graph.tensors[graph.inputs[0]];
  const run = (data, check = false) => {
    const out = runner.run({ [input.name]: { data } });
    // Blank-input reference activations from the original FP32 models on
    // ONNX Runtime. Only a functional probe, never a motion measurement.
    const reference = { 2254: -216.066803, 27048: -12.928257, 195: 122.014008, 1: 0 };
    for (const n of graph.name === 'person' ? [2254, 27048] : [1, 195]) {
      const values = dataFor(out, n);
      if (!values.every(Number.isFinite) || (check && Math.abs(values[0] - reference[n]) > 0.05))
        throw Error('推理输出异常');
    }
    return out;
  };
  run(new ArrayBuffer(input.bytes), true);
  return run;
}

export async function cpuPose(notify, scalarOnly = false, read) {
  const names = scalarOnly ? ['scalar'] : ['simd', 'scalar'];
  let last;
  for (const name of names) {
    try {
      const { bytes, cached, offline } = await group(['person','pose',name], notify, read);
      const detect = await head(person, bytes.person, bytes[name], name);
      const locate = await head(pose, bytes.pose, bytes[name], name);
      let lastBox = null, lastTime = -Infinity;
      return {
        cached, offline, name, delegate: 'WASM',
        reset() { lastBox = null; lastTime = -Infinity; },
        detectForVideo(canvas, time) {
          const { width, height } = canvas;
          const image = canvas.getContext('2d', { willReadFrequently:true }).getImageData(0, 0, width, height);
          const input = { width, height, frameBuffer: image.data.buffer };
          const rects = proposals(detect(sample(input)), width, height);
          // A crop can be reused for a brief occlusion, never coordinates.
          if (!rects.length && lastBox && time >= lastTime && time-lastTime <= 250) rects.push(lastBox);
          const landmarks = [];
          for (const roi of rects) {
            const p = recover(locate(sample(input, roi)), roi, width, height);
            if (!p) continue;
            if (roi !== lastBox && !landmarks.length) {
              lastBox = roi;
              lastTime = time;
            }
            landmarks.push(p);
          }
          return { landmarks };
        },
      };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
