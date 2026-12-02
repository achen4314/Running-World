// Achen Running · 应用主控
import { analyzeSession } from './core/analyze.js';
import { preprocess, normalizeFrames, LM } from './core/landmarks.js';
import { computeFrameAngles, REFERENCE, bandScore } from './core/kinematics.js';
import { synthesizeGait, DEMO_PRESETS } from './core/demoGait.js';
import { analyzeTest, TESTS } from './core/tests.js';
import { TEST_DEMOS } from './core/demoTest.js';
import { lineChart, ringGauge } from './ui/charts.js';
import { createRenderer } from './ui/skeleton.js';
import { reportHTML, reportMarkdown } from './ui/reportview.js';
import { parsePoseFile, downloadFile, timestampName } from './io/poseIO.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const f1 = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let toastT = 0;
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), ms);
}

const HISTORY_KEY = 'achen.running.v1';

const S = {
  page: 'run',
  height: 172,
  mass: null,
  run: { src: 'demo', view: 'sagittal', frames: null, result: null, pre: null, angles: null, idx: 0, playing: true, joint: 'knee', fps: 30, fit: null, lastMap: null },
  test: { active: null, src: 'demo', frames: null, result: null, pre: null, idx: 0, playing: true, fit: null },
  done: {},
  pendingFor: 'run',
  stream: null,
};

const runRenderer = createRenderer($('#run-canvas'));
const testRenderer = createRenderer($('#test-canvas'));

// ---------------------------------------------------------------- 路由
const PAGE_TITLE = { run: '跑步', test: '测试', report: '报告', me: '记录' };
function go(page) {
  if (!PAGE_TITLE[page]) page = 'run';
  S.page = page;
  $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === page));
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $('#appbar-title').textContent = PAGE_TITLE[page];
  if (location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
  if (page !== 'run' && page !== 'test') stopStream();
  if (page === 'report') renderReport();
  if (page === 'me') renderHistory();
  if (page === 'test') renderTestList();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
$$('#tabbar button').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
window.addEventListener('hashchange', () => {
  const p = location.hash.slice(1);
  if (p && p !== S.page) go(p);
});

// ---------------------------------------------------------------- 数据来源
function renderSrcExtra() {
  const el = $('#run-src-extra');
  el.innerHTML = `
    <div class="field"><label>身高</label>
      <div class="val"><input type="number" id="in-height" value="${S.height}" min="120" max="220" /><span class="unit">cm</span></div>
    </div>
    <div class="field"><label>体重（可不填）</label>
      <div class="val"><input type="number" id="in-mass" value="${S.mass ?? ''}" placeholder="—" min="30" max="150" /><span class="unit">kg</span></div>
    </div>
    <div class="field"><label>视频视角</label>
      <div class="val">
        <select id="in-view">
          <option value="sagittal"${S.run.view === 'sagittal' ? ' selected' : ''}>侧面</option>
          <option value="frontal"${S.run.view === 'frontal' ? ' selected' : ''}>正面</option>
        </select>
      </div>
    </div>
    <div class="field"><label>示例场景</label>
      <div class="val"><button class="btn sm" id="btn-preset">${DEMO_PRESETS[presetKey()].name}</button></div>
    </div>`;
  $('#in-height').addEventListener('change', (e) => { S.height = Number(e.target.value) || 172; });
  $('#in-view').addEventListener('change', (e) => {
    S.run.view = e.target.value;
    // 已有数据时按新视角重新分析，避免侧面指标套到正面视频上
    if (S.run.frames) loadRunFrames(S.run.frames, { label: S.run.label, source: S.run.source, fps: S.run.fps });
  });
  $('#in-mass').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    S.mass = Number.isFinite(v) && v > 0 ? v : null;
  });
  $('#btn-preset').addEventListener('click', openPresetSheet);
}

let currentPreset = 'faultySagittal';
const presetKey = () => currentPreset;

function openPresetSheet() {
  openSheet('选择示例', Object.values(DEMO_PRESETS).map((p) => ({
    label: p.name, desc: p.tag, onTap: () => {
      currentPreset = p.key;
      renderSrcExtra();
      runDemo(p.key);
      closeSheet();
    },
  })));
}

$$('.src').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const kind = btn.dataset.src;
    $$('.src').forEach((b) => b.classList.toggle('active', b === btn));
    S.run.src = kind;
    if (kind === 'demo') {
      runDemo(currentPreset);
      return;
    }
    if (kind === 'video' || kind === 'import') {
      // label 会原生打开选择器，这里只记录用途
      S.pendingFor = 'run';
      return;
    }
    if (kind === 'camera') { startCam(); return; }
  });
});

// ---------------------------------------------------------------- 跑姿分析
function runDemo(key = 'faultySagittal') {
  const preset = DEMO_PRESETS[key] || DEMO_PRESETS.faultySagittal;
  const { frames } = synthesizeGait({ ...preset.params, heightCm: S.height });
  S.run.src = 'demo';
  S.run.view = preset.params.view;
  loadRunFrames(frames, { label: `${preset.name}`, source: 'demo', fps: 30 });
}

