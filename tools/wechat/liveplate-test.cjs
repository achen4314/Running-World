const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const bundle = { exports: {} };
vm.compileFunction(readFileSync(join(__dirname, '../../miniprogram/engine.js'), 'utf8'), ['module'])(bundle);
const E = bundle.exports;
const source = (file) =>
  readFileSync(join(__dirname, '../../miniprogram/components/liveplate', file), 'utf8');
const unit = { exports: {} };
vm.runInNewContext(source('tracker.js'), { module: unit, require: () => E });
const { projection, tracker } = unit.exports;
function disk(y = 130, background = 64, r = 20, scale = 1) {
  const width = 160 * scale,
    height = 192 * scale;
  const data = new Uint8Array(width * height * 4);
  data.fill(background);
  for (
    let j = Math.max(0, Math.floor((y - r - 1) * scale));
    j <= Math.min(height - 1, (y + r + 1) * scale);
    j++
  ) {
    for (let k = (80 - r - 1) * scale; k <= (80 + r + 1) * scale; k++) {
      const v = Math.max(0, Math.min(1, r + 0.5 - Math.hypot(k / scale - 80, j / scale - y)));
      data[4 * (j * width + k) + 1] = background + v * 148;
    }
  }
  return { width, height, data: data.buffer };
}
const still = disk();
const event = { changedTouches: [{ clientX: 180, clientY: 300 }] };
function mount() {
  let config,
    permission,
    listener,
    watch,
    t = 1700000000000,
    closed = 0;
  const events = [];
  const wx = {
    authorize(o) {
      assert.equal(o.scope, 'scope.camera');
      permission = o;
    },
    createCameraContext: () => ({
      onCameraFrame(cb) {
        listener = cb;
        return {
          start() {},
          stop() {
            closed++;
          },
        };
      },
    }),
  };
  vm.runInNewContext(source('index.js'), {
    Component: (x) => (config = x),
    wx,
    require: (path) => (path === '../../engine' ? E : unit.exports),
    Date: { now: () => t },
    setInterval: (fn) => {
      watch = fn;
      return 1;
    },
    clearInterval: () => (watch = null),
  });
  const comp = {
    ...config.methods,
    data: { ...config.data },
    setData(o) {
      Object.assign(this.data, o);
    },
    triggerEvent: (name, detail) => events.push([name, detail]),
    createSelectorQuery: () => ({
      select() {
        return this;
      },
      boundingClientRect(cb) {
        cb({ left: 20, top: 40, width: 320, height: 384 });
        return this;
      },
      exec() {},
    }),
  };
  config.lifetimes.attached.call(comp);
  const feed = (frame = still, dt = 33) => {
    t += dt;
    listener(frame);
  };
  const open = () => {
    comp.edit({ detail: { value: '45' } });
    comp.open();
    permission.success();
    comp.init();
    feed();
    comp.select(event);
  };
  const record = () => {
    open();
    for (let i = 0; i < 27; i++) feed();
    assert.ok(comp.data.ready);
    assert.ok(Math.abs(comp.data.ring.diameter - 80) < 3);
    comp.start();
    assert.equal(comp.data.phase, 'count');
    for (let i = 0; i < 100; i++) feed();
    assert.equal(comp.data.phase, 'record');
  };
  return {
    comp,
    wx,
    events,
    config,
    open,
    record,
    feed,
    permission: () => permission,
    stops: () => closed,
    watch: () => watch,
    advance: (ms) => {
      t += ms;
      watch();
    },
  };
}
test('camera opens only after tap and a valid measured diameter; no permission, no frames', () => {
  const { comp, permission, wx } = mount();
  assert.equal(permission(), undefined);
  for (const value of ['', '9', '-45', '81', 'NaN', '0', '1e1']) {
    comp.edit({ detail: { value } });
    comp.open();
    assert.equal(permission(), undefined);
  }
  comp.edit({ detail: { value: '45' } });
  comp.open();
  permission().fail();
  assert.equal(comp.data.settings, true);
  wx.createCameraContext = undefined;
  comp.open();
  assert.match(comp.data.error, /实时帧/);
  for (const [, name] of source('index.wxml').matchAll(/bind\w+="(\w+)"/g))
    assert.equal(typeof comp[name], 'function');
});
test('centre crop is consistent for camera touches and overlay', () => {
  const mapping = projection({ left: 80, top: 45, width: 320, height: 240 }, 160, 192);
  const p = mapping.point(240, 165);
  assert.equal(p.x, 80);
  assert.equal(p.y, 96);
  const ring = mapping.ring({ ...p, r: 20 });
  assert.equal(ring.left, 120);
  assert.equal(ring.top, 80);
  assert.equal(ring.diameter, 80);
});
test('synthetic RGBA stream goes from selection and countdown to one 45 cm rep; only summary saved', () => {
  const { comp, record, feed, events, stops, watch } = mount();
  record();
  for (let i = 1; i <= 20; i++) feed(disk(130 - 2 * i));
  for (let i = 0; i < 15; i++) feed(disk(90));
  assert.match(comp.data.feedback, /m\/s/);
  comp.finish();
  assert.equal(comp.data.phase, 'review');
  comp.save();
  comp.save();
  assert.equal(stops(), 1);
  assert.equal(watch(), null);
  assert.equal(events.length, 1);
  const [name, r] = events[0];
  assert.equal(name, 'finish');
  assert.equal(r.method, 'plate');
  assert.equal(r.diameterCm, 45);
  assert.equal(r.reps.length, 1);
  assert.ok(Math.abs(r.metrics[0].value - 0.45 / 0.66) < 0.02);
  assert.ok(Math.abs(r.reps[0].cm - 45) < 1);
  assert.ok(!/pixels|buffer|rgba/.test(JSON.stringify(r)));
});
test('20 fps needed for calibration; dark scene or no plate cannot be recorded', () => {
  const { comp, open, feed, events } = mount();
  open();
  for (let i = 0; i < 22; i++) feed(still, 66);
  assert.equal(comp.data.ready, false);
  assert.match(comp.data.status, /20 fps/);
  comp.start();
  assert.equal(comp.data.phase, 'preview');
  feed(disk(-100));
  assert.equal(comp.data.ring, null);
  feed(disk(-100, 5));
  feed(disk(-100, 5));
  assert.match(comp.data.status, /偏暗/);
  comp.finish();
  comp.save();
  assert.equal(events.length, 0);
});
test('static set, missing plate, interrupted stream, movement or size change never produce a result', () => {
  for (const [frame, time] of [
    [still, 33],
    [disk(-100), 33],
    [still, 150],
    [disk(130, 134), 33],
    [disk(130, 64, 20, 2), 33],
    [{ ...still, data: new ArrayBuffer(2) }, 33],
  ]) {
    const { comp, record, feed, events, stops } = mount();
    record();
    for (let i = 0; i < 18; i++) feed();
    feed(frame, time);
    comp.finish();
    comp.save();
    assert.equal(comp.data.result, null);
    assert.equal(events.length, 0);
    assert.ok(comp.data.error);
    assert.equal(stops(), 1);
  }
});
test('watchdog, hide, detach and late camera responses release resources', () => {
  for (const reason of ['timeout', 'hide', 'detach', 'stop', 'error']) {
    const { comp, config, open, feed, stops, advance, watch } = mount();
    open();
    if (reason === 'timeout') advance(2500);
    else if (reason === 'hide') config.pageLifetimes.hide.call(comp);
    else if (reason === 'detach') config.lifetimes.detached.call(comp);
    else if (reason === 'stop') comp.stopped();
    else comp.failed();
    assert.equal(stops(), 1);
    assert.equal(watch(), null);
    assert.equal(comp.track, null);
    feed();
    assert.equal(comp.track, null);
  }
  const { comp, permission, config } = mount();
  comp.edit({ detail: { value: '45' } });
  comp.open();
  config.lifetimes.detached.call(comp);
  permission().success();
  assert.equal(comp.running, false);
});
test('large frames downsample isotropically and retain the scale of two distinct ascents', () => {
  const base = disk(130, 64, 20, 3);
  const tr = tracker(base, 45);
  tr.select({ x: 160, y: 260 });
  let t = 0;
  const feed = (f = base) => tr.step(f, (t += 40));
  for (let i = 0; i < 25; i++) feed();
  assert.ok(tr.start(t));
  for (let i = 0; i < 85; i++) feed();
  for (const n of [20, 25]) {
    for (let i = 1; i <= n; i++) feed(disk(130 - (40 * i) / n, 64, 20, 3));
    for (let i = 0; i < 8; i++) feed(disk(90, 64, 20, 3));
    for (let i = 1; i <= 20; i++) feed(disk(90 + 2 * i, 64, 20, 3));
    for (let i = 0; i < 8; i++) feed();
  }
  const report = tr.finish();
  assert.equal(report.reps.length, 2);
  assert.ok(Math.abs(report.reps[0].speed - 0.5625) < 0.02);
  assert.ok(Math.abs(report.reps[1].speed - 0.45) < 0.02);
});
test('plate loss cancels countdown and cannot be hidden by a stale frame', () => {
  const { comp, open, feed, events } = mount();
  open();
  for (let i = 0; i < 24; i++) feed();
  comp.start();
  assert.equal(comp.data.phase, 'count');
  feed(disk(-100));
  for (let i = 0; i < 95; i++) feed();
  assert.equal(comp.data.ready, false);
  assert.equal(comp.data.phase, 'preview');
  assert.match(comp.data.status, /中断/);
  comp.finish();
  comp.save();
  assert.equal(events.length, 0);
});
test('30-second cutoff closes the listener and requires explicit confirmation to save', () => {
  const { comp, record, feed, events, stops } = mount();
  record();
  for (let i = 1; i <= 20; i++) feed(disk(130 - 2 * i));
  const top = disk(90);
  for (let i = 0; i < 920; i++) feed(top);
  assert.equal(stops(), 1);
  assert.equal(comp.data.phase, 'review');
  assert.equal(events.length, 0);
  assert.equal(comp.data.result.reps.length, 1);
});
test('permission timeout, synchronous exception, rejection and cancellation allow a new camera request', async () => {
  const { wx, comp, permission, advance, watch } = mount();
  comp.edit({ detail: { value: '45' } });
  comp.open();
  const expired = permission();
  advance(31000);
  assert.equal(comp.data.phase, 'idle');
  assert.equal(watch(), null);
  comp.open();
  const canceled = permission();
  comp.close();
  comp.open();
  canceled.success();
  expired.fail();
  assert.equal(comp.data.phase, 'asking');
  permission().success();
  assert.equal(comp.data.phase, 'preview');
  permission().fail();
  assert.equal(comp.data.phase, 'preview');
  comp.close();
  wx.authorize = () => {
    throw Error('mock native error');
  };
  comp.open();
  assert.equal(comp.running, false);
  assert.equal(comp.data.phase, 'idle');
  assert.equal(watch(), null);
  wx.authorize = async () => {
    throw Error('mock native denial');
  };
  comp.open();
  await new Promise((r) => setImmediate(r));
  assert.equal(comp.data.phase, 'idle');
  assert.equal(comp.data.diameter, '45');
  assert.equal(watch(), null);
});
test('stale stop, error or init events cannot affect a newer camera', () => {
  const { comp, open, stops, permission } = mount();
  open();
  const stale = { currentTarget: { dataset: { session: comp.serial } } };
  comp.close();
  comp.open();
  permission().success();
  comp.init(stale);
  assert.equal(comp.listener, null);
  comp.init();
  comp.stopped(stale);
  comp.failed(stale);
  assert.equal(comp.data.phase, 'preview');
  assert.equal(stops(), 1);
  comp.close();
  assert.equal(stops(), 2);
});

