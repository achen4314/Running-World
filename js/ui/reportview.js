import { motionRate } from '../core/clip.js';
import { comparisonIssue } from '../core/comparison.js';
// 普氏报告：面向普通用户的结果呈现
import { REFERENCE, bandScore } from '../core/kinematics.js';
import { scanText, supportSummary } from './videoReview.js';
import { lineChart } from './charts.js';

const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const lv = (s) => (s >= 85 ? 'good' : s >= 60 ? 'warn' : 'bad');
const lvText = (s) => (s >= 85 ? '正常' : s >= 60 ? '留意' : '需改善');
const METRIC_LV = { good: '正常', warn: '留意', bad: '偏差' };

/** 报告里也要说清是什么机位，斜向还要带上角度 */
function viewLabel(run) {
  if (!run) return '';
  if (run.view === 'oblique') {
    const yaw = run.quality && run.quality.viewYawDeg;
    return `斜 ${Number.isFinite(yaw) ? yaw : 45}°`;
  }
  return run.view === 'frontal' ? '正面' : '侧面';
}

/** 把跑步指标翻译成普通人的说法 */
export function jointStates(run) {
  if (!run) return [];
  const m = run.metrics;
  const out = [];

  const kneeScore = Math.min(
    bandScore(m.kneeFlexTD, REFERENCE.kneeFlexTD),
    bandScore(m.kneeFlexPeakStance, REFERENCE.kneeFlexPeakStance),
  );
  out.push({
    name: '膝关节',
    value: Number.isFinite(m.kneeFlexTD) ? `${f(m.kneeFlexTD, 0)}°` : '—',
    sub: '落地时弯曲角度',
    level: lv(kneeScore),
    desc: m.kneeFlexTD < 12
      ? '画面中落地时膝盖接近伸直。'
      : m.kneeFlexTD > 30
        ? '画面中落地时膝盖弯曲较多。'
        : '触地膝角在参考范围内。',
  });

  out.push({
    name: '髋与骨盆',
    value: Number.isFinite(m.pelvicDropDeg) ? `${f(m.pelvicDropDeg, 0)}°` : (Number.isFinite(m.trunkLeanTD) ? `${f(m.trunkLeanTD, 0)}°` : '—'),
    sub: Number.isFinite(m.pelvicDropDeg) ? '骨盆下沉' : '躯干前倾',
    level: lv(Number.isFinite(m.pelvicDropDeg) ? bandScore(m.pelvicDropDeg, REFERENCE.pelvicDropDeg) : bandScore(m.trunkLeanTD, REFERENCE.trunkLeanTD)),
    desc: Number.isFinite(m.pelvicDropDeg)
      ? (m.pelvicDropDeg > 8 ? '支撑期间可见骨盆倾斜，请对照正面画面。' : '支撑期间骨盆倾斜较小。')
      : (Math.abs(m.trunkLeanTD) > 14 ? '躯干偏离竖直方向较多。' : '画面中躯干接近竖直。'),
  });

  const ankleScore = Number.isFinite(m.footStrikeAngle)
    ? bandScore(m.footStrikeAngle, REFERENCE.footStrikeAngle)
    : NaN;
  out.push({
    name: '踝与足',
    value: Number.isFinite(m.footStrikeAngle) ? `${f(m.footStrikeAngle, 0)}°` : '—',
    sub: '落地时脚的倾角',
    level: lv(ankleScore),
    desc: m.footStrikeAngle > 18
      ? '落地时足尖高于足跟。'
      : m.footStrikeAngle < -6
        ? '落地时足尖低于足跟。'
        : '落地时足部接近水平。',
  });

  const balScore = bandScore(m.asymPct, REFERENCE.asymPct);
  out.push({
    name: '左右平衡',
    value: Number.isFinite(m.asymPct) ? `${f(m.asymPct, 1)}%` : '—',
    sub: '两侧差异',
    level: lv(balScore),
    desc: m.asymPct > 10
      ? '两侧动作有差异，请对照左右支撑画面。'
      : '两侧可比较的指标接近。',
  });

  return out.filter(item=>item.value!=='—');
}

