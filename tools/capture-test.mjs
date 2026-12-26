import test from 'node:test';
import assert from 'node:assert/strict';
import { plate, lifts, metricFrames, framing, sampleRate, confirmedPlateTrack, poseChecks } from '../js/core/capture.js';
import { catalog, findMove } from '../js/core/training.js';
import { TESTS, analyzeTest } from '../js/core/tests.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { normalizeFrames } from '../js/core/landmarks.js';
import { pack } from '../js/io/archive.js';
import { warmCameraTrack } from '../js/io/cameraLane.js';
for (const d of catalog)
  test('动作库 ' + d.name, () => {
    assert.equal(findMove(d.id), d);
    assert.ok(d.cue && d.group);
  });
for (const d of TESTS)
  test('独立分析与存档复算 ' + d.name, () => {
    const frames = TEST_DEMOS[d.id]({});
    const run = (f) => analyzeTest(f, { type: d.id, view: d.view });
    const r = run(frames);
    assert.equal(r.type, d.id);
    assert.ok(Number.isFinite(r.score));
    assert.equal(run(normalizeFrames(pack(frames))).score, r.score);
  });
test('横屏等距修正保留原始坐标', () => {
  const f = [{ lm: [{ x: 0.75, y: 0.1 }] }];
  assert.equal(metricFrames(f, 2)[0].lm[0].x, 1);
  assert.equal(f[0].lm[0].x, 0.75);
});
const pose = Array.from({ length: 33 }, (_, i) => ({ x: 0.5, y: 0.1 + i / 42 }));
test('单人入镜', () => assert.equal(framing([pose]), ''));
test('多人', () => assert.ok(framing([pose, pose])));
test('无人', () => assert.ok(framing([])));
test('头部被裁切', () => assert.ok(framing([[{ x: 0, y: 0 }, ...pose.slice(1)]])));
function disk(y) {
  const data = new Uint8ClampedArray(200 * 200 * 4);
  for (let j = 0; j < 200; j++)
    for (let i = 0; i < 200; i++) if (Math.hypot(i - 90, j - y) < 25) data[(200 * j + i) * 4 + 1] = 255;
  return { width: 200, height: 200, data };
}
const points = Array.from({ length: 36 }, (_, i) => ({
  x: 90,
  y: 140 - Math.min(i, 30) * 2,
  t: (i * 1000) / 30,
  r: 25,
}));
test('从像素追踪圆片，50 cm 直径、60 cm 行程、1 秒', () => {
  let seed = { x: 92, y: 138 };
  const observed = points.map((p) => {
    seed = plate(disk(p.y), seed);
    assert.ok(seed);
    return { ...seed, t: p.t };
  });
  assert.ok(Math.abs(lifts(observed, 50)[0].speed - 0.6) < 0.03);
});
test('空白画面拒绝锁定', () => assert.equal(plate(disk(-40), { x: 90, y: 120 }), null));
test('两次向上行程', () =>
  assert.equal(
    lifts(
      [
        ...points,
        ...points
          .slice()
          .reverse()
          .map((p, i) => ({ ...p, t: 1200 + (i * 1000) / 30 })),
        ...points.map((p) => ({ ...p, t: p.t + 2400 })),
      ],
      50,
    ).length,
    2,
  ));
test('采样时间', () => assert.equal(Math.round(sampleRate(points)), 30));
for (const [name, transform] of Object.entries({
  静止: (p) => ({ ...p, y: 100 }),
  低帧率: (p) => ({ ...p, t: p.t * 3 }),
  时间倒退: (p, i) => (i === 10 ? { ...p, t: 0 } : p),
  跳点: (p, i) => (i === 9 ? { ...p, x: 180 } : p),
  掉帧: (p) => (p.t > 500 ? { ...p, t: p.t + 180 } : p),
}))
  test('拒绝测速 ' + name, () => assert.deepEqual(lifts(points.map(transform), 50), []));
test('无标尺', () => assert.deepEqual(lifts(points, 0), []));
test('未完成上升', () => assert.deepEqual(lifts(points.slice(0, 25), 50), []));

