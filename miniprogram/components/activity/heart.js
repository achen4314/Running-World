const { heartPacket } = require('../../engine');
const call = (api, args = {}) =>
  new Promise((resolve, reject) => wx[api]({ ...args, success: resolve, fail: reject }));
const short = (uuid, code) =>
  String(uuid).toUpperCase() === code ||
  String(uuid).toUpperCase() === '0000' + code + '-0000-1000-8000-00805F9B34FB';

// Only the chosen monitor is connected. Listeners belong to this recording and are
// removed even if the page is hidden while a Bluetooth call is in flight.
function start(callbacks) {
  let closed = false,
    timer,
    deviceId,
    looking = false,
    subscribed = false;
  const devices = [];
  function found(e) {
    if (closed || !looking) return;
    for (const d of e.devices || []) {
      if (!d.deviceId || devices.some((x) => x.id === d.deviceId) || devices.length >= 8) continue;
      devices.push({ id: d.deviceId, name: d.name || d.localName || '心率带 ' + (devices.length + 1) });
    }
    callbacks.found(devices.map((d) => d.name));
  }
  function changed(e) {
    if (
      closed ||
      e.deviceId !== deviceId ||
      !short(e.characteristicId, '2A37') ||
      !short(e.serviceId, '180D')
    )
      return;
    let hr;
    try {
      hr = heartPacket(new DataView(e.value)).hr;
    } catch {
      callbacks.issue('请检查心率带接触状态');
      return;
    }
    callbacks.sample({ t: Date.now(), hr });
  }
  function status(e) {
    if (!closed && e.deviceId === deviceId && !e.connected) close('心率带已断开');
  }
  function endScan() {
    clearTimeout(timer);
    if (!looking) return;
    looking = false;
    wx.offBluetoothDeviceFound(found);
    wx.stopBluetoothDevicesDiscovery({});
  }
  function close(message = '') {
    if (closed) return;
    closed = true;
    endScan();
    if (subscribed) {
      wx.offBLEConnectionStateChange(status);
      wx.offBLECharacteristicValueChange(changed);
    }
    if (deviceId) wx.closeBLEConnection({ deviceId });
    callbacks.end(message);
  }
  async function scan() {
    try {
      if (!wx.openBluetoothAdapter) return close('当前环境不支持蓝牙，可改用文件导入');
      await call('openBluetoothAdapter');
      if (closed) return;
      looking = true;
      wx.onBluetoothDeviceFound(found);
      await call('startBluetoothDevicesDiscovery', { services: ['180D'], allowDuplicatesKey: false });
      if (closed) {
        wx.stopBluetoothDevicesDiscovery({});
        return;
      }
      timer = setTimeout(() => {
        endScan();
        if (!devices.length) close('未发现心率带，请佩戴后重新搜索');
      }, 12000);
    } catch {
      close('无法搜索，请打开蓝牙并允许微信使用附近设备');
    }
  }
  async function connect(index) {
    if (closed || deviceId || !devices[index]) return;
    endScan();
    deviceId = devices[index].id;
    try {
      await call('createBLEConnection', { deviceId, timeout: 12000 });
      if (closed) {
        wx.closeBLEConnection({ deviceId });
        return;
      }
      const { services } = await call('getBLEDeviceServices', { deviceId });
      if (closed) return;
      const serviceId = services.find((s) => short(s.uuid, '180D')).uuid;
      const { characteristics } = await call('getBLEDeviceCharacteristics', { deviceId, serviceId });
      if (closed) return;
      const characteristicId = characteristics.find(
        (c) => short(c.uuid, '2A37') && (c.properties.notify || c.properties.indicate),
      ).uuid;
      subscribed = true;
      wx.onBLEConnectionStateChange(status);
      wx.onBLECharacteristicValueChange(changed);
      await call('notifyBLECharacteristicValueChange', {
        deviceId,
        serviceId,
        characteristicId,
        state: true,
      });
      if (!closed) callbacks.ready();
    } catch {
      close('无法连接，请检查心率带和蓝牙状态');
    }
  }
  return { scan, connect, close };
}
module.exports = { start };
