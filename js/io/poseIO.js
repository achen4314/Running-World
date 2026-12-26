// 姿态数据导入 / 导出
import { LM_COUNT, normalizeFrames, estimateFps } from '../core/landmarks.js';

import { validateClipTiming } from '../core/clip.js';
export const NATIVE_FORMAT = 'runform-pose-v1';

const pad = (n) => String(n).padStart(2, '0');

function toQuadruples(frames) {
  return frames.map((f) => ({
    t: Math.round(f.t),
    lm: f.lm.map((p) => [
      +p.x.toFixed(6), +p.y.toFixed(6), +p.z.toFixed(6), +(p.v ?? 1).toFixed(3),
    ]),
  }));
}

export function buildSessionFile(result, frames, extra = {}) {
  return {
    format: NATIVE_FORMAT,
    createdAt: new Date().toISOString(),
    source: result.source,
    view: result.view,
    meta: {
      heightCm: result.subject.heightCm,
      bodyMassKg: result.subject.bodyMassKg,
      fps: result.quality.fps,
      label: result.label,
      ...extra.meta,
    },
    analysis: extra.includeAnalysis === false ? undefined : {
      score: result.score,
      metrics: result.metrics,
      load: { kli: result.load.kli, pfi: result.load.pfi, imp: result.load.imp },
      faults: result.faults.map((f) => ({ id: f.id, name: f.name, severity: f.severity, value: f.value })),
    },
    frames: toQuadruples(frames),
  };
}

export function downloadFile(filename, content, mime = 'application/json') {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}

