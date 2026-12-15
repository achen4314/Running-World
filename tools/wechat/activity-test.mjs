import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const bundle = { exports: {} };
vm.compileFunction(readFileSync('miniprogram/engine.js', 'utf8'), ['module'])(bundle);
const E = bundle.exports;
const source = (name) => readFileSync('miniprogram/components/activity/' + name + '.js', 'utf8');
let config;
const modules = { '../../engine': E };
const wx = {};
let tick = Date.parse('2025-11-08T15:00:13Z');
class Clock extends Date {
  static now() {
    return tick;
  }
}
for (const name of ['records', 'heart', 'index']) {
  const mod = { exports: {} };
  vm.runInNewContext(source(name), {
    Date: Clock,
    wx,
    module: mod,
    require: (path) => modules[path],
    Component: (c) => (config = c),
    setTimeout,
    clearTimeout,
  });
  modules['./' + name] = mod.exports;
}
const { manual, fromFile, sensor } = modules['./records'];
const gpx =
  '<?xml version="1.0"?><gpx xmlns="urn:gpx"><trk><trkseg><!-- ignored -->' +
  [0, 1, 2]
    .map(
      (i) =>
        '<trkpt lat="30" lon="' +
        (110 + i * 0.00003) +
        '"><time>2025-10-10T08:08:0' +
        i +
        'Z</time><ele>85</ele><extensions><gpxtpx:hr>' +
        (136 + i) +
        '</gpxtpx:hr></extensions></trkpt>',
    )
    .join('') +
  '</trkseg></trk></gpx>';
const g = fromFile(gpx, 'abc.GPX');
assert.equal(g.activity.hr, 137);
assert.equal(g.streams.length, 3);
assert.ok(g.activity.km > 0.0057 && g.activity.km < 0.0059);
assert.equal(g.activity.seconds, 2);
assert.ok(!JSON.stringify(g).includes('110.00003'));
const tcx =
  '<TrainingCenterDatabase><Track>' +
  [0, 1, 2]
    .map(
      (i) =>
        '<Trackpoint><Time>2025-10-10T08:08:0' +
        i +
        'Z</Time><DistanceMeters>' +
        i * 3 +
        '</DistanceMeters><HeartRateBpm><Value>' +
        (147 + i) +
        '</Value></HeartRateBpm><Extensions><ns3:TPX><ns3:Watts>110</ns3:Watts><ns3:Speed>3</ns3:Speed></ns3:TPX></Extensions></Trackpoint>',
    )
    .join('') +
  '</Track></TrainingCenterDatabase>';
const t = fromFile(tcx, 'abc.tcx');
assert.equal(t.activity.hr, 148);
assert.equal(t.activity.km, 0.006);
assert.equal(t.streams.length, 3);
assert.equal(t.streams[2].v[1][0], 10.8);
for (const xml of [
  gpx.replace('lat="30"', 'lat="91"'),
  gpx.slice(0, -2),
  '<gpx/>',
  '<!DOCTYPE x>' + gpx,
  gpx.replace(/<time>.*?<\/time>/, ''),
])
  assert.throws(() => fromFile(xml, 'abc.gpx'));
assert.throws(() => fromFile(gpx, 'abc.tcx'));
const bytes = [
  14, 16, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0, 64, 0, 0, 20, 0, 6, 253, 4, 134, 5, 4, 134, 3, 1, 2, 6, 2,
  132, 7, 2, 132, 2, 2, 132,
];
for (let i = 0; i < 2; i++) bytes.push(0, 1 + i, 0, 0, 0, 0, i, 0, 0, 120 + i, 184, 11, 44, 1, 196, 9);
bytes[4] = bytes.length - 14;
const f = fromFile(Uint8Array.from(bytes).buffer, 'session.fit');
assert.equal(f.streams.length, 4);
assert.equal(f.activity.hr, 121);
const merged = E.mergeActivity({ activities: [] }, [], f.activity, f.streams);
assert.equal(merged.count, 4);
assert.equal(E.mergeActivity(merged.data, merged.rows, f.activity, f.streams).count, 0);
console.log(
  'PASS GPX TCX FIT including namespaces, heart rate, power, speed, altitude, merge, invalid input, no persisted coordinates',
);
const m = { name: '跑步', day: '2025-10-11', time: '12:15', km: '2.22', min: '12', sec: '31', hr: '137' };
assert.equal(manual(m).activity.seconds, 751);
for (const invalid of [
  { km: '-1' },
  { day: '2025-02-30' },
  { min: '1.1' },
  { sec: '60' },
  { hr: '0' },
  { time: '11:65' },
  { name: '' },
])
  assert.throws(() => manual({ ...m, ...invalid }));
