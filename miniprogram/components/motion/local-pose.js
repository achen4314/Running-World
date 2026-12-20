// Both OpenCV Zoo models run locally. Pixel positions are mapped back to the
// original upright frame before metrics are computed (see tools/wechat/models).
const models = {
  person: { size: 11963540, input: 'input_1:0', shape: [1, 3, 224, 224] },
  pose: { size: 5024183, input: 'input_1', shape: [1, 256, 256, 3] },
};
const split = {
  person: [() => require.async('../../person1/index.js'), () => require.async('../../person2/index.js')],
  pose: [() => require.async('../../pose1/index.js'), () => require.async('../../pose2/index.js')],
};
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
  // WeChat may squeeze singleton axes. The proposal and coordinate axes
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
// The small face boxes are detector proposals, not person IDs. In profile
// the runner's feet can yield a second, reversed estimate of the same body.
// Compare physical locations in pixels, normalized by the smaller crop radius.
function separation(a, b) {
  const unit = 0.5 * Math.min(a.side, b.side);
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) / unit;
}
const alignment = (a, b) => a.cos * b.cos + a.sin * b.sin;
const scaleRatio = (a, b) => Math.min(a.side, b.side) / Math.max(a.side, b.side);
function continues(previous, roi) {
  return (
    previous &&
    separation(previous, roi) < 0.35 &&
    scaleRatio(previous, roi) > 0.65 &&
    alignment(previous, roi) > 0.8
  );
}
function sceneError(code = 'multiple') {
  const error = Error(code === 'multiple' ? '画面中有多人，请使用单人视频' : '无法持续确认同一位跑者');
  error.code = code;
  return error;
}
// Without a pose verifier, stay conservative about competing detections.
function region(outputs, width, height, id, previous, review, padding = 1) {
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
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  const running = id === 'run';
  // A higher logit on a shoe must not flip an established upright runner.
  const first =
    (running && previous && candidates.find((c) => c.roi.cos > 0.5 && continues(previous, c.roi))) ||
    (running && review && candidates.find((c) => c.roi.cos > 0.5)) ||
    candidates[0];
  let ambiguous = false;
  for (const c of candidates) {
    if (c === first) continue;
    const a = first.roi,
      b = c.roi;
    const distance = separation(a, b),
      angle = alignment(a, b),
      scale = scaleRatio(a, b);
    const shoulderGap =
      Math.hypot(first.shoulderX - c.shoulderX, first.shoulderY - c.shoulderY) /
      (0.5 * Math.min(a.side, b.side));
    if (overlap(c, first) >= 0.3 && !(distance > 0.4 && shoulderGap > 0.4)) continue;
    if (distance < 0.2 && shoulderGap < 0.2 && scale > 0.7 && angle > 0.9) continue;
    if (
      running &&
      distance < 0.3 &&
      scale > 0.65 &&
      angle < -0.5 &&
      ((a.cos > 0.5 && b.cos < -0.4) || (b.cos > 0.5 && a.cos < -0.4))
    ) {
      // Without a previous valid frame we cannot choose between directions.
      // Discard this frame rather than mixing people or inventing a skeleton.
      if (a.cos <= 0.5 || !continues(previous, a)) ambiguous = true;
      continue;
    }
    // A frame with only inverted/sideways alternatives around a common hip
    // is not a reliable running observation. Never assign it to a runner.
    if (running && a.cos < -0.4 && b.cos < 0.5 && distance < 0.35 && scale > 0.65) {
      ambiguous = true;
      continue;
    }
    if (!running || !review) throw sceneError();
    // Suppress repeated proposals for the same crop. Limit the additional
    // per-frame work on a phone. An unresolved crowd is never a valid frame.
    if (review.some((r) => separation(r, b) < 0.15 && alignment(r, b) > 0.95 && scaleRatio(r, b) > 0.8))
      continue;
    review.push(b);
    if (review.length > 3) return null;
  }
  if (ambiguous || (running && first.roi.cos < -0.4)) return null;
  return first.roi;
}
// Pose crops differ in scale and rotation. Compare their recovered torsos
// in upright frame pixels, not in crop coordinates or stretched unit space.
function torso(lm, width, height) {
  if (!lm) return null;
  const centre = (i) => {
    const a = lm[i] || lm[i + 1],
      b = lm[i + 1] || a;
    return a && [((a[0] + b[0]) * width) / 2, ((a[1] + b[1]) * height) / 2];
  };
  const hip = centre(23),
    shoulder = centre(11);
  if (!hip || !shoulder) return null;
  const size = Math.hypot(hip[0] - shoulder[0], hip[1] - shoulder[1]);
  return { hip, shoulder, size, upright: shoulder[1] <= hip[1] };
}
function torsoGap(a, b) {
  const delta = (k) => Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1]);
  return Math.max(delta('hip'), delta('shoulder')) / Math.max(1, Math.min(a.size, b.size));
}
const runningJoints = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
function complete(lm) {
  return !!lm && runningJoints.every((i) => lm[i]);
}
function recover(outputs, roi, width, height) {
  const confidence = dataFor(outputs, 1)[0];
  if (!Number.isFinite(confidence) || confidence < 0.6 || confidence > 1) return null;
  const coords = dataFor(outputs, 195);
  const lm = [];
  for (let i = 0; i < 33; i++) {
    const k = i * 5,
      u = ((coords[k] - 128) * roi.side) / 256,
      v = ((coords[k + 1] - 128) * roi.side) / 256;
    const x = (roi.cx + u * roi.cos - v * roi.sin) / width;
    const y = (roi.cy + u * roi.sin + v * roi.cos) / height;
    const visibility = Math.min(sigmoid(coords[k + 3]), sigmoid(coords[k + 4]));
    lm.push(
      Number.isFinite(x + y + visibility) && x >= 0 && x <= 1 && y >= 0 && y <= 1 && visibility > 0.3
        ? [x, y, 0, visibility]
        : null,
    );
  }
  return lm;
}
function portableAvailable() {
  return typeof WXWebAssembly !== 'undefined' && typeof WXWebAssembly.instantiate === 'function';
}
function supported(wx) {
  return (
    (portableAvailable() || typeof wx.createInferenceSession === 'function') &&
    typeof wx.getFileSystemManager === 'function' &&
    !!wx.env?.USER_DATA_PATH &&
    typeof require.async === 'function'
  );
}
// Two losslessly compressed subpackages per model. A private temporary copy
// is required by the native API. Never write frames or results to this file.
function localPose(wx, loaders = split) {
  const files = wx.getFileSystemManager();
  const sessions = {},
    paths = [];
  let previous = null,
    track = null,
    age = 0,
    conflict = '',
    uncertainMs = 0;
  let closed = false,
    starting,
    abortLoad;
  function problem(name, step, e) {
    const id = (name === 'person' ? 'D' : 'P') + step;
    const stage = step.split('.')[0];
    const desc = {
      1: '读取分包',
      2: '解压',
      3: '写入文件',
      4: '核对文件',
      5: '创建推理会话',
      6: '启动推理引擎',
      7: '运行模型',
      8: '加载本机计算模块',
    }[stage];
    const msg = String(e?.errMsg || e?.message || '');
    const errno = e?.errno ?? e?.errCode ?? (typeof e === 'number' ? e : null);
    const hint =
      Number(errno) === 1300202 || /disk full|quota|storage full|no space|空间不足/i.test(msg)
        ? '可用空间不足'
        : Number(errno) === 2004010 || /environment not ready/i.test(msg)
          ? '微信引擎尚未就绪'
          : Number(errno) === 2004001
            ? '微信无法创建本机会话'
            : /开发者工具|devtools/i.test(msg)
              ? '请在手机微信中测试'
              : /unsupported|not support|不支持/i.test(msg)
                ? '微信引擎不支持此操作'
                : /network|网络|download/i.test(msg)
                  ? '请检查网络'
                  : '';
    const issue = Error(
      id +
        ' · ' +
        (name === 'person' ? '人体定位' : '姿态识别') +
        desc +
        '失败' +
        (hint ? '，' + hint : '') +
        (Number.isInteger(errno) ? '（微信 ' + errno + '）' : ''),
    );
    issue.modelStep = id;
    return issue;
  }
  const check = () => {
    if (closed) throw Error('已取消识别');
  };
  async function prepare(name, notify, scalarOnly = false) {
    const model = models[name],
      label = name === 'person' ? '人体定位' : '33 点姿态';
    const path =
      wx.env.USER_DATA_PATH +
      '/rw-pose-' +
      Date.now().toString(36) +
      '-' +
      Math.random().toString(36).slice(2) +
      '-' +
      name +
      '.onnx';
    // Use the packaged CPU kernels first. They consume model bytes directly,
    // without creating the native session that can fail with WeChat 2004001.
    let buffer = portableAvailable() ? new Uint8Array(model.size) : null;
    let size = 0,
      part = 0,
      step = '1';
    try {
      for (const load of loaders[name]) {
        check();
        part++;
        step = '1.' + part;
        notify(label + ' · 加载分包 ' + part + '/2');
        const chunk = await load();
        check();
        step = '2.' + part;
        const raw = await chunk.read();
        check();
        const data = raw?.data?.byteLength ? raw.data : raw;
        const expected = part === 1 ? Math.ceil(model.size / 2) : Math.floor(model.size / 2);
        if (data?.byteLength !== expected) throw Error('模型分片长度不符');
        step = '3.' + part;
        if (buffer) buffer.set(new Uint8Array(data), size);
        else if (size === 0) {
          paths.push(path);
          files.writeFileSync(path, data);
        } else files.appendFileSync(path, data);
        size += data.byteLength;
      }
      check();
      step = '4';
      if (size !== model.size || (!buffer && files.statSync && files.statSync(path).size !== model.size))
        throw Error('模型长度不符');
      if (buffer) {
        step = '8';
        notify(label + ' · 加载本机计算模块');
        try {
          const runner = await require('./portable').open(name, buffer.buffer, scalarOnly);
          if (closed) {
            runner.destroy();
            check();
          }
          sessions[name] = runner;
          return;
        } catch (e) {
          check();
          if (scalarOnly || typeof wx.createInferenceSession !== 'function') throw e;
          step = '3';
          paths.push(path);
          files.writeFileSync(path, buffer.buffer);
          buffer = null;
          if (files.statSync && files.statSync(path).size !== model.size) throw Error('模型长度不符');
        }
      }
      notify(label + ' · 启动引擎');
      step = '5';
      const session = wx.createInferenceSession({
        model: path,
        precisionLevel: 4,
        allowNPU: false,
        allowQuantize: false,
      });
      if (session) sessions[name] = session;
      if (!session?.onLoad || !session?.onError) throw Error('不支持推理接口');
      step = '6';
      await new Promise((resolve, reject) => {
        abortLoad = reject;
        session.onError(reject);
        session.onLoad(resolve);
      });
      check();
    } catch (e) {
      check();
      throw problem(name, step, e);
    } finally {
      abortLoad = null;
    }
  }
  function validate(name, out, probe) {
    for (const n of name === 'person' ? [2254, 27048] : [1, 195]) {
      const values = dataFor(out, n);
      if (!values.every(Number.isFinite)) throw Error('无效结果');
      if (probe) {
        // Deterministic FP32 activations from ONNX Runtime CPU. Never
        // accept an all-zero or misordered head as a functional engine.
        const ref = { 2254: -216.066803, 27048: -12.928257, 195: 122.014008, 1: 0 };
        if (Math.abs(values[0] - ref[n]) > 0.05) throw Error('自检结果异常');
      }
    }
  }
  function blank(name) {
    return new Float32Array(models[name].shape.reduce((a, b) => a * b)).buffer;
  }
  async function infer(name, data, probe = false, notify = () => {}) {
    const { input, shape } = models[name];
    async function run(bytes, test) {
      check();
      let out;
      try {
        out = await sessions[name].run({ [input]: { shape, type: 'float32', data: bytes } });
      } catch (e) {
        check();
        if (!sessions[name].file && !test) throw e;
        throw problem(name, '7.1', e);
      }
      check();
      try {
        validate(name, out, test && !!sessions[name].file);
      } catch (e) {
        throw problem(name, '7.2', e);
      }
      return out;
    }
    try {
      return await run(data, probe);
    } catch (e) {
      check();
      if (sessions[name]?.file !== 'simd') throw e;
      // One independent scalar rebuild per head. No simulated joints, no
      // skipped frame and no reuse of the failed graph's intermediate state.
      sessions[name].destroy();
      delete sessions[name];
      notify('正在切换通用计算');
      await prepare(name, notify, true);
      const verified = await run(blank(name), true);
      return probe ? verified : run(data, false);
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    abortLoad?.(Error('已取消识别'));
    for (const session of Object.values(sessions))
      try {
        session.destroy();
      } catch {}
    for (const key of Object.keys(sessions)) delete sessions[key];
    for (const path of paths)
      try {
        files.unlinkSync(path);
      } catch {}
  }
  async function start(notify) {
    check();
    if (typeof files.readCompressedFileSync !== 'function' && typeof files.readCompressedFile !== 'function')
      throw problem('person', '2', Error('不支持解压'));
    for (const name of ['person', 'pose']) {
      await prepare(name, notify);
      if (sessions[name].file) await infer(name, blank(name), true, notify);
    }
  }
  return {
    start(notify = () => {}) {
      if (closed) return Promise.reject(Error('已取消识别'));
      if (!starting)
        starting = start(notify).catch((e) => {
          dispose();
          throw e;
        });
      return starting;
    },
    engine() {
      const kind = Object.values(sessions).map((s) => s.file || 'native');
      return kind.includes('scalar') ? '通用计算' : kind.includes('simd') ? '并行计算' : '微信推理';
    },
    async verify(notify) {
      for (const name of ['person', 'pose']) {
        check();
        notify(name === 'person' ? '检查人体定位运算' : '检查姿态运算');
        await infer(name, blank(name), true, notify);
      }
    },
    resetTrack() {
      previous = track = null;
      age = uncertainMs = 0;
      conflict = '';
    },
    async detect(image, id, sampleMs = 1000 / 30) {
      const { width, height } = image;
      // Yield between frames even when the graph runner finishes synchronously.
      if (sessions.person?.file || sessions.pose?.file) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        check();
      }
      const boxes = await infer('person', sample(image));
      const review = [];
      let roi = region(boxes, width, height, id, previous, review);
      const pose = async (crop) =>
        crop ? recover(await infer('pose', sample(image, crop)), crop, width, height) : null;
      let lm = await pose(roi);
      if (id !== 'run') return lm;
      // Many competing proposals with no usable primary crop. Re-sample
      // the entire frame including its edges on a different detector grid.
      // A complete, matching pose is required before restoring the track.
      const recheck = async (padding) => {
        const extra = [];
        const fresh = await infer('person', sample(image, null, padding));
        const candidate = region(fresh, width, height, id, previous, extra, padding);
        if (!candidate || extra.length || !continues(previous, candidate)) return null;
        const points = await pose(candidate);
        const current = torso(points, width, height);
        if (!complete(points) || !current.upright || torsoGap(track, current) >= 0.35) return null;
        return { points, candidate, current };
      };
      if (review.length > 3 && track && age + sampleMs <= 350) {
        const match = await recheck(1.125);
        if (match) {
          lm = match.points;
          roi = match.candidate;
          review.length = 0;
        }
      }
      let body = torso(lm, width, height);
      // Only the search window can be reused, for at most 350 ms. Always
      // infer the current pixels and verify that the new torso matches.
      age += sampleMs;
      let retry = false;
      if (previous && age <= 350 && (!complete(lm) || !body?.upright)) {
        const fresh = await pose(previous);
        const recovered = torso(fresh, width, height);
        if (complete(fresh) && recovered.upright && torsoGap(track, recovered) < 0.6) {
          lm = fresh;
          body = recovered;
          retry = true;
        }
      }
      const reference = body?.upright ? body : null;
      let issue = review.length > 3 ? 'crowded' : '';
      for (const other of issue ? [] : review) {
        const otherPoints = await pose(other);
        const second = torso(otherPoints, width, height);
        const base = retry ? previous : roi;
        if (reference && second?.upright) {
          if (torsoGap(reference, second) > 0.35) {
            // Two complete, spatially distinct bodies warrant an immediate
            // stop. A partial body alone cannot establish a second athlete.
            if (complete(lm) && complete(otherPoints)) throw sceneError();
            issue = 'partial';
          }
        } else if (!base || (separation(base, other) > 0.5 && scaleRatio(base, other) > 0.4)) {
          // A distant unverified candidate may be an occluded person. Drop
          // an isolated sample and stop if ambiguity persists.
          if (!issue) issue = 'unverified';
        }
      }
      if (track && body?.upright && torsoGap(track, body) > 0.75) issue = 'switch';
      // Before cutting a continuous track, shift the sampling grid once
      // more for weak proposals. A second observed torso or a track switch
      // is never cleared by this path. All joints come from this frame.
      if (track && age <= 350 && (issue === 'crowded' || issue === 'unverified') && uncertainMs > 0) {
        const match = await recheck(1.0625);
        if (match && (!reference || torsoGap(reference, match.current) < 0.35)) {
          lm = match.points;
          body = match.current;
          roi = match.candidate;
          retry = false;
          issue = '';
        }
      }
      // Only observed joints can corroborate an identity conflict on the
      // next sample. Discard all unresolved frames, including crowded lists,
      // and cap the entire uncertain interval below the 160 ms gait gap.
      uncertainMs = issue ? uncertainMs + sampleMs : 0;
      const repeated = issue === conflict && (issue === 'partial' || issue === 'switch');
      if (repeated || uncertainMs >= 120) {
        const error = sceneError('ambiguous');
        error.conflict = issue;
        throw error;
      }
      conflict = issue;
      if (age > 350) previous = track = null;
      if (issue || !complete(lm) || !body.upright) return null;
      if (retry) return lm;
      previous = roi;
      track = body;
      age = 0;
      return lm;
    },
    dispose,
  };
}
module.exports = { localPose, supported, sample, region, recover };