function loadRunFrames(frames, { label, source, fps = 30 }) {
  const norm = normalizeFrames(frames);
  if (norm.length < 20) { toast('数据太少，至少需要 20 帧'); return; }
  S.run.frames = norm;
  S.run.fps = fps;
  S.run.idx = 0;
  S.run.playing = true;
  S.run.fit = fitOf(norm);
  S.run.label = label;
  S.run.source = source;

  const result = analyzeSession(norm, {
    view: S.run.view, heightCm: S.height, bodyMassKg: S.mass, source, label, fps,
  });
  S.run.result = result;
  S.run.pre = preprocess(norm, { fps });
  S.run.angles = computeFrameAngles(S.run.pre);

  $('#run-badge').textContent = `${sourceLabel(source)} · ${S.run.view === 'frontal' ? '正面' : '侧面'}`;
  $('#run-tip').style.opacity = '1';
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { const t = $('#run-tip'); if (t) t.style.opacity = '0'; }, 5000);
  renderJoints();
  renderLive();
  buildRunChart(true);
  renderRunSummary();
  saveHistory();
  if (S.page === 'report') renderReport();
  setPlay(true);
  startRunLoop();
  toast('分析完成');
}

function sourceLabel(s) {
  return { demo: '示例', camera: '拍摄', video: '视频', import: '文件' }[s] || s;
}

