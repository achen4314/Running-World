// 分析报告生成（Markdown / 可打印 HTML）
import { REFERENCE } from '../core/kinematics.js';
import { EVIDENCE } from '../core/loadModel.js';

const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const sevText = (s) => ['', '轻微', '中等', '明显'][s] || '—';

const METRIC_ROWS = [
  ['cadence', '步频', 'spm', 0, REFERENCE.cadence],
  ['contactTimeMs', '触地时间', 'ms', 0, REFERENCE.contactTimeMs],
  ['flightTimeMs', '腾空时间', 'ms', 0, REFERENCE.flightTimeMs],
  ['overstridePct', '触地前置距离', '% 腿长', 1, REFERENCE.overstridePct],
  ['kneeFlexTD', '触地膝屈曲角', '°', 1, REFERENCE.kneeFlexTD],
  ['kneeFlexPeakStance', '支撑期峰值膝屈曲', '°', 1, REFERENCE.kneeFlexPeakStance],
  ['trunkLeanTD', '触地躯干前倾', '°', 1, REFERENCE.trunkLeanTD],
  ['vertOscCm', '垂直振幅', 'cm', 1, REFERENCE.vertOscCm],
  ['footStrikeAngle', '足部触地倾角', '°', 1, REFERENCE.footStrikeAngle],
  ['valgusDeg', '动态膝内扣', '°', 1, REFERENCE.valgusDeg],
  ['pelvicDropDeg', '对侧骨盆下沉', '°', 1, REFERENCE.pelvicDropDeg],
  ['asymPct', '左右不对称指数', '%', 1, REFERENCE.asymPct],
];

export function buildMarkdown(r) {
  const m = r.metrics;
  const L = [];
  L.push(`# 跑步姿态分析报告`);
  L.push('');
  L.push(`- 分析时间：${new Date(r.createdAt).toLocaleString('zh-CN')}`);
  L.push(`- 数据来源：${sourceText(r.source)}`);
  L.push(`- 采集视角：${r.view === 'frontal' ? '正面（额状面）' : '侧面（矢状面）'}`);
  L.push(`- 受试者：身高 ${r.subject.heightCm} cm${r.subject.bodyMassKg ? ` / 体重 ${r.subject.bodyMassKg} kg` : ''}`);
  L.push(`- 有效周期：左 ${r.quality.cyclesLeft} / 右 ${r.quality.cyclesRight}；关键点可见率 ${(r.quality.coverage * 100).toFixed(0)}%`);
  L.push('');
  L.push(`> **免责声明**：本报告为运动技术分析提示，不构成医疗诊断或治疗建议。`);
  L.push('');
  L.push(`## 1. 结论摘要`);
  L.push('');
  L.push(`- 跑姿综合评分：**${f(r.score, 0)} / 100**`);
  L.push(`- 膝伸展力矩指数 KLI：**${f(r.load.kli, 0)}**（理想 ${f(r.load.ideal.kli, 0)}，相对 ${sign(r.load.kli - r.load.ideal.kli)}）`);
  L.push(`- 髌股关节压力指数 PFI：**${f(r.load.pfi, 0)}**（理想 ${f(r.load.ideal.pfi, 0)}，相对 ${sign(r.load.pfi - r.load.ideal.pfi)}）`);
  L.push(`- 冲击负荷指数 IMP：**${f(r.load.imp, 0)}**（理想 ${f(r.load.ideal.imp, 0)}，相对 ${sign(r.load.imp - r.load.ideal.imp)}）`);
  L.push(`- 代理量级：峰值膝伸展力矩 ≈ ${f(r.load.momentNmPerKg, 2)} N·m/kg${Number.isFinite(r.load.momentNm) ? `（≈ ${f(r.load.momentNm, 0)} N·m）` : ''}；峰值垂直地面反作用力 ≈ ${f(r.load.grfBW, 2)} BW；髌股接触力 ≈ ${f(r.load.pfBW, 2)} BW`);
  L.push(`  （绝对量纲由指数经亚线性映射并按生理合理范围截断得到，误差量级可能达 ±30% 以上，仅作量级参考）`);
  L.push('');
  if (r.summary?.headline) L.push(`**${r.summary.headline}**`);
  L.push('');

  L.push(`## 2. 关键指标`);
  L.push('');
  L.push('| 指标 | 测量值 | 理想区间 | 说明 |');
  L.push('| --- | --- | --- | --- |');
  for (const [k, label, unit, d, band] of METRIC_ROWS) {
    const v = m[k];
    if (!Number.isFinite(v)) {
      L.push(`| ${label} | 未测量 | — | 需要${band === REFERENCE.valgusDeg || band === REFERENCE.pelvicDropDeg ? '正面' : '侧面'}视角 |`);
      continue;
    }
    L.push(`| ${label} | ${f(v, d)} ${unit} | ${band.good[0]}–${band.good[1]} ${unit} | ${noteFor(k, v, band)} |`);
  }
  L.push('');

  L.push(`## 3. 检出的问题（按严重度排序）`);
  L.push('');
  if (!r.faults.length) {
    L.push('未检出明显错误跑姿。建议保持当前技术，每 2–4 周复测一次。');
  } else {
    r.faults.forEach((ft, i) => {
      L.push(`### ${i + 1}. ${ft.name}（${sevText(ft.severity)}）`);
      L.push('');
      L.push(`- 当前值：**${f(ft.value, 1)} ${ft.unit}**，阈值 ${ft.threshold}`);
      L.push(`- 机制：${ft.mechanism}`);
      L.push(`- 动作口令：**${ft.cue}**`);
      L.push(`- 练习：`);
      for (const d of ft.drills) L.push(`  - ${d.name}（${d.dosage}）：${d.how}`);
      L.push('');
    });
  }

  L.push(`## 4. 负荷归因（KLI / PFI / IMP）`);
  L.push('');
  for (const [key, title] of [['kli', '膝伸展力矩指数 KLI'], ['pfi', '髌股关节压力指数 PFI'], ['imp', '冲击负荷指数 IMP']]) {
    const list = r.load.factors[key].filter((x) => Math.abs(x.deltaPct) > 0.05);
    L.push(`**${title}**`);
    if (!list.length) L.push('- 各因素均处于理想区间');
    else for (const x of list) L.push(`- ${x.label}：${sign(x.deltaPct)}`);
    L.push('');
  }

  L.push(`## 5. 四阶段校正方案`);
  L.push('');
  for (const p of r.plan) {
    L.push(`### ${p.week} · ${p.focus}`);
    for (const it of p.items) L.push(`- ${it}`);
    L.push('');
  }

  L.push(`## 6. 方法与局限`);
  L.push('');
  L.push('- 关键点来自 MediaPipe BlazePose（33 点，单目二维），与 freeMoCap 使用的姿态骨干同源。');
  L.push('- 负荷指数由文献报告的系数组合而成，是**相对比较用的代理指标**，不是逆动力学解算结果。');
  L.push('- 绝对量纲（N·m、BW）由指数经亚线性映射并按生理合理范围截断，误差量级可能达 ±30% 以上。');
  L.push('- 单机位无法同时评估矢状面与额状面，需分别拍摄侧面与正面。');
  L.push('- 单目固定机位无法可靠解算步幅与配速，本工具因此不输出该数值。');
  L.push('- 「错误跑姿」来自与损伤**相关**的特征，改正不保证不受伤，也不保证疼痛消失。');
  L.push('');
  L.push('### 参考文献');
  L.push('');
  EVIDENCE.forEach((e, i) => {
    L.push(`${i + 1}. ${e.source}`);
    L.push(`   - 结论：${e.claim}`);
    L.push(`   - 证据强度：${e.strength}`);
  });
  L.push('');
  L.push('---');
  L.push('步态镜 RunForm Lab · 本地生成，数据不出设备');
  return L.join('\n');
}