export function plainRisks(run) {
  if (!run) return [];
  const m=run.metrics;
  const out=[];
  if (m.overstridePct>10) out.push(['落点在髋部前方','侧面回看脚踝和髋部的水平距离。']);
  if (Number.isFinite(m.cadence) && m.cadence<160) out.push(['步频低于参考区间','先核对原片播放速度，再与相同跑速的记录比较。']);
  if (Number.isFinite(m.kneeFlexTD) && m.kneeFlexTD<12) out.push(['落地时膝盖接近伸直','对照触地前后两帧，观察膝关节弯曲的变化。']);
  if (m.footStrikeAngle>18) out.push(['足尖上翘较多','查看鞋底接近地面时足尖与足跟的高度。']);
  if (m.valgusDeg>10) out.push(['膝盖向内移动','用正面画面核对膝盖相对髋、踝的位置。']);
  if (m.pelvicDropDeg>8) out.push(['骨盆倾斜','核对两侧髋部高度和镜头水平线。']);
  if (m.asymPct>10) out.push(['两侧动作有差异','查看左右支撑时间与膝关节角度。']);
  return out.slice(0,3);
}

export function plainCauses(run) {
  if (!run)return [];
  const out=[];
  const q=run.quality||{};
  if(q.limited)out.push('本段样本有限，参考分不计入进退比较。');
  if(q.oblique)out.push('斜拍会改变关节投影，复测时保持相同机位。');
  if(q.contactTiming)out.push('触地和离地按相邻画面的中点估算。帧间范围只反映时间采样，关节点偏差也会影响结果。');
  if(q.sideUncertain)out.push('双腿交叉或单侧样本较少时，先看整体步频与支撑过程。');
  if(q.contactTiming && !q.sideUncertain && !q.contactSidesResolved)out.push('本次左右触地时间的帧间范围重叠，左右差异只计入可比的膝角。');
  if(q.speedSource==='belt')out.push('同侧步幅按跑台速度和同侧两次触地间隔换算。');
  return out;
}

const ADVICE_LIB = {
  overstride: { t: '把落点收回到身体下方', how: '节拍器步频 +8%，每次跑前做 3 组 40 秒原地小步跑，感受脚落在髋部正下方。', when: '每周 3 次，持续 2 周' },
  lowCadence: { t: '把步频提上来', how: '用节拍器把步频提高 5%，先不管配速；每次训练挑 6 组 45 秒专门跑节奏。', when: '每周 3 次，每两周再加 3%' },
  stiffKnee: { t: '学会「软着地」', how: '落地时让膝盖主动弯一点，先做 3 组 10 次落地缓冲（从 20cm 落下，屈膝停 2 秒）。', when: '每周 3 次，配合轻松跑' },
  deepKnee: { t: '把重心抬高一点', how: '做 3 组 20 次弹跳跑，膝盖脚踝像弹簧一样同步发力，别「坐着跑」。', when: '每周 2–3 次' },
  trunkLean: { t: '上身立起来', how: '靠墙做 3 组 20 秒整体前倾（脚踝为轴，耳肩髋踝一条线），跑时想象胸口向前送。', when: '每天 1 次，跑前做' },
  trunkBack: { t: '让髋部带路', how: '半跪姿拉伸髋前侧 2 组 45 秒，跑时体会髋部略微领先于肩膀。', when: '每天 1 次' },
  vertOsc: { t: '跑得更「平」一点', how: '想象头顶有天花板，4 组 30 秒贴地跑；步频 +3% 通常就能降下来。', when: '每周 3 次' },
  heelStrike: { t: '让脚掌更快贴合地面', how: '赤足在草地或软垫上做 3 组 20 秒原地轻落地，感受脚中部先接触。', when: '每周 2 次' },
  valgus: { t: '把膝盖对准第二个脚趾', how: '弹力带侧向走 3 组 12 步，再做 3 组 10 次落地控制，全程提醒膝盖别内倒。', when: '每周 3 次' },
  pelvicDrop: { t: '练支撑腿的臀肌', how: '单腿站立 3 组 30 秒保持骨盆水平，加侧卧髋外展 3 组 15 次。', when: '每周 3 次' },
  asymmetry: { t: '给弱侧补课', how: '单腿蹲、单腿提踵，弱侧多做 1–2 组；跑时留意两侧落地声是否一致。', when: '每周 3 次' },
};

export function advices(run) {
  if (!run) return [];
  return run.faults.slice(0, 3).map((ft) => {
    const a = ADVICE_LIB[ft.id];
    return a ? { ...a, key: ft.id } : null;
  }).filter(Boolean);
}