function fitOf(frames) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  const hipX = [];
  for (const fr of frames) {
    for (const p of fr.lm) {
      if (!Number.isFinite(p.x) || (p.v ?? 1) < 0.25) continue;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const hx = (fr.lm[23].x + fr.lm[24].x) / 2;
    if (Number.isFinite(hx)) hipX.push(hx);
  }
  if (x1 <= x0 || y1 <= y0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  const py = Math.max((y1 - y0) * 0.06, 0.02);
  // 以髋部为水平中心，避免手臂前伸把人物挤到一边
  hipX.sort((a, b) => a - b);
  const cx = hipX.length ? hipX[Math.floor(hipX.length / 2)] : (x0 + x1) / 2;
  const halfW = Math.max(x1 - cx, cx - x0, (y1 - y0) * 0.62) + 0.03;
  return { x0: cx - halfW, y0: y0 - py, x1: cx + halfW, y1: y1 + py };
}

// ---------------------------------------------------------------- 播放
let runRaf = 0;
let lastT = 0;
let hintTimer = 0;
function startRunLoop() {
  if (runRaf) return;
  lastT = performance.now();
  const loop = () => {
    runRaf = requestAnimationFrame(loop);
    const now = performance.now();
    const dt = now - lastT;
    lastT = now;
    if (S.page !== 'run' || !S.run.frames) return;
    if (S.run.playing) S.run.idx = (S.run.idx + (dt / 1000) * S.run.fps) % S.run.frames.length;
    drawRun();
  };
  runRaf = loop();
}

function stanceSide(i) {
  const t = S.run.frames[i]?.t ?? 0;
  let best = null;
  for (const c of S.run.result.contacts || []) {
    if (c.tdT <= t && t <= c.toT && (!best || c.durMs < best.durMs)) best = c;
  }
  return best;
}

function drawRun() {
  if (!S.run.frames) return;
  const i = Math.floor(S.run.idx) % S.run.frames.length;
  const fr = S.run.frames[i];
  const a = S.run.angles?.[i];
  const st = stanceSide(i);
  const joint = S.run.joint;

  const focusIdx = { trunk: LM.lShoulder, hipL: LM.lHip, kneeL: LM.lKnee, ankleL: LM.lAnkle, hipR: LM.rHip, kneeR: LM.rKnee, ankleR: LM.rAnkle }[joint];

  S.run.lastMap = runRenderer.draw(fr, {
    video: S.run.src === 'camera' || S.run.src === 'video' ? $('#run-video') : null,
    fit: S.run.fit,
    groundY: S.run.pre ? Math.max(S.run.pre.ground.left, S.run.pre.ground.right) + 0.012 : null,
    angles: a ? { left: a.sides.left.kneeFlex, right: a.sides.right.kneeFlex, trunk: a.trunkLean } : null,
    stanceSide: st ? st.side : null,
    sideLoad: S.run.result.load.perSide ? { left: S.run.result.load.perSide.left?.kli, right: S.run.result.load.perSide.right?.kli } : null,
    highlightStance: true,
    comVertical: true,
    showOverstride: S.run.view === 'sagittal',
    overstrideLabel: Number.isFinite(S.run.result.metrics.overstridePct) ? `落点 ${S.run.result.metrics.overstridePct > 0 ? '+' : ''}${f1(S.run.result.metrics.overstridePct, 0)}%` : '',
    focus: focusIdx,
  });

  // 当前帧读数
  if (a) {
    const items = [
      ['左膝', a.sides.left.kneeFlex, '°', null],
      ['右膝', a.sides.right.kneeFlex, '°', null],
      ['躯干', a.trunkLean, '°', REFERENCE.trunkLeanTD],
    ];
    const vf = S.run.pre?.smooth[`footHeight_${st ? st.side : 'left'}`]?.[i];
    items.push(['支撑侧', st ? (st.side === 'left' ? '左腿' : '右腿') : '腾空', '', null]);
    $$('#run-live .live-item').forEach((el, k) => {
      const [label, val, unit, band] = items[k];
      el.querySelector('.k').textContent = label;
      const vEl = el.querySelector('.v');
      let cls = '';
      if (band && Number.isFinite(val)) {
        const sc = bandScore(val, band);
        cls = sc >= 85 ? 'good' : sc >= 60 ? 'warn' : 'bad';
      }
      el.className = `live-item ${cls}`;
      vEl.innerHTML = typeof val === 'number' ? `${val.toFixed(0)}<small>${unit}</small>` : `${val}`;
    });
  }

  const total = S.run.frames.length;
  $('#run-time').textContent = `${(i / S.run.fps).toFixed(2)}s`;
  if (document.activeElement !== $('#run-scrub')) {
    $('#run-scrub').value = String(Math.round((i / (total - 1)) * 1000));
  }
  $('#run-phase').textContent = st ? (st.side === 'left' ? '左支撑' : '右支撑') : '腾空';

  // 图表游标
  updateCursor(i);
}

function updateCursor(i) {
  const line = $('#run-chart .cursor-line');
  if (!line || !S.run.result) return;
  const t = S.run.frames[i].t;
  let tdT = null;
  for (const c of S.run.result.contacts || []) if (c.tdT <= t) tdT = c.tdT;
  const stride = S.run.result.metrics.strideMs;
  if (!Number.isFinite(stride) || tdT == null) return;
  const pct = clamp(((t - tdT) / stride) * 100, 0, 100);
  const x = 40 + pct * 5.86;
  line.setAttribute('x1', x.toFixed(1));
  line.setAttribute('x2', x.toFixed(1));
}

$('#run-play').addEventListener('click', () => setPlay(!S.run.playing));
$('#run-scrub').addEventListener('input', (e) => {
  if (!S.run.frames) return;
  setPlay(false);
  S.run.idx = (Number(e.target.value) / 1000) * (S.run.frames.length - 1);
});

function setPlay(v) {
  S.run.playing = v;
  $('#run-play').innerHTML = v
    ? '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1.5" width="3" height="9" rx="1"/><rect x="7" y="1.5" width="3" height="9" rx="1"/></svg>'
    : '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><path d="M2 1l9 5-9 5z"/></svg>';
}

// 点击画布关节
$('#run-canvas').addEventListener('click', (e) => {
  if (!S.run.frames || !S.run.lastMap) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const i = Math.floor(S.run.idx) % S.run.frames.length;
  const lm = S.run.frames[i].lm;
  const cands = [
    [LM.lHip, 'hipL'], [LM.lKnee, 'kneeL'], [LM.lAnkle, 'ankleL'],
    [LM.rHip, 'hipR'], [LM.rKnee, 'kneeR'], [LM.rAnkle, 'ankleR'],
    [LM.lShoulder, 'trunk'],
  ];
  let best = null;
  let bestD = 40;
  for (const [idx, key] of cands) {
    if (!Number.isFinite(lm[idx]?.x)) continue;
    const q = S.run.lastMap(lm[idx]);
    const d = Math.hypot(q.x - px, q.y - py);
    if (d < bestD) { bestD = d; best = key; }
  }
  if (best) {
    S.run.joint = best;
    renderJoints();
    buildRunChart(true);
    $('#run-tip').style.opacity = '0';
  }
});

// ---------------------------------------------------------------- 关节与图表
const JOINT_DEFS = [
  { key: 'trunk', name: '躯干', color: '#0e8a68', unit: '°', band: [3, 12] },
  { key: 'hip', name: '髋', color: '#2f6df0', unit: '°', band: [-20, -4] },
  { key: 'knee', name: '膝', color: '#2f6df0', unit: '°', band: [14, 50] },
  { key: 'ankle', name: '踝', color: '#2f6df0', unit: '°', band: [-25, 20] },
];

function renderJoints() {
  const view = S.run.view;
  const frontal = view === 'frontal';
  const list = frontal
    ? [{ key: 'trunk', name: '骨盆', color: '#0e8a68' }, { key: 'knee', name: '膝', color: '#2f6df0' }]
    : JOINT_DEFS;
  $('#run-joints').innerHTML = list.map((j) => `
    <button class="chip ${S.run.joint === j.key ? 'on' : ''}" data-joint="${j.key}">
      <span class="dot" style="background:${j.color}"></span>${j.name}
    </button>`).join('');
  $$('#run-joints .chip').forEach((c) => c.addEventListener('click', () => {
    S.run.joint = c.dataset.joint;
    renderJoints();
    buildRunChart(true);
  }));
}

function buildRunChart(reset) {
  const r = S.run.result;
  const box = $('#run-chart');
  if (!r || !r.series) { box.innerHTML = '<div class="empty" style="margin:10px">周期不足，无法绘制曲线</div>'; return; }
  const s = r.series;
  const k = S.run.joint;
  let cfg;
  const L = { label: '左', color: '#2f6df0' };
  const R = { label: '右', color: '#8a5cf0' };

  if (k === 'knee') {
    cfg = { title: '膝关节屈曲角', sub: '一个步态周期 · 0–100%', unit: '°', band: [14, 50],
      series: [{ ...L, values: s.kneeFlex.left }, { ...R, values: s.kneeFlex.right }].filter((x) => x.values) };
  } else if (k === 'hip') {
    cfg = { title: '髋关节角度', sub: '负值代表髋伸展', unit: '°', band: [-20, -4],
      series: [{ ...L, values: s.hipFlex.left }, { ...R, values: s.hipFlex.right }].filter((x) => x.values) };
  } else if (k === 'ankle') {
    cfg = { title: '踝关节角度', sub: '正值代表勾脚背', unit: '°', band: [-25, 20],
      series: [{ ...L, values: s.ankleDorsi.left }, { ...R, values: s.ankleDorsi.right }].filter((x) => x.values) };
  } else {
    cfg = { title: '躯干前倾角', sub: '整个周期的保持情况', unit: '°', band: [3, 12],
      series: [{ label: '躯干', color: '#0e8a68', values: s.trunkLean.mean }].filter((x) => x.values) };
  }

  $('#chart-title').textContent = cfg.title;
  $('#chart-sub').textContent = cfg.sub;
  box.innerHTML = lineChart({
    series: cfg.series.map((x) => ({ label: x.label, color: x.color, values: x.values })),
    band: cfg.band ? { lo: cfg.band[0], hi: cfg.band[1] } : null,
    yUnit: `${cfg.title} ${cfg.unit}`,
    height: 200,
    cursor: true,
    xLabels: ['0%', '25%', '50%', '75%', '100%'],
  });
  $('#run-legend').innerHTML = cfg.series.map((x) => `<span><i style="background:${x.color}"></i>${x.label}腿</span>`).join('')
    + (cfg.band ? '<span><i style="background:rgba(14,138,104,.25);height:8px"></i>参考区间</span>' : '');
  if (reset) updateCursor(Math.floor(S.run.idx) % S.run.frames.length);
}

// ---------------------------------------------------------------- 结论
function renderLive() {
  $('#run-live').innerHTML = `
    <div class="live-item"><div class="k">左膝</div><div class="v">—</div></div>
    <div class="live-item"><div class="k">右膝</div><div class="v">—</div></div>
    <div class="live-item"><div class="k">躯干</div><div class="v">—</div></div>
    <div class="live-item"><div class="k">支撑侧</div><div class="v">—</div></div>`;
}

function renderRunSummary() {
  const r = S.run.result;
  if (!r) { $('#run-summary').innerHTML = ''; return; }

  // 数据不足时不展示评分与负荷，直接说明原因和怎么重拍
  if (!r.quality.sufficient) {
    $('#run-summary').innerHTML = `
      <div class="card">
        <div class="card-head"><h3>这段素材还不够分析</h3><span class="sub">没有连续步态</span></div>
        <div style="padding:0 15px 16px">
          <p style="font-size:13px;color:var(--ink2);line-height:1.75">
            提取到 ${r.quality.frames} 帧、完整步态周期 ${r.quality.cycles} 个。步频、跨步、落地方式这些指标
            需要至少 2 个连续周期才能算准，现在给不出可靠结论。
          </p>
          <p style="font-size:13px;color:var(--muted);line-height:1.75;margin-top:8px">
            常见原因：画面里人物不完整、视频被剪成多段、或者镜头在移动。<br>
            建议重拍一段：连续 5–10 秒、全身入镜、镜头固定、侧面或正面正对。
          </p>
          <button class="btn block sm" style="margin-top:12px" id="btn-retry-video">重新选择视频</button>
        </div>
      </div>`;
    const b = $('#btn-retry-video');
    if (b) b.addEventListener('click', () => $('#file-video').click());
    return;
  }
  const load = r.load;
  const sevText = { 1: '轻微', 2: '中等', 3: '明显' };
  const issues = r.faults.slice(0, 4).map((ft) => `
    <div class="issue sev${ft.severity}">
      <div class="issue-top">
        <h4>${esc(ft.name)}</h4>
        <span class="tag ${ft.severity === 3 ? 'bad' : ft.severity === 2 ? 'warn' : 'good'}">${sevText[ft.severity]}</span>
      </div>
      <p>${esc(ft.mechanism)}</p>
      <div class="cue">${esc(ft.cue)}</div>
    </div>`).join('');

  $('#run-summary').innerHTML = `
    <div class="verdict">
      <div>
        <div class="num" style="color:${r.score >= 80 ? 'var(--good)' : r.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${f1(r.score)}<small>/100</small></div>
        <div class="lbl">跑姿评分</div>
      </div>
      <div>
        <h4>${esc(r.summary.headline)}</h4>
        <p>${r.faults.length ? `共发现 ${r.faults.length} 处可以调整的习惯，其中 ${r.faults.filter((x) => x.severity === 3).length} 处比较明显。` : '动作整体协调，没有发现明显问题。'}</p>
      </div>
    </div>
    <div class="load-row">
      ${[['膝负荷', 'kli'], ['髌股压力', 'pfi'], ['冲击负荷', 'imp']].map(([n, k]) => {
        const v = load[k];
        const d = v - load.ideal[k];
        return `<div class="load"><div class="k">${n}</div>
          <div class="v">${f1(v)}</div>
          <div class="d ${d > 6 ? 'up' : d < -6 ? 'down' : 'flat'}">较参考 ${d > 0 ? '+' : ''}${f1(d)}%</div></div>`;
      }).join('')}
    </div>
    <div class="card">
      <div class="card-head"><h3>需要调整的地方</h3><span class="sub">按严重程度排序</span></div>
      <div style="padding:0 15px 15px">${issues || '<p style="font-size:13px;color:var(--muted)">没有发现明显问题，保持现在的节奏。</p>'}</div>
    </div>`;
}

// ---------------------------------------------------------------- 摄像头 / 视频 / 文件
async function ensureKit() {
  const mod = await import('./io/poseSource.js');
  const kit = await mod.loadPoseKit((s) => toast(s, 1400));
  return { mod, kit };
}

async function startCam() {
  try {
    // 摄像头必须直接在用户点击里打开，不能等模型下载完
    const mod = await import('./io/poseSource.js');
    const cam = await mod.startCamera($('#run-video'));
    S.stream = cam;
    $('#run-badge').textContent = '相机已开启';
    toast('相机已开启，站到画面中央', 2600);
    openSheet('拍摄视频', [
      { label: '录 10 秒并分析', desc: '侧面拍全身', onTap: () => recordCam('sagittal') },
      { label: '录 10 秒（正面）', desc: '看膝盖内扣', onTap: () => recordCam('frontal') },
      { label: '关闭相机', desc: '', onTap: () => { stopStream(); closeSheet(); } },
    ]);
  } catch (e) {
    toast(e.message || '无法打开相机，检查一下浏览器权限', 3600);
  }
}

function stopStream() {
  if (S.stream) { try { S.stream.stop(); } catch (e) { /* ignore */ } }
  S.stream = null;
}

async function recordCam(view) {
  closeSheet();
  S.run.view = view;
  try {
    toast('正在准备模型…', 1800);
    const { mod, kit } = await ensureKit();
    const rec = mod.recordFromVideo($('#run-video'), kit, {
      durationMs: 10000,
      onProgress: (p) => toast(`录制中 ${Math.round(p * 100)}%`, 800),
    });
    setTimeout(() => {
      rec.stop();
      if (rec.frames.length < 40) { toast('没识别到完整身体，检查光线和距离再试'); return; }
      loadRunFrames(rec.frames, { label: '拍摄视频', source: 'camera', fps: 30 });
      stopStream();
    }, 10400);
  } catch (e) {
    toast(e.message || '录制失败', 3600);
  }
}

$('#file-video').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  e.target.value = '';
  const forTest = S.pendingFor === 'test';
  S.pendingFor = 'run';
  try {
    toast('正在读取视频…', 2200);
    const { mod, kit } = await ensureKit();
    const target = forTest ? $('#test-video') : $('#run-video');
    const res = await mod.analyzeVideoFile(f, target, kit, {
      maxSeconds: 10, stepFps: 30,
      onProgress: (p) => toast(`解析中 ${Math.round(p * 100)}%`, 700),
    });
    const frames = res.frames;
    if (frames.length < 40) {
      toast('视频里没识别到完整身体，换一段试试', 3600);
      return;
    }
    if (res.sampledFps && res.sampledFps < 12) {
      toast(`设备解析较慢（约 ${res.sampledFps.toFixed(0)} 帧/秒），步频与触地时间可能不准，建议用 5 秒以内的片段`, 5000);
    }
    if (forTest) {
      const def = TESTS.find((t) => t.id === S.test.active) || TESTS[0];
      S.test.src = 'video';
      $$('#test-src-row .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.tsrc === 'video'));
      loadTestFrames(frames, def);
      $('#test-badge').textContent = `${def.name} · 视频`;
    } else {
      loadRunFrames(frames, { label: f.name, source: 'video', fps: 30 });
    }
  } catch (err) {
    toast(err.message || '视频解析失败', 3600);
  }
});