// Known motion: a 42 px disc (45 cm diameter) rises by its diameter in 660 ms.
// Contrast in the green channel is deliberately zero in the red/blue cases.
function colorFrame(y, color, background, hub = 0) {
  const width = 180,
    height = 200;
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const radius = Math.hypot(col - 90, row - y);
      const mix = Math.min(1, Math.max(0, 21.5 - radius));
      const idx = 4 * (row * width + col);
      for (let ch = 0; ch < 3; ch++) {
        data[idx + ch] = radius < hub ? 190 : Math.round(background[ch] + mix * (color[ch] - background[ch]));
      }
      data[idx + 3] = 255;
    }
  }
  return { width, height, data: data.buffer };
}
for (const [name, color, background, hub] of [
  ['red', [230, 66, 64], [64, 66, 72], 0],
  ['blue', [60, 75, 233], [70, 75, 70], 0],
  ['red with a contrasting hub', [230, 66, 64], [64, 66, 72], 13],
  ['gray', [192, 192, 192], [60, 60, 60], 0],
  ['gray with a bright metal hub', [120, 120, 120], [64, 66, 72], 13],
  ['dark red with a bright metal hub', [120, 70, 70], [64, 66, 72], 13],
])
  test('tracks outer diameter and measured velocity: ' + name, () => {
    const frame = (y) => colorFrame(y, color, background, hub);
    const fixed = frame(138);
    const t = tracker(fixed, 45);
    let now = 0,
      last;
    t.step(fixed, now);
    t.select({ x: 90, y: 138 });
    for (let i = 0; i < 26; i++) last = t.step(fixed, (now += 33)) || last;
    assert.ok(last.ready, last.status);
    assert.ok(Math.abs(last.point.r - 21) < 0.6, 'must use outer edge, not centre sleeve');
    assert.equal(t.start(now), true);
    for (let i = 0; i < 96; i++) t.step(fixed, (now += 33));
    for (let i = 1; i <= 20; i++) t.step(frame(138 - (42 * i) / 20), (now += 33));
    const end = frame(96);
    for (let i = 0; i < 9; i++) t.step(end, (now += 33));
    const result = t.finish();
    assert.equal(result.reps.length, 1);
    assert.ok(Math.abs(result.reps[0].cm - 45) < 1);
    assert.ok(Math.abs(result.reps[0].seconds - 0.66) < 0.02);
    assert.ok(Math.abs(result.reps[0].speed - 0.45 / 0.66) < 0.02);
  });