function noteFor(key, v, band) {
  const gLo = Math.min(...band.good);
  const gHi = Math.max(...band.good);
  if (v < gLo) return '低于理想区间';
  if (v > gHi) return '高于理想区间';
  return '处于理想区间';
}

const sign = (d) => (d > 0 ? `+${d.toFixed(0)}%` : `${d.toFixed(0)}%`);
const sourceText = (s) => ({ demo: '示例合成数据', camera: '摄像头实时采集', video: '视频文件解析', import: '导入动捕数据' }[s] || s);

export function buildHTML(r) {
  const md = buildMarkdown(r);
  // 极简 Markdown → HTML（只处理本报告用到的语法）
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const lines = md.split('\n');
  const out = [];
  let inTable = false;
  let inList = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };

  for (let raw of lines) {
    let line = esc(raw);
    if (/^\|\s*-{2,}/.test(raw)) continue;
    if (/^\|/.test(raw)) {
      const cells = raw.split('|').slice(1, -1).map((c) => c.trim());
      if (!inTable) { out.push('<table class="tbl">'); inTable = true; }
      const tag = out[out.length - 1] === '<table class="tbl">' ? 'th' : 'td';
      out.push(`<tr>${cells.map((c) => `<${tag}>${inline(esc(c))}</${tag}>`).join('')}</tr>`);
      continue;
    }
    if (inTable) { out.push('</table>'); inTable = false; }
    if (/^### /.test(raw)) { closeList(); out.push(`<h4>${inline(esc(raw.slice(4)))}</h4>`); continue; }
    if (/^## /.test(raw)) { closeList(); out.push(`<h3>${inline(esc(raw.slice(3)))}</h3>`); continue; }
    if (/^# /.test(raw)) { closeList(); out.push(`<h1>${inline(esc(raw.slice(2)))}</h1>`); continue; }
    if (/^>\s?/.test(raw)) { closeList(); out.push(`<div class="note">${inline(esc(raw.replace(/^>\s?/, '')))}</div>`); continue; }
    if (/^---/.test(raw)) { closeList(); out.push('<hr/>'); continue; }
    if (/^(\s*)-\s/.test(raw)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(esc(raw.replace(/^\s*-\s/, '')))}</li>`);
      continue;
    }
    closeList();
    if (!raw.trim()) continue;
    out.push(`<p>${inline(esc(raw))}</p>`);
  }
  closeList();
  if (inTable) out.push('</table>');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>跑步姿态分析报告</title>
<style>
  body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:820px;margin:40px auto;padding:0 24px;color:#14171c;line-height:1.75;font-size:14px}
  h1{font-size:24px;border-bottom:2px solid #14171c;padding-bottom:10px}
  h3{font-size:17px;margin-top:28px}
  h4{font-size:14px;margin-top:20px}
  table.tbl{width:100%;border-collapse:collapse;font-size:12.5px;margin:10px 0}
  th,td{border-bottom:1px solid #e2dfd8;padding:7px 9px;text-align:left}
  th{background:#f6f5f2;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#7a7f87}
  .note{background:#fdf1e3;border-left:3px solid #c9761a;padding:10px 14px;font-size:12.5px;color:#7a4a12;margin:14px 0}
  hr{border:0;border-top:1px solid #e2dfd8;margin:28px 0}
  ul{padding-left:20px}
  li{margin-bottom:5px}
  @media print{body{margin:0;font-size:12px}}
</style></head><body>${out.join('\n')}</body></html>`;
}

function inline(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}
