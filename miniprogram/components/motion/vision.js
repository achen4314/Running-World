// WeChat VisionKit's 23-point layout, not MediaPipe's 33-point layout.
// https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/visionkit/body.html
// Do not fill unobserved hand, mouth, eye or depth landmarks by interpolation.
const joint = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, null, null, 31, 32, 29, 30];
const unsupported = '当前微信或设备不支持本地人体检测，请使用动捕文件';
function supportsLocal(wx) {
  return typeof require === 'function' && require('./local-pose').supported(wx);
}
function available(wx) {
  return (
    (typeof wx.chooseMedia === 'function' || typeof wx.chooseVideo === 'function') &&
    ['getVideoInfo', 'createVideoDecoder'].every((k) => typeof wx[k] === 'function') &&
    (typeof wx.createVKSession === 'function' || supportsLocal(wx))
  );
}
function landmarks(anchors, id) {
  if (!Array.isArray(anchors) || !anchors.length) return null;
  // VKBodyAnchor is type 5. Skip only known non-body types and empty
  // placeholders. A second person may be cropped or too faint to measure.
  let body;
  for (const anchor of anchors) {
    if (anchor == null) continue;
    const { type, points, confidence, score } = anchor;
    if ([0, 1, 2, 3, 6, 7, 8].includes(type)) continue;
    if (
      Object.prototype.toString.call(anchor) === '[object Object]' &&
      type === undefined &&
      points === undefined &&
      confidence === undefined &&
      score === undefined &&
      !Object.keys(anchor).length
    )
      continue;
    const aligned =
      Array.isArray(points) &&
      (Array.isArray(confidence) || ArrayBuffer.isView(confidence)) &&
      points.length === confidence.length;
    const bodyType = type === undefined || type === 5;
    if (
      bodyType &&
      aligned &&
      (points.length === 0 || points.length === 23) &&
      score === 0 &&
      Array.from(confidence).every((v) => v === 0)
    )
      continue;
    if (!bodyType || !aligned || points.length !== 23 || !Number.isFinite(score) || score < 0 || score > 1) {
      // Do not route an ambiguous scene through the single-person fallback.
      if (anchors.length > 1) throw failure('ambiguous', '无法确认画面中只有一人，请检查入镜范围');
      throw failure('format', '当前设备的人体关键点格式不兼容');
    }
    if (body) throw failure('multiple', '画面中有多人，请使用单人视频');
    body = anchor;
  }
  if (!body || body.score < 0.6) return null;
  const { points, confidence } = body;
  const lm = Array(33).fill(null);
  joint.forEach((index, i) => {
    if (index === null) return;
    const p = points[i],
      v = confidence[i];
    if (p && [p.x, p.y, v].every((x) => Number.isFinite(x) && x >= 0 && x <= 1) && v > 0.3)
      lm[index] = [p.x, p.y, 0, v];
  });
  return usable(lm, id);
}
function usable(lm, id) {
  if (!lm || ![11, 12, 23, 24].every((i) => lm[i])) return null;
  const arms = [
    'press',
    'curl',
    'row',
    'bench',
    'dbBench',
    'lateral',
    'pushup',
    'pullup',
    'pulldown',
    'cableRow',
  ].includes(id);
  if (arms && !((lm[13] && lm[15]) || (lm[14] && lm[16]))) return null;
  if (!arms && ![25, 26, 27, 28].every((i) => lm[i])) return null;
  if (['run', 'calf'].includes(id) && ![29, 30, 31, 32].every((i) => lm[i])) return null;
  if (id === 'posture' && !(lm[7] && lm[8])) return null;
  return lm;
}