$('#file-pose').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  e.target.value = '';
  try {
    const text = await f.text();
    const parsed = parsePoseFile(text, f.name);
    S.run.view = parsed.view;
    loadRunFrames(parsed.frames, { label: f.name, source: 'import', fps: parsed.meta.fps });
  } catch (err) {
    toast(err.message || '文件无法识别', 3600);
  }
});

// ---------------------------------------------------------------- 测试板块
const TEST_ICONS = {
  posture: '<path d="M12 4v16"/><path d="M7 20h10"/><circle cx="12" cy="4" r="1.6"/>',
  squat: '<path d="M6 3v6l3 3-3 3v6"/><path d="M18 3v6l-3 3 3 3v6"/><path d="M9 12h6"/>',
  balance: '<circle cx="12" cy="5" r="1.8"/><path d="M12 8v7"/><path d="M8 21l4-6 4 6"/><path d="M6 12h12"/>',
  calf: '<path d="M8 21V9l4-5 4 5v12"/><path d="M5 21h14"/>',
};

function renderTestList() {
  $('#test-grid').innerHTML = TESTS.map((t, i) => {
    const done = S.done[t.id];
    return `<button class="test-card" data-test="${t.id}">
      <span class="ico idx">${String(i + 1).padStart(2, '0')}</span>
      <h4>${t.name}</h4>
      <p>${t.desc}</p>
      <div class="state ${done ? 'done' : ''}">${done ? `${done.score.toFixed(0)} 分 · ${done.levelText}` : '未测试'}</div>
    </button>`;
  }).join('');
  $$('.test-card').forEach((c) => c.addEventListener('click', () => openTest(c.dataset.test)));

  const doneCount = Object.keys(S.done).length;
  $('#test-summary-card').style.display = doneCount ? 'block' : 'none';
  $('#test-summary-card').innerHTML = `
    <div class="card-head"><h3>测试汇总</h3><span class="sub">已测 ${doneCount}/${TESTS.length}</span></div>
    <div style="padding:0 15px 15px">
      ${TESTS.filter((t) => S.done[t.id]).map((t) => `
        <div class="hist" style="padding:10px 0;border:0;border-bottom:1px solid var(--line2);border-radius:0">
          <div class="sc" style="color:${S.done[t.id].score >= 85 ? 'var(--good)' : S.done[t.id].score >= 70 ? 'var(--warn)' : 'var(--bad)'}">${S.done[t.id].score.toFixed(0)}</div>
          <div class="m"><b>${t.name}</b><span>${S.done[t.id].levelText}</span></div>
        </div>`).join('')}
      <button class="btn primary block sm" style="margin-top:12px" id="btn-test-report">查看完整报告</button>
    </div>`;
  const btn = $('#btn-test-report');
  if (btn) btn.addEventListener('click', () => go('report'));
}