test('does not invent an edge in a low contrast frame', () => {
  const flat = colorFrame(138, [90, 90, 92], [85, 85, 85]);
  const t = tracker(flat, 45);
  t.step(flat, 0);
  t.select({ x: 90, y: 138 });
  for (let i = 1; i <= 30; i++) t.step(flat, i * 33);
  assert.equal(t.start(1000), false);
});

test('the recording indicator appears on the first frame at the countdown deadline', () => {
  const tr = tracker(still, 45);
  tr.step(still, 0);
  tr.select({ x: 80, y: 130 });
  for (let i = 1; i <= 24; i++) tr.step(still, i * 33);
  const start = 24 * 33;
  assert.ok(tr.start(start));
  for (let i = 1; i <= 90; i++) tr.step(still, start + i * 33);
  const first = tr.step(still, start + 91 * 33);
  assert.equal(first?.phase, 'record');
  assert.match(first.status, /0\.0 s/);
});

test('centre only bounded callback jitter and preserve raw gaps and end times', () => {
  const { centeredTimes } = unit.exports;
  const points = Array.from({ length: 50 }, (_, i) => ({ t: i * 40 + Math.sin(3.7 * i) * 12, y: i }));
  const snapshot = JSON.stringify(points);
  const out = centeredTimes(points);
  assert.equal(snapshot, JSON.stringify(points));
  assert.equal(out[0].t, points[0].t);
  assert.equal(out.at(-1).t, points.at(-1).t);
  for (let i = 4; i < 46; i++) assert.ok(Math.abs(out[i].t - i * 40) < 2);
  const gap = points.filter((_, i) => i !== 24 && i !== 25);
  const fitted = centeredTimes(gap);
  assert.equal(fitted[24].t - fitted[23].t, gap[24].t - gap[23].t);
  const tr = tracker(still, 45);
  assert.throws(() => tr.step(still, NaN), /帧间隔/);
});
test('synthetic 45 cm linear ascents across 24, 30 and 60 fps with bounded callback jitter', () => {
  for (const hz of [24, 30, 60])
    for (const speed of [0.25, 0.45, 0.75, 1, 1.5])
      for (const jitter of [0, 0.3]) {
        const t = tracker(still, 45),
          dt = 1000 / hz,
          total = 0.45 / speed;
        let started = false;
        for (let i = 0; i < Math.round(hz * (5.3 + total)); i++) {
          const u = Math.min(1, Math.max(0, (i / hz - 4.3) / total));
          const ms = i * dt + dt * jitter * Math.sin(i * 3.7);
          const row = t.step(u ? disk(130 - 40 * u) : still, ms);
          if (!i) t.select({ x: 80, y: 130 });
          if (!started && row?.ready) started = t.start(ms);
        }
        const result = t.finish();
        assert.equal(result.reps.length, 1);
        const rep = result.reps[0];
        assert.ok(Math.abs(rep.speed - speed) <= 0.021, JSON.stringify({ hz, speed, jitter, rep }));
        assert.ok(Math.abs(rep.cm - 45) < 0.6);
        assert.ok(Math.abs(rep.seconds - total) < dt / 1000);
      }
});

