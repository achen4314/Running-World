// Input times refer to the original real-time recording, even for slow playback.
const profiles = [
  {
    kind: 'speed',
    label: '向心均速',
    short: '速度',
    unit: 'm/s',
    setup: '正侧面固定手机，镜头对准杠铃行程中点。两端位置和杠铃片都要入镜。',
    tip: '先实测杠铃两端点的高度差。标记开始上升和到达最高点的时刻。',
    start: '开始上升',
    end: '到达顶点',
    field: '实测上升高度（cm）',
    example: '如 45',
  },
  {
    kind: 'jump',
    label: '腾空估高',
    short: '跳跃',
    unit: 'cm',
    setup: '正侧面固定手机，镜头与膝盖同高。画面留出头顶空间，脚底和地面清晰可见。',
    tip: '标记双脚刚离地和首次触地。腾空法假设起跳和落地时重心等高。',
    start: '离地',
    end: '触地',
    field: '',
    example: '',
  },
  {
    kind: 'cadence',
    label: '跑步步频',
    short: '步频',
    unit: '步/分',
    setup: '正侧面固定手机，拍清双脚。匀速跑过画面，尽量多保留几步。',
    tip: '标记首次和末次落地，左右脚都算。首次记 0，之后每次落地加 1。',
    start: '首次落地',
    end: '末次落地',
    field: '两点间的步数（首次记 0）',
    example: '如 6',
  },
];

function measure(kind, start, end, duration, raw) {
  const profile = profiles.find((p) => p.kind === kind);
  if (!profile) throw Error('请选择项目');
  if (![start, end, duration].every(Number.isFinite) || start < 0 || end > duration || duration <= 0)
    throw Error('标记超出视频范围');
  const ms = end - start;
  if (ms <= 0) throw Error('结束时间需要晚于开始时间');
  const elapsed = ms / 1000;
  let value,
    input = null;
  if (kind === 'speed') {
    if (!/^\d+(\.\d{1,2})?$/.test(String(raw)) || !(+raw > 0 && +raw <= 300))
      throw Error('请填写 0 至 300 cm 的实测高度差，不能为 0');
    input = +raw;
    value = input / 100 / elapsed;
  } else if (kind === 'jump') {
    if (elapsed < 0.05 || elapsed > 1.5) throw Error('请核对离地和触地时刻');
    value = (100 * 9.80665 * elapsed ** 2) / 8;
  } else {
    if (!/^\d+$/.test(String(raw)) || !(+raw > 0 && +raw <= 9999)) throw Error('请填写 1 至 9999 的整数步数');
    input = +raw;
    value = (60 * input) / elapsed;
  }
  value = Number(value.toFixed(kind === 'speed' ? 2 : 1));
  if (!Number.isFinite(value) || value <= 0) throw Error('请检查数据与标记');
  return {
    kind,
    label: profile.label,
    method: 'manual',
    input,
    startSec: start / 1000,
    endSec: end / 1000,
    metrics: [
      { label: profile.label, value, unit: profile.unit },
      { label: kind === 'jump' ? '腾空时间' : '区间时长', value: elapsed, unit: 's' },
    ],
  };
}
module.exports = { profiles, measure };
