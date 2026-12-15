const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');

const source = (name) => readFileSync(join(__dirname, '../../miniprogram/components/capture', name), 'utf8');
const cjs = { exports: {} };
vm.runInNewContext(source('measure.js'), { module: cjs });
const { measure } = cjs.exports;
const event = (dataset) => ({ currentTarget: { dataset } });
function mount() {
  const calls = [],
    events = [];
  let wxOptions, config, api;
  const timers = new Set();
  const expire = () => {
    for (const fn of [...timers]) {
      timers.delete(fn);
      fn();
    }
  };

  const player = {};
  for (const action of ['play', 'pause', 'stop', 'seek', 'playbackRate'])
    player[action] = (v) => calls.push([action, v]);
  vm.runInNewContext(source('index.js'), {
    require(path) {
      assert.equal(path, './measure');
      return cjs.exports;
    },
    Component(v) {
      config = v;
    },
    setTimeout(fn) {
      timers.add(fn);
      return fn;
    },
    clearTimeout(fn) {
      timers.delete(fn);
    },
    wx: (api = {
      chooseMedia(o) {
        wxOptions = o;
      },
      showToast(o) {
        calls.push(['toast', o.title]);
      },
      createVideoContext(id, component) {
        assert.equal(id, 'rw-replay');
        assert.ok(component);
        return player;
      },
    }),
  });
  const unit = {
    ...config.methods,
    data: structuredClone(config.data),
    setData(patch, done) {
      Object.assign(this.data, patch);
      if (done) done();
    },
    triggerEvent(name, detail) {
      events.push([name, detail]);
    },
  };
  config.lifetimes.attached.call(unit);
  const load = () => {
    unit.choose(event({ from: 'camera' }));
    assert.equal(wxOptions.sourceType[0], 'camera');
    wxOptions.success({ tempFiles: [{ tempFilePath: 'temp.mp4' }] });
    wxOptions.complete();
    unit.metadata({ detail: { duration: 10.5 } });
  };
  return { unit, events, calls, load, choose: () => wxOptions, config, api, expire };
}