export function timestampName(prefix = 'runform', ext = 'json') {
  const d = new Date();
  return `${prefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
}

/** CSV：每行一帧，33×4 列（x,y,z,visibility），可带表头 */
function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('CSV 为空');
  const first = lines[0].split(',').map((s) => s.trim());
  const hasHeader = first.some((c) => Number.isNaN(Number(c)) && c !== '');
  const cols = first.length;
  const rows = hasHeader ? lines.slice(1) : lines;
  const stride = cols >= LM_COUNT * 4 ? 4 : cols >= LM_COUNT * 2 ? 2 : null;
  if (!stride) throw new Error(`CSV 列数 ${cols} 不足（至少需要 ${LM_COUNT * 2} 列）`);
  const frames = rows.map((line, i) => {
    const cells = line.split(',').map((s) => Number(s.trim()));
    const lm = [];
    for (let k = 0; k < LM_COUNT; k++) {
      const base = k * stride;
      lm.push([cells[base], cells[base + 1], stride === 4 ? cells[base + 2] : 0, stride === 4 ? cells[base + 3] : 1]);
    }
    return { t: (i * 1000) / 30, lm };
  });
  return { frames, view: 'sagittal', meta: { fps: 30 } };
}

/** freeMoCap 3D 数组：[frames][33][3] */
function parse3DArray(arr, view) {
  const frames = arr.map((f, i) => {
    const xs = f.map((p) => p[0]);
    const ys = f.map((p) => p[1]);
    const zs = f.map((p) => p[2]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    // 侧面视角取 z(前后)–y(上下) 平面；正面取 x–y
    const lm = f.map((p) => {
      const u = view === 'frontal' ? (p[0] - minX) : (p[2] - minZ);
      const v = (p[1] - minY);
      const uSpan = view === 'frontal' ? (maxX - minX) : (maxZ - minZ);
      return [
        0.1 + (u / (uSpan || span)) * 0.8,
        0.92 - (v / (maxY - minY || span)) * 0.84,
        0,
        1,
      ];
    });
    return { t: (i * 1000) / 30, lm };
  });
  return { frames, view, meta: { fps: 30 } };
}

/**
 * 统一导入入口：返回 {frames, view, meta, detected}
 */
export function parsePoseFile(text, filename = '') {
  const isCSV = /\.csv$/i.test(filename) || (!/^\s*[{[]/.test(text) && text.includes(','));
  let data;
  if (isCSV) {
    data = parseCSV(text);
    data.detected = 'CSV 关键点表';
    return finalize(data, filename);
  }

  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('无法解析文件：既不是合法 JSON，也不是 CSV');
  }

  // 原生格式
  if (data.format === NATIVE_FORMAT || Array.isArray(data.frames)) {
    const frames = normalizeFrames(data.frames);
    return finalize({
      frames,
      view: data.view || 'sagittal',
      meta: { ...(data.meta || {}), fps: data.meta?.fps || estimateFps(frames) },
      detected: 'RunForm 原生格式',
    }, filename);
  }

  // freeMoCap: 顶层是若干 (frames, 33, 3) 数组
  for (const key of Object.keys(data)) {
    const v = data[key];
    if (Array.isArray(v) && Array.isArray(v[0]) && Array.isArray(v[0][0]) && v[0].length === LM_COUNT) {
      const parsed = parse3DArray(v, data.view || 'sagittal');
      parsed.detected = `freeMoCap 三维数组（字段 ${key}）`;
      return finalize(parsed, filename);
    }
  }

  // MediaPipe 任务结果数组
  if (Array.isArray(data) && data.length && data[0]?.landmarks) {
    const frames = data.map((d, i) => ({ t: i * (1000 / 30), lm: d.landmarks }));
    return finalize({ frames: normalizeFrames(frames), view: 'sagittal', meta: { fps: 30 }, detected: 'MediaPipe 结果数组' }, filename);
  }

  throw new Error('未识别的数据结构。支持：RunForm JSON、CSV、freeMoCap 三维数组（frames×33×3）');
}

function finalize(d, filename) {
  const minimum=d.meta?.capture?.kind==='video'?15:20;
  if (!d.frames || d.frames.length < minimum) throw new Error(`有效帧数不足（${d.frames?.length || 0} 帧），至少需要 ${minimum} 帧`);
  const frames = normalizeFrames(d.frames);
  validateClipTiming(frames,d.meta?.capture);
  const fps = Number.isFinite(d.meta?.fps)&&d.meta.fps>1 ? d.meta.fps : estimateFps(frames);
  return {
    frames,
    view: ['frontal','oblique'].includes(d.view) ? d.view : 'sagittal',
    meta: { ...d.meta, fps, filename },
    detected: d.detected || '未标注',
  };
}


/**
 * 粗略识别视频封装/编码（只看文件头 4KB，不下载整段）。
 * 目的：在解不开的时候告诉用户到底是哪一种编码，而不是只说"打不开"。
 */
export async function sniffVideoCodec(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    let text = '';
    for (let i = 0; i < head.length; i++) text += String.fromCharCode(head[i]);
    const brands = [];
    if (text.slice(4, 8) === 'ftyp') {
      brands.push(text.slice(8, 12).trim());
      const size = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) || 0;
      for (let p = 16; p + 4 <= Math.min(size || 48, head.length); p += 4) {
        const b = text.slice(p, p + 4).trim();
        if (b && /^[\x20-\x7e]{2,4}$/.test(b) && !brands.includes(b)) brands.push(b);
      }
    }
    const codecs = ['hvc1', 'hev1', 'avc1', 'av01', 'vp09', 'mp4v'].filter((c) => text.includes(c));
    return { brands, codecs };
  } catch (e) {
    return null;
  }
}

/** 把编码信息翻译成一句人话 */
export function codecAdvice(info) {
  if (!info) return '';
  const c = info.codecs || [];
  if (c.includes('hvc1') || c.includes('hev1')) {
    return '这段是 HEVC（iPhone 的「高效」格式）。Safari 能放，微信内置浏览器和部分安卓浏览器放不了。';
  }
  if (c.includes('av01')) return '这段是 AV1 编码，不少手机浏览器还不支持。';
  if (c.includes('vp09')) return '这段是 VP9 编码，兼容性一般，转成 H.264 最稳。';
  if (c.includes('mp4v')) return '这段是较老的 MPEG-4 编码，部分浏览器不支持。';
  return '';
}
