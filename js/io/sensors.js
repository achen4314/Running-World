import { channelNames, validate } from '../core/lab-data.js';
import { localDay } from '../core/training.js';
import { fitActivity, xmlActivity } from '../core/activity.js';
export function heartPacket(view) {
  const flags = view.getUint8(0);
  let i = flags & 1 ? 3 : 2;
  const hr = flags & 1 ? view.getUint16(1, true) : view.getUint8(1);
  if ((flags & 6) === 4 || hr < 20 || hr > 255) throw Error('检查心率带接触状态');
  if (flags & 8) i += 2;
  const rr = [];
  if (flags & 16)
    for (; i < view.byteLength; i += 2) rr.push(Math.round((1000 * view.getUint16(i, true)) / 1024));
  if (i !== view.byteLength || rr.some((x) => x < 200 || x > 3000)) throw Error('心率带读数不完整');
  return { hr, rr };
}
// Resample only short gaps. Do not splice separate bouts across a pause.
export function channels(points) {
  if (!points.length) throw Error('未找到采样点');
  const date = localDay(points[0].t),
    out = [];
  for (const [i, k] of ['hr', 'power', 'speed', 'alt'].entries()) {
    const series = points.filter((p) => Number.isFinite(p[k]) && Number.isFinite(p.t));
    if (series.length < 2 || series[0].t !== points[0].t) continue;
    const samples = [+series[0][k].toFixed(2)];
    let t = series[0].t + 1000,
      broken = false;
    for (let j = 1; j < series.length; j++) {
      const a = series[j - 1],
        b = series[j];
      if (b.t - a.t > 5000 || b.t < a.t) {
        broken = true;
        break;
      }
      for (; t <= b.t; t += 1000) {
        if (samples.length >= 86400) throw Error('请按天拆分文件');
        samples.push(+(a[k] + ((b[k] - a[k]) * (t - a.t)) / (b.t - a.t)).toFixed(2));
      }
    }
    if (!broken && samples.length > 1)
      out.push(validate('stream', date, [channelNames[i], samples], points[0].t));
  }
  if (!out.length) throw Error('无从起点连续采样的通道，检查是否有超过 5 秒的中断');
  return out;
}
export async function deviceFile(file) {
  if (file.size > 16 * 1024 * 1024) throw Error('文件上限 16 MB');
  let rows;
  const receive = (p) => {
    rows = channels(p);
  };
  if (/\.fit$/i.test(file.name)) fitActivity(await file.arrayBuffer(), file.name, receive);
  else xmlActivity(await file.text(), file.name, receive);
  return rows;
}
export function powerPacket(view) {
  const power = view.getInt16(2, true);
  if (power < 0 || power > 5000) throw Error('功率值超出范围');
  return { power, rr: [] };
}
export function zoneMinutes(hr, limits) {
  if (
    limits.length !== 4 ||
    !limits.every((x, i) => Number.isInteger(x) && x >= 20 && x < 255 && (!i || x > limits[i - 1]))
  )
    throw Error('输入四个递增的心率上限');
  const a = [0, 0, 0, 0, 0];
  for (const x of hr) a[limits.filter((l) => x > l).length]++;
  return a.map((n) => Math.floor((100 * n) / 60) / 100);
}
export async function heartMonitor(onSample, onEnd, power = false) {
  const serviceId = power ? 0x1818 : 'heart_rate',
    measureId = power ? 0x2a63 : 'heart_rate_measurement';
  if (!navigator.bluetooth) throw Error('此浏览器不支持蓝牙，请使用文件导入');
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [serviceId] }] });
  let ch,
    closed = false;
  function close() {
    if (closed) return;
    closed = true;
    device.removeEventListener('gattserverdisconnected', close);
    ch?.removeEventListener('characteristicvaluechanged', read);
    if (device.gatt.connected) device.gatt.disconnect();
    onEnd();
  }
  function read(e) {
    try {
      onSample((power ? powerPacket : heartPacket)(e.target.value));
    } catch {
      close();
    }
  }
  try {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(serviceId);
    ch = await service.getCharacteristic(measureId);
    device.addEventListener('gattserverdisconnected', close);
    ch.addEventListener('characteristicvaluechanged', read);
    await ch.startNotifications();
    return close;
  } catch (err) {
    close();
    throw err;
  }
}
