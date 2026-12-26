import { slowFactor } from './clip.js';
// Records, hydrated comparison panels and live reports wrap the same run in
// different objects. Keep the quality decision identical on all three paths.
function conditions(item) {
  const row = item?.rec || item || {};
  const result = item?.result || row.result || item || {};
  const quality = result.quality;
  const capture = quality?.capture || row.capture;
  const model = capture?.model;
  const speed = quality?.speedSource === 'belt' && Number.isFinite(result.metrics?.speedMs)
    ? result.metrics.speedMs * 3.6 : row.beltKmh;
  return {
    view: result.view || row.view,
    quality, slowFactor:slowFactor(capture),
    // Both CPU implementations use the same detector and pose weights.
    model: ['simd', 'scalar'].includes(model) ? 'cpu' : model || null,
    belt: Number.isFinite(speed) && speed > 0 ? speed : null,
    example: ['demo', 'sample'].includes(row.source || result.source) || String(row.id).startsWith('demo:'),
  };
}

// A score is sensitive to which gait events are available. If a component
// disappears, it can look like improvement even though the runner is unchanged.
export function comparisonIssue(left, right, metric = 'score') {
  const a = conditions(left), b = conditions(right);
  if (!a.view || !b.view || a.view !== b.view) return '机位不同，请用同一机位复测';
  if (a.example !== b.example) return '示例和个人记录分开查看';
  if (a.quality?.algorithm !== b.quality?.algorithm) return '计算版本不同，请用同一版本复算原片';
  if (a.quality?.sufficient === false || b.quality?.sufficient === false) return '有效周期不足';
  if (metric !== 'cadence') {
    if (!a.quality?.algorithm || !b.quality?.algorithm) return '旧记录缺少计算版本';
    if (a.quality.limited || b.quality.limited || a.quality.sideUncertain || b.quality.sideUncertain)
      return '样本有限，请补拍连续完整的步态周期';
    if (a.quality.contactSidesResolved !== b.quality.contactSidesResolved)
      return '左右触地的可比性不同';
  }
  if (a.slowFactor !== b.slowFactor) return '原片速度校正不同，请在相同计时条件下比较';
  if (a.model !== b.model) return '识别模型不同，请用相同模型复算';
  if ((a.belt === null) !== (b.belt === null)) return '只有一段记录了跑台速度';
  if (a.belt !== null && Math.abs(a.belt - b.belt) > 1e-6) return '跑台速度不同，请按相同速度复测';
  return '';
}

// Start from the most recent eligible run. Remaining records stay accessible
// in history even when excluded from this series.
export function matchedRuns(rows, metric = 'score') {
  const first = rows.find(row => Number.isFinite(row[metric]) && !comparisonIssue(row, row, metric));
  if (!first) return [];
  return rows.filter(row => Number.isFinite(row[metric]) && !comparisonIssue(first, row, metric));
}
