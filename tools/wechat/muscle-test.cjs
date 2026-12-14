const fs = require('node:fs'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  path = require('node:path');
const root = process.cwd() + '/miniprogram';
let comp;
function use(file) {
  const module = { exports: {} };
  const src = fs.readFileSync(file + '.js', 'utf8');
  vm.compileFunction(src, ['module', 'require', 'Component'], { filename: file + '.js' })(
    module,
    (arg) => use(path.resolve(path.dirname(file), arg)),
    (a) => (comp = a),
  );
  return module.exports;
}
use(root + '/components/muscle/index');
const shards = use(root + '/shards');
const emitted = [];
const inst = {
  ...comp.methods,
  data: comp.data,
  setData(r) {
    Object.assign(this.data, r);
  },
  triggerEvent(k, d) {
    assert.equal(k, 'train');
    emitted.push(d.ids);
  },
};
const event = (dataset = {}, value = '') => ({ detail: { value }, currentTarget: { dataset } });
const { data } = inst;
inst.toggle();
assert.equal(data.part, 'upper-legs');
assert.equal(data.rows.length, 6);
assert.equal(data.parts.length, 11);
for (const figure of data.figures) {
  for (const zone of figure.zones) {
    inst.pickPart(event(zone));
    assert.equal(data.part, zone.part);
    assert.equal(data.heading, zone.label);
    assert.ok(figure.layers.some((l) => l.part === zone.part));
  }
}
let n = 0;
for (const { key: part } of data.parts) {
  inst.pickPart(event({ part }));
  assert.equal(data.count, shards[part].length);
  inst.more();
  assert.equal(data.rows.length, Math.min(18, data.count));
  n += data.count;
  const gains = data.gears.length;
  let tally = 0;
  for (let i = 1; i < gains; i++) {
    inst.equipment(event({}, i));
    tally += data.count;
    assert.ok(data.rows.length);
  }
  assert.equal(tally, shards[part].length);
  inst.auto();
  assert.ok(data.picked.length);
  inst.clear();
}
inst.choose('upper-legs');
inst.search(event({}, '深蹲'));
assert.ok(data.count);
const first = data.rows[0].id;
inst.train(event({ id: first }));
assert.deepEqual(emitted[0], [first]);
inst.add(event({ id: first }));
inst.choose('chest');
inst.auto();
inst.auto();
assert.equal(data.picked.length, 6);
inst.train(event());
assert.equal(emitted[1][0], first);
assert.equal(new Set(emitted[1]).size, 6);
inst.add(event({ id: first }));
assert.equal(data.picked.length, 5);
inst.clear();
inst.search(event({}, 'zzzzzz'));
inst.train(event());
assert.equal(emitted.length, 2);
assert.equal(data.rows.length, 0);
inst.toggle();
assert.equal(data.open, false);
const bindings = [
  ...fs
    .readFileSync(root + '/components/muscle/index.wxml', 'utf8')
    .matchAll(/bind(?:tap|change|input)="(\w+)"/g),
];
for (const [, method] of bindings) assert.equal(typeof inst[method], 'function', method);
console.log(
  'PASS',
  data.figures.map((f) => f.zones.length),
  'zones',
  data.parts.length,
  'parts',
  n,
  'shard rows',
  'search + equipment + pagination + single + batch + clear + bindings',
);