test('异步回传只确认真实采样，保留未返回的下一段',()=>{
  const gate=confirmedPlateTrack();
  gate.add(0,points[0]);
  gate.confirm(0,true);
  for(let i=1;i<=6;i++)gate.add(i*33,points[i]);
  gate.confirm(99,true);
  assert.deepEqual(gate.points.map(p=>p.t),[0,33,66,99]);
  gate.confirm(198,true);
  gate.add(231,points[7]);
  gate.finish();
  assert.equal(gate.points.length,7);
  assert.equal(gate.broken,false);
});
for(const issue of ['timing','missing','unstable','clock','pose','unconfirmed']) {
  test('杠铃片采集故障不生成速度 · '+issue,()=>{
    const gate=confirmedPlateTrack();
    gate.add(0,points[0]);gate.confirm(0,true);
    if(issue==='missing')gate.add(33,null);
    if(issue==='unstable')gate.add(33,points[1],false);
    if(issue==='timing'||issue==='unconfirmed'){
      for(let i=1;i<=5;i++)gate.add(i*33,points[i]);
      if(issue==='timing')gate.confirm(165,true);
    }
    if(issue==='clock')gate.add(0,points[0]);
    if(issue==='pose'){gate.add(33,points[1]);gate.confirm(33,false);}
    gate.finish();
    assert.ok(gate.broken);
    assert.equal(gate.points.length,1);
  });
}

const sample = (ms) => ({ time: ms / 1000, pixels: { data: Uint32Array.of(ms) } });
test('慢推理按实际拍摄时间依次取证，圆片帧数独立，等待最后一次确认', async () => {
  const gate = confirmedPlateTrack(1800);
  const seen = [];
  let inFlight = 0;
  const queue = poseChecks(async ({ time, pixels }) => {
    assert.equal(inFlight++, 0);
    await Promise.resolve();
    assert.equal(pixels.data[0], time * 1000);
    seen.push(time * 1000);
    gate.confirm(time * 1000, true);
    inFlight--;
  }, assert.fail);
  for (let ms = 0; ms <= 3000; ms += 40) {
    const frame = sample(ms);
    gate.add(frame.time * 1000, points[0]);
    assert.ok(queue.add(frame));
  }
  assert.ok(queue.busy && queue.remaining > 1);
  assert.equal(gate.points.length, 0);
  await queue.finish();
  gate.finish();
  assert.deepEqual(seen, Array.from({ length: 38 }, (_, i) => i * 80));
  assert.equal(gate.points.length, 75);
  assert.equal(gate.points.at(-1).t, 2960);
  assert.equal(gate.broken, false);
  assert.equal(queue.remaining, 0);
});
test('积压有上限，取消后释放排队图像并拒绝后续请求', async () => {
  const seen = [];
  const queue = poseChecks(({ time }) => seen.push(time), assert.fail);
  for (let i = 0; i <= 144; i++) assert.ok(queue.add(sample(100 * i)));
  assert.equal(queue.add(sample(14500)), false);
  queue.cancel();
  await queue.finish();
  assert.deepEqual(seen, [0]);
  assert.equal(queue.remaining, 0);
  assert.equal(queue.add(sample(15000)), false);
});
test('人体核验失败时只上报一次，中止余下画面', async () => {
  const failures = [];
  const queue = poseChecks(async () => { throw Error('worker'); }, (e) => failures.push(e.message));
  queue.add(sample(0));
  queue.add(sample(100));
  await queue.finish();
  assert.deepEqual(failures, ['worker']);
  assert.equal(queue.remaining, 0);
  assert.equal(queue.add(sample(200)), false);
});
test('不可用没有对应采样的时刻确认圆片，即使间隔合格', () => {
  const gate = confirmedPlateTrack(1800);
  gate.add(0, points[0]);
  gate.confirm(0, true);
  gate.add(100, points[1]);
  gate.confirm(75, true);
  gate.finish();
  assert.ok(gate.broken);
  assert.equal(gate.points.length, 1);
});

test('相机启动的缓冲帧不计入测量，须连续出现三次稳定间隔', async () => {
  const timeline = [[0,0],[172,1],[206,14],[239,25],[272,40],[372,60],[405,80],[438,120],[471,145],[504,180]];
  const closed = [];
  let clock = 0;
  const reader = { read: async () => {
    const [t, arrival] = timeline.shift();
    clock = arrival;
    return { value:{ timestamp: t * 1000, displayWidth:900, displayHeight:600, close:()=>closed.push(t) } };
  } };
  assert.equal(await warmCameraTrack(reader, 1.5, () => true, () => clock), true);
  assert.deepEqual(closed,[0,172,206,239,272,372,405,438,471]);
  assert.deepEqual(timeline, [[504,180]]);
});
test('取景方向变化、无效时间戳和取消时释放画面，回退不混用时钟', async () => {
  for (const problem of ['aspect','clock','cancel']) {
    let active = true, closed = 0;
    const reader = { read:async () => {
      if (problem === 'cancel') active = false;
      return { value:{ timestamp: problem === 'clock' ? NaN : 3000,
        displayWidth:900, displayHeight:problem === 'aspect' ? 400 : 600, close:()=>closed++ } };
    } };
    assert.equal(await warmCameraTrack(reader, 1.5, () => active), false);
    assert.equal(closed, 1);
  }
  assert.equal(await warmCameraTrack({read:async () => ({ done:true })}, 1.5, () => true), false);
});