test('45 cm over 600 ms is 0.75 m/s', () => {
  const data = measure('speed', 1000, 1600, 7000, '45');
  assert.equal(data.metrics[0].value, 0.75);
  assert.equal(data.metrics[1].value, 0.6);
  assert.equal(data.startSec, 1);
  assert.equal(data.input, 45);
});
test('0.5 s of flight gives 30.6 cm', () => {
  assert.equal(measure('jump', 0, 500, 500).metrics[0].value, 30.6);
});
test('six intervals in two seconds gives 180 steps per minute', () => {
  assert.equal(measure('cadence', 1000, 3000, 4500, '6').metrics[0].value, 180);
});
test('invalid measurement windows and inputs are rejected', () => {
  for (const inputs of [
    ['speed', null, 200, 400, '20'],
    ['speed', -1, 100, 200, '30'],
    ['speed', 10, 9, 100, '4'],
    ['speed', 10, 10, 100, '4'],
    ['speed', 1, 200, 199, '4'],
    ['speed', 10, 500, 550, '0'],
    ['speed', 10, 500, 550, ''],
    ['speed', 10, 500, 550, '301'],
    ['speed', 10, 500, 550, '1e2'],
    ['jump', 0, 1900, 2000],
    ['jump', 0, 2, 300],
    ['jump', 0, NaN, 100],
    ['cadence', 0, 1000, 2000, '1.5'],
    ['cadence', 0, 1000, 2000, '0'],
    ['none', 5, 600, 700],
  ])
    assert.throws(() => measure(...inputs));
});
test('all template callbacks exist; no automatic camera access', () => {
  const { unit, calls, choose } = mount();
  assert.equal(choose(), undefined);
  assert.equal(calls.length, 0);
  for (const [, name] of source('index.wxml').matchAll(/bind\w+="(\w+)"/g))
    assert.equal(typeof unit[name], 'function', name);
});
test('album cancellation and failed selection are recoverable', () => {
  const { unit, choose, load, calls } = mount();
  load();
  unit.choose(event({ from: 'album' }));
  assert.equal(choose().sourceType[0], 'album');
  choose().fail({ errMsg: 'cancel' });
  choose().complete();
  assert.equal(unit.data.path, 'temp.mp4');
  assert.equal(unit.data.loading, false);
  assert.equal(calls.length, 0);
  unit.failed();
  assert.equal(unit.data.path, '');
  assert.equal(calls.at(-1)[0], 'toast');
});
test('replay controls clamp, time marks persist, save event omits video', () => {
  const { unit, calls, events, load } = mount();
  load();
  unit.toggle();
  unit.onPlay();
  unit.clock({ detail: { currentTime: 1.5 } });
  unit.mark(event({ key: 'a' }));
  unit.clock({ detail: { currentTime: 2.31 } });
  assert.equal(unit.data.cursor, 1500);
  unit.rate();
  assert.deepEqual(calls.at(-1), ['playbackRate', 0.5]);
  unit.scrub({ detail: { value: 2050 } });
  unit.nudge(event({ step: '50' }));
  assert.deepEqual(calls.at(-1), ['seek', 2.1]);
  unit.mark(event({ key: 'b' }));
  unit.input({ detail: { value: '45' } });
  assert.equal(unit.data.result.metrics[0].value, 0.75);
  unit.save();
  unit.save();
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'finish');
  assert.equal(events[0][1].method, 'manual');
  assert.doesNotMatch(JSON.stringify(events), /temp\.mp4/);
  unit.input({ detail: { value: '0' } });
  assert.equal(unit.data.result, null);
  unit.seek(50000);
  assert.equal(unit.data.cursor, 10500);
  unit.seek(-100);
  assert.equal(unit.data.cursor, 0);
  unit.mode(event({ index: '1' }));
  assert.equal(unit.data.a, null);
  assert.equal(unit.data.field, '');
  assert.equal(unit.data.path, 'temp.mp4');
  unit.reset();
  assert.equal(unit.data.duration, 0);
});
test('detaching during a camera request prevents state changes', () => {
  const { unit, config, choose } = mount();
  unit.choose(event({ from: 'camera' }));
  config.lifetimes.detached.call(unit);
  choose().success({ tempFiles: [{ tempFilePath: 'stale.mp4' }] });
  assert.equal(unit.data.path, '');
});
test('manual video handles failed, rejected, canceled and stalled pickers and ignores their late callbacks', async () => {
  const { unit, load, choose, config, api, expire } = mount();
  load();
  const pick = () => unit.choose(event({ from: 'album' }));
  pick();
  const previous = choose();
  previous.fail({ errMsg: 'chooseMedia:fail timeout' });
  assert.equal(unit.data.loading, false);
  pick();
  previous.complete();
  assert.equal(unit.data.loading, true);
  const canceled = choose();
  unit.cancelPick();
  pick();
  const current = choose();
  config.pageLifetimes.hide.call(unit);
  expire();
  assert.equal(unit.data.loading, true);
  config.pageLifetimes.show.call(unit);
  expire();
  assert.equal(unit.data.loading, false);
  current.success({ tempFiles: [{ tempFilePath: 'late.mp4' }] });
  canceled.success({ tempFiles: [{ tempFilePath: 'canceled.mp4' }] });
  assert.equal(unit.data.path, 'temp.mp4');
  api.chooseMedia = () => {
    throw Error('native failure');
  };
  pick();
  assert.equal(unit.data.loading, false);
  api.chooseMedia = async () => {
    throw Error('native rejection');
  };
  pick();
  await new Promise((r) => setImmediate(r));
  assert.equal(unit.data.loading, false);
  assert.equal(unit.data.path, 'temp.mp4');
});
test('old video callbacks never replace or stop a newer video, and metadata timeout can be retried', () => {
  const { unit, load, choose, expire, calls } = mount();
  load();
  const oldClip = unit.data.clips[0].id;
  const first = choose();
  unit.choose(event({ from: 'album' }));
  choose().success({ tempFiles: [{ tempFilePath: 'second.mp4' }] });
  first.success({ tempFiles: [{ tempFilePath: 'stale.mp4' }] });
  const oldEvent = { ...event({ clip: oldClip }), detail: { duration: 500 } };
  unit.metadata(oldEvent);
  unit.failed(oldEvent);
  assert.equal(unit.data.path, 'second.mp4');
  assert.equal(unit.data.duration, 0);
  expire();
  assert.equal(unit.data.path, '');
  assert.match(calls.at(-1)[1], /超时/);
  load();
  expire();
  assert.equal(unit.data.duration, 10500);
});
test('seek and background pause reject late playback events; shorter metadata invalidates out-of-range marks', () => {
  const { unit, load, config, events } = mount();
  load();
  unit.toggle();
  unit.onPlay();
  unit.seek(1900);
  unit.onPlay();
  unit.clock({ detail: { currentTime: 0.11 } });
  unit.onEnd();
  assert.equal(unit.data.cursor, 1900);
  unit.mark(event({ key: 'a' }));
  unit.toggle();
  unit.onPlay();
  config.pageLifetimes.hide.call(unit);
  unit.clock({ detail: { currentTime: 0.11 } });
  assert.equal(unit.data.cursor, 1900);
  config.pageLifetimes.show.call(unit);
  unit.seek(2500);
  unit.mark(event({ key: 'b' }));
  unit.input({ detail: { value: '45' } });
  assert.equal(unit.data.result.metrics[0].value, 0.75);
  unit.metadata({ detail: { duration: 2 } });
  unit.save();
  assert.equal(events.length, 0);
  assert.equal(unit.data.cursor, 2000);
  assert.equal(unit.data.result, null);
});
test('replay from the end seeks to zero without a competing pause request', () => {
  const { unit, load, calls } = mount();
  load();
  unit.toggle();
  unit.onPlay();
  unit.onEnd();
  const before = calls.length;
  unit.toggle();
  assert.deepEqual(calls.slice(before), [
    ['seek', 0],
    ['play', undefined],
  ]);
  unit.onPlay();
  assert.equal(unit.data.cursor, 0);
  assert.equal(unit.data.playing, true);
});
test('retaking a manual test from history opens the matching event and preserves the current clip', () => {
  const { unit, config, load } = mount();
  const setKind = config.properties.initialKind.observer.bind(unit);
  setKind('jump');
  assert.equal(unit.data.profile.kind, 'jump');
  load();
  setKind('speed');
  assert.equal(unit.data.profile.kind, 'jump');
  assert.ok(unit.data.path);
});