function openTest(id) {
  const def = TESTS.find((t) => t.id === id);
  if (!def) return;
  S.test.active = id;
  S.test.src = 'demo';
  S.test.result = null;
  $('#test-list').style.display = 'none';
  $('#test-detail').style.display = 'block';
  $('#test-title').textContent = def.name;
  $('#test-cue').textContent = def.cue;
  $$('#test-src-row .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.tsrc === 'demo'));
  $('#test-result').innerHTML = '';
  runTestDemo(id);
}

$('#test-back').addEventListener('click', () => {
  $('#test-list').style.display = 'block';
  $('#test-detail').style.display = 'none';
  renderTestList();
});

$$('#test-src-row .chip-btn').forEach((b) => b.addEventListener('click', async () => {
  const kind = b.dataset.tsrc;
  $$('#test-src-row .chip-btn').forEach((x) => x.classList.toggle('active', x === b));
  S.test.src = kind;
  if (kind === 'demo') { runTestDemo(S.test.active); return; }
  if (kind === 'video') { S.pendingFor = 'test'; return; }
  if (kind === 'camera') {
    try {
      const mod = await import('./io/poseSource.js');
      const cam = await mod.startCamera($('#test-video'));
      S.stream = cam;
      const def = TESTS.find((t) => t.id === S.test.active);
      toast('点下面的按钮开始录制', 2200);
      const { kit } = await ensureKit();
      const rec = mod.recordFromVideo($('#test-video'), kit, { durationMs: (def.duration || 8) * 1000, onProgress: (p) => toast(`录制中 ${Math.round(p * 100)}%`, 800) });
      setTimeout(() => {
        rec.stop();
        if (rec.frames.length < 30) { toast('没识别到身体，换个位置再试'); return; }
        loadTestFrames(rec.frames, def);
        stopStream();
      }, (def.duration || 8) * 1000 + 400);
    } catch (e) { toast(e.message || '无法打开相机', 3000); }
  }
}));

function runTestDemo(id) {
  const def = TESTS.find((t) => t.id === id);
  const frames = TEST_DEMOS[id]({});
  loadTestFrames(frames, def);
}

function loadTestFrames(frames, def) {
  const norm = normalizeFrames(frames);
  S.test.frames = norm;
  S.test.fit = fitOf(norm);
  S.test.idx = 0;
  S.test.playing = true;
  const r = analyzeTest(norm, { type: def.id, view: def.view, heightCm: S.height });
  S.test.result = r;
  S.test.pre = preprocess(norm, { fps: 30 });
  S.done[def.id] = r;
  $('#test-badge').textContent = `${def.name} · ${def.view === 'frontal' ? '正面' : '侧面'}`;
  renderTestResult(r, def);
  startTestLoop();
  renderTestList();
}

let testRaf = 0;
let testLast = 0;
function startTestLoop() {
  if (testRaf) return;
  testLast = performance.now();
  const loop = () => {
    testRaf = requestAnimationFrame(loop);
    const now = performance.now();
    const dt = now - testLast;
    testLast = now;
    if (S.page !== 'test' || !S.test.frames || !S.test.playing) return;
    S.test.idx = (S.test.idx + (dt / 1000) * 30) % S.test.frames.length;
    drawTest();
  };
  testRaf = loop();
}

function drawTest() {
  if (!S.test.frames) return;
  const i = Math.floor(S.test.idx) % S.test.frames.length;
  testRenderer.draw(S.test.frames[i], {
    video: S.test.src === 'camera' || S.test.src === 'video' ? $('#test-video') : null,
    fit: S.test.fit,
    grid: true,
    groundY: 0.9,
    comVertical: true,
    highlightStance: false,
  });
  $('#test-time').textContent = `${(i / 30).toFixed(1)}s`;
  if (document.activeElement !== $('#test-scrub')) {
    $('#test-scrub').value = String(Math.round((i / (S.test.frames.length - 1)) * 1000));
  }
}

$('#test-play').addEventListener('click', () => { S.test.playing = !S.test.playing; });
$('#test-scrub').addEventListener('input', (e) => {
  if (!S.test.frames) return;
  S.test.playing = false;
  S.test.idx = (Number(e.target.value) / 1000) * (S.test.frames.length - 1);
  drawTest();
});

function renderTestResult(r, def) {
  const cls = r.level;
  $('#test-result').innerHTML = `
    <div class="verdict">
      <div>
        <div class="num" style="color:${cls === 'good' ? 'var(--good)' : cls === 'warn' ? 'var(--warn)' : 'var(--bad)'}">${f1(r.score)}<small>/100</small></div>
        <div class="lbl">${r.levelText}</div>
      </div>
      <div><h4>${r.name}</h4><p>${esc(r.summary)}</p></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${esc(r.chart.title)}</h3><span class="sub">${esc(r.chart.unit)}</span></div>
      <div class="chart-wrap">${lineChart({
        series: r.chart.series,
        band: r.chart.band ? { lo: r.chart.band[0], hi: r.chart.band[1] } : null,
        yUnit: r.chart.unit,
        height: 170,
        xLabels: ['0', '1/4', '1/2', '3/4', '结束'],
      })}</div>
      <div class="legend">${r.chart.series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
    </div>

    <div class="card">
      <div class="card-head"><h3>各项指标</h3><span class="sub">参考值仅供参考</span></div>
      <div class="joint-grid" style="padding:0 15px 15px">
        ${r.metrics.map((m) => `
          <div class="joint ${m.level}">
            <div class="n"><span>${m.label}</span><span>${m.ref}</span></div>
            <div class="v">${f1(m.value, 1)}<small> ${m.unit}</small></div>
            <div class="d">${m.note}</div>
          </div>`).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>可能的原因</h3></div>
      <div style="padding:0 15px 16px"><p style="font-size:13px;color:var(--ink2);line-height:1.7">${esc(r.cause)}</p></div>
    </div>

    <div class="actions">
      <button class="btn primary block" id="test-to-report">加入我的报告</button>
      <button class="btn ghost block" id="test-retry">重新测一次</button>
    </div>`;
  $('#test-to-report').addEventListener('click', () => go('report'));
  $('#test-retry').addEventListener('click', () => runTestDemo(def.id));
}

// ---------------------------------------------------------------- 报告
let lastReportCtx = null;
function buildCtx() {
  const now = new Date();
  return {
    run: S.run.result,
    tests: S.done,
    height: S.height,
    dateStr: `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  };
}

function renderReport() {
  const ctx = buildCtx();
  lastReportCtx = ctx;
  const hasAny = ctx.run || Object.keys(ctx.tests).length;
  $('#report-sub').textContent = hasAny ? '根据你的跑步与测试数据生成' : '先做一次分析吧';
  $('#report-body').innerHTML = reportHTML(ctx);
  const print = $('#btn-print');
  if (print) print.addEventListener('click', () => window.print());
  const md = $('#btn-md');
  if (md) md.addEventListener('click', () => {
    downloadFile(timestampName('achen-running-report', 'md'), reportMarkdown(ctx), 'text/markdown');
    toast('已导出文字版');
  });
}

$('#btn-quick-report').addEventListener('click', () => go('report'));
$('#run-to-report').addEventListener('click', () => {
  if (!S.run.result) { toast('先做一次跑步分析'); return; }
  go('report');
});

// ---------------------------------------------------------------- 历史
function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; }
}

function compact(frames) {
  return frames.slice(0, 300).map((f) => ({ t: Math.round(f.t), lm: f.lm.map((p) => [Number.isFinite(p.x) ? +p.x.toFixed(4) : null, Number.isFinite(p.y) ? +p.y.toFixed(4) : null]) }));
}

function saveHistory() {
  if (!S.run.result) return;
  // 示例数据与无效结果不写入记录
  if (S.run.source === 'demo') return;
  if (!S.run.result.quality.sufficient) return;
  const list = loadHistory();
  list.unshift({
    id: String(Date.now()),
    at: Date.now(),
    label: S.run.label || '跑步分析',
    view: S.run.view,
    score: S.run.result.score,
    kli: S.run.result.load.kli,
    cadence: S.run.result.metrics.cadence,
    faults: S.run.result.faults.length,
    height: S.height,
    frames: compact(S.run.frames),
  });
  let trimmed = list.slice(0, 12);
  while (trimmed.length) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed)); break; } catch { trimmed = trimmed.slice(0, -1); }
  }
}

function renderHistory() {
  const list = loadHistory();
  if (!list.length) {
    $('#history-body').innerHTML = '<div class="empty">还没有记录。做完一次跑步分析会自动保存。</div>';
    return;
  }
  $('#history-body').innerHTML = list.map((h) => `
    <div class="hist" data-id="${h.id}">
      <div class="sc" style="color:${h.score >= 80 ? 'var(--good)' : h.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${f1(h.score)}</div>
      <div class="m"><b>${esc(h.label)}</b><span>${new Date(h.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${h.faults} 处待调整</span></div>
      <button class="btn sm" data-load="${h.id}">查看</button>
    </div>`).join('');
  $$('#history-body [data-load]').forEach((b) => b.addEventListener('click', () => {
    const rec = loadHistory().find((x) => x.id === b.dataset.load);
    if (!rec) return;
    const frames = rec.frames.map((f) => ({ t: f.t, lm: f.lm.map(([x, y]) => ({ x: x == null ? NaN : x, y: y == null ? NaN : y, z: 0, v: x == null ? 0 : 1 })) }));
    S.height = rec.height || 172;
    S.run.view = rec.view;
    loadRunFrames(frames, { label: rec.label, source: 'import', fps: 30 });
    go('run');
    toast('已载入历史记录');
  }));
}

$('#btn-export-all').addEventListener('click', () => {
  const list = loadHistory();
  if (!list.length) { toast('还没有记录'); return; }
  downloadFile(timestampName('achen-running-history', 'json'), JSON.stringify({ app: 'Achen Running', exportedAt: new Date().toISOString(), records: list }, null, 2));
  toast('已导出');
});

$('#btn-clear').addEventListener('click', () => {
  if (!confirm('确定清空全部记录？')) return;
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
  toast('已清空');
});

// ---------------------------------------------------------------- 弹层
function openSheet(title, rows) {
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = rows.map((r, i) => `
    <button class="sheet-row" data-i="${i}">${esc(r.label)}${r.desc ? `<span class="d">${esc(r.desc)}</span>` : ''}</button>`).join('');
  $$('#sheet-body .sheet-row').forEach((b) => b.addEventListener('click', () => {
    rows[Number(b.dataset.i)].onTap();
  }));
  $('#sheet').classList.add('on');
  $('#sheet-mask').classList.add('on');
}
function closeSheet() {
  $('#sheet').classList.remove('on');
  $('#sheet-mask').classList.remove('on');
}
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet-mask').addEventListener('click', closeSheet);

// ---------------------------------------------------------------- 启动
function init() {
  // 设备自检：打开 ?probe=1 会尝试加载姿态模型并把结果写进标题，
  // 方便确认某台设备能否正常使用（不写入任何数据）。
  if (new URLSearchParams(location.search).get('probe') === '1') {
    import('./io/poseSource.js').then(async (m) => {
      try {
        await m.loadPoseKit();
        document.title = `PROBE OK ${m.poseKitState.source}/${m.poseKitState.delegate || '?'}`;
      } catch (e) {
        document.title = `PROBE FAIL ${m.poseKitState.error || e.message}`;
      }
    });
  }
  renderSrcExtra();
  renderLive();
  renderTestList();
  renderHistory();
  runDemo(currentPreset);
  const p = location.hash.slice(1);
  if (p) go(p);
  window.addEventListener('resize', () => {
    runRenderer.resize();
    testRenderer.resize();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && S.stream) { /* 保留相机，切回继续 */ }
  });
}

init();
