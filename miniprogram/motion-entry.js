// A compact adapter around the same test, pose-file and gait engines used by the website.
import { TESTS, analyzeTest } from '../js/core/tests.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { analyzeSession } from '../js/core/analyze.js';
import { synthesizeGait, DEMO_PRESETS } from '../js/core/demoGait.js';
import { parsePoseFile } from '../js/io/poseIO.js';
import { metricFrames, sampleRate } from '../js/core/capture.js';
import { sampleDemo } from '../js/ui/coach.js';
export const motionSample = sampleDemo;
export const motionOptions = [
  {
    id: 'run',
    name: '跑姿分析',
    cue: '镜头固定在髋部高度，匀速通过画面，保留完整落地和离地。',
    view: 'sagittal',
  },
  ...TESTS.map(({ id, name, cue, view }) => ({ id, name, cue, view })),
];
export const motionPresets = Object.values(DEMO_PRESETS).map((p) => p.name);
const runningMetrics = [
  ['cadence', '步频', '步/分'],
  ['contactTimeMs', '触地时间', 'ms'],
  ['strideMs', '跨步周期', 'ms'],
  ['vertOscCm', '垂直振幅', 'cm'],
  ['overstridePct', '跨步偏移', '%'],
  ['kneeFlexTD', '落地屈膝', '°'],
  ['kneeFlexPeakStance', '支撑期峰值屈膝', '°'],
  ['trunkLeanTD', '落地躯干前倾', '°'],
  ['footStrikeAngle', '着地足角', '°'],
  ['valgusDeg', '膝内扣', '°'],
  ['pelvicDropDeg', '骨盆下沉', '°'],
  ['hipExtensionTO', '离地伸髋', '°'],
  ['asymPct', '左右不对称', '%'],
  ['strideLenM', '跨步长度', 'm'],
  ['speedMs', '估计速度', 'm/s'],
];
function waveform(result, isRun) {
  const series = isRun
    ? [{ label: '膝屈角', values: result.series?.kneeFlex?.mean }]
    : result.chart?.series || [];
  const curves = [];
  for (const entry of series) {
    const values = entry.values;
    if (!Array.isArray(values)) continue;
    const numbers = values.filter(Number.isFinite);
    if (numbers.length < 3) continue;
    const lo = Math.min(...numbers),
      hi = Math.max(...numbers);
    const bars = Array.from({ length: 42 }, (_, i) => {
      const v = values[Math.round((i / 41) * (values.length - 1))];
      return { index: i, height: Number.isFinite(v) ? Math.round(8 + ((v - lo) / (hi - lo || 1)) * 84) : 0 };
    });
    curves.push({ label: entry.label || '曲线', lo: +lo.toFixed(1), hi: +hi.toFixed(1), bars });
  }
  return {
    title: isRun ? '跨步周期 · 膝屈角' : result.chart?.title || '动作轨迹',
    unit: isRun ? '°' : result.chart?.unit || '',
    curves,
  };
}
function report(frames, id, view, heightCm, example) {
  const isRun = id === 'run';
  const option = motionOptions.find((o) => o.id === id);
  if (!option) throw Error('未找到对应动作');
  if (!Number.isFinite(heightCm) || heightCm < 60 || heightCm > 250) throw Error('身高需在 60 至 250 cm');
  const result = isRun
    ? analyzeSession(frames, { view, heightCm, source: example ? 'demo' : 'import' })
    : analyzeTest(frames, { type: id, view, heightCm });
  if (result.quality?.sufficient === false || result.valid === false || !Number.isFinite(result.score))
    throw Error('未识别到足够完整的动作，请核对项目、机位与入镜范围');
  const raw = isRun
    ? runningMetrics.map(([key, label, unit]) => ({ label, value: result.metrics[key], unit }))
    : result.metrics;
  const metrics = raw
    .filter((m) => Number.isFinite(m.value))
    .map((m) => ({ label: m.label, unit: m.unit || '', value: +m.value.toFixed(2) }));
  if (!metrics.length) throw Error('没有可用指标');
  const score = Math.round(result.score);
  const summary = isRun ? result.summary?.headline || '' : result.levelText || '';
  return {
    chart: waveform(result, isRun),
    summary,
    report: {
      kind: isRun ? 'run' : 'test',
      type: id,
      label: option.name,
      view: result.view || view,
      method: 'pose',
      source: example ? 'demo' : 'import',
      score,
      metrics: [{ label: '参考评分', value: score, unit: '分' }, ...metrics],
      frames: frames.length,
      fps: +sampleRate(frames).toFixed(2),
      heightCm,
    },
  };
}
export function motionSession(id = 'run', preset = 1, heightCm = 172) {
  const entry = motionOptions.find((o) => o.id === id);
  if (!entry) throw Error('请选择动作');
  const params = Object.values(DEMO_PRESETS)[preset]?.params || DEMO_PRESETS.optimalSagittal.params;
  const frames = id === 'run' ? synthesizeGait({ ...params, heightCm }).frames : TEST_DEMOS[id]({});
  const view = id === 'run' ? params.view : entry.view;
  return { frames, ...report(frames, id, view, heightCm, true) };
}
export function motionImport(text, filename, id, heightCm, runView = 'auto', fallbackFps = 30) {
  if (typeof text !== 'string' || !text.trim()) throw Error('请选择动捕文件');
  text = text.trim();
  let meta = {},
    clockMissing = false;
  if (/^[{[]/.test(text)) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw Error('无法解析 JSON 文件');
    }
    meta = { source: raw.source || raw.meta?.source, synthetic: raw.synthetic || raw.meta?.synthetic };
    const rows = Array.isArray(raw) ? raw : raw.frames;
    if (Array.isArray(rows)) {
      if (rows.length > 3600) throw Error('请截取 3600 帧以内的片段');
      const timed = rows.filter((f) => f?.t != null || f?.timestamp != null).length;
      if (timed && timed !== rows.length) throw Error('部分关键点缺少时间戳');
      clockMissing = !timed;
      if (Array.isArray(raw) && raw[0]?.landmarks) {
        // MediaPipe Tasks may wrap the landmarks in an outer array of people.
        const frames = raw.map((f) => {
          const points = f?.landmarks;
          const lm = points?.length === 1 ? points[0] : points;
          if (lm?.length !== 33) throw Error('请选择单人 33 点的 MediaPipe 文件');
          return { lm, t: f.t ?? f.timestamp };
        });
        text = JSON.stringify({ frames });
        meta.mediaPipe = true;
      }
    }
  } else {
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    if (lines.length > 3601) throw Error('请截取 3600 帧以内的片段');
    const count = lines[0].split(',').length;
    if (![66, 132].includes(count) || lines.some((line) => line.split(',').length !== count))
      throw Error('CSV 每行应为 33 组 x,y 或 x,y,z,可见度');
  }
  const example =
    !!meta.synthetic ||
    ['demo', 'sample', 'synthetic'].includes(String(meta.source).toLowerCase()) ||
    /^(demo|sample)[_.-]/i.test(filename);
  const parsed = parsePoseFile(text, filename);
  const frames = parsed.frames;
  if (frames.length > 3600) throw Error('请截取 3600 帧以内的片段');
  if (clockMissing || parsed.detected !== 'RunForm 原生格式') {
    if (!Number.isFinite(fallbackFps) || fallbackFps < 1 || fallbackFps > 240) throw Error('请输入有效帧率');
    frames.forEach((f, i) => {
      f.t = (1000 * i) / fallbackFps;
    });
  }
  if (frames.some((f, i) => !Number.isFinite(f.t) || (i > 0 && f.t <= frames[i - 1].t)))
    throw Error('关键点时间需按毫秒递增');
  const sample = frames.filter((f) =>
    [11, 12, 23, 24].every((i) => {
      const p = f.lm[i];
      return Number.isFinite(p.x) && Number.isFinite(p.y) && p.v > 0.3;
    }),
  ).length;
  if (sample / frames.length < 0.6) throw Error('肩部和髋部的可见帧不足');
  const view = id === 'run' ? runView : motionOptions.find((o) => o.id === id)?.view;
  const corrected = metricFrames(frames, Number(parsed.meta.aspect) || 1);
  return {
    detected: meta.mediaPipe ? 'MediaPipe 结果数组' : parsed.detected,
    ...report(corrected, id, view, heightCm, example),
  };
}

export { channels as activityChannels, heartPacket } from '../js/io/sensors.js';
export {
  plate as detectPlate,
  lifts as plateLifts,
  sampleRate as plateSampleRate,
} from '../js/core/capture.js';
