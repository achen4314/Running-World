// The parent page persists data synchronously and acknowledges the originating component.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');

const root = join(__dirname, '../../miniprogram');
const read = (file) => readFileSync(join(root, file), 'utf8');
const bundle = { exports: {} };
compileFunction(read('engine.js'), ['module'])(bundle);
function mount(name) {
  const events = [];
  let config;
  const deps = {
    '../../engine': bundle.exports,
    './measure': { profiles: [{ kind: 'speed' }] },
  };
  compileFunction(read('components/' + name + '/index.js'), ['Component', 'require'])(
    (component) => (config = component),
    (path) => deps[path] || {},
  );
  const unit = {
    ...config.methods,
    data: structuredClone(config.data),
    setData(data) {
      Object.assign(this.data, data);
    },
    triggerEvent(type, payload) {
      events.push({ type, payload });
    },
  };
  const field = name === 'motion' ? 'report' : 'result';
  const current = () => (name === 'activity' ? unit.record : unit.data[field]);
  function load(value) {
    const metrics = [{ label: '测量值', value, unit: 'm/s' }];
    if (name === 'activity') {
      unit.record = { activity: { km: value, at: Date.now(), seconds: 300 }, streams: [] };
    } else {
      unit.data[field] = {
        metrics,
        source: name === 'motion' ? 'import' : 'camera',
        method: { motion: 'pose', capture: 'manual', liveplate: 'plate' }[name],
      };
    }
    unit.data.saved = false;
  }
  return { unit, load, current, events };
}

for (const name of ['motion', 'capture', 'liveplate', 'activity']) {
  test(name + ' only marks a result saved after acknowledgement and allows retry on failure', () => {
    const { unit, current, load, events } = mount(name);
    load(1.5);
    const proposal = structuredClone(current());
    unit.save();
    unit.save();
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'finish');
    assert.equal(unit.data.saved, false);
    unit.saveResult(false);
    assert.equal(unit.data.saved, false);
    assert.deepEqual(current(), proposal);
    unit.save();
    assert.equal(events.length, 2);
    const a = events[0].payload;
    const b = events[1].payload;
    assert.deepEqual(b.activity || b.metrics, a.activity || a.metrics);
    unit.saveResult(true);
    assert.equal(unit.data.saved, true);
    unit.save();
    assert.equal(events.length, 2);
  });
  test(name + ' does not apply a previous confirmation to a replacement result', () => {
    const { unit, load, events } = mount(name);
    load(1.5);
    unit.save();
    load(1.9);
    unit.saveResult(true);
    assert.equal(unit.data.saved, false);
    unit.save();
    assert.equal(events.length, 2);
    unit.saveResult(true);
    assert.equal(unit.data.saved, true);
  });
}
