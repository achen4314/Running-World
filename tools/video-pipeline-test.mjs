#!/usr/bin/env node
/**
 * 视频解析链路回归测试（不需要真实视频/浏览器）
 *
 * 重点验证「不会卡死」：
 *   1) play() 永远不 resolve（iOS 上真实出现过）→ 必须自行脱身
 *   2) 播放被拦截、定位也取不到画面 → 必须报错退出，而不是空转
 *   3) 播放正常 → 正常取帧
 *   4) 播放被拦但定位可用 → 走备用路径照样出帧
 *   5) 用户点「取消」→ 立刻退出
 *
 * 用法：node tools/video-pipeline-test.mjs
 */

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? `  (${detail})` : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `  (${detail})` : ''}`); }
};

// ---- 最小浏览器环境 ----
globalThis.self = globalThis;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.URL.createObjectURL = () => 'blob:fake';
globalThis.URL.revokeObjectURL = () => {};

const canvases = [];
globalThis.document = {
  visibilityState: 'visible',
  createElement(tag) {
    if (tag !== 'canvas') return {};
    const c = {
      width: 0,
      height: 0,
      _ctx: {
        drawImage() { c._drawn = (c._drawn || 0) + 1; },
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      },
      getContext() { return c._ctx; },
    };
    canvases.push(c);
    return c;
  },
};

function makeVideo({ play = 'pending', seek = 'blocked', duration = 10 } = {}) {
  const listeners = new Map();
  let ct = 0;
  let timer = null;
  const fire = (type) => {
    const arr = listeners.get(type) || [];
    arr.slice().forEach((fn) => fn({ type }));
  };
  const v = {
    videoWidth: 320,
    videoHeight: 568,
    duration,
    readyState: 1,
    paused: true,
    ended: false,
    muted: true,
    playsInline: true,
    preload: '',
    src: '',
    srcObject: null,
    playbackRate: 1,
    loop: false,
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      if (type === 'loadedmetadata') setTimeout(() => fire(type), 5);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).filter((x) => x !== fn));
    },
    load() {},
    pause() { v.paused = true; if (timer) { clearInterval(timer); timer = null; } },
    play() {
      if (play === 'pending') return new Promise(() => {}); // 永不 settle
      if (play === 'reject') return Promise.reject(new Error('NotAllowedError'));
      v.paused = false;
      timer = setInterval(() => {
        ct = Math.min(duration, ct + 0.04);
        if (ct >= duration) { v.ended = true; clearInterval(timer); timer = null; }
      }, 40);
      return Promise.resolve();
    },
  };
  // seek='ok' 表示定位可用（时间点会动并触发 seeked）；
  // 'blocked' 表示浏览器完全不解码（真实出现在后台标签页/权限受限时）
  Object.defineProperty(v, 'currentTime', {
    get: () => ct,
    set: (x) => {
      if (seek !== 'ok') return;
      ct = x;
      setTimeout(() => fire('seeked'), 2);
    },
  });
  return v;
}

// 假模型：只要有画面就给 33 个点
const kit = {
  landmarker: {
    __delegate: 'TEST',
    detectForVideo() {
      return { landmarks: [Array.from({ length: 33 }, (_, i) => ({ x: 0.3 + i * 0.001, y: 0.5, z: 0, visibility: 0.95 }))] };
    },
  },
};

const file = { size: 1024, type: 'video/mp4' };
const mod = await import('../js/io/poseSource.js');
const run = (video, extra = {}) => mod.analyzeVideoFile(file, video, kit, { maxSeconds: 3, stepFps: 30, ...extra });

const timed = async (fn) => {
  const t0 = Date.now();
  let error = null;
  let value = null;
  try { value = await fn(); } catch (e) { error = e; }
  return { ms: Date.now() - t0, value, error };
};

console.log('== 视频解析链路 ==');

// 1) play() 永不 resolve：不能挂死
{
  const r = await timed(() => run(makeVideo({ play: 'pending', seek: 'blocked' })));
  ok('play() 不返回时能自行脱身', r.ms < 20000, `${(r.ms / 1000).toFixed(1)}s`);
  ok('取不到画面时给出可读错误', !!r.error && /画面|解码|超时/.test(r.error.message), r.error ? r.error.message.slice(0, 24) : 'no error');
}

// 2) 播放被拦截但定位可用：走备用路径
{
  const r = await timed(() => run(makeVideo({ play: 'reject', seek: 'ok' })));
  ok('播放被拦截时改走定位采样', !!r.value && r.value.viaSeek === true, String(r.value && r.value.viaSeek));
  ok('备用路径能取到帧', !!r.value && r.value.frames.length > 10, `${r.value ? r.value.frames.length : 0} 帧`);
  ok('取到的帧带 33 个关键点', !!r.value && r.value.frames[0].lm.length === 33, '');
}

// 3) 播放正常：走主路径
{
  const r = await timed(() => run(makeVideo({ play: 'ok', seek: 'blocked' }), { maxSeconds: 2 }));
  ok('播放正常时不需要备用路径', !!r.value && r.value.viaSeek === false, String(r.value && r.value.viaSeek));
  ok('主路径能取到帧', !!r.value && r.value.frames.length > 10, `${r.value ? r.value.frames.length : 0} 帧`);
  ok('帧时间递增', !!r.value && r.value.frames.every((f, i, a) => i === 0 || f.t >= a[i - 1].t), '');
}

// 4) 元数据永远加载不出来（手机上"视频读取超时"的那条）
{
  const v = makeVideo({ play: 'pending', seek: 'blocked' });
  v.addEventListener = function (type, fn) {
    if (type === 'loadedmetadata' || type === 'loadeddata') return; // 永不触发
    return Object.getPrototypeOf(this).addEventListener.call(this, type, fn);
  };
  v.readyState = 0;
  const r = await timed(() => run(v, { metadataMs: 250 }));
  ok('读不到元数据时给出可读错误', !!r.error && /打不开/.test(r.error.message), r.error ? r.error.message.slice(0, 20) : 'no error');
  ok('读不到元数据时不会一直等', r.ms < 6000, `${(r.ms / 1000).toFixed(1)}s`);
}

// 5) 用户取消
{
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 300);
  const r = await timed(() => run(makeVideo({ play: 'pending', seek: 'ok' }), { signal: ac.signal }));
  ok('点取消后迅速退出', r.ms < 8000, `${(r.ms / 1000).toFixed(1)}s`);
  ok('取消有明确提示', !!r.error && /取消/.test(r.error.message), r.error ? r.error.message : 'no error');
}

{
  const r = await run(makeVideo({play:'reject',seek:'ok',duration:9}), {uniform:true,startSec:5,maxSeconds:1});
  ok('中段取帧从实际起点开始',r.frames[0]?.t===5000);
  ok('中段取帧连续递增',r.frames.length===20 && r.frames.at(-1).t===5950);
}

console.log(`\n== 结果：${pass} 通过，${fail} 失败 ==`);
process.exit(fail ? 1 : 0);
