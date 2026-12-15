const E = require('../../engine');

// The mini program has no DOMParser. Read only trackpoint fields and ignore XML extensions
// that do not belong to supported channels. Keep raw coordinates out of saved reports.
function pointsFromXml(xml, tcx) {
  if (typeof xml !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('请选择标准 GPX 或 TCX 文件');
  const field = {
    time: 't',
    ele: 'alt',
    altitudemeters: 'alt',
    distancemeters: 'd',
    longitudedegrees: 'x',
    latitudedegrees: 'y',
    speed: 'speed',
    power: 'power',
    watts: 'power',
    hr: 'hr',
  };
  const group = tcx ? 'trackpoint' : 'trkpt';
  const root = tcx ? 'trainingcenterdatabase' : 'gpx';
  const tag = /<(\/?)(([a-z_][\w.-]*:)?([a-z_][\w.-]*))\b([^<>]*?)\s*(\/?)>/gi;
  const stack = [],
    points = [];
  let current = null,
    last = 0,
    match,
    ended = false;
  const attr = (s, name) => {
    const m = s.match(new RegExp('\\s' + name + '\\s*=\\s*["\']([^"\']+)["\']', 'i'));
    return m && m[1].trim() ? Number(m[1]) : NaN;
  };
  xml = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .trim();
  while ((match = tag.exec(xml))) {
    const text = xml.slice(last, match.index).trim(),
      name = match[4].toLowerCase();
    if (text.includes('<') || ended || (!stack.length && name !== root))
      throw Error('文件结构错误，请检查扩展名');
    if (match[1]) {
      if (stack.pop() !== match[2]) throw Error('文件缺少闭合标签');
      if (name === group) {
        if (!current || !Number.isFinite(current.t)) throw Error('轨迹点缺少有效时间');
        if (points.length && current.t <= points[points.length - 1].t) throw Error('轨迹点时间重复或倒序');
        if (Math.abs(current.x) > 180 || Math.abs(current.y) > 90 || current.d < 0)
          throw Error('轨迹点数据超出范围');
        if (!tcx && ![current.x, current.y].every(Number.isFinite)) throw Error('轨迹点缺少经纬度');
        points.push(current);
        current = null;
      } else if (current && text) {
        const bpm = name === 'value' && /(:|^)heartratebpm$/i.test(stack[stack.length - 1]);
        const key = bpm ? 'hr' : field[name];
        if (key === 't') {
          const day = text.slice(0, 10);
          if (
            !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text) ||
            !Number.isFinite(Date.parse(day)) ||
            new Date(day).toISOString().slice(0, 10) !== day
          )
            throw Error('轨迹点时间无效');
          current.t = Date.parse(text);
        } else if (Object.hasOwn(field, name) || bpm) {
          if (!Number.isFinite(Number(text))) throw Error('轨迹点数值无效');
          current[key] = Number(text) * (key === 'speed' ? 3.6 : 1);
        }
      }
      if (!stack.length) ended = true;
    } else if (!match[6]) {
      if (name === group) {
        if (current) throw Error('轨迹点嵌套错误');
        current = tcx ? {} : { x: attr(match[5], 'lon'), y: attr(match[5], 'lat') };
      }
      stack.push(match[2]);
    }
    last = tag.lastIndex;
  }
  if (!ended || stack.length || last !== xml.length || !points.length) throw Error('没有完整轨迹点');
  return points;
}
function deriveSpeed(points) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i ? i - 1 : 0],
      b = points[i || 1];
    if (Number.isFinite(points[i].speed) || !b || b.t <= a.t) continue;
    let meters;
    if (Number.isFinite(a.d) && Number.isFinite(b.d)) meters = Math.max(0, b.d - a.d);
    else if ([a.x, a.y, b.x, b.y].every(Number.isFinite)) {
      const rad = Math.PI / 180;
      const d =
        Math.sin(((a.y - b.y) * rad) / 2) ** 2 +
        Math.cos(a.y * rad) * Math.cos(b.y * rad) * Math.sin(((a.x - b.x) * rad) / 2) ** 2;
      meters = 12742000 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, d))));
    }
    if (Number.isFinite(meters)) points[i].speed = (3600 * meters) / (b.t - a.t);
  }
}
function result(activity, points) {
  if (!(activity.seconds > 0 && Number.isSafeInteger(activity.at) && activity.at >= 0 && activity.at <= 1e13))
    throw Error('请核对活动时间');
  let streams = [],
    notice = '';
  if (points) {
    try {
      streams = E.activityChannels(points);
    } catch (e) {
      notice = '逐秒数据无法连续读取，仅保存活动摘要。';
    }
  }
  return { activity, streams, notice };
}
function fromFile(data, name) {
  let activity, points;
  if (/\.fit$/i.test(name))
    activity = E.fitActivity(data, name, (p) => {
      points = p;
    });
  else if (/\.(gpx|tcx)$/i.test(name)) {
    points = pointsFromXml(data, /\.tcx$/i.test(name));
    deriveSpeed(points);
    activity = E.summarize(points, name);
  } else throw Error('请选择 FIT、GPX 或 TCX');
  return result(activity, points);
}
function manual({ name, day, time, km, min, sec, hr }) {
  const fields = (day + '-' + time).split(/[-:]/).map(Number);
  const [y, m, d, h, i] = fields;
  const date = new Date(y, m - 1, d, h, i);
  if (
    fields.length !== 5 ||
    E.localDay(date.getTime()) !== day ||
    date.getHours() !== h ||
    date.getMinutes() !== i ||
    date.getTime() > Date.now()
  )
    throw Error('请核对活动开始时间');
  if (!name.trim()) throw Error('请填写活动名称');
  const distanceRecorded = km != null && String(km).trim() !== '';
  if (distanceRecorded && (!/^\d+(?:\.\d+)?$/.test(String(km).trim()) || !Number.isFinite(+km) || +km > 1000))
    throw Error('距离需在 0 到 1000 公里之间');
  if (!Number.isInteger(+min) || !Number.isInteger(+sec) || +min < 0 || +sec < 0 || +sec >= 60)
    throw Error('请填写分钟和秒，秒数需小于 60');
  const seconds = +min * 60 + +sec;
  if (seconds <= 0 || seconds > 86400) throw Error('请填写一天以内的时长');
  if (hr !== '' && (!Number.isInteger(+hr) || +hr < 20 || +hr > 254)) throw Error('请核对平均心率');
  return result({
    name: name.trim(),
    at: date.getTime(),
    // Existing summaries sum numeric km. Keep an explicit availability flag.
    km: distanceRecorded ? +km : 0,
    distanceRecorded,
    seconds,
    hr: hr === '' ? null : +hr,
    splits: [],
  });
}
function sensor(points) {
  if (points.length < 2 || points[points.length - 1].t - points[0].t < 1000)
    throw Error('请至少记录 1 秒连续心率');
  return result(E.summarize(points, '心率带训练'), points);
}
module.exports = { manual, fromFile, sensor };