// Use the RGBA bytes of this frame only. A decoder can reuse its buffer or
// return a view into a larger pool. VisionKit takes a standalone ArrayBuffer.
function image(frame, info) {
  const { width: w, height: h, data } = frame;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 48 || h < 48 || data?.byteLength !== w * h * 4)
    throw Error('视频帧格式不支持，请换用普通 MP4 视频');
  let direction = info.orientation || 'up';
  if (!['left', 'right', 'up', 'down'].includes(direction)) throw Error('请先导出非镜像视频');
  if ((direction === 'left' || direction === 'right') && w === info.height && h === info.width && w !== h)
    direction = 'up';
  const turn = direction === 'left' || direction === 'right';
  const k = Math.max(1, w / 640, h / 640);
  const width = Math.round((turn ? h : w) / k),
    height = Math.round((turn ? w : h) / k);
  const view = ArrayBuffer.isView(data);
  const buffer = view ? data.buffer : data;
  const offset = view ? data.byteOffset : 0;
  if (k === 1 && direction === 'up') {
    return { width, height, frameBuffer: buffer.slice(offset, offset + data.byteLength) };
  }
  const src =
      offset % 4
        ? new Uint32Array(buffer.slice(offset, offset + data.byteLength))
        : new Uint32Array(buffer, offset, w * h),
    out = new Uint32Array(width * height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const x = Math.floor(i * k),
        y = Math.floor(j * k);
      const p =
        direction === 'right'
          ? (h - 1 - x) * w + y
          : direction === 'left'
            ? x * w + w - 1 - y
            : direction === 'down'
              ? (h - y) * w - 1 - x
              : y * w + x;
      out[j * width + i] = src[p];
    }
  return { width, height, frameBuffer: out.buffer };
}

