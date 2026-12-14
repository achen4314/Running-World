function distance(a, b) {
  const rad = Math.PI / 180;
  if (Number.isFinite(a.d) && Number.isFinite(b.d)) return Math.max(0, b.d - a.d);
  if ([a.x, a.y, b.x, b.y].every(Number.isFinite)) {
    const v =
      Math.sin(((b.y - a.y) * rad) / 2) ** 2 +
      Math.cos(a.y * rad) * Math.cos(b.y * rad) * Math.sin(((b.x - a.x) * rad) / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, v))));
  }
}
function sample(points, receive) {
  if (!receive) return;
  for (let i = 0; i < points.length; i++) {
    const a = points[i ? i - 1 : 0],
      b = points[i || 1];
    if (!Number.isFinite(points[i].speed) && b && b.t > a.t)
      points[i].speed = (3600 * distance(a, b)) / (b.t - a.t);
  }
  receive(points);
}
export function summarize(points, name) {
  const valid = points.filter((p) => Number.isFinite(p.t));
  let meters = 0,
    seconds = 0,
    hrSeconds = 0,
    beats = 0;
  const splits = [];
  function finish(length) {
    if (splits.length >= 1000) throw Error('分段过多');
    splits.push({
      meters: +length.toFixed(2),
      seconds: +seconds.toFixed(2),
      hr: hrSeconds > 0 && hrSeconds >= seconds * 0.8 ? Math.round(beats / hrSeconds) : null,
    });
    seconds = hrSeconds = beats = 0;
  }
  for (let i = 1; i < valid.length; i++) {
    const a = valid[i - 1],
      b = valid[i];
    if (b.t < a.t) throw Error('活动时间顺序错误');
    const dt = (b.t - a.t) / 1000,
      prev = meters;
    meters += distance(a, b) ?? 0;
    const length = meters - prev;
    if (!Number.isFinite(length) || meters > 1000000) throw Error('距离数据异常');
    let done = 0;
    const bpm = [a.hr, b.hr].filter((x) => Number.isFinite(x) && x > 0 && x < 255);
    const rate = bpm.length ? bpm.reduce((a, b) => a + b, 0) / bpm.length : null;
    const add = (t) => {
      seconds += t;
      if (rate) {
        hrSeconds += t;
        beats += rate * t;
      }
    };
    while (length > 0 && (splits.length + 1) * 1000 <= meters) {
      const offset = (splits.length + 1) * 1000 - prev;
      add((dt * (offset - done)) / length);
      done = offset;
      finish(1000);
    }
    add(length > 0 ? (dt * (length - done)) / length : dt);
  }
  const tail = meters - 1000 * splits.length;
  if (tail >= 1 && seconds > 0) finish(tail);
  const hr = valid.map((p) => p.hr).filter((n) => n > 0 && n < 255);
  if (valid.length < 2 || valid.at(-1).t <= valid[0].t) throw Error('没有连续的有效时间点');
  return {
    name,
    splits,
    at: valid[0].t,
    km: meters / 1000,
    seconds: Math.round((valid.at(-1).t - valid[0].t) / 1000),
    hr: hr.length ? Math.round(hr.reduce((a, b) => a + b) / hr.length) : null,
  };
}
export function xmlActivity(xml, name, receive) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('文件格式错误');
  const points = [...doc.querySelectorAll('trkpt, Trackpoint')].map((p) => {
    const get = (tag) => p.getElementsByTagNameNS('*', tag)[0]?.textContent;
    return {
      t: Date.parse(get('time') || get('Time')),
      x: parseFloat(p.getAttribute('lon') || get('LongitudeDegrees')),
      y: parseFloat(p.getAttribute('lat') || get('LatitudeDegrees')),
      d: parseFloat(get('DistanceMeters')),
      alt: parseFloat(get('ele') || get('AltitudeMeters')),
      speed: parseFloat(get('Speed') || get('speed')) * 3.6,
      power: parseFloat(get('Watts') || get('power')),
      hr: parseFloat(get('hr') || get('HeartRateBpm')),
    };
  });
  sample(points, receive);
  return summarize(points, name);
}
// Decode record messages. Other message types and developer fields are skipped by size.
export function fitActivity(buf, name, receive) {
  const v = new DataView(buf),
    u = (i) => v.getUint8(i);
  if (buf.byteLength < 14 || String.fromCharCode(...new Uint8Array(buf, 8, 4)) !== '.FIT')
    throw Error('FIT 文件头无效');
  let i = u(0),
    last = 0;
  const end = i + v.getUint32(4, true),
    defs = [],
    points = [];
  if (end > buf.byteLength) throw Error('FIT 数据不完整');
  while (i < end) {
    const head = u(i++),
      compressed = head & 128,
      id = compressed ? (head >> 5) & 3 : head & 15;
    if (!compressed && head & 64) {
      i++;
      const le = u(i++) === 0,
        g = v.getUint16(i, le);
      i += 2;
      const fields = [],
        n = u(i++);
      for (let k = 0; k < n; k++, i += 3) fields.push([u(i), u(i + 1)]);
      if (head & 32) {
        const count = u(i++);
        for (let k = 0; k < count; k++, i += 3) fields.push([-1, u(i + 1)]);
      }
      defs[id] = { le, g, fields };
      continue;
    }
    const def = defs[id];
    if (!def) throw Error('缺少 FIT 消息定义');
    const data = {};
    for (const [key, size] of def.fields) {
      if (compressed && key === 253) continue;
      if (size === 1) data[key] = u(i);
      if (size === 2) data[key] = v.getUint16(i, def.le);
      if (size === 4) data[key] = def.g === 20 && key < 2 ? v.getInt32(i, def.le) : v.getUint32(i, def.le);
      i += size;
    }
    if (compressed) last += ((head & 31) - (last & 31) + 32) % 32;
    else if (data[253] != null) last = data[253];
    if (def.g === 20 && last)
      points.push({
        t: (last + 631065600) * 1000,
        x: data[1] === 2147483647 ? NaN : (data[1] * 180) / 2 ** 31,
        y: data[0] === 2147483647 ? NaN : (data[0] * 180) / 2 ** 31,
        d: data[5] === 4294967295 ? NaN : data[5] / 100,
        hr: data[3] === 255 ? undefined : data[3],
        power: data[7] === 65535 ? undefined : data[7],
        speed: data[6] === 65535 ? undefined : data[6] * 0.0036,
        alt: data[2] === 65535 ? undefined : data[2] / 5 - 500,
      });
  }
  sample(points, receive);
  return summarize(points, name);
}