test('accelerating and decelerating lifts retain the measured displacement and flag short ascents', () => {
  for (const hz of [24, 30, 60])
    for (const speed of [0.25, 0.45, 0.75, 1, 1.5])
      for (const jitter of [0, 0.3]) {
        const t = tracker(still, 45),
          dt = 1000 / hz,
          total = 0.45 / speed;
        let started = false;
        for (let i = 0; i < Math.round(hz * (5.3 + total)); i++) {
          const u = Math.min(1, Math.max(0, (i / hz - 4.3) / total));
          const ms = i * dt + dt * jitter * Math.sin(i * 3.7);
          const row = t.step(u ? disk(130 - 20 * (1 - Math.cos(Math.PI * u))) : still, ms);
          if (!i) t.select({ x: 80, y: 130 });
          if (!started && row?.ready) started = t.start(ms);
        }
        const r = t.finish();
        assert.equal(r.reps.length, 1);
        const rep = r.reps[0];
        assert.ok(Math.abs(rep.cm - 45) < 0.6);
        // With rounded timestamps, allow up to one source frame at each end.
        assert.ok(Math.abs(rep.seconds - total) <= (2 * dt) / 1000 + 0.001);
        if (hz === 24 && speed === 1.5) assert.equal(r.shortAscent, true);
      }
});
