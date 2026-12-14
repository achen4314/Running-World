// WeChat VisionKit's 23-point layout, not MediaPipe's 33-point layout.
// https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/visionkit/body.html
// Do not fill unobserved hand, mouth, eye or depth landmarks by interpolation.
const joint = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, null, null, 31, 32, 29, 30];
const unsupported = '当前微信或设备不支持本地人体检测，请使用动捕文件';
function available(wx) {
  return ['chooseMedia', 'getVideoInfo', 'createVideoDecoder', 'createVKSession'].every(
    (k) => typeof wx[k] === 'function',
  );
}
function landmarks(anchors, id) {
  if (!Array.isArray(anchors) || !anchors.length) return null;
  if (anchors.length !== 1) throw Error('画面中有多人，请使用单人视频');
  const { points, confidence, score } = anchors[0];
  if (points?.length !== 23 || confidence?.length !== 23) throw Error('当前设备的人体关键点格式不兼容');
  if (!Number.isFinite(score) || score < 0.6) return null;
  const lm = Array(33).fill(null);
  joint.forEach((index, i) => {
    if (index === null) return;
    const p = points[i],
      v = confidence[i];
    if (p && [p.x, p.y, v].every((x) => Number.isFinite(x) && x >= 0 && x <= 1) && v > 0.3)
      lm[index] = [p.x, p.y, 0, v];
  });
  if (![11, 12, 23, 24].every((i) => lm[i])) return null;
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

// Keep a single outstanding detectBody call. Every updateAnchors event belongs
// to one decoded frame, never to wall-clock time or model processing speed.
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
  if (k === 1 && direction === 'up') return { width, height, frameBuffer: data };
  const src = new Uint32Array(data),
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

function videoTask(wx, file, id, progress) {
  let decoder,
    session,
    resolveFrame,
    rejectWait,
    timer,
    closed = false,
    ended = false;
  const onEnd = () => {
    ended = true;
  };
  const onBody = (anchors) => {
    if (!closed && resolveFrame) resolveFrame(anchors);
  };
  function dispose() {
    if (closed) return;
    closed = true;
    if (rejectWait) rejectWait(Error('已取消识别'));
    clearTimeout(timer);
    resolveFrame = null;
    if (session) {
      try {
        session.off('updateAnchors', onBody);
      } catch {}
      try {
        session.stop();
      } catch {}
      try {
        session.destroy();
      } catch {}
    }
    if (decoder) {
      try {
        decoder.off('ended', onEnd);
      } catch {}
      try {
        Promise.resolve(decoder.remove()).catch(() => {});
      } catch {}
    }
  }
  function wait(run, message, ms = 8000) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(Error('已取消识别'));
      const done = (fn, value) => {
        if (rejectWait !== fail) return;
        clearTimeout(timer);
        rejectWait = null;
        resolveFrame = null;
        fn(value);
      };
      const fail = (err) => done(reject, err instanceof Error ? err : Error(message));
      rejectWait = fail;
      timer = setTimeout(() => fail(), ms);
      try {
        run((value) => done(resolve, value), fail);
      } catch {
        fail();
      }
    });
  }
  async function read() {
    if (!available(wx)) throw Error(unsupported);
    const src = file?.tempFilePath;
    if (!src) throw Error('未能读取视频');
    const info = await wait((success, fail) => wx.getVideoInfo({ src, success, fail }), '无法读取视频信息');
    const fps = Number(info.fps),
      duration = Number(info.duration || file.duration);
    if (!(duration > 0 && duration <= 30.1)) throw Error('请截取 30 秒以内的视频');
    if (!(fps >= 15 && fps <= 240)) throw Error('请使用帧率为 15–240 fps 的原速视频');
    if (closed) throw Error('已取消识别');
    session = wx.createVKSession({ track: { body: { mode: 2 } } });
    if (!session || !session.detectBody) throw Error(unsupported);
    session.on('updateAnchors', onBody);
    await wait(
      (resolve, fail) =>
        session.start((code) => {
          if (!code) return resolve();
          if ([104, 112, 1025, 1026, 2003001, 2003002].includes(code))
            fail(Error('未获得微信视觉检测授权，请检查隐私设置或导入动捕文件'));
          else fail();
        }),
      unsupported,
      15000,
    );
    if (closed) throw Error('已取消识别');
    decoder = wx.createVideoDecoder();
    if (!decoder || !decoder.getFrameData) throw Error(unsupported);
    decoder.on('ended', onEnd);
    await wait(
      (resolve, fail) =>
        Promise.resolve(decoder.start({ source: src, mode: 1, abortAudio: true })).then(resolve, fail),
      '视频无法解码，请尝试普通 MP4 视频',
    );
    const frames = [],
      skip = Math.max(1, Math.ceil(fps / 60)),
      expected = fps * duration;
    let index = 0,
      attempts = 0,
      emptySince = 0,
      startPts,
      lastPts,
      aspect,
      percent = 0;
    while (!closed) {
      const f = decoder.getFrameData();
      if (!f) {
        if (ended) break;
        if (!emptySince) emptySince = Date.now();
        if (Date.now() - emptySince > 4000) throw Error('视频解码超时，请重新选择');
        await new Promise((r) => setTimeout(r, 15));
        continue;
      }
      emptySince = 0;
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
      const anchors = await wait(
        (resolve) => {
          resolveFrame = resolve;
          session.detectBody({ ...input, scoreThreshold: 0.6, sourceType: 0 });
        },
        '人体识别超时，请重新选择视频',
        5000,
      );
      attempts++;
      const lm = landmarks(anchors, id);
      if (lm) frames.push({ t: pts - startPts, lm });
      const next = Math.min(99, Math.floor((index * 100) / expected));
      if (next >= percent + 2) {
        percent = next;
        progress(percent);
      }
    }
    if (closed) throw Error('已取消识别');
    if (frames.length < 20 || frames.length / attempts < 0.7)
      throw Error('可见帧不足，请让全身和关节清晰入镜');
    if (Math.abs(index - expected) > Math.max(fps * 0.55, expected * 0.06))
      throw Error('解码帧数与视频时长不符，请更换原速视频');
    // pkPts is the original codec time base. Convert the observed span using
    // the media frame rate, preserving actual gaps and nonuniform frame times.
    const ms = ((index - 1) * 1000) / fps / (lastPts - startPts);
    for (let i = 0; i < frames.length; i++) {
      frames[i].t *= ms;
      if (i && frames[i].t - frames[i - 1].t > (id === 'run' ? 160 : 300))
        throw Error('中途失去跟踪，请保持全程单人入镜');
    }
    return { frames, meta: { aspect }, coverage: Math.round((frames.length * 100) / attempts) };
  }
  return {
    run: async () => {
      try {
        return await read();
      } finally {
        dispose();
      }
    },
    cancel: dispose,
  };
}
module.exports = { available, videoTask, landmarks, image, unsupported };