export function overallLine(score) {
  if (!Number.isFinite(score)) return '还没有足够的数据，先做一次跑步分析吧。';
  if (score >= 85) return '本次动作与参考区间接近。';
  if (score >= 70) return '大部分指标接近参考区间，可复查偏差较大的动作。';
  if (score >= 55) return '建议先复查落地与支撑画面，再对比同速记录。';
  return '多项指标偏离参考区间，请结合机位和跑速复核。';
}

/** 左右腿逐项对照：这些指标同源同误差，差值是相对指标，比绝对值更可信 */
function perSideRows(run) {
  const ps = run && run.perSide ? run.perSide : null;
  if (run?.quality?.sideUncertain || !ps || !ps.left || !ps.right) return [];
  const frontal = run.view === 'frontal';
  const contactLabel = run.quality?.supportCheck ? '触地时间（自动）' : '触地时间';
  const defs = frontal
    ? [
      ['膝内扣', 'valgusDeg', '°', 1],
      [contactLabel, 'contactTimeMs', 'ms', 0],
      ['支撑期峰值膝屈', 'kneeFlexPeakStance', '°', 0],
    ]
    : [
      ['落地前置', 'overstridePct', '% 腿长', 1],
      ['触地膝角', 'kneeFlexTD', '°', 1],
      ['支撑期峰值膝屈', 'kneeFlexPeakStance', '°', 1],
      [contactLabel, 'contactTimeMs', 'ms', 0],
      ['足部倾角', 'footStrikeAngle', '°', 1],
    ];
  return defs.map(([label, key, unit, d]) => {
    const a = ps.left[key];
    const b = ps.right[key];
    const diff = Number.isFinite(a) && Number.isFinite(b) ? a - b : NaN;
    return { label, unit, d, left: a, right: b, diff };
  }).filter((r) => Number.isFinite(r.left) || Number.isFinite(r.right));
}