assert.throws(() => sensor([{ t: 0, hr: 142 }]));
assert.equal(
  sensor([
    { t: 1234500000000, hr: 138 },
    { t: 1234500002000, hr: 148 },
  ]).streams[0].v[1][1],
  143,
);
assert.equal(
  sensor([
    { t: 1234500000000, hr: 138 },
    { t: 1234500042000, hr: 148 },
  ]).streams.length,
  0,
);
console.log('PASS manual entry, invalid dates and fields, BLE resampling and discontinuity');
let events = [],
  hooks = {};
const component = {
  data: { ...config.data },
  setData(p) {
    Object.assign(this.data, p);
  },
  triggerEvent(name, detail) {
    events.push([name, detail]);
  },
  ...config.methods,
};
config.lifetimes.attached.call(component);
Object.assign(component.data, m);
component.check();
component.save();
component.save();
assert.equal(events.length, 1);
assert.equal(events[0][1].activity.seconds, 751);
wx.chooseMessageFile = (o) =>
  o.success({ tempFiles: [{ name: 'workout.gpx', path: 'path', size: gpx.length }] });
wx.getFileSystemManager = () => ({ readFile: (o) => o.success({ data: gpx }) });
component.pick();
component.save();
assert.equal(events.length, 2);
assert.equal(events[1][1].streams.length, 3);
component.scan();
assert.equal(component.monitor, null);
assert.ok(component.data.error);
for (const name of ['BluetoothDeviceFound', 'BLEConnectionStateChange', 'BLECharacteristicValueChange']) {
  wx['on' + name] = (cb) => (hooks[name] = cb);
  wx['off' + name] = (cb) => {
    assert.equal(hooks[name], cb);
    delete hooks[name];
  };
}
for (const name of [
  'openBluetoothAdapter',
  'startBluetoothDevicesDiscovery',
  'stopBluetoothDevicesDiscovery',
  'createBLEConnection',
  'closeBLEConnection',
  'notifyBLECharacteristicValueChange',
])
  wx[name] = (o) => o.success?.({});
wx.getBLEDeviceServices = (o) => o.success({ services: [{ uuid: '0000180d-0000-1000-8000-00805f9b34fb' }] });
wx.getBLEDeviceCharacteristics = (o) =>
  o.success({ characteristics: [{ uuid: '2A37', properties: { notify: true } }] });
const flush = () => new Promise((resolve) => setImmediate(resolve));
component.scan();
await flush();
hooks.BluetoothDeviceFound({
  devices: [
    { name: 'Belt', deviceId: 'id' },
    { name: 'Belt', deviceId: 'id' },
  ],
});
assert.equal(component.data.devices.length, 1);
component.connect({ currentTarget: { dataset: { index: 0 } } });
await flush();
const send = (deviceId, bytes) =>
  hooks.BLECharacteristicValueChange({
    deviceId,
    serviceId: '180D',
    characteristicId: '2a37',
    value: Uint8Array.from(bytes).buffer,
  });
send('other', [0, 145]);
assert.equal(component.data.live, '—');
send('id', [4, 145]);
assert.ok(component.data.error);
send('id', [0, 125]);
assert.equal(component.data.live, 125);
tick += 2000;
send('id', [1, 145, 0]);
assert.equal(component.data.elapsed, '00:00:02');
config.pageLifetimes.hide.call(component);
assert.equal(Object.keys(hooks).length, 0);
component.save();
assert.equal(events.length, 3);
assert.equal(events[2][1].activity.hr, 135);
assert.equal(events[2][1].streams[0].v[1][1], 135);
component.scan();
await flush();
config.lifetimes.detached.call(component);
assert.equal(Object.keys(hooks).length, 0);
console.log(
  'PASS component manual/file preview, save, duplicate prevention, BLE mocked scan, contact state, notification filtering, hide, listener cleanup',
);

// A pending adapter call can resolve after hiding the page and starting again.
config.lifetimes.attached.call(component);
let oldScan,
  oldConnection,
  stops = 0,
  disconnects = 0;