// Time limits apply to one operation, not to the duration of the workout.
// Distinguish a native error (including a synchronous exception) from a timer.
function failure(code, message, reason) {
  const errno = typeof reason === 'number' ? reason : (reason?.errno ?? reason?.errCode);
  const error = Error(message + (Number.isInteger(errno) ? '（微信 ' + errno + '）' : ''));
  error.code = code;
  return error;
}
const cancelled = () => failure('cancelled', '已取消识别');
// Ranges are split at every unresolved track and timing gap. Never join
// observations across a boundary or reuse full-video coverage for a slice.
function stableRange(frames, cuts, samples) {
  let best = null,
    start = 0;
  for (let i = 1; i <= frames.length; i++) {
    if (i < frames.length && !cuts.has(i) && frames[i].t - frames[i - 1].t <= 160) continue;
    const duration = frames[i - 1].t - frames[start].t;
    const count = i - start;
    const total = samples[i - 1] - samples[start] + 1;
    if (duration >= 3000 && count >= 20 && count / total >= 0.7 && (!best || duration > best.duration))
      best = { start, end: i, duration, total };
    start = i;
  }
  return best;
}
function videoTask(wx, file, id, progress = () => {}, preferLocal = false, offerRange = false) {
  const canSwitch = supportsLocal(wx);
  let model = null;
  let phase = '',
    reason = '',
    seen = 0,
    valid = 0;
  const engine = () => (model ? 'local33' : 'visionkit');
  const diagnostic = () =>
    [
      model ? '本机 33 点' : '微信识别',
      seen ? '' : phase,
      reason ? '已切换引擎' : '',
      seen + ' 帧已读',
      valid + ' 帧有效',
    ]
      .filter(Boolean)
      .join(' · ');
  let closed = false,
    pending,
    decoder,
    detector,
    result;
  let percent = 0,
    singleImageMode = false;
  function stage(value, text) {
    if (closed) throw cancelled();
    phase = text;
    percent = Math.max(percent, value);
    progress(percent, text);
    if (closed) throw cancelled();
  }
  // Only one native operation is outstanding. Late callbacks are bound to
  // their own completed operation, including after cancellation and retry.
  function wait(code, title, ms, run) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(cancelled());
      const finish = (handler, value) => {
        if (pending !== cancel) return;
        pending = null;
        clearTimeout(timer);
        handler(value);
      };
      const cancel = () => finish(reject, cancelled());
      const success = (value) => finish(resolve, value);
      const fail = (reason) => {
        if (reason?.code === 'multiple')
          return finish(reject, failure('multiple', '画面中有多人，请使用单人视频'));
        if (code === 'local_detect' && reason?.code === 'ambiguous') {
          const error = failure('ambiguous', '无法持续确认同一位跑者');
          error.conflict = reason.conflict;
          return finish(reject, error);
        }
        if (code === 'load_model' || (code === 'local_detect' && reason?.modelStep)) {
          const safeStep = /^[DP][1-8](?:\.[12])?$/.test(reason?.modelStep);
          return finish(
            reject,
            failure(code, safeStep ? reason.message : '未能启动本机识别，请先运行设备自检'),
          );
        }
        return finish(reject, failure(code, title + '失败', reason));
      };
      pending = cancel;
      const timer = setTimeout(() => finish(reject, failure(code + '_timeout', title + '超时')), ms);
      try {
        const op = run(success, fail);
        // Metadata and conversion may return their payload via a Promise.
        // A detection Promise never replaces the matching updateAnchors event.
        if (typeof op?.then === 'function') {
          const returnsFile = code === 'metadata' || code === 'convert';
          op.then(returnsFile ? (value) => value && success(value) : undefined, fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  }

  function releaseSession() {
    const old = detector;
    detector = null;
    if (!old) return;
    old.resolve = null;
    try {
      old.api.off('updateAnchors', old.update);
    } catch {}
    try {
      old.api.stop();
    } catch {}
    try {
      old.api.destroy();
    } catch {}
  }
  function releaseDecoder() {
    const old = decoder;
    decoder = null;
    if (!old) return;
    clearTimeout(old.poll);
    try {
      old.api.off('ended', old.end);
    } catch {}
    try {
      Promise.resolve(old.api.remove()).catch(() => {});
    } catch {}
  }
  function dispose() {
    if (closed) return;
    closed = true;
    if (pending) pending();
    releaseSession();
    releaseDecoder();
    model?.dispose();
  }

  async function startSession() {
    stage(2, singleImageMode ? '重新启动人体识别' : '正在启动人体识别');
    const state = { resolve: null };
    try {
      state.api = wx.createVKSession({ track: { body: { mode: 2 } }, version: 'v1' });
      if (state.api) detector = state;
      if (!state.api?.detectBody) throw Error();
      // Static detection has one update per call, even for an empty array.
      // addAnchors/removeAnchors must not advance the video clock.
      state.update = (anchors) => {
        if (!closed && detector === state && state.resolve) state.resolve(anchors);
      };
      state.api.on('updateAnchors', state.update);
    } catch (e) {
      throw failure('unsupported', unsupported, e);
    }
    const code = await wait('init', '启动人体识别', 18000, (done) => state.api.start(done));
    if (!code) return;
    if ([104, 112, 1025, 1026, 2003001, 2003002].includes(code))
      throw failure('permission', '未获得微信视觉检测授权，请检查隐私设置或导入动捕文件', code);
    if ([2000002, 2000003, 2000004].includes(code)) throw failure('unsupported', unsupported, code);
    throw failure('init', '无法启动微信人体识别，请重试', code);
  }
  async function restartSession() {
    releaseSession();
    singleImageMode = true;
    await startSession();
  }
  async function identify(input, first) {
    // Keep a copy for exactly one recovery. The native bridge may detach
    // the submitted buffer. Never reuse a session after a missed callback.
    const detect = () => {
      if (closed) throw cancelled();
      const state = detector;
      return wait(
        'detect',
        first ? '识别首帧人体' : '识别人体',
        first && !canSwitch ? 12000 : 5000,
        (done) => {
          state.resolve = done;
          return state.api.detectBody({
            ...input,
            frameBuffer: singleImageMode ? input.frameBuffer : input.frameBuffer.slice(0),
            scoreThreshold: 0.6,
            sourceType: singleImageMode ? 1 : 0,
          });
        },
      ).finally(() => {
        state.resolve = null;
      });
    };
    try {
      return await detect();
    } catch (err) {
      if (closed || canSwitch || singleImageMode || !['detect', 'detect_timeout'].includes(err.code))
        throw err;
      await restartSession();
      stage(6, '正在用兼容模式识别同一帧');
      return detect();
    }
  }

  async function infoFor(src, fallback) {
    const info = await wait('metadata', '读取视频信息', 12000, (success, fail) =>
      wx.getVideoInfo({ src, success, fail }),
    );
    const fps = Number(info?.fps || fallback?.fps);
    const duration = Number(info?.duration || fallback?.duration);
    if (!(duration > 0 && duration <= 30.1)) throw failure('duration', '请截取 30 秒以内的视频');
    if (!(fps >= 15 && fps <= 240)) throw failure('fps', '请使用帧率为 15–240 fps 的原速视频');
    return { ...info, fps, duration };
  }
  async function readableInfo(src) {
    stage(1, '正在读取视频信息');
    try {
      return await infoFor(src, file);
    } catch (err) {
      if (closed || !['metadata', 'metadata_timeout'].includes(err.code)) throw err;
      stage(1, '正在重新读取本机视频');
      return infoFor(src, file);
    }
  }

  async function openDecoder(src, mode) {
    releaseDecoder();
    stage(3, mode ? '正在打开视频' : '正在切换解码模式');
    const current = { ended: false };
    current.end = () => {
      current.ended = true;
    };
    await wait('decode_start', '打开视频解码器', 10000, (done, fail) => {
      current.api = wx.createVideoDecoder();
      if (current.api) decoder = current;
      if (!current.api?.getFrameData) return fail();
      current.api.on('ended', current.end);
      return Promise.resolve(current.api.start({ source: src, mode, abortAudio: true })).then(done, fail);
    });
    stage(4, '正在读取视频首帧');
    const frame = await nextFrame(0, 0);
    if (!frame) throw failure('decode_first', '视频没有可解码的首帧');
    return frame;
  }

  function nextFrame(index, expected) {
    const first = index === 0;
    const started = Date.now();
    return wait(
      first ? 'decode_first' : 'decode_frame',
      first ? '读取视频首帧' : '解码视频中段',
      first ? 12000 : 8000,
      (done, fail) => {
        const target = decoder;
        const poll = () => {
          if (closed || target !== decoder) return;
          let frame;
          try {
            frame = target.api.getFrameData();
          } catch (e) {
            return fail(e);
          }
          if (frame || target.ended) return done(frame);
          // getFrameData() may temporarily return null. Some devices also
          // omit ended after draining the last frame. Only accept a full
          // clip within one frame of its declared duration in that case.
          if (!first && Math.abs(index - expected) <= 1 && Date.now() - started >= 900) return done(null);
          target.poll = setTimeout(poll, 16);
        };
        poll();
      },
    );
  }

  async function firstFrame(src, info) {
    for (const mode of [1, 0]) {
      try {
        return { frame: await openDecoder(src, mode), info };
      } catch (err) {
        releaseDecoder();
        if (closed || !err.code?.startsWith('decode_')) throw err;
        if (!mode && typeof wx.compressVideo !== 'function') throw err;
      }
    }
    // The original stays on the device. Only retry a compatible local copy
    // when neither decoder mode can open it. Reject changed time bases.
    stage(4, '正在本机转换视频格式');
    const converted = await wait('convert', '转换本机视频', 45000, (success, fail) =>
      wx.compressVideo({
        src,
        resolution: Math.min(1, 1280 / Math.max(info.width || 0, info.height || 0, 1)),
        fps: Math.round(info.fps),
        bitrate: Math.round(Math.min(12000, Math.max(3000, info.bitrate || 6000))),
        success,
        fail,
      }),
    );
    const tempFilePath = converted?.tempFilePath;
    if (!tempFilePath || tempFilePath === src) throw failure('convert', '无法生成兼容视频，请换用 MP4 原片');
    const copy = await infoFor(tempFilePath);
    if (Math.abs(copy.duration - info.duration) > 1 / info.fps || Math.abs(copy.fps - info.fps) > 0.1)
      throw failure('convert_clock', '转换后帧率或时长改变，请使用原速 MP4 视频');
    return { frame: await openDecoder(tempFilePath, 1), info: copy, compatible: true };
  }

  async function read() {
    if (!available(wx)) throw failure('unsupported', unsupported);
    const src = file?.tempFilePath;
    if (!src) throw failure('path', '未能读取视频');
    const original = await readableInfo(src);
    if (preferLocal || typeof wx.createVKSession !== 'function') {
      if (!canSwitch) throw failure('unsupported', unsupported);
      return usingLocal(src, original);
    }
    try {
      try {
        await startSession();
      } catch (err) {
        if (closed || canSwitch || !['init_timeout', 'init'].includes(err.code)) throw err;
        await restartSession();
      }
      return await analyze(src, original);
    } catch (err) {
      // Do not retry a rejected permission, multiple people or an invalid
      // video clock. A backend change always restarts at the first frame.
      if (
        closed ||
        !canSwitch ||
        !['detect', 'detect_timeout', 'init', 'init_timeout', 'unsupported', 'format', 'no_pose'].includes(
          err.code,
        )
      )
        throw err;
      reason = err.code;
      releaseSession();
      releaseDecoder();
      return usingLocal(src, original);
    }
  }

  async function usingLocal(src, original) {
    seen = valid = 0;
    percent = 0;
    stage(2, reason ? '微信识别未完成，正在切换 33 点' : '准备本机 33 点识别');
    await wait('load_model', '加载备用模型', 60000, (done, fail) => {
      model = require('./local-pose').localPose(wx);
      return model.start((label) => stage(3, label)).then(done, fail);
    });
    return analyze(src, original);
  }

  async function analyze(src, original) {
    const opened = await firstFrame(src, original);
    const { info } = opened;
    const { fps, duration } = info;
    const canSplit = offerRange && model && id === 'run';
    const cuts = new Set(),
      samples = [];
    let interruption;
    function scene(code, seconds, conflict) {
      const hint = code === 'multiple' ? '疑似多人' : code === 'gap' ? '中途失去跟踪' : '无法确认同一人';
      const err = failure(code, '约 ' + seconds.toFixed(2) + ' 秒处' + hint + '，请检查该片段后重试');
      const tag = ['partial', 'switch', 'unverified', 'crowded'].includes(conflict) ? conflict : code;
      err.details = { engine: engine(), tag, seconds, seen, valid };
      return err;
    }
    const frames = [],
      skip = Math.max(1, Math.ceil(fps / 60)),
      expected = fps * duration;
    let index = 0,
      attempts = 0,
      startPts,
      lastPts,
      aspect;
    stage(5, model ? '33 点 · 正在识别视频首帧' : '正在识别视频首帧');
    for (let f = opened.frame; f; f = await nextFrame(index, expected)) {
      if (closed) throw cancelled();
      const pts = f.pkPts;
      if (!Number.isFinite(pts) || (index > 0 && pts <= lastPts))
        throw Error('视频缺少连续时间戳，请更换视频');
      if (!index) startPts = pts;
      lastPts = pts;
      if (index++ > 7500) throw Error('视频过长，请先截取片段');
      if ((index - 1) % skip) continue;
      const input = image(f, info);
      if (aspect && aspect !== input.width / input.height) throw Error('视频方向改变，请使用固定机位');
      aspect = input.width / input.height;
      seen = index;
      let lm;
      try {
        lm = model
          ? usable(
              await wait('local_detect', '本机 33 点识别', attempts ? 8000 : 15000, (done, fail) =>
                model.detect(input, id, (1000 * skip) / fps).then(done, fail),
              ),
              id,
            )
          : landmarks(await identify(input, attempts === 0), id);
      } catch (err) {
        // Codec PTS units are unknown until the end of the clip. This is an
        // approximate seek hint from the source FPS, never a measured interval.
        if (err.code === 'multiple' || err.code === 'ambiguous') {
          const problem = scene(err.code, (index - 1) / fps, err.conflict);
          if (!canSplit || err.code === 'multiple') throw problem;
          if (!interruption) interruption = problem;
          cuts.add(frames.length);
          model.resetTrack();
        } else throw err;
      }
      attempts++;
      if (lm) {
        frames.push({ t: pts - startPts, lm });
        if (canSplit) samples.push(attempts);
        valid = frames.length;
      }
      const next = Math.min(99, 6 + Math.floor((index * 93) / expected));
      if (attempts === 1 || next >= percent + 2)
        stage(
          next,
          (interruption ? '寻找连续片段' : model ? '33 点' : '微信识别') +
            ' · 有效 ' +
            valid +
            '/' +
            attempts +
            ' 帧',
        );
    }
    if (closed) throw cancelled();
    if (Math.abs(index - expected) > Math.max(2, expected * 0.06))
      throw Error('解码帧数与视频时长不符，请更换原速视频');
    if (!interruption && (frames.length < 20 || frames.length / attempts < 0.7))
      throw failure(
        !frames.length ? 'no_pose' : 'quality',
        '可见帧不足（' + frames.length + '/' + attempts + '），请保持单人全身和脚部清晰入镜',
      );
    // Normalize original codec timestamps to ms, never use inference time.
    const ms = ((index - 1) * 1000) / fps / (lastPts - startPts);
    for (let i = 0; i < frames.length; i++) {
      frames[i].t *= ms;
      if (i && frames[i].t - frames[i - 1].t > (id === 'run' ? 160 : 300)) {
        if (!canSplit) throw Error('中途失去跟踪，请保持全程单人入镜');
        if (!interruption) interruption = scene('gap', frames[i - 1].t / 1000);
      }
    }
    const meta = { aspect, compatible: !!opened.compatible, local33: !!model, engine: model?.engine?.() };
    const coverage = (n, total) => (n === total ? 100 : Math.min(99, Math.round((n * 100) / total)));
    if (interruption) {
      const best = stableRange(frames, cuts, samples);
      if (best) {
        const part = frames.slice(best.start, best.end);
        const from = part[0].t,
          to = part[part.length - 1].t;
        for (const frame of part) frame.t -= from;
        interruption.segment = { frames: part, meta, coverage: coverage(part.length, best.total), from, to };
      }
      throw interruption;
    }
    stage(100, '正在生成报告');
    return {
      frames,
      meta,
      coverage: coverage(frames.length, attempts),
    };
  }
  return {
    run() {
      if (!result) result = read().finally(dispose);
      return result;
    },
    diagnostic,
    engine,
    cancel: dispose,
  };
}
// Smoke test for the two real model sessions. It uses zero-valued tensors,
// never opens the album or camera, and cannot create a training report.
function checkLocal(wx, progress) {
  let timer, runner, stop;
  const done = () => {
    clearTimeout(timer);
    runner?.dispose();
  };
  return {
    async run() {
      try {
        runner = require('./local-pose').localPose(wx);
        const cutoff = new Promise((_, reject) => {
          stop = () => reject(cancelled());
          timer = setTimeout(() => reject(failure('check_timeout', '自检超时，请检查网络后重试')), 60000);
        });
        await Promise.race([runner.start(progress).then(() => runner.verify(progress)), cutoff]);
        return runner.engine();
      } finally {
        done();
      }
    },
    cancel() {
      stop?.();
      done();
    },
  };
}
module.exports = { checkLocal, supportsLocal, available, videoTask, landmarks, image, unsupported };