function compareBlock(prev, run) {
  if (!prev || !run || comparisonIssue(prev, run)) return '';
  const rows = [
    ['跑姿评分', prev.score, run.score, 0, 'higher'],
    ['膝负荷指数', prev.kli, run.load.kli, 0, 'lower'],
    ['步频', prev.cadence, run.metrics.cadence, 0, 'range'],
    ['待调整项', prev.faults, run.faults.length, 0, 'lower'],
  ].filter(([, a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (!rows.length) return '';
  const when = new Date(prev.at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  return `<h3>和上次可比记录对照（${when}）</h3>
    <table class="cmp">
      <thead><tr><th>项目</th><th>上次</th><th>这次</th><th>变化</th></tr></thead>
      <tbody>
        ${rows.map(([label, a, b, , dir]) => {
          const d = b - a;
          let cls = 'flat';
          if (Math.abs(d) > 0.01) {
            if (dir === 'higher') cls = d > 0 ? 'down' : 'up';
            else if (dir === 'lower') cls = d > 0 ? 'up' : 'down';
            else cls = 'flat';
          }
          return `<tr><td>${label}</td><td class="num">${f(a, 0)}</td><td class="num">${f(b, 0)}</td>
            <td class="num ${cls}">${d > 0 ? '+' : ''}${f(d, 0)}</td></tr>`;
        }).join('')}
      </tbody>
    </table>
    <p class="cmp-note">对比时保持同机位、同配速。</p>
    <button class="link-btn" id="btn-cmp-report" style="margin:0 0 12px;padding:0">看骨骼与曲线并排对比 →</button>`;
}

export function reportHTML(ctx) {
  const { run, tests, height, dateStr } = ctx;
  const has = !!run;
  const demoTag = run && run.source === 'demo' ? ' · 示例数据' : '';
  const score = run ? run.score : NaN;
  const states = jointStates(run);
  const risks = plainRisks(run);
  const causes = plainCauses(run);
  const adv = advices(run);
  const testList = Object.values(tests || {});
  const sides = has ? perSideRows(run) : [];
  const q = run ? run.quality : null;
  const kneeCurve = has && !q?.sideUncertain && run.view !== 'frontal' && run.series && run.series.kneeFlex
    ? lineChart({
      width: Math.max(280, Math.round(ctx.chartWidth || 620)),
      height: 176,
      series: [
        { label: '左', color: '#2f6df0', values: run.series.kneeFlex.left },
        { label: '右', color: '#8a5cf0', values: run.series.kneeFlex.right },
      ].filter((x) => x.values && x.values.length),
      band: { lo: REFERENCE.kneeFlexTD.good[0], hi: REFERENCE.kneeFlexPeakStance.good[1] },
      xLabels: ['0%', '25%', '50%', '75%', '100%'],
      yUnit: '膝关节屈曲角 °',
    })
    : '';

  const m = run ? run.metrics : {};
  const perf = has ? [
    ['落地方式', !Number.isFinite(m.footStrikeAngle)?'当前机位不可用':m.footStrikeAngle > 18 ? '脚后跟先着地' : m.footStrikeAngle < -6 ? '前脚掌着地' : '中性着地',
      !Number.isFinite(m.footStrikeAngle)?'需要侧面视频':m.footStrikeAngle > 18 ? '根据足跟与前脚掌的相对高度估算' : '足部倾角来自画面估算'],
    ['步频', `${f(m.cadence, 0)} 步/分`, m.cadence < 160 ? '低于应用参考区间' : m.cadence > 185 ? '高于应用参考区间' : '与跑速一起看'],
    ['身体起伏', `${f(m.vertOscCm, 1)} cm`, m.vertOscCm > 10 ? '髋部起伏较大，按身高估算' : '按身高估算髋部垂直位移'],
    ...(Number.isFinite(m.asymPct) ? [['左右差异', `${f(m.asymPct, 1)}%`, m.asymPct > 10 ? '两侧不太一样' : '两侧比较一致']] : []),
    ...(q.speedSource==='belt' ? [['跑台输入', `${f(m.speedMs*3.6,1)} km/h`, '同侧步幅估算 '+f(m.strideLenM,2)+' m']] : []),
  ] : [];

  return `
  <div class="report" id="report-print">
    <div class="report-title">${has ? '跑步姿态与关节负荷报告' : '运动状态报告'}</div>
    <div class="report-meta">${dateStr} · 身高 ${height} cm · ${has ? `${viewLabel(run)} · ${run.quality.cycles} 个完整步态周期` : '动作测试'}${demoTag}</div>

    ${scanText(q?.capture)?`<p class="cmp-note">${scanText(q.capture)}<br>触地时间为画面估算，平均每帧约 ${f(1000/motionRate(q.capture.fps,q.capture))} 毫秒。</p>`:''}
    ${supportSummary(q)?`<p class="cmp-note">${supportSummary(q)}<br>跑姿参考分 ${f(score,0)}/100 · 负荷为模型估计</p>`:''}
    ${q?.sideUncertain?'<p class="cmp-note">双侧独立周期不足或左右标记不稳定，本段不比较左右腿。</p>':''}
    <div class="lead">${has?overallLine(score):'动作测试共 '+testList.length+' 项'}</div>

    ${has ? `<h3>关键关节状态</h3><div class="joint-grid">
      ${states.map((s) => `
        <div class="joint ${s.level}">
          <div class="n"><span>${s.name}</span><span>${lvText(s.level === 'good' ? 90 : s.level === 'warn' ? 70 : 50)}</span></div>
          <div class="v">${s.value}<small> ${s.sub}</small></div>
          <div class="d">${s.desc}</div>
        </div>`).join('')}
    </div>` : ''}

    ${has ? `<h3>姿态表现</h3>
    <div class="joint-grid">
      ${perf.map(([k, v, d]) => `
        <div class="joint">
          <div class="n"><span>${k}</span></div>
          <div class="v" style="font-size:15px">${v}</div>
          <div class="d">${d}</div>
        </div>`).join('')}
    </div>` : ''}

    ${kneeCurve ? `<h3>一个步态周期里的膝角变化</h3>
      <div class="report-chart">${kneeCurve}</div>
      <p class="chart-cap">横轴是一个完整步态周期（0% 为触地）。绿色区间是常见参考范围，两条线分别是左右腿。</p>` : ''}

    ${sides.length ? `<h3>左右腿对照</h3>
      <table class="cmp">
        <thead><tr><th>项目</th><th>左</th><th>右</th><th>差值</th></tr></thead>
        <tbody>
          ${sides.map((r) => `<tr>
            <td>${r.label}</td>
            <td class="num">${f(r.left, r.d)}${r.unit ? ` ${r.unit}` : ''}</td>
            <td class="num">${f(r.right, r.d)}${r.unit ? ` ${r.unit}` : ''}</td>
            <td class="num ${Math.abs(r.diff) > (r.unit === 'ms' ? 25 : 6) ? 'up' : 'flat'}">${r.diff > 0 ? '+' : ''}${f(r.diff, r.d)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="cmp-note">${q.contactSidesResolved===false?'两侧触地的帧间范围重叠，触地时差未计入左右差异。':'两侧指标来自同一段画面，请对照实际支撑帧。'}</p>` : ''}

    ${risks.length ? `<h3>回看重点</h3>
      ${risks.map((r) => `<div class="risk"><b>${r[0]}</b><span>${r[1]}</span></div>`).join('')}` : ''}

    ${causes.length ? `<h3>测量说明</h3>
      ${causes.map((c) => `<p>${c}</p>`).join('')}` : ''}

    ${adv.length ? `<h3>接下来怎么做</h3>
      ${adv.map((a, i) => `
        <div class="advice">
          <div class="h"><b>${i + 1}. ${a.t}</b><em>${a.when}</em></div>
          <p>${a.how}</p>
        </div>`).join('')}` : ''}

    ${testList.length ? `<h3>动作测试结果</h3>
      ${testList.map((t) => `
        <div class="tblock">
          <div class="advice">
            <div class="h"><b>${t.name}</b><em>${t.score.toFixed(0)} 分 · ${t.levelText}</em></div>
            <p>${t.summary}</p>
            ${scanText(t.capture)?`<p class="cmp-note">${scanText(t.capture)}</p>`:''}
          </div>
          ${t.metrics && t.metrics.length ? `
          <table class="cmp metric-table">
            <thead><tr><th>指标</th><th>本次</th><th>参考</th><th>评价</th></tr></thead>
            <tbody>
              ${t.metrics.map((mt) => `<tr>
                <td>${mt.label}</td>
                <td class="num">${f(mt.value, 1)} <span class="mu">${mt.unit || ''}</span></td>
                <td class="num ref">${mt.ref || '—'}</td>
                <td class="num ${mt.level === 'good' ? 'down' : mt.level === 'warn' ? 'flat' : 'up'}">${METRIC_LV[mt.level] || '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
          <p class="cmp-note">${t.cause ? `<b>可能的原因：</b>${t.cause}` : ''}</p>` : ''}
        </div>`).join('')}` : ''}

    ${compareBlock(ctx.prev, run)}

    ${has?'<h3>复测</h3><p>保持相同机位和跑速，每次调整一个动作细节。</p>':''}

    ${q ? `<p class="cmp-note" style="margin-top:14px">
      数据可信度：${q.frames} 帧 · 完整周期 ${q.cycles} 个 · 全身可见率 ${Math.round(q.coverage * 100)}%${q.jumpRate > 0.003 ? ` · 修正跳变 ${(q.jumpRate * 100).toFixed(1)}%` : ''}。
      ${q.limited ? '样本较少' : ''}
    </p>` : ''}

    <div class="report-foot">
      本报告基于手机视频的关节点估计生成，用于了解自己的动作习惯与负荷趋势，不作为疾病诊断依据。
      如有疼痛或其他不适，请咨询专业医务人员。
    </div>

    <div class="report-actions">
      <button class="btn primary sm" id="btn-share-card">分享卡片</button>
      <button class="btn sm" id="btn-print">存为 PDF / 打印</button>
      <button class="btn sm" id="btn-md">导出文字版</button>
    </div>
  </div>`;
}

export function reportMarkdown(ctx) {
  const { run, tests, height, dateStr } = ctx;
  const L = [];
  L.push(run?'# '+(run.source==='demo'?'示例数据 · ':'')+'跑步姿态与关节负荷报告':'# 动作测试报告');
  L.push('');
  L.push(`- 日期：${dateStr}`);
  L.push(`- 身高：${height} cm`);
  if (run) L.push(`- 视角：${viewLabel(run)}${run.quality.oblique ? '（已做投影校正）' : ''}`);
  L.push('');
  if(run) L.push(`> ${overallLine(run.score)}`);
  L.push('');
  if(run) L.push('## 关键关节状态');
  jointStates(run).forEach((s) => L.push(`- ${s.name}（${s.value}，${lvText(s.level === 'good' ? 90 : s.level === 'warn' ? 70 : 50)}）：${s.desc}`));
  L.push('');
  if (run) {
    const m = run.metrics;
    L.push('## 关键数据');
    if (scanText(run.quality?.capture)) L.push('- '+scanText(run.quality.capture));
    if (supportSummary(run.quality)) L.push('- '+supportSummary(run.quality),'- 跑姿参考分 '+f(run.score,0)+'/100 · 负荷为模型估计');
    if (run.quality?.sideUncertain) L.push('- 双侧独立周期不足或左右标记不稳定，本段不比较左右腿。');
    if (run.quality?.speedSource==='belt') L.push('- 跑台输入 '+f(m.speedMs*3.6,1)+' km/h，同侧步幅估算 '+f(m.strideLenM,2)+' m');
    L.push(`- 步频 ${f(m.cadence, 0)} 步/分`+(supportSummary(run.quality)?'':'，触地 '+f(m.contactTimeMs,0)+' ms'));
    L.push(`- 落地前置 ${f(m.overstridePct, 1)}% 腿长，落地膝角 ${f(m.kneeFlexTD, 1)}°，足部倾角 ${f(m.footStrikeAngle, 1)}°`);
    L.push(`- 垂直起伏 ${f(m.vertOscCm, 1)} cm`+(Number.isFinite(m.asymPct)?'，左右差异 '+f(m.asymPct, 1)+'%':''));
    L.push(`- 负荷指数：膝 ${f(run.load.kli, 0)} / 髌股 ${f(run.load.pfi, 0)} / 冲击 ${f(run.load.imp, 0)}（100 为参考值）`);
    L.push('');
  }
  const sides = run ? perSideRows(run) : [];
  if (sides.length) {
    L.push('## 左右腿对照');
    L.push('| 项目 | 左 | 右 | 差值 |');
    L.push('| --- | --- | --- | --- |');
    sides.forEach((r) => L.push(`| ${r.label} | ${f(r.left, r.d)} ${r.unit} | ${f(r.right, r.d)} ${r.unit} | ${r.diff > 0 ? '+' : ''}${f(r.diff, r.d)} |`));
    L.push('');
  }
  if (ctx.prev && run && !comparisonIssue(ctx.prev, run)) {
    L.push('## 和上次可比记录对照');
    L.push(`- 评分 ${f(ctx.prev.score, 0)} → ${f(run.score, 0)}`);
    L.push(`- 膝负荷 ${f(ctx.prev.kli, 0)} → ${f(run.load.kli, 0)}`);
    L.push(`- 步频 ${f(ctx.prev.cadence, 0)} → ${f(run.metrics.cadence, 0)}`);
    L.push('');
  }

  const risks = plainRisks(run);
  if (risks.length) {
    L.push('## 回看重点');
    risks.forEach((r) => L.push(`- **${r[0]}**：${r[1]}`));
    L.push('');
  }
  const causes = plainCauses(run);
  if (causes.length) {
    L.push('## 测量说明');
    causes.forEach((c) => L.push(`- ${c}`));
    L.push('');
  }
  const adv = advices(run);
  if (adv.length) {
    L.push('## 接下来怎么做');
    adv.forEach((a, i) => L.push(`${i + 1}. **${a.t}**（${a.when}）—— ${a.how}`));
    L.push('');
  }
  const testList = Object.values(tests || {});
  if (testList.length) {
    L.push('## 动作测试结果');
    testList.forEach((t) => {
      L.push(`### ${t.name}（${t.score.toFixed(0)} 分 · ${t.levelText}）`);
      L.push(t.summary);
      if (scanText(t.capture)) L.push('- '+scanText(t.capture));
      if (t.metrics && t.metrics.length) {
        L.push('');
        L.push('| 指标 | 本次 | 参考 | 评价 |');
        L.push('| --- | --- | --- | --- |');
        t.metrics.forEach((mt) => L.push(`| ${mt.label} | ${f(mt.value, 1)} ${mt.unit || ''} | ${mt.ref || '—'} | ${METRIC_LV[mt.level] || '—'} |`));
        L.push('');
        if (t.cause) L.push(`原因：${t.cause}`);
      }
      L.push('');
    });
  }
  if (run) {
    const q = run.quality;
    L.push('---');
    L.push(`数据可信度：${q.frames} 帧 · 完整周期 ${q.cycles} 个 · 全身可见率 ${Math.round(q.coverage * 100)}%`);
  }
  L.push('本报告用于了解动作习惯与负荷趋势，不作为疾病诊断依据。');
  return L.join('\n');
}