wx.stopBluetoothDevicesDiscovery = () => {
  stops++;
};
wx.closeBLEConnection = () => {
  disconnects++;
};
wx.startBluetoothDevicesDiscovery = (o) => {
  oldScan = o.success;
};
component.scan();
await flush();
component.stop();
wx.startBluetoothDevicesDiscovery = (o) => o.success({});
component.scan();
await flush();
const previousStops = stops;
oldScan({});
await flush();
assert.equal(stops, previousStops, 'late completion must not stop the new scan');
const attach = async () => {
  hooks.BluetoothDeviceFound({ devices: [{ deviceId: 'id' }] });
  component.connect({ currentTarget: { dataset: { index: 0 } } });
  await flush();
};
wx.createBLEConnection = (o) => {
  oldConnection = o.success;
};
await attach();
component.stop();
wx.createBLEConnection = (o) => o.success({});
component.scan();
await flush();
await attach();
const previousDisconnects = disconnects;
oldConnection({});
await flush();
assert.equal(disconnects, previousDisconnects, 'late completion must not drop the new link');
send('id', [0, 255]);
assert.equal(component.data.live, '—');
send('id', [0, 142]);
assert.equal(component.data.live, 142);
hooks.BLEConnectionStateChange({ deviceId: 'id', connected: false });
assert.equal(component.monitor, null);
assert.equal(Object.keys(hooks).length, 0);
console.log('PASS BLE stop and immediate retry ignore earlier pending connections and scans');

for (const malformed of [
  gpx.replace('lat="30"', 'lat=" "'),
  gpx.replace('08:08:01Z', '08:08:00Z'),
  gpx.replace('2025-10-10T08:08:00Z', '0'),
  gpx.replace('2025-10-10', '2025-02-30'),
])
  assert.throws(() => fromFile(malformed, 'bad.gpx'));
assert.throws(() => fromFile(tcx.replace('>3</DistanceMeters>', '>no</DistanceMeters>'), 'damaged.tcx'));
assert.equal(manual({ ...m, km: '' }).activity.distanceRecorded, false);
assert.equal(manual({ ...m, km: '0' }).activity.distanceRecorded, true);
assert.throws(() => manual({ ...m, km: '0x10' }));
console.log(
  'PASS reject malformed coordinates, duplicate clocks and invalid distances, retain unmeasured vs zero',
);

wx.chooseMessageFile = () => {
  throw Error('fixture exception');
};
component.pick();
assert.equal(component.data.busy, false);
assert.ok(component.data.error);
wx.chooseMessageFile = (o) => o.success({ tempFiles: [{ name: 'bad.gpx', path: 'bad', size: 10 }] });
wx.getFileSystemManager = () => {
  throw Error('fixture exception');
};
component.pick();
assert.equal(component.data.busy, false);
assert.ok(component.data.error);
let albumRequest;
wx.chooseMessageFile = (o) => {
  albumRequest = o;
};
component.pick();
component.cancelPick();
albumRequest.success({ tempFiles: [{ path: 'stale', name: 'old.gpx' }] });
assert.equal(component.data.busy, false);
assert.equal(component.data.preview, null);
wx.chooseMessageFile = (o) => o.success({ tempFiles: [{ name: 'bad.gpx', path: 'bad', size: 10 }] });
let stale;
wx.getFileSystemManager = () => ({
  readFile: (o) => {
    stale = o;
  },
});
component.pick();
stale.fail({});
component.pick();
const newRequest = stale;
assert.equal(component.data.busy, true);
newRequest.fail({});
component.pick();
newRequest.success({ data: gpx });
assert.equal(component.data.busy, true);
assert.equal(component.data.preview, null);
stale.success({ data: gpx });
assert.equal(component.data.busy, false);
assert.equal(component.data.preview.hr, 137);
config.lifetimes.detached.call(component);
console.log('PASS file selection and read failure recoverability, stale callbacks and retry');

// Native adapter responses can also stall without invoking fail().
{
  let serial = 0,
    stopped = '';
  const timers = new Map();
  const mod = { exports: {} };
  vm.runInNewContext(source('heart'), {
    wx,
    module: mod,
    require: () => E,
    Date: Clock,
    setTimeout(fn) {
      timers.set(++serial, fn);
      return serial;
    },
    clearTimeout(key) {
      timers.delete(key);
    },
  });
  const start = () =>
    mod.exports.start({
      end: (m) => {
        stopped = m;
      },
      found() {},
      sample() {},
      ready() {},
    });
  const timeout = () => {
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    assert.equal(timers.size, 0);
    assert.equal(Object.keys(hooks).length, 0);
  };
  for (const muted of [true, false]) {
    const session = start();
    await session.scan();
    hooks.BluetoothDeviceFound({ devices: [{ deviceId: 'id' }] });
    await session.connect(0);
    if (!muted) send('id', [0, 120]);
    timeout();
    assert.match(stopped, muted ? /未收到心率/ : /接收中断/);
  }
  wx.openBluetoothAdapter = () => {};
  start().scan();
  timeout();
  assert.match(stopped, /启动超时/);
}
console.log('PASS interrupt silent Bluetooth streams and release all listeners and timers');
