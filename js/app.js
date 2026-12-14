import {restorePrefs,savePrefs,real,linksFor} from './core/journey.js';
import {recordSet,validationCard,growth} from './ui/journey.js';
import {snapshot} from './ui/cloud.js';
import {localDay} from './core/training.js';
import {pixel} from './ui/pixels.js';
import {velocityPanel,rhythmPanel} from './ui/performance.js';
import {reference} from './core/performance.js';
import {reviewPlate} from './ui/plateReview.js';
import {athlete} from './ui/athlete.js';
import {capture,speedText} from './ui/capture.js';
import {metricFrames} from './core/capture.js';
import {routes,leave,showStudio,readState} from './ui/trainer.js';
import {findMove} from './core/training.js';
import {exchange} from './ui/cloud.js';
import {bench} from './ui/bench.js';
import {progress,paired} from './ui/progress.js';
import {atlas} from './ui/atlas.js';
import * as archive from './io/archive.js';
// Achen Running · 应用主控
import { analyzeSession } from './core/analyze.js';
import { preprocess, normalizeFrames, smoothFrames, LM } from './core/landmarks.js';
import { computeFrameAngles, REFERENCE, bandScore } from './core/kinematics.js';
import { synthesizeGait, DEMO_PRESETS } from './core/demoGait.js';
import { analyzeTest, TESTS } from './core/tests.js';
import { TEST_DEMOS } from './core/demoTest.js';
import { lineChart, readGeom, testCursor } from './ui/charts.js';
import { createRenderer } from './ui/skeleton.js';
import { reportHTML, reportMarkdown } from './ui/reportview.js';
import { hydrate, fromRun, chartFor, diffBlock, frameIndexAt, stanceAt as cmpStanceAt, bodyFit, dateOf, stampOf } from './ui/compare.js';
import { buildShareCard } from './ui/sharecard.js';
import { parsePoseFile, downloadFile, timestampName, sniffVideoCodec, codecAdvice } from './io/poseIO.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const f1 = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const C_L = '#2f6df0';
const C_R = '#8a5cf0';
const C_T = '#0e8a68';

let toastT = 0;
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), ms);
}

const HISTORY_KEY = 'achen.running.v1';
const SETTINGS_KEY = 'achen.settings.v1';
const VIEW_RESET_KEY = 'achen.view.reset.v2';

function loadSettings() {
  try {
    const o = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    if (Number.isFinite(o.height) && o.height >= 120 && o.height <= 220) S.height = o.height;
    if (Number.isFinite(o.mass) && o.mass > 0) S.mass = o.mass;

    // 老版本里「视角」是一个会一直记住的手动选项：曾经选过侧面的人，
    // 之后导入正面视频也全被当成侧面。升级到带自动识别的一版时先回到自动，
    // 让机器重新判一次；之后用户再手动选，就照常记住。
    const migrated = localStorage.getItem(VIEW_RESET_KEY);
    if (!migrated) {
      S.view = 'auto';
      localStorage.setItem(VIEW_RESET_KEY, '1');
    } else if (['auto', 'sagittal', 'frontal'].includes(o.view)) {
      S.view = o.view;
    }
  } catch (e) { /* ignore */ }
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ height: S.height, mass: S.mass, view: S.view }));
  } catch (e) { /* ignore */ }
}

// 微信/QQ 内置浏览器对 <video> 加载本地视频限制很多（尤其是 iPhone 的 HEVC），
// 视频导入常常卡在「打不开」。检测到就明确提示换系统浏览器打开。
const UA = navigator.userAgent || '';
const FORCE_INAPP = new URLSearchParams(location.search).get('inapp') === '1';
const IN_APP = FORCE_INAPP || /MicroMessenger|QQ\/|Weibo|AlipayClient/i.test(UA);
const IN_WECHAT = FORCE_INAPP || /MicroMessenger/i.test(UA);

const S = {
  page: 'run',
  height: 172,
  mass: null,
  view: 'auto',
  preset: 'faultySagittal',
  run: {
    frames: null, angles: null, pre: null, result: null,
    mediaUrl: null, mediaKind: null,
    t0: 0, durMs: 0, tMs: 0, idx: 0, playing: true,
    joint: 'knee', fps: 30, fit: null, lastMap: null,
    source: 'demo', label: '', chartMode: 'time', busy: false,
    chart: null,
  },
  test: { active: null, frames: null, result: null, idx: 0, tMs: 0, playing: true, fit: null, mediaUrl: null, source: 'demo' },
  cmp: { a: null, b: null, joint: 'knee', phase: 0, playing: false, raf: 0, last: 0, ret: 'me' },
  done: {},
  pendingFor: 'run',
  stream: null,
};

const runVideo = $('#run-video');
const testVideo = $('#test-video');
const runRenderer = createRenderer($('#run-canvas'));
const testRenderer = createRenderer($('#test-canvas'));
const cmpRendererA = createRenderer($('#cmp-canvas-a'));
const cmpRendererB = createRenderer($('#cmp-canvas-b'));

// ---------------------------------------------------------------- 路由
const PAGE_TITLE = { ...routes,home:'运动图谱', profile:'我的', run: '跑步', test: '测试', report: '报告', me: '记录', compare: '对比' };
function go(page, opts = {}) {
  if (!Object.hasOwn(PAGE_TITLE,page)) page = 'home';
  document.body.dataset.page=page;
  leave();

  if(S.page!==page)abortCtl?.abort();
  S.page = page;
  $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === page));
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  if(Object.hasOwn(routes,page)){
    $('#studio').classList.add('active');
    showStudio(page,{go,toast,esc,context:opts.context,openRecord,compare:(a,b)=>openCompare(hydrate(a),hydrate(b),'train'),records:sessions,profile:profileData(),openTest,restore:restoreCloud});
    $('#tabbar [data-page=train]').classList.add('active');
  }
  $('#appbar-title').textContent = PAGE_TITLE[page];
  if (!opts.silent && location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
  if (page !== 'run') pauseRun();

  if (page !== 'test') {testVideo.pause(); S.test.playing=false; if(S.test.bench)S.test.bench.stop();}
  if(S.stream) {stopStream();closeSheet();}
  if (page !== 'compare') cmpStop();
  const sv = $('#share-view');
  if (sv && !sv.hidden) sv.hidden = true;
  if(page==='home'){showAtlas();$('#atlas').classList.remove('folded');}
  if(page==='profile') showProfile();
  if (page === 'report') {
    if(S.run.source==='demo' && !opts.demo && loadHistory().length) {
      openRecord(loadHistory()[0],true);
    }
    if(!opts.demo && S.run.source==='demo' && sessions.some(r=>r.kind==='test')) renderReport(null,true);
    else renderReport();
    pauseRun();
  }
  if (page === 'me') renderHistory();
  if (page === 'test') {renderTestList(); if(!$('#test-detail').hidden){S.test.bench?.resume();requestAnimationFrame(drawTest);}}
  if (page === 'compare') renderCompare();
  if (page === 'run') {
    lastRunTick = performance.now();
    if (S.run.frames) requestAnimationFrame(() => {renderChart();drawRun();});
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}
$$('#tabbar button').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
window.addEventListener('hashchange', () => {
  const p = location.hash.slice(1)||'home';
  if (p !== S.page) go(p, { silent: true });
});

// ---------------------------------------------------------------- 忙碌遮罩
function showBusy(where, title, sub, pct) {
  const box = where === 'test' ? $('#test-busy') : $('#run-busy');
  if (!box) return;
  box.hidden = false;
  const vid = where === 'test' ? testVideo : runVideo;
  if (vid && vid.src) vid.classList.add('visible');
  $(where === 'test' ? '#test-busy-title' : '#run-busy-title').textContent = title;
  const subEl = $(where === 'test' ? '#test-busy-sub' : '#run-busy-sub');
  if (subEl) subEl.textContent = sub || '';
  const bar = $(where === 'test' ? '#test-busy-bar' : '#run-busy-bar');
  if (bar) bar.style.width = `${clamp(Math.round((pct || 0) * 100), 0, 100)}%`;
  const stage = box.closest('.stage');
  if (stage) stage.classList.add('busy');
}
let abortCtl = null;

function setBusyCancel(where, on) {
  const btn = $(where === 'test' ? '#test-busy-cancel' : '#run-busy-cancel');
  if (btn) btn.hidden = !on;
}

$('#run-busy-cancel').addEventListener('click', () => { if (abortCtl) abortCtl.abort(); });
$('#test-busy-cancel').addEventListener('click', () => { if (abortCtl) abortCtl.abort(); });

function hideBusy(where) {
  const box = where === 'test' ? $('#test-busy') : $('#run-busy');
  if (!box) return;
  box.hidden = true;
  box.classList.remove('live');
  const vid = where === 'test' ? testVideo : runVideo;
  if (vid) vid.classList.remove('visible');
  const stage = box.closest('.stage');
  if (stage) stage.classList.remove('busy');
}

// ---------------------------------------------------------------- 数据来源 UI
const SRC_LABEL = { demo: '示例', camera: '拍摄', video: '视频', import: '文件' };
const VIEW_LABEL = { frontal: '正面', sagittal: '侧面', oblique: '斜 45°' };
const viewText = (v) => VIEW_LABEL[v] || '侧面';

/** 斜向视角在界面上要带上角度，避免用户以为还是标准侧面 */
function viewBadge(run) {
  const v = run && run.view;
  if (v === 'oblique') {
    const yaw = run.result && run.result.quality ? run.result.quality.viewYawDeg : null;
    return Number.isFinite(yaw) ? `斜 ${yaw}°` : '斜向';
  }
  return viewText(v);
}

function setActiveSrc(kind) {
  $$('.src').forEach((b) => b.classList.toggle('active', b.dataset.src === kind));
}

function renderSourceNote() {
  const r = S.run;
  const el = $('#run-source-note');
  if (!el) return;
  if (r.source === 'demo') {
    const p = DEMO_PRESETS[S.preset] || DEMO_PRESETS.faultySagittal;
    el.innerHTML = `<span class="dot-ok"></span>当前：<b>示例 · ${esc(p.name)}</b>
      <button class="link-btn" id="btn-preset">换一组</button>`;
    $('#btn-preset').addEventListener('click', openPresetSheet);
    return;
  }
  const n = r.frames ? r.frames.length : 0;
  const dur = (r.durMs / 1000).toFixed(1);
  const kind = r.source === 'camera' ? '拍摄视频' : r.source === 'video' ? '导入视频' : '导入文件';
  const cov = r.result && r.result.quality ? Math.round(r.result.quality.coverage * 100) : null;
  const jr = r.result && r.result.quality ? r.result.quality.jumpRate : 0;
  const track = cov == null ? ''
    : `<span class="track-chip ${cov < 55 ? 'warn' : ''}">可见 ${cov}%${jr > 0.004 ? ` · 修跳 ${(jr * 100).toFixed(1)}%` : ''}</span>`;
  const viewFrom = r.viewAuto && r.view
    ? `<span class="view-chip">自动判为${viewBadge(r)}</span>`
    : '';
  el.innerHTML = `<span class="dot-ok"></span>当前：<b>${esc(kind)}</b>
    <span class="src-meta-inline">${esc(r.label || '未命名')} · ${dur}s · ${n} 帧</span>${viewFrom}${track}`;
}

function renderFields() {
  const h = $('#in-height');
  const m = $('#in-mass');
  const v = $('#in-view');
  h.value = String(S.height);
  m.value = S.mass == null ? '' : String(S.mass);
  v.value = S.view;
  renderViewSwitch();
}

/** 自动判定文案：不管用户选了什么，都把「机器怎么看」摆出来 */
function detectedOf(q) {
  // detectedView / detectedYawDeg 是新字段；旧缓存里的 analyze.js 只有 viewGuess，
  // 这里做一层兼容，避免「入口更新了、核心模块还是旧的」时提示变成瞎猜
  const view = q.detectedView || q.viewGuess || null;
  let yaw = q.detectedYawDeg;
  if (!Number.isFinite(yaw)) yaw = q.viewAuto ? q.viewYawDeg : NaN;
  return { view, yaw };
}

function detectedLabel(q) {
  if (!q) return '';
  const { view, yaw } = detectedOf(q);
  if (!view) return '';
  const deg = Number.isFinite(yaw) ? ` ${yaw}°` : '';
  if (view === 'oblique') return `斜向${deg}`;
  return `${viewText(view)}${deg ? `（${yaw}°）` : ''}`;
}

function renderViewSwitch() {
  const box = $('#run-view-switch');
  if (!box) return;
  $$('.vs-seg button', box).forEach((b) => b.classList.toggle('on', b.dataset.view === S.view));
  const hint = $('#run-view-hint');
  if (!hint) return;
  const q = S.run.result && S.run.result.quality;
  const detected = q ? detectedLabel(q) : '';
  const dv = q ? detectedOf(q).view : null;
  const mismatch = !!q && S.view !== 'auto' && !!dv && dv !== S.view;
  if (!q) {
    hint.textContent = '自动识别中…';
    hint.classList.remove('warn');
    return;
  }
  hint.textContent = S.view === 'auto'
    ? `自动判定：${detected}`
    : mismatch
      ? `手动；自动判为${detected}`
      : `手动 · ${detected}`;
  hint.classList.toggle('warn', !!mismatch);
  hint.title = mismatch ? '自动判定与手动选择不一致，可以点上面的按钮切换' : '';
}

/** 一键切换视角并就地重算，不用重新导入视频 */
function setRunView(v) {
  if (!['auto', 'sagittal', 'frontal'].includes(v) || v === S.view) return;
  S.view = v;
  saveSettings();
  renderFields();
  // 示例数据自带视角：切到正面/侧面时换一组对应示例，硬把侧视数据当正面算没有意义
  if (S.run.source === 'demo' && (v === 'frontal' || v === 'sagittal')) {
    const tier = String(S.preset).startsWith('faulty') ? 'faulty' : 'optimal';
    const key = `${tier}${v === 'frontal' ? 'Frontal' : 'Sagittal'}`;
    if (DEMO_PRESETS[key] && DEMO_PRESETS[key].params.view !== S.run.view) {
      S.preset = key;
      runDemo(key);
      return;
    }
  }
  reanalyze();
}

$$('#run-view-switch .vs-seg button').forEach((b) => {
  b.addEventListener('click', () => setRunView(b.dataset.view));
});

$('#in-height').addEventListener('change', (e) => {
  S.height = clamp(Number(e.target.value) || 172, 120, 220);
  e.target.value = String(S.height);
  saveSettings();
  reanalyze();
});
$('#in-mass').addEventListener('change', (e) => {
  const n = Number(e.target.value);
  S.mass = Number.isFinite(n) && n > 0 ? clamp(n, 30, 150) : null;
  e.target.value = S.mass == null ? '' : String(S.mass);
  saveSettings();
  reanalyze();
});
$('#in-view').addEventListener('change', (e) => {
  S.view = e.target.value;
  saveSettings();
  renderViewSwitch();
  reanalyze();
});

function reanalyze() {
  const r = S.run;
  if (!r.frames) return;
  loadRunFrames(r.raw || r.frames, { label: r.label, source: r.source, fps: r.fps, mediaUrl: r.mediaUrl, mediaKind: r.mediaKind, keepTime: true });
}

// ---------------------------------------------------------------- 数据来源交互
$$('.src').forEach((btn) => {
  btn.addEventListener('click', () => {
    const kind = btn.dataset.src;
    if (kind === 'demo') { setActiveSrc('demo'); runDemo(S.preset); return; }
    if (kind === 'video' || kind === 'import') {
      S.pendingFor = 'run';
      // 由 label[for] 原生打开选择器
      return;
    }
    if (kind === 'camera') startCam();
  });
});

$('#btn-shot-tip').addEventListener('click', () => {
  openSheet('怎么拍才看得准', [
    { label: '侧面：看跨步、落地、上身角度', desc: '镜头垂直跑动方向', onTap: closeSheet },
    { label: '正面：看膝盖内扣、骨盆水平', desc: '镜头正对跑者', onTap: closeSheet },
    { label: '斜 45° 也能算：会自动识别并做校正', desc: '但绝对值不如正侧面准', onTap: closeSheet },
    { label: '全身入镜，头顶到脚底留点余量', desc: '距离 4–6 米', onTap: closeSheet },
    { label: '手机别手持，靠墙或放地上', desc: '镜头晃动会让触地判错', onTap: closeSheet },
    { label: '连续跑 6–10 秒，别中途停下', desc: '至少要看得到 2 个完整步态', onTap: closeSheet },
    { label: '光线均匀，别逆光；别穿太宽松的裤子', desc: '影响关键点识别', onTap: closeSheet },
  ]);
});

function openPresetSheet() {
  openSheet('选择示例', Object.values(DEMO_PRESETS).map((p) => ({
    label: p.name,
    desc: p.tag,
    onTap: () => {
      S.preset = p.key;
      closeSheet();
      setActiveSrc('demo');
      runDemo(p.key);
    },
  })));
}

// ---------------------------------------------------------------- 跑姿分析
function runDemo(key = 'faultySagittal') {
  const preset = DEMO_PRESETS[key] || DEMO_PRESETS.faultySagittal;
  const { frames } = synthesizeGait({ ...preset.params, heightCm: S.height });
  S.run.source = 'demo';
  S.run.label = preset.name;
  loadRunFrames(frames, {
    label: preset.name, source: 'demo', fps: 30, mediaUrl: null, mediaKind: null,
    viewOverride: preset.params.view,
  });
}

/** 舞台比例跟随素材：竖屏视频就用竖的舞台，避免人物被压成一条 */
function applyStageAspect(where, video) {
  const stage = $(where === 'test' ? '#test-stage' : '#run-stage');
  if (!stage) return;
  if (video && video.videoWidth && video.videoHeight) {
    const r = video.videoWidth / video.videoHeight;
    stage.style.aspectRatio = String(Math.min(16 / 9, Math.max(0.6, r)));
  } else {
    stage.style.aspectRatio = '';
  }
}

runVideo.addEventListener('loadedmetadata', () => applyStageAspect('run', runVideo));
testVideo.addEventListener('loadedmetadata', () => applyStageAspect('test', testVideo));

function loadRunFrames(frames, { label, source, fps = 30, mediaUrl = null, mediaKind = null, keepTime = false, noSave = false, viewOverride = null, saved = null, aspect = saved?.aspect || (keepTime && S.run.aspect) || 1 }) {
  const raw = normalizeFrames(frames);
  if (raw.length < 15) { toast('数据太少，至少需要 15 帧'); hideBusy('run'); return; }
  // 先平滑再分析：同一份数据同时用于绘制与计算，画面和曲线不会各说各话。
  // 这里用「跳变修复 + 中值 3」，它保形；EMA 会把触地瞬间的膝角从 8° 削到 24°，不能用于指标。
  const sm = smoothFrames(raw);
  const norm = sm.frames;
  const r = S.run;
  const prevT = r.tMs;
  r.track = { jumps: sm.jumps, jumpRate: sm.rate };

  const sameMedia = !!mediaUrl && runVideo.src === mediaUrl;
  r.raw = raw; r.aspect=aspect;
  if (!keepTime) { r.prev = null; r.saved = saved; r.at = saved?.at || Date.now(); }
  r.frames = norm;
  r.fps = fps;
  r.label = label || '';
  r.source = source;
  r.mediaUrl = mediaUrl;
  r.mediaKind = mediaKind;
  r.busy = false;
  r.t0 = norm[0].t;
  r.durMs = Math.max(1, norm[norm.length - 1].t - norm[0].t);
  r.tMs = keepTime ? clamp(prevT, 0, r.durMs) : 0;
  r.idx = idxFromT(r.tMs);
  r.fit = fitOf(norm);
  r.lastMap = null;
  r.ver = (r.ver || 0) + 1;
  r._cfgKey = null;

  // 视频（导入 / 拍摄）与骨架共用同一条时间轴
  if (mediaUrl && sameMedia) {
    // 复用已在播放的同一个视频，只重新分析，不动播放器
  } else if (mediaUrl) {
    // 换素材：先回收上一个 blob，再设新源（否则反复导入会一直占着内存）
    const prev = runVideo.dataset.blobUrl;
    if (prev && prev !== mediaUrl) {
      try { URL.revokeObjectURL(prev); } catch (e) { /* ignore */ }
    }
    runVideo.classList.remove('visible');
    runVideo.pause();
    runVideo.srcObject = null;
    runVideo.loop = false;
    runVideo.src = mediaUrl;
    runVideo.dataset.blobUrl = mediaUrl;
    runVideo.muted = true;
    runVideo.playsInline = true;
    runVideo.classList.remove('visible');
  } else {
    runVideo.classList.remove('visible');
    runVideo.pause();
    if(runVideo.dataset.blobUrl){URL.revokeObjectURL(runVideo.dataset.blobUrl);delete runVideo.dataset.blobUrl;}
    runVideo.removeAttribute('src');
    runVideo.load();
    applyStageAspect('run', null);
  }

  const result = saved?.result || analyzeSession(metricFrames(norm,aspect), {
    view: viewOverride || S.view, heightCm: S.height, bodyMassKg: S.mass, source, label, fps, smooth: false,
  });
  r.result = result;
  r.view = result.view;
  r.viewAuto = !viewOverride && S.view === 'auto';
  r.pre = preprocess(metricFrames(norm,aspect), { fps });
  r.angles = computeFrameAngles(r.pre);

  $('#run-badge').textContent = `${SRC_LABEL[source] || source} · ${viewBadge(S.run)}`;
  renderViewSwitch();
  const tip = $('#run-tip');
  tip.classList.toggle('demo-hint',source==='demo');
  tip.textContent=source==='demo'?'点关节看曲线':'点画面上的关节切换曲线';
  tip.style.opacity = '1';
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { if (tip) tip.style.opacity = '0'; }, 5200);

  if (source !== 'demo') dismissOnboard();
  renderSourceNote();
  renderStance();
  renderJoints();
  updateChips(r.angles && r.angles[0] ? {
    knee: S.run.view !== 'frontal'
      ? { left: r.angles[0].sides.left.kneeFlex, right: r.angles[0].sides.right.kneeFlex }
      : { left: r.angles[0].sides.left.valgus, right: r.angles[0].sides.right.valgus },
    hip: { left: r.angles[0].sides.left.hipFlex, right: r.angles[0].sides.right.hipFlex },
    ankle: { left: r.angles[0].sides.left.ankleDorsi, right: r.angles[0].sides.right.ankleDorsi },
    trunk: r.angles[0].trunkLean,
  } : null, 'left');
  renderChart();
  // 先存历史：saveHistory 会顺手拿到「上一次」，结论里的「和上次并排对比」才有东西可点
  if (!keepTime && !noSave) saveHistory();
  renderSummary();
  if (S.page === 'report') renderReport();

  setPlay(true);
  startRunLoop();
  if (mediaUrl) seekTo(0, false);
  return result;
}

function idxFromT(t) {
  const fr = S.run.frames;
  if (!fr || !fr.length) return 0;
  const target = S.run.t0 + t;
  let lo = 0;
  let hi = fr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fr[mid].t < target) lo = mid + 1;
    else hi = mid;
  }
  // 取更接近的一帧
  if (lo > 0 && Math.abs(fr[lo - 1].t - target) < Math.abs(fr[lo].t - target)) return lo - 1;
  return lo;
}

function fitOf(frames) {
  // 取景逻辑与对比页共用一份，避免两处骨骼大小不一致
  return bodyFit(frames);
}

// ---------------------------------------------------------------- 播放
let runRaf = 0;
let lastRunTick = 0;
let hintTimer = 0;

function startRunLoop() {
  if (runRaf) return;
  lastRunTick = performance.now();
  const loop = (now) => {
    runRaf = requestAnimationFrame(loop);
    const dt = Math.min(120, now - lastRunTick);
    lastRunTick = now;
    if (S.page !== 'run' || !S.run.frames) return;
    const r = S.run;
    if (r.busy) return;

    if (r.playing && !(r.mediaUrl && !videoReady(runVideo))) {
      if (r.mediaUrl && videoReady(runVideo)) {
        const vt = runVideo.currentTime * 1000 - r.t0;
        if (vt > r.durMs + 40 || vt < -40) {
          seekTo(0, false);
        } else {
          r.tMs = clamp(vt, 0, r.durMs);
        }
      } else {
        r.tMs += dt;
        if (r.tMs > r.durMs) r.tMs = 0;
      }
      r.idx = idxFromT(r.tMs);
    }
    drawRun();
  };
  runRaf = requestAnimationFrame(loop);
}

function videoReady(v) {
  return v && v.readyState >= 2 && v.videoWidth > 0;
}

runVideo.addEventListener('error', () => {
  if (!S.run.mediaUrl) return;
  S.run.mediaUrl = null;
  toast('视频无法解码，已切回骨骼视图', 3200);
});

function stanceAt(tMs) {
  const cs = S.run.result ? S.run.result.contacts || [] : [];
  const t = S.run.t0 + tMs;
  let best = null;
  for (const c of cs) {
    if (c.tdT <= t && t <= c.toT && (!best || c.durMs < best.durMs)) best = c;
  }
  return best;
}

function drawRun() {
  const r = S.run;
  if (!r.frames) return;
  const i = clamp(r.idx, 0, r.frames.length - 1);
  const fr = r.frames[i];
  const a = r.angles ? r.angles[i] : null;
  const st = stanceAt(r.tMs);
  const joint = r.joint;
  const focusIdx = {
    trunk: LM.lShoulder, hipL: LM.lHip, kneeL: LM.lKnee, ankleL: LM.lAnkle,
    hipR: LM.rHip, kneeR: LM.rKnee, ankleR: LM.rAnkle,
  }[joint];

  const useVideo = !!r.mediaUrl && videoReady(runVideo);
  const sag = S.run.view !== 'frontal';
  const angles = a ? {
    knee: sag
      ? { left: a.sides.left.kneeFlex, right: a.sides.right.kneeFlex }
      : { left: a.sides.left.valgus, right: a.sides.right.valgus },
    hip: { left: a.sides.left.hipFlex, right: a.sides.right.hipFlex },
    ankle: { left: a.sides.left.ankleDorsi, right: a.sides.right.ankleDorsi },
    trunk: a.trunkLean,
  } : null;
  const arcFocus = sag && ['knee', 'hip', 'ankle'].includes(joint) ? joint : null;

  r.lastMap = runRenderer.draw(fr, {
    coach:r.source==='demo'?{frames:r.frames,ms:r.tMs,front:!sag}:null,
    video: useVideo ? runVideo : null,
    fit: r.fit,
    groundY: r.pre ? Math.max(r.pre.ground.left, r.pre.ground.right) + 0.012 : null,
    angles,
    arcs: angles,
    arcFocus,
    stanceSide: st ? st.side : null,
    sideLoad: r.result && r.result.load && r.result.load.perSide
      ? { left: r.result.load.perSide.left && r.result.load.perSide.left.kli, right: r.result.load.perSide.right && r.result.load.perSide.right.kli }
      : null,
    highlightStance: true,
    comVertical: true,
    approx: S.run.view === 'oblique',
    showOverstride: S.run.view !== 'frontal',
    overstrideLabel: r.result && Number.isFinite(r.result.metrics.overstridePct)
      ? `落点 ${r.result.metrics.overstridePct > 0 ? '+' : ''}${f1(r.result.metrics.overstridePct, 0)}%`
      : '',
    focus: focusIdx,
  });

  $('#run-time').textContent = `${(r.tMs / 1000).toFixed(2)}s`;
  if (document.activeElement !== $('#run-scrub')) {
    $('#run-scrub').value = String(Math.round((r.tMs / r.durMs) * 1000));
  }
  const ph = $('#run-phase');
  ph.textContent = st ? (st.side === 'left' ? '左腿支撑' : '右腿支撑') : '腾空';

  // 播放时游标必须跟随时间轴；暂停且鼠标悬停时，让预览优先
  if (!hovering || r.playing) setCursor(i);
}

function setPlay(v) {
  const r = S.run;
  r.playing = v;
  if (v) hovering = false; // 开始播放时退出悬停预览
  $('#run-play').innerHTML = v
    ? '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1.5" width="3" height="9" rx="1"/><rect x="7" y="1.5" width="3" height="9" rx="1"/></svg>'
    : '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><path d="M2 1l9 5-9 5z"/></svg>';
  if (r.mediaUrl) {
    if (v) {
      runVideo.playbackRate = 1;
      runVideo.play().catch(() => {});
    } else {
      runVideo.pause();
    }
  }
  lastRunTick = performance.now();
}

function pauseRun() { if (S.run.playing) setPlay(false); }

function seekTo(tMs, pause = true) {
  const r = S.run;
  if (!r.frames) return;
  if (pause) { setPlay(false); }
  r.tMs = clamp(tMs, 0, r.durMs);
  r.idx = idxFromT(r.tMs);
  if (r.mediaUrl && videoReady(runVideo)) {
    const target = (r.t0 + r.tMs) / 1000;
    if (Math.abs(runVideo.currentTime - target) > 0.02) {
      try { runVideo.currentTime = target; } catch (e) { /* ignore */ }
    }
  }
  drawRun();
}

let fsOn = false;
function toggleFullscreen() {
  const stage = $('#run-stage');
  if (!stage) return;
  fsOn = !fsOn;
  stage.classList.toggle('fs', fsOn);
  document.body.style.overflow = fsOn ? 'hidden' : '';
  const btn = $('#run-fs');
  if (btn) {
    btn.innerHTML = fsOn
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>'
      : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
    btn.setAttribute('aria-label', fsOn ? '退出放大' : '放大画面');
  }
  lastRunTick = performance.now();
  setTimeout(() => { runRenderer.resize(); drawRun(); }, 60);
}
$('#run-fs').addEventListener('click', toggleFullscreen);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && fsOn) toggleFullscreen(); });

$('#run-play').addEventListener('click', () => {
  if (!S.run.frames) return;
  setPlay(!S.run.playing);
});
$('#run-scrub').addEventListener('input', (e) => {
  if (!S.run.frames) return;
  seekTo((Number(e.target.value) / 1000) * S.run.durMs, true);
});

// 点击画布上的关节
$('#run-canvas').addEventListener('click', (e) => {
  const r = S.run;
  if (fsOn) { setPlay(!r.playing); return; } // 放大模式下点画面就是播放/暂停
  if (!r.frames || !r.lastMap) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const i = clamp(r.idx, 0, r.frames.length - 1);
  const lm = r.frames[i].lm;
  const cands = [
    [LM.lHip, 'hipL'], [LM.lKnee, 'kneeL'], [LM.lAnkle, 'ankleL'],
    [LM.rHip, 'hipR'], [LM.rKnee, 'kneeR'], [LM.rAnkle, 'ankleR'],
    [LM.lShoulder, 'trunk'],
  ];
  let best = null;
  let bestD = Math.min(46, rect.width * 0.075);
  for (const [idx, key] of cands) {
    if (!Number.isFinite(lm[idx] && lm[idx].x)) continue;
    const q = r.lastMap(lm[idx]);
    const d = Math.hypot(q.x - px, q.y - py);
    if (d < bestD) { bestD = d; best = key; }
  }
  if (best) {
    r.joint = best;
    renderJoints();
    renderChart();
    const tip = $('#run-tip');
    if (tip) tip.style.opacity = '0';
  }
});

// ---------------------------------------------------------------- 关节与图表
const JOINTS_SAG = [
  { key: 'knee', name: '膝' },
  { key: 'hip', name: '髋' },
  { key: 'ankle', name: '踝' },
  { key: 'trunk', name: '躯干' },
];
const JOINTS_FRN = [
  { key: 'knee', name: '膝内扣' },
  { key: 'pelvis', name: '骨盆' },
  { key: 'trunk', name: '躯干' },
];

function jointList() {
  return S.run.view === 'frontal' ? JOINTS_FRN : JOINTS_SAG;
}

/** 支撑期时间条：一眼看出左右脚何时着地，点击可直接跳转 */
function renderStance() {
  const box = $('#run-stance');
  if (!box) return;
  const r = S.run;
  const cs = r.result && r.result.contacts ? r.result.contacts : [];
  if (!cs.length || !r.durMs) { box.hidden = true; return; }
  box.hidden = false;
  for (const side of ['left', 'right']) {
    const lane = box.querySelector(`.lane[data-side="${side}"]`);
    if (!lane) continue;
    lane.innerHTML = cs
      .filter((c) => c.side === side)
      .map((c) => {
        const a = clamp((c.tdT - r.t0) / r.durMs, 0, 1);
        const b = clamp((c.toT - r.t0) / r.durMs, 0, 1);
        return `<i style="left:${(a * 100).toFixed(2)}%;width:${Math.max(0.4, (b - a) * 100).toFixed(2)}%"></i>`;
      })
      .join('');
  }
}

$('#run-stance').addEventListener('click', (e) => {
  const r = S.run;
  if (!r.frames) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  seekTo(ratio * r.durMs, true);
});

function renderJoints() {
  const list = jointList();
  if (!list.some((j) => j.key === S.run.joint)) S.run.joint = list[0].key;
  $('#run-joints').innerHTML = list.map((j) => `
    <button class="chip ${S.run.joint === j.key ? 'on' : ''}" data-joint="${j.key}">${j.name}<b class="chip-v"></b></button>`).join('');
  const chips = $$('#run-joints .chip');
  S.run.chipEls = chips.map((el) => ({ key: el.dataset.joint, b: el.querySelector('.chip-v') }));
  chips.forEach((c) => c.addEventListener('click', () => {
    S.run.joint = c.dataset.joint;
    renderJoints();
    renderChart();
  }));
}

/** 取某关节的逐帧序列（全程模式用） */
function jointFrames(key) {
  const ang = S.run.angles || [];
  if (!ang.length) return null;
  if (key === 'knee') {
    if (S.run.view === 'frontal') {
      return {
        title: '膝内扣角', unit: '°', band: [0, 8], decimals: 1,
        series: [
          { label: '左', color: C_L, values: ang.map((a) => a.sides.left.valgus) },
          { label: '右', color: C_R, values: ang.map((a) => a.sides.right.valgus) },
        ],
      };
    }
    return {
      title: '膝关节屈曲角', unit: '°', band: [14, 50], decimals: 0,
      series: [
        { label: '左', color: C_L, values: ang.map((a) => a.sides.left.kneeFlex) },
        { label: '右', color: C_R, values: ang.map((a) => a.sides.right.kneeFlex) },
      ],
    };
  }
  if (key === 'hip') {
    return {
      title: '髋关节角度', unit: '°', band: null, decimals: 0,
      hint: '负值代表髋后伸',
      series: [
        { label: '左', color: C_L, values: ang.map((a) => a.sides.left.hipFlex) },
        { label: '右', color: C_R, values: ang.map((a) => a.sides.right.hipFlex) },
      ],
    };
  }
  if (key === 'ankle') {
    return {
      title: '踝关节角度', unit: '°', band: null, decimals: 0,
      hint: '正值代表勾脚背',
      series: [
        { label: '左', color: C_L, values: ang.map((a) => a.sides.left.ankleDorsi) },
        { label: '右', color: C_R, values: ang.map((a) => a.sides.right.ankleDorsi) },
      ],
    };
  }
  if (key === 'pelvis') {
    return {
      title: '骨盆侧倾', unit: '°', band: [0, 5], decimals: 1,
      hint: '正值代表右侧下沉',
      series: [{ label: '骨盆', color: C_T, values: ang.map((a) => a.pelvicTilt) }],
    };
  }
  return {
    title: '躯干前倾角', unit: '°', band: [3, 12], decimals: 1,
    series: [{ label: '躯干', color: C_T, values: ang.map((a) => a.trunkLean) }],
  };
}

/** 周期模式：用分析结果里的平均周期曲线 */
function jointCycle(key) {
  const s = S.run.result && S.run.result.series;
  if (!s) return null;
  if (key === 'knee') {
    const src = S.run.view === 'frontal' ? null : s.kneeFlex;
    if (!src) return null;
    return {
      title: '膝关节屈曲角', unit: '°', band: [14, 50], decimals: 0,
      series: [
        { label: '左', color: C_L, values: src.left },
        { label: '右', color: C_R, values: src.right },
      ].filter((x) => x.values && x.values.length),
    };
  }
  if (key === 'hip' && s.hipFlex) {
    return {
      title: '髋关节角度', unit: '°', band: null, decimals: 0,
      series: [
        { label: '左', color: C_L, values: s.hipFlex.left },
        { label: '右', color: C_R, values: s.hipFlex.right },
      ].filter((x) => x.values && x.values.length),
    };
  }
  if (key === 'ankle' && s.ankleDorsi) {
    return {
      title: '踝关节角度', unit: '°', band: null, decimals: 0,
      series: [
        { label: '左', color: C_L, values: s.ankleDorsi.left },
        { label: '右', color: C_R, values: s.ankleDorsi.right },
      ].filter((x) => x.values && x.values.length),
    };
  }
  if (key === 'trunk' && s.trunkLean && s.trunkLean.mean) {
    return {
      title: '躯干前倾角', unit: '°', band: [3, 12], decimals: 1,
      series: [{ label: '躯干', color: C_T, values: s.trunkLean.mean }],
    };
  }
  return null;
}

function stanceShades() {
  const r = S.run;
  const cs = r.result ? r.result.contacts || [] : [];
  if (!cs.length || !r.durMs) return [];
  return cs.map((c) => ({
    from: clamp((c.tdT - r.t0) / r.durMs, 0, 1),
    to: clamp((c.toT - r.t0) / r.durMs, 0, 1),
    color: c.side === 'left' ? 'rgba(47,109,240,.055)' : 'rgba(138,92,240,.055)',
  })).filter((x) => x.to > x.from);
}

function timeLabels(durMs) {
  const sec = durMs / 1000;
  const n = 5;
  const out = [];
  for (let i = 0; i < n; i++) out.push(`${((sec * i) / (n - 1)).toFixed(1)}s`);
  return out;
}

/** 把当前帧的角度写到关节按钮上 */
function updateChips(angles, side) {
  const els = S.run.chipEls;
  if (!els || !angles) return;
  for (const c of els) {
    let v = NaN;
    if (c.key === 'trunk') v = angles.trunk;
    else if (c.key === 'pelvis') v = S.run.angles && S.run.angles[clamp(S.run.idx, 0, S.run.angles.length - 1)]
      ? S.run.angles[clamp(S.run.idx, 0, S.run.angles.length - 1)].pelvicTilt : NaN;
    else if (angles[c.key]) v = angles[c.key][side];
    const txt = Number.isFinite(v) ? `${S.run.view === 'oblique' ? '≈' : ''}${Math.round(v)}°` : '';
    if (c.b.textContent !== txt) c.b.textContent = txt;
  }
}

let hovering = false;

/** 当前曲线配置：按「数据版本 / 关节 / 视角 / 模式」缓存，避免每帧重算数组 */
function chartCfg() {
  const r = S.run;
  if (!r.frames || !r.angles) return null;
  const key = `${r.ver || 0}|${r.joint}|${S.run.view}|${r.chartMode}`;
  if (r._cfgKey === key) return r._cfg;
  const cfg = r.chartMode === 'cycle' ? jointCycle(r.joint) : jointFrames(r.joint);
  r._cfgKey = key;
  r._cfg = cfg;
  return cfg;
}

function renderChart() {
  const r = S.run;
  const box = $('#run-chart');
  if (!box) return;

  // 正面视角没有「周期平均」曲线（额状面指标无法按支撑周期归一），只提供全程曲线
  if (S.run.view === 'frontal' && r.chartMode !== 'time') r.chartMode = 'time';
  const tools = $('.chart-tools');
  if (tools) tools.style.display = S.run.view === 'frontal' ? 'none' : '';

  const cfg = chartCfg();
  if (!cfg || !cfg.series.length) {
    box.innerHTML = `<div class="empty" style="margin:12px">这个视角下没有「${jointList().find((j) => j.key === r.joint)?.name || ''}」的数据</div>`;
    r.chart = null;
    $('#chart-title').textContent = '—';
    $('#run-readout').innerHTML = '';
    $('#run-legend').innerHTML = '';
    return;
  }

  const isCycle = r.chartMode === 'cycle';
  $('#chart-title').textContent = cfg.title;
  $$('.chart-tools .mini').forEach((b) => b.classList.toggle('on', b.dataset.mode === r.chartMode));

  const width = Math.max(280, Math.round(box.clientWidth || 320));
  box.innerHTML = lineChart({
    width,
    height: 208,
    series: cfg.series.map((x) => ({ label: x.label, color: x.color, values: x.values, width: 2 })),
    band: cfg.band ? { lo: cfg.band[0], hi: cfg.band[1] } : null,
    interactive: true,
    shades: isCycle ? [] : stanceShades(),
    markers: isCycle ? [] : (r.result ? (r.result.contacts || []).map((c) => ({
      at: clamp((c.tdT - r.t0) / r.durMs, 0, 1),
      color: c.side === 'left' ? C_L : C_R,
    })) : []),
    xLabels: isCycle ? ['0%', '25%', '50%', '75%', '100%'] : timeLabels(r.durMs),
    yUnit: cfg.unit,
    minRange: cfg.unit === '°' ? 10 : 4,
  });

  // 读数条
  $('#run-readout').innerHTML = ['<span class="ro-time">0.00s</span>'].concat(
    cfg.series.map((x, i) => `<span class="ro-item"><i style="background:${x.color}"></i>${esc(x.label)}
      <b class="ro-v" data-s="${i}">—</b><em>${esc(cfg.unit)}</em></span>`),
  ).join('');

  $('#run-legend').innerHTML = cfg.series.map((x) => `<span><i style="background:${x.color}"></i>${x.label}</span>`).join('')
    + (cfg.band ? '<span><i class="band-swatch"></i>参考区间</span>' : '')
    + (isCycle ? '' : '<span><i class="td-swatch"></i>触地</span>')
    + (cfg.hint ? `<span class="legend-hint">${esc(cfg.hint)}</span>` : '');

  const svg = box.querySelector('svg');
  const readout = $('#run-readout');
  r.chart = svg ? {
    geom: readGeom(svg),
    cfg,
    isCycle,
    n: cfg.series[0].values.length,
    line: svg.querySelector('.cur-line'),
    dots: Array.from(svg.querySelectorAll('.cur-dot')),
    vals: Array.from(readout.querySelectorAll('.ro-v')),
    timeEl: readout.querySelector('.ro-time'),
  } : null;

  attachChartEvents(svg);
  setCursor(isCycle ? 0 : r.idx);
}

/** 游标 + 读数一起更新（每帧调用，全部走缓存引用） */
function setCursor(idx) {
  const c = S.run.chart;
  if (!c) return;
  const i = clamp(Math.round(idx), 0, c.n - 1);
  const x = c.geom.xOf(i);

  if (c.line) {
    c.line.setAttribute('x1', x.toFixed(1));
    c.line.setAttribute('x2', x.toFixed(1));
    c.line.setAttribute('opacity', '0.9');
  }
  c.dots.forEach((dot, k) => {
    const sr = c.cfg.series[k];
    const v = sr ? sr.values[i] : NaN;
    if (Number.isFinite(v)) {
      dot.setAttribute('cx', x.toFixed(1));
      dot.setAttribute('cy', c.geom.yOf(v).toFixed(1));
      dot.setAttribute('opacity', '1');
    } else {
      dot.setAttribute('opacity', '0');
    }
  });

  if (c.timeEl) {
    if (c.isCycle) {
      c.timeEl.textContent = `${Math.round((i / Math.max(1, c.n - 1)) * 100)}%`;
    } else {
      const fr = S.run.frames && S.run.frames[i];
      const t = fr ? (fr.t - S.run.t0) / 1000 : 0;
      c.timeEl.textContent = `${t.toFixed(2)}s`;
    }
  }
  c.vals.forEach((el) => {
    const sr = c.cfg.series[Number(el.dataset.s)];
    const v = sr ? sr.values[i] : NaN;
    el.textContent = Number.isFinite(v) ? v.toFixed(c.cfg.decimals) : '—';
  });
}

function attachChartEvents(svg) {
  if (!svg || !S.run.chart) return;
  const c = S.run.chart;

  const idxAt = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const vx = ((clientX - rect.left) / Math.max(1, rect.width)) * c.geom.w;
    return Math.round(clamp((vx - c.geom.padl) / c.geom.plotW, 0, 1) * (c.geom.n - 1));
  };
  const timeAt = (i) => {
    const fr = S.run.frames && S.run.frames[i];
    return fr ? fr.t - S.run.t0 : 0;
  };

  let dragging = false;
  const apply = (i, seek) => {
    setCursor(i);
    if (seek && !c.isCycle) seekTo(timeAt(i), true);
  };

  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') hovering = true;
    const i = idxAt(e.clientX);
    if (dragging) apply(i, true);
    else apply(i, false);
  });

  svg.addEventListener('pointerdown', (e) => {
    dragging = true;
    if (e.pointerType !== 'mouse') hovering = true;
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    apply(idxAt(e.clientX), true);
  });

  const end = (e) => {
    const wasDrag = dragging;
    dragging = false;
    if (e && e.pointerType && e.pointerType !== 'mouse' && wasDrag) {
      hovering = false;
      setCursor(S.run.idx);
    }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', () => {
    if (dragging) return;
    hovering = false;
    setCursor(S.run.idx);
  });
}

$$('.chart-tools .mini').forEach((b) => b.addEventListener('click', () => {
  S.run.chartMode = b.dataset.mode;
  renderChart();
}));

// ---------------------------------------------------------------- 结论
function renderSummary() {
  const r = S.run.result;
  const box = $('#run-summary');
  if (!r) { box.innerHTML = ''; return; }

  const q = r.quality;
  if (!q.sufficient) {
    // 连一个完整周期都没切出来：仍然把能量到的量给出来，而不是只留一句"做不了"
    const ang = S.run.angles || [];
    const pick = (fn) => {
      const arr = ang.map(fn).filter(Number.isFinite).sort((x, y) => x - y);
      return arr.length ? arr[Math.floor(arr.length / 2)] : NaN;
    };
    const kneeAvg = pick((x) => ((x.sides.left.kneeFlex + x.sides.right.kneeFlex) / 2));
    const trunkAvg = pick((x) => x.trunkLean);
    const peakKnee = (() => {
      const arr = ang.map((x) => Math.max(x.sides.left.kneeFlex, x.sides.right.kneeFlex)).filter(Number.isFinite);
      return arr.length ? Math.max(...arr) : NaN;
    })();

    box.innerHTML = `
      <div class="card">
        <div class="card-head"><h3>只测到片段，给不出完整评分</h3><span class="sub">需补拍</span></div>
        <div class="card-body">
          <div class="quick-row" style="margin-bottom:10px">
            <div class="quick"><span>识别帧数</span><b>${q.frames}</b><em>帧</em></div>
            <div class="quick"><span>全身可见率</span><b>${Math.round(q.coverage * 100)}</b><em>%</em></div>
            <div class="quick"><span>完整周期</span><b>${q.cycles}</b><em>个</em></div>
          </div>
          <p class="p-main">
            平均膝屈 ${f1(kneeAvg)}°、最大膝屈 ${f1(peakKnee)}°、躯干前倾 ${f1(trunkAvg)}°。
            这些是逐帧平均值，能看出大概形态，但步频、触地时间、跨步这些要靠连续周期才能算，所以没有给评分。
          </p>
          <p class="p-sub">
            ${q.coverage < 0.5
              ? '主要是人没有完整入镜：退后一点，让头顶到脚底都进画面。'
              : '常见原因是片段太短、人或镜头在移动、或者跑动方向与镜头不平行。'}
            建议重拍：连续 6–10 秒、全身入镜、镜头固定、侧面正对。
          </p>
          <button class="btn block sm" style="margin-top:10px" id="btn-retry-video">重新选择视频</button>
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

  const m = r.metrics;
  const quick = [
    ['步频', Number.isFinite(m.cadence) ? `${f1(m.cadence)}` : '—', 'spm'],
    ['触地时间', Number.isFinite(m.contactTimeMs) ? `${f1(m.contactTimeMs)}` : '—', 'ms'],
    ['垂直起伏', Number.isFinite(m.vertOscCm) ? `${f1(m.vertOscCm, 1)}` : '—', 'cm'],
  ];

  const warnStrip = q.limited
    ? `<div class="notice">${q.cycles} 个周期 · 可见率 ${Math.round(q.coverage * 100)}% · 建议复测</div>`
    : '';
  const obliqueStrip = q.oblique
    ? `<div class="notice">相机大约在 ${Number.isFinite(q.viewYawDeg) ? `${q.viewYawDeg}°` : '45°'} 的斜向：跨步与膝角已按夹角做投影校正，看趋势没问题；想要更准的绝对值，补拍一段标准侧面即可。</div>`
    : '';

  box.innerHTML = `
    ${warnStrip}${obliqueStrip}
    <div class="verdict">
      <div>
        <div class="num" style="color:${r.score >= 80 ? 'var(--good)' : r.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${f1(r.score)}<small>/100</small></div>
        <div class="lbl">跑姿评分</div>
      </div>
      <div>
        <h4>${esc(r.summary.headline)}</h4>
        <p>${r.faults.length ? `共发现 ${r.faults.length} 处可以调整的习惯，其中 ${r.faults.filter((x) => x.severity === 3).length} 处比较明显。` : '动作整体协调，没有发现明显问题。'}</p>
        ${S.run.prev ? `<button class="link-btn" id="btn-cmp-prev" style="margin:6px 0 0;padding:0">和上次并排对比 →</button>` : ''}
      </div>
    </div>

    <div class="quick-row">
      ${quick.map(([k, v, u]) => `<div class="quick"><span>${k}</span><b>${v}</b><em>${u}</em></div>`).join('')}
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
      <div class="card-body">${issues || '<p class="p-sub">没有发现明显问题，保持现在的节奏。</p>'}</div>
    </div>`;

  const cmpBtn = $('#btn-cmp-prev');
  if (cmpBtn) {
    cmpBtn.addEventListener('click', () => {
      const cur = fromRun(S.run, S.height);
      const prev = S.run.prev ? hydrate(S.run.prev) : null;
      if (!cur || !prev) { toast('上次记录的数据不足，去「记录」里选两次试试'); return; }
      openCompare(prev, cur, 'run');
    });
  }
}

function dismissOnboard() {
  try { localStorage.setItem('achen.onboarded', '1'); } catch (e) { /* ignore */ }
  const el = $('#onboard');
  if (el) el.remove();
}

function renderOnboard() {
  try {
    if (localStorage.getItem('achen.onboarded') === '1') return;
  } catch (e) { return; }
  if ($('#onboard')) return;
  const el = document.createElement('div');
  el.className = 'onboard';
  el.id = 'onboard';
  el.innerHTML = `
    <div class="ob-head">三步看到自己的跑姿</div>
    <ol class="ob-list">
      <li><b>选数据来源</b>：手机拍一段（6–10 秒、全身入镜），或先用「示例」看看效果</li>
      <li><b>查看动作</b>　点关节切换曲线，左右拖动曲线逐帧查看。</li>
      <li><b>生成报告</b>：底部「报告」里有左右腿对照、风险点和接下来怎么练</li>
    </ol>
    <button class="btn block sm" id="ob-ok">知道了</button>`;
  $('.source-card').prepend(el);
  const b = $('#ob-ok');
  if (b) b.addEventListener('click', dismissOnboard);
}

function renderEnvTip() {
  if (!IN_APP) return;
  const main = $('#main');
  if (!main || $('#env-tip')) return;
  const el = document.createElement('div');
  el.className = 'env-tip';
  el.id = 'env-tip';
  el.innerHTML = `<b>${IN_WECHAT ? '微信' : '当前'}内置浏览器打不开视频时，换成系统浏览器就好。</b>
    点右上角「⋯」→「在浏览器打开」，用 Safari 或 Chrome 再试；示例数据不受影响。`;
  main.insertBefore(el, main.firstChild);
}

/**
 * 把「打不开」翻译成具体原因 + 下一步。
 * 视频打不开有四五种完全不同的原因，笼统说一句「换一段」等于没说。
 */
function parseDiagnosis(message, codecInfo, detail, file) {
  const codecs = (codecInfo && codecInfo.codecs) || [];
  const brands = (codecInfo && codecInfo.brands) || [];
  const hevc = codecs.includes('hvc1') || codecs.includes('hev1');
  const prores = codecs.includes('ap4h') || brands.includes('ap4h');
  const meNum = Number(String((detail && detail.mediaError) || '').split(' ')[0]) || 0;
  const meName = {
    1: 'MEDIA_ERR_ABORTED',
    2: 'MEDIA_ERR_NETWORK',
    3: 'MEDIA_ERR_DECODE',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
  }[meNum] || '';

  let cause = '';
  let how = '';
  if (hevc && IN_APP) {
    cause = `这是 HEVC（iPhone 的「高效」格式），${IN_WECHAT ? '微信' : '应用'}内置浏览器基本放不了。`;
    how = `点右上角「⋯」→「在浏览器打开」，用 Safari 打开同一个链接，再选一次这段视频；不想折腾就用「拍摄视频」直接录。`;
  } else if (hevc) {
    cause = '这是 HEVC（iPhone 的「高效」格式），部分安卓和电脑浏览器不支持。';
    how = '优先用 Safari 打开；或把手机相机格式改成「兼容性最佳」后重拍；也可以直接「拍摄视频」。';
  } else if (prores) {
    cause = '这是 ProRes 格式（相机里的 Apple ProRes），体积大、手机浏览器基本解不了。';
    how = '在相册里分享/导出时选「兼容性最佳」转成 H.264，或直接用「拍摄视频」。';
  } else if (meNum === 3) {
    cause = '浏览器能认出这段视频，但解码失败了——常见于文件没下载完整，或在 iCloud 里还没落到本机。';
    how = '先在相册里把这段视频完整播放一遍（确保已下载），再回来选一次；或改用「拍摄视频」。';
  } else if (meNum === 4) {
    cause = '浏览器明确表示不支持这段视频的编码。';
    how = '换 Safari 打开，或把视频转成 H.264；最稳的还是「拍摄视频」。';
  } else if (/没识别到人/.test(message)) {
    cause = '视频能打开、也取到了画面，但画面里没有稳定的完整身体。';
    how = '让人全身入镜、距离 4–6 米、光线均匀；如果人很小或逆光，换一段再试。';
  } else if (/取不到画面/.test(message)) {
    cause = '视频能读出时长，但取不到画面——多半是解码被浏览器限制，或页面切到了后台。';
    how = '保持页面在前台重试；还不行就换 Safari，或改用「拍摄视频」。';
  } else if (/超时|太慢/.test(message)) {
    cause = '解码速度跟不上：视频太长、分辨率太高，或设备在省电模式。';
    how = '换一段 5–10 秒的片段；关闭省电模式；或直接用「拍摄视频」。';
  }

  const meta = [
    codecs[0] || (file && file.type) || '',
    detail && detail.size,
    detail && Number.isFinite(detail.duration) ? `${detail.duration.toFixed(1)}s` : '',
    detail && Number.isFinite(detail.readyState) ? `readyState ${detail.readyState}` : '',
    meName ? `${meName}(${meNum})` : '',
  ].filter(Boolean).join(' · ');

  return { cause, how, meta, meNum, codec: codecs[0] || '', isHevc: hevc };
}

/** 解析失败时给一张能直接操作的卡片，而不是只弹一句会消失的提示 */
function renderParseError(message, codecInfo, extra = {}) {
  const box = $('#run-summary');
  if (!box) return;
  const { detail, file } = extra;
  const d = parseDiagnosis(message, codecInfo, detail, file);

  // 微信 + iPhone 高效视频：这不是「再试一次」能解决的，直接给两条能走通的路
  if (IN_WECHAT && d.isHevc) {
    box.innerHTML = `
      <div class="card">
        <div class="card-head"><h3>微信里打不开这段视频</h3><span class="sub">HEVC 编码</span></div>
        <div class="card-body">
          <p class="p-main"><b>原因：</b>iPhone 默认用 HEVC（「高效」）录制，微信内置浏览器解不了这个编码，所以读不出时长和画面。换一段同类视频结果也一样。</p>
          <div class="path">
            <div class="path-h"><b>A · 换 Safari</b><em>最稳</em></div>
            <ol class="ob-list">
              <li>点右上角 <b>⋯</b> → <b>在浏览器打开</b></li>
              <li>在 Safari 里重新点「导入视频」，选同一段</li>
            </ol>
            <button class="btn primary block sm" id="err-copy-link">复制链接去 Safari</button>
          </div>
          <div class="path">
            <div class="path-h"><b>B · 留在微信里</b><em>不用切应用</em></div>
            <ol class="ob-list">
              <li>把视频发给「文件传输助手」，微信会转成兼容格式（别点「原视频」）</li>
              <li>长按这条视频 → <b>保存到相册</b></li>
              <li>回来点下面按钮，选相册里这个新副本</li>
            </ol>
            <button class="btn block sm" id="err-retry2">我已经转好了，重新选视频</button>
          </div>
          <p class="p-sub">以后想省事：iPhone「设置 → 相机 → 格式」选「兼容性最佳」，或用 App 里的「拍摄视频」。</p>
          ${d.meta ? `<p class="diag">技术信息：${esc(d.meta)}</p>` : ''}
          <button class="link-btn" id="err-copy" style="margin:10px 0 0;padding:0">复制诊断信息</button>
        </div>
      </div>`;
    const cl = $('#err-copy-link');
    if (cl) cl.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.origin + location.pathname);
        toast('链接已复制，粘贴到 Safari 地址栏即可', 3600);
      } catch (e) {
        toast('复制失败，请手动在 Safari 输入 achen4314.github.io/Running-World', 4200);
      }
    });
    const re = $('#err-retry2');
    if (re) re.addEventListener('click', () => $('#file-video').click());
    const cp = $('#err-copy');
    if (cp) cp.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText([
          '微信内置浏览器 + HEVC',
          d.meta,
          file ? `${file.name} ${(file.size / 1048576).toFixed(1)}MB` : '',
          navigator.userAgent,
          location.href,
        ].filter(Boolean).join('\n'));
        toast('诊断信息已复制');
      } catch (e) { toast('复制失败，可以截图这张卡片'); }
    });
    return;
  }

  const diagText = [
    d.cause || message,
    d.meta,
    file ? `${file.name} ${file.size ? `${(file.size / 1048576).toFixed(1)}MB` : ''}` : '',
    navigator.userAgent,
    location.href,
  ].filter(Boolean).join('\n');

  box.innerHTML = `
    <div class="card">
      <div class="card-head"><h3>这段视频没能打开</h3><span class="sub">解析失败</span></div>
      <div class="card-body">
        ${IN_APP ? `<p class="env-line">你正在${IN_WECHAT ? '微信' : '应用'}内置浏览器里打开，它对视频解析限制较多。点右上角「⋯」→「在浏览器打开」，用 Safari / Chrome 会正常很多。</p>` : ''}
        ${d.cause ? `<p class="env-line"><b style="display:inline">原因：</b>${esc(d.cause)}</p>` : ''}
        ${codecInfo && codecAdvice(codecInfo) ? `<p class="env-line">${esc(codecAdvice(codecInfo))}</p>` : ''}
        <p class="p-main">${esc(message)}</p>
        ${d.how ? `<p class="p-main" style="margin-top:8px"><b>怎么办：</b>${esc(d.how)}</p>` : ''}
        <p class="p-sub">
          可改用相机拍摄 6–10 秒。

        </p>
        ${d.meta ? `<p class="diag">技术信息：${esc(d.meta)}</p>` : ''}
        <div class="actions row" style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button class="btn sm" id="err-retry">换个视频</button>
          <button class="btn primary sm" id="err-camera">拍摄视频</button>
        </div>
        <button class="link-btn" id="err-copy" style="margin:10px 0 0;padding:0">复制诊断信息</button>
      </div>
    </div>`;
  const a = $('#err-retry');
  if (a) a.addEventListener('click', () => $('#file-video').click());
  const b = $('#err-camera');
  if (b) b.addEventListener('click', () => { startCam(); });
  const c = $('#err-copy');
  if (c) c.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(diagText);
      toast('诊断信息已复制，可以直接发给开发者');
    } catch (e) {
      toast('复制失败，可以截图这张卡片');
    }
  });
}

// ---------------------------------------------------------------- 摄入：相机 / 视频 / 文件
async function ensureKit(where) {
  const mod = await import('./io/poseSource.js');
  const kit = await mod.loadPoseKit(({ pct, phase }) => {
    showBusy(where, phase || '加载姿态模型', `已下载 ${pct}%，完成后会自动继续`, pct);
  });
  hideBusy(where);
  return { mod, kit };
}

function stopStream(){ S.stream?.stop(); }
function startCam(def=null){
  if(S.stream || abortCtl)return;
  pauseRun();testVideo.pause();S.test.playing=false;
  const front=(def?.view||S.view)==='frontal';
  const demo=def?TEST_DEMOS[def.id]({}):synthesizeGait({...DEMO_PRESETS[front?'optimalFrontal':'optimalSagittal'].params,heightCm:S.height}).frames;
  S.stream=capture({def,front,demo,closed:()=>{S.stream=null;},
    upload:()=>{S.pendingFor=def?'test':'run';$('#file-video').click();},
    feedback:def?(frames,aspect,count)=>{
      if(frames.length<16||!$('#speak').checked||!window.speechSynthesis)return count;
      const preview=analyzeTest(metricFrames(frames,aspect),{type:def.id,view:def.view,heightCm:S.height});
      const n=preview.reps?.length??preview.metrics?.find(m=>m.key==='reps')?.value;
      if(!(n>count))return count;
      const msg=new SpeechSynthesisUtterance(String(n));msg.lang='zh-CN';
      window.speechSynthesis.speak(msg);return n;
    }:null,
    accept:({frames,url,fps,aspect,reps,quality})=>{
      if(def){
        S.test.source='camera';
        $$('#test-src-row .chip-btn').forEach(b=>b.classList.toggle('active',b.dataset.tsrc==='camera'));
        loadTestFrames(frames,def,url,null,aspect,reps,quality);
      }else{
        setActiveSrc('camera');
        loadRunFrames(frames,{label:'现场拍摄',source:'camera',fps,aspect,mediaUrl:url,mediaKind:'video'});
      }
    }
  });
}

$('#file-video').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  e.target.value = '';
  if(abortCtl)return;
  const forTest = S.pendingFor === 'test' && S.page==='test';
  const selectedTest=S.test.active;
  if(forTest)S.test.playing=false;
  S.pendingFor = 'run';
  const where = forTest ? 'test' : 'run';
  if (!forTest) S.run.busy = true;
  abortCtl = new AbortController();
  const controller=abortCtl;const signal = controller.signal;
  let parseMode = 'play';
  let codecInfo = null;
  try {
    // 先看文件头：失败时才知道是 HEVC / ProRes / H.264，才能给对建议
    codecInfo = await sniffVideoCodec(f).catch(() => null);
    showBusy(where, '准备模型', '加载中', 0);
    const { mod, kit } = await ensureKit(where);


    const runOnce = (startSec) => {
      parseMode = 'play';
      return mod.analyzeVideoFile(f, document.createElement('video'), kit, {
        maxSeconds: forTest ? 30 : 10,
        uniform: !forTest,
        stepFps: 30,
        signal,
        startSec,
        // 内置浏览器（尤其微信）解 HEVC 是必失败，别让它干等 21 秒
        metadataMs: IN_APP ? 4200 : 7000,
        attempts: IN_APP ? 2 : 3,
        onMode: (mode) => { if (mode === 'seek') parseMode = 'seek'; },
        onProgress: (p) => showBusy(where, '正在解析视频',
          `${Math.round(p * 100)}%${parseMode === 'seek' ? ' · 备用方式' : ''} · 保持页面在前台`, p),
      });
    };

    showBusy(where, '正在解析视频', '正在提取关键点', 0);
    setBusyCancel(where, true);
    let res = await runOnce(0);
    setBusyCancel(where, false);
    hideBusy(where);
    S.run.busy = false;
    abortCtl = null;

    if (res.frames.length < 15) {
      URL.revokeObjectURL(res.url);
      toast(res.frames.length === 0
        ? '没取到画面：请让页面保持在前台，或用「拍摄」直接录一段'
        : '视频里没识别到完整身体', 4200);
      if (!forTest) setActiveSrc(S.run.source);
      return;
    }

    if (forTest) {
      if($('#test-detail').hidden || S.test.active!==selectedTest || S.page!=="test") { URL.revokeObjectURL(res.url); return; }
      const def = TESTS.find((t) => t.id === S.test.active) || TESTS[0];
      $$('#test-src-row .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.tsrc === 'video'));
      S.test.source = 'video';
      loadTestFrames(res.frames, def, res.url,null,res.aspect);
      if(res.videoDurationMs>res.durationMs+100)toast('已分析前 30 秒');
      return;
    }

    setActiveSrc('video');
    let result = loadRunFrames(res.frames, {
      label: f.name, source: 'video', fps: res.sampledFps||30, aspect:res.aspect, mediaUrl: res.url, mediaKind: 'video', noSave: true,
    });

    // 开头是准备动作 / 中间才跑起来时，前 10 秒可能切不出完整步态。
    // 这时跳过前半段再解析一次，比让用户自己剪视频友好。
    if (!result.quality.sufficient && res.videoDurationMs > res.durationMs + 2500) {
      const start = Math.max(1.5, Math.min(res.videoDurationMs * 0.4, res.videoDurationMs - 6000) / 1000);
      abortCtl = controller;setBusyCancel(where,true);
      showBusy(where, '换个起点再试', `从第 ${Math.round(start)} 秒开始`, 0.1);
      try {
        const res2 = await runOnce(start);
        hideBusy(where);
        if (res2.frames.length >= 15) {
          const probe = analyzeSession(metricFrames(smoothFrames(normalizeFrames(res2.frames)).frames,res2.aspect), {
            view: S.view, heightCm: S.height, source: 'video', smooth: false,
          });
          if (probe.quality.sufficient) {
            res = res2;
            result = loadRunFrames(res2.frames, {
              label: f.name, source: 'video', fps: res2.sampledFps||30, aspect:res2.aspect, mediaUrl: res2.url, mediaKind: 'video', noSave: true,
            });
            toast(`已从第 ${Math.round(start)} 秒开始分析`, 3600);
          }
        }
        if(res!==res2)URL.revokeObjectURL(res2.url);
      } catch (e2) {
        hideBusy(where);
        if (String(e2 && e2.message || '').includes('已取消')) throw e2;
      } finally {
        setBusyCancel(where,false);abortCtl = null;
      }
    }

    saveHistory();
    renderSummary();
    if (res.sampledFps && res.sampledFps < 12) {
      toast(`设备解析较慢（约 ${Math.round(res.sampledFps)} 帧/秒），步频与触地时间可能有偏差`, 4600);
    } else if (!result.quality.sufficient) {
      toast('有效周期或可见率不足，仅展示角度', 3600);
    } else {
      toast('分析完成');
    }
  } catch (err) {
    setBusyCancel(where, false);
    hideBusy(where);
    S.run.busy = false;
    abortCtl = null;
    const msg = String(err && err.message || '');
    if (msg.includes('已取消')) {
      toast('已取消', 1800);
    } else if (forTest) {
      toast(msg || '视频解析失败', 3600);
    } else {
      setActiveSrc(S.run.source);
      renderParseError(msg || '换一段视频试试', codecInfo, {
        detail: err && err.detail,
        file: f,
      });
      toast('没能打开这段视频', 2200);
    }
  }
});

$('#file-pose').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  e.target.value = '';
  try {
    const text = await f.text();
    const parsed = parsePoseFile(text, f.name);
    S.view = parsed.view;
    renderFields();
    setActiveSrc('import');
    loadRunFrames(parsed.frames, { label: f.name, source: 'import', fps: parsed.meta.fps, mediaUrl: null, mediaKind: null });
    toast('分析完成');
  } catch (err) {
    toast(err.message || '文件无法识别', 3600);
    setActiveSrc(S.run.source);
  }
});

// ---------------------------------------------------------------- 测试板块
function renderTestList() {
  const cards=TESTS.map((t, i) => {
    const done = S.done[t.id];
    return `<button class="test-card" data-test="${t.id}">
      <span class="test-mark">${pixel(i)}<span>${t.view==="frontal"?"正面":"侧面"} · ${t.duration} 秒</span></span>
      <h4>${t.name}</h4>
      <p>${t.desc}</p>
      <div class="state ${done ? 'done' : ''}">${done ? `${done.score.toFixed(0)} 分 · ${done.levelText}` : '未测试'}</div>
    </button>`;
  });
  $('#test-grid').innerHTML=cards.slice(0,4).join('');
  $('#strength-list').innerHTML='<div class="page-head"><h2>力量分析</h2><p>哑铃动作支持逐次查看肘角、节奏和手腕轨迹。</p></div><div class="test-grid">'+cards.slice(4).join('')+'</div>';
  $$('.test-card').forEach((c) => c.addEventListener('click', () => openTest(c.dataset.test)));

  const doneCount = Object.keys(S.done).length;
  const card = $('#test-summary-card');
  card.style.display = doneCount ? 'block' : 'none';
  card.innerHTML = `
    <div class="card-head"><h3>测试汇总</h3><span class="sub">已测 ${doneCount}/${TESTS.length}</span></div>
    <div class="card-body">
      ${TESTS.filter((t) => S.done[t.id]).map((t) => `
        <div class="sum-row">
          <span class="sc" style="color:${S.done[t.id].score >= 85 ? 'var(--good)' : S.done[t.id].score >= 70 ? 'var(--warn)' : 'var(--bad)'}">${S.done[t.id].score.toFixed(0)}</span>
          <span class="nm">${t.name}</span>
          <span class="lv">${S.done[t.id].levelText}</span>
        </div>`).join('')}
      <button class="btn primary block sm" style="margin-top:12px" id="btn-test-report">查看完整报告</button>
    </div>`;
  const btn = $('#btn-test-report');
  if (btn) btn.addEventListener('click', () => {go('report'); renderReport(null,true);});
}

$('#plate-open').onclick=()=>$('#plate-file').click();
$('#plate-file').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)reviewPlate(file);};
function openTest(id,replay=null) {
  $('#plate-open').hidden=id!=='backSquat';
  const def = TESTS.find((t) => t.id === id);
  if (!def) return;
  S.test.active = id;
  $('#speak').checked=localStorage.getItem('achen.speak')==='1';
  S.test.source = 'demo';
  S.test.result = null;
  $('#test-list').hidden = true;
  $('#test-detail').hidden = false;
  $('#test-title').textContent = def.name;
  $('#test-cue').textContent = id==='backSquat'?'杠铃片遮挡身体时，选「杠铃片计次」。':def.cue;
  $$('#test-src-row .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.tsrc === 'demo'));
  $('#test-result').innerHTML = '';
  if(replay) {
    S.test.source='history';
    $$('#test-src-row .chip-btn').forEach(b=>b.classList.remove('active'));
    loadTestFrames(replay.frames,def,null,replay);
  } else runTestDemo(id);
  window.scrollTo({top:0,behavior:"instant"});
}

$('#test-back').addEventListener('click', () => {
  abortCtl?.abort(); testVideo.pause(); S.test.playing=false; stopStream();
  S.test.active=null;
  S.test.bench?.stop();
  $('#test-list').hidden = false;
  $('#test-detail').hidden = true;
  renderTestList();
});

$$('#test-src-row .chip-btn').forEach(b=>b.addEventListener('click',()=>{
  if(b.dataset.tsrc==='camera')return startCam(TESTS.find(t=>t.id===S.test.active));
  if(b.dataset.tsrc==='video'){S.pendingFor='test';return;}
  $$('#test-src-row .chip-btn').forEach(x=>x.classList.toggle('active',x===b));
  runTestDemo(S.test.active);
}));
$('#speak').onchange=e=>localStorage.setItem('achen.speak',e.target.checked?'1':'0');
function runTestDemo(id) {
  S.test.source='demo';
  const def = TESTS.find((t) => t.id === id);
  if (!def) return;
  const frames = TEST_DEMOS[id]({});
  loadTestFrames(frames, def, null);
}

function loadTestFrames(frames, def, mediaUrl, replay = null, aspect=replay?.aspect||1, speeds=replay?.speeds||[],captureQuality=null) {
  const norm = normalizeFrames(frames);
  const t = S.test;
  t.bench?.stop();t.bench=null;
  t.frames = norm;
  t.fit = fitOf(norm);
  t.idx = 0;
  t.tMs = 0;
  t.playing = true;
  if(t.mediaUrl && t.mediaUrl!==mediaUrl) URL.revokeObjectURL(t.mediaUrl);
  t.mediaUrl = mediaUrl || null;
  t.durMs = Math.max(1, norm[norm.length - 1].t - norm[0].t);

  if (mediaUrl) {
    testVideo.pause();
    testVideo.loop = false;
    testVideo.onloadedmetadata=()=>{applyStageAspect('test',testVideo);$('#speed').onchange();};
    testVideo.src = mediaUrl;
    testVideo.muted = true;
    testVideo.playsInline = true;
    testVideo.classList.remove('visible');
  } else {
    testVideo.classList.remove('visible');
    testVideo.removeAttribute('src');
    testVideo.load();
    applyStageAspect('test', null);
  }

  const r = replay?.result || analyzeTest(metricFrames(norm,aspect), { type: def.id, view: def.view, heightCm: S.height });
  t.result = r;
  if (t.source !== 'demo' && !replay && r.valid!==false) {
    const row = {aspect,speeds,source:t.source,capture:captureQuality,kind:'test',type:def.id,view:def.view,label:def.name,id:newId(),at:Date.now(),height:S.height,frames:archive.pack(norm),result:r,score:r.score,version:2};
    remember(row);
  }
  $('#test-badge').textContent = `${t.source==='demo'?'示例 · ':replay?'历史 · ':''}${def.name} · ${def.view === 'frontal' ? '正面' : '侧面'}`;
  renderTestResult(r, def);
  t.bench=bench(t,testVideo,$('#test-canvas'),$('#test-result'),toast,drawTest);
  if(t.bench){
    const weight=$('.bench input');
    const row=replay||sessions.find(x=>x.result===r);
    weight.value=row?.weight??'';
    weight.onchange=async()=>{
      if(!weight.checkValidity())return weight.reportValidity();
      if(!row)return toast('示例负重仅用于导出');
      row.weight=Number(weight.value)||null;
      try{await archive.put([row]);toast('本组负重已保存');}catch{toast('负重保存失败');}
    };
  }
  if(speeds.length){
    const note=document.createElement('p');note.className='velocity-result';
    note.textContent=speedText(speeds);
    const csv=document.createElement('button');
    csv.className='btn sm';csv.textContent='导出测速 CSV';
    const measurement = replay || sessions.find(x=>x.result===r) || {speeds};
    csv.onclick=()=>{
      const header='序号,行程米,上升秒,垂直均速米每秒,起点毫秒,终点毫秒,有效帧率,片径厘米,直径像素,参考均速,差值,参考设备';
      const rows=speeds.map((rep,i)=>{
        const ref=measurement.reference?.values[i];
        const values=[i+1,rep.distance,rep.seconds,rep.speed,rep.startMs,rep.endMs,rep.fps,
          rep.diameterCm,rep.radiusPx*2||'',ref,ref?rep.speed-ref:''];
        return [...values.map(x=>Number.isFinite(x)?x:''),measurement.reference?.device||''].join(',');
      });
      downloadFile('垂直速度估算.csv','\ufeff'+[header,...rows].join('\n'),'text/csv');
    };
    note.append(document.createElement('br'),csv);
    $('#test-result').prepend(note);
    velocityPanel($('#test-result'),speeds,measurement,measurement.id?archive.put:null,toast);
  }
  const logRow=replay||sessions.find(x=>x.result===r);
  if(logRow)recordSet($('#test-result'),logRow,sessions,{go,toast,again:()=>startCam(def),
    writeWeight:async(row,weight)=>{await archive.put([{...row,weight}]);row.weight=weight},
    ask:row=>go('coach',{context:{recordId:row.id}})});
  startTestLoop();
  renderTestList();
  if (mediaUrl) testVideo.play().catch(() => {});
}

$('#speed').onchange=()=>{testVideo.playbackRate=Number($('#speed').value);};
testVideo.addEventListener('seeked',()=>{if(!S.test.playing && S.page==='test')drawTest();});
let testRaf = 0;
let testLast = 0;
function startTestLoop() {
  if (testRaf) return;
  testLast = performance.now();
  const loop = (now) => {
    testRaf = requestAnimationFrame(loop);
    const dt = Math.min(120, now - testLast);
    testLast = now;
    const t = S.test;
    if (S.page !== 'test' || !t.frames || !t.playing) return;
    if (t.mediaUrl && videoReady(testVideo)) {
      t.tMs = clamp(testVideo.currentTime * 1000-t.frames[0].t, 0, t.durMs);
      if (t.tMs >= t.durMs - 20 || testVideo.ended) {
        testVideo.currentTime = t.frames[0].t/1000;
        testVideo.play().catch(()=>{});
        t.tMs = 0;
      }
      t.idx = testFrame(t);
    } else {
      t.tMs = (t.tMs + dt*Number($('#speed').value)) % t.durMs;
      t.idx = testFrame(t);
    }
    drawTest();
  };
  testRaf = requestAnimationFrame(loop);
}

function testFrame(t){
  let a=0,b=t.frames.length-1;
  while(a<b){const m=(a+b+1)>>1;if(t.frames[m].t-t.frames[0].t<=t.tMs)a=m;else b=m-1;}
  return a;
}
function drawTest() {
  const t = S.test;
  if (!t.frames) return;
  const i = clamp(t.idx, 0, t.frames.length - 1);
  const useVideo = !!t.mediaUrl && videoReady(testVideo);
  const lift=Array.isArray(t.result?.reps)?t.result:null;
  if(lift && $('#arm-now')){
    $('#arm-now').textContent=lift.chart.series.map(a=>a.label+' '+f1(a.values[i])+'°').join(' · ');
    $$('.reps button').forEach((b,k)=>b.classList.toggle('current',i>=lift.reps[k].start&&i<=lift.reps[k].end));
  }
  testRenderer.draw(t.frames[i], {
    coach:t.source==='demo'?{frames:t.frames,ms:t.tMs,id:t.active,front:TESTS.find(d=>d.id===t.active)?.view==='frontal'}:null,
    trail:lift?t.frames.slice(Math.max(0,i-20),i+1).map(f=>f.lm[15+lift.side]).filter(p=>p.v>.35):null,
    video: useVideo ? testVideo : null,
    fit: t.fit,
    grid: !useVideo,
    groundY: useVideo ? null : 0.9,
    comVertical: !useVideo,
    highlightStance: false,
  });
  t.cursor?.(i);
  t.bench?.draw(i);
  $('#test-play').setAttribute('aria-label',t.playing?'暂停':'播放');
  $('#test-play path').setAttribute('d',t.playing?'M2 1h3v10H2zM7 1h3v10H7z':'M2 1l9 5-9 5z');
  $('#test-time').textContent = `${(t.tMs / 1000).toFixed(1)}s`;
  if (document.activeElement !== $('#test-scrub')) {
    $('#test-scrub').value = String(Math.round((t.tMs / t.durMs) * 1000));
  }
}

$('#test-play').addEventListener('click', () => {
  const t = S.test;
  t.playing = !t.playing; drawTest();
  if (t.mediaUrl) { if (t.playing) testVideo.play().catch(() => {}); else testVideo.pause(); }
});
$('#test-scrub').addEventListener('input', (e) => {
  const t = S.test;
  if (!t.frames) return;
  t.playing = false;
  if (t.mediaUrl) testVideo.pause();
  t.tMs = (Number(e.target.value) / 1000) * t.durMs;
  t.idx = testFrame(t);
  if (t.mediaUrl && videoReady(testVideo)) {
    try { testVideo.currentTime = (t.tMs+t.frames[0].t) / 1000; } catch (err) { /* ignore */ }
  }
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
      <div><h4>${esc(r.name)}</h4><p>${esc(r.summary)}</p></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${esc(r.chart.title)}</h3><span class="sub">${esc(r.chart.unit)}</span></div>
      <div class="chart-wrap"><div id="test-chart"></div></div>
      <div class="legend">${r.chart.series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
    </div>

    <div class="card">
      <div class="card-head"><h3>各项指标</h3></div>
      <div class="joint-grid card-body">
        ${r.metrics.map((m) => `
          <div class="joint ${m.level}">
            <div class="n"><span>${m.label}</span><span>${m.ref}</span></div>
            <div class="v">${f1(m.value, 1)}<small> ${m.unit}</small></div>
            <div class="d">${m.note}</div>
          </div>`).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${Array.isArray(r.reps)?"如何计算":"可能的原因"}</h3></div>
      <div class="card-body"><p class="p-main">${esc(r.cause)}</p></div>
    </div>

    <div class="actions">
      <button class="btn primary block" id="test-to-report"${S.test.source==='demo'||r.valid===false?'hidden':''}>查看测试报告</button>
      <button class="btn ghost block" id="test-retry">重新测量</button>
    </div>`;

  const box = $('#test-chart');
  const jump = i => {
    const t=S.test;
    if (!t.frames?.[i]) return;
    t.playing=false;
    t.idx=i;
    t.tMs=t.frames[i].t-t.frames[0].t;
    if(t.mediaUrl){
      testVideo.pause();
      if(videoReady(testVideo))testVideo.currentTime=t.frames[i].t/1000;
    }
    drawTest();
  };
  if(Array.isArray(r.reps)){
    const panel=document.createElement('div');
    panel.className='card panel reps';
    panel.innerHTML='<div class="flex"><b>逐次回放</b><span id="arm-now"></span></div><small>次数　去程 / 停留 / 回程（秒）　幅度分</small>'+
    r.reps.map((rep,k)=>`<button data-rep="${k}"><b>${k+1}</b><span>${[rep.up,rep.hold,rep.down].map(x=>x.toFixed(2)).join(' / ')}</span><strong>${rep.score}</strong></button>`).join('');
    box.closest('.card').after(panel);
    panel.querySelectorAll('button').forEach(b=>b.onclick=()=>jump(r.reps[Number(b.dataset.rep)].peak));
    rhythmPanel(panel,r.reps,jump);
  }
  if (box) {
    const w = Math.max(280, Math.round(box.clientWidth || 320));
    box.innerHTML = lineChart({
      width: w,
      height: 176,
      series: r.chart.series,
      band: r.chart.band ? { lo: r.chart.band[0], hi: r.chart.band[1] } : null,
      xLabels: ['0', '1/4', '1/2', '3/4', '结束'],
      yUnit: r.chart.unit,
      minRange: 6,
      interactive:true,
    });
    S.test.cursor=testCursor(box,r.chart,S.test.frames,jump);
  }

  $('#test-to-report').onclick=()=>{go('report'); renderReport(r);};
  $('#test-retry').onclick=()=>$('#test-src-row [data-tsrc=camera]').click();
}

// ---------------------------------------------------------------- 报告
function buildCtx() {
  const run = S.run.result?.quality.sufficient ? S.run.result : null;
  const demo = run?.source === 'demo';
  const now = new Date(run ? S.run.at : Date.now());
  const tests = {};
  if (!demo) for (const row of sessions) {
    if (row.kind==='test' && (!run || day(row.at)===day(S.run.at)) && !tests[row.type]) tests[row.type]=row.result;
  }
  return {
    run, prev: run && !demo ? S.run.prev : null, tests,
    height: S.run.saved?.height || S.height,
    dateStr: `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  };
}

function renderReport(test=null,testsOnly=false) {
  const ctx = test ? {run:null,tests:{[test.type]:test},height:S.height,dateStr:new Date(test.createdAt).toLocaleString('zh-CN')} : buildCtx();
  if(testsOnly){ctx.run=null;ctx.prev=null;ctx.tests=S.done;ctx.dateStr='各项最近一次测试';}
  // 报告里的曲线按实际容器宽度渲染，窄屏上文字才不会被缩到看不清
  const rw = $('#report-body') ? $('#report-body').clientWidth : 0;
  ctx.chartWidth = rw > 0 ? Math.max(280, Math.round(rw) - 36) : 620;
  const hasAny = ctx.run || Object.keys(ctx.tests).length;
  $('#report-sub').textContent = ctx.run?.source==='demo' ? '示例报告' : hasAny ? (ctx.run?'跑步与同日动作测试 · 本机数据':'动作测试 · 本机数据') : '先做一次分析吧';
  $('#report-body').innerHTML = reportHTML(ctx);
  paired($('#paired'),loadHistory(),ctx.run,v=>{go('run');S.view=v;renderFields(); S.pendingFor='run';$('#file-video').click();});
  if(hasAny&&ctx.run?.source!=='demo'){
    const coach=document.createElement('button');
    coach.className='btn rw-coach-link';coach.textContent='请教练解读';
    coach.onclick=()=>go('coach',{context:{recordId:ctx.run?S.run.saved?.id:sessions.find(x=>x.result===(test||Object.values(ctx.tests)[0]))?.id}});
    $('#report-body').prepend(coach);
  }
  const print = $('#btn-print');
  if (print) print.addEventListener('click', () => window.print());
  const md = $('#btn-md');
  if (md) md.addEventListener('click', () => {
    downloadFile(timestampName('achen-running-report', 'md'), reportMarkdown(ctx), 'text/markdown');
    toast('已导出文字版');
  });
  const share = $('#btn-share-card');
  if (share) {share.hidden=!ctx.run;share.addEventListener('click', openShareCard);}
  const cmp = $('#btn-cmp-report');
  if (cmp) {
    cmp.addEventListener('click', () => {
      const prev = hydrate(ctx.prev);
      const cur = fromRun(S.run, S.height);
      if (!prev || !cur) { toast('记录数据不足，去「记录」里选两次试试'); return; }
      openCompare(prev, cur, 'report');
    });
  }
}

$('#btn-quick-report').addEventListener('click', () => go('report'));
$('#run-to-report').addEventListener('click', () => {
  if (!S.run.result) { toast('先做一次跑步分析'); return; }
  go('report',{demo:true});
});

// ---------------------------------------------------------------- 两次对比
function demoSide(key) {
  const preset = DEMO_PRESETS[key] || DEMO_PRESETS.faultySagittal;
  const { frames } = synthesizeGait({ ...preset.params, heightCm: S.height });
  const norm = smoothFrames(normalizeFrames(frames)).frames;
  const result = analyzeSession(norm, {
    view: preset.params.view, heightCm: S.height, source: 'demo', smooth: false,
  });
  return {
    rec: {
      id: `demo:${key}`, at: Date.now(), label: preset.name,
      view: preset.params.view, score: result.score, height: S.height,
    },
    frames: norm,
    result,
    fit: bodyFit(norm),
  };
}

function openCompare(a, b, ret = 'me') {
  const c = S.cmp;
  c.a = a || null;
  c.b = b || null;
  c.phase = 0;
  c.playing = false;
  c.ret = ret === 'compare' ? 'me' : ret;
  go('compare');
}

function defaultCompare() {
  const list = loadHistory();
  if (list.length >= 2) {
    const a = hydrate(list[1]);
    const b = hydrate(list[0]);
    if (a && b) { openCompare(a, b, 'me'); return; }
  }
  openCompare(demoSide('faultySagittal'), demoSide('optimalSagittal'), 'me');
  if (list.length < 2) toast('记录还不够两次，先用示例看对比', 2800);
  else toast('这两条记录缺少关键点数据，先用示例演示；新做的分析都带数据', 3600);
}

function pickCompareSide(which) {
  // 旧版本只存了分数、没存关键点，这类记录无法并排画骨骼，直接不出现在列表里
  const usable = loadHistory().filter((r) => Array.isArray(r.frames) && r.frames.length >= 15);
  const rows = usable.map((r) => ({
    label: `${dateOf(r.at)} · ${r.label || '分析'}`,
    desc: `${f1(r.score)} 分`,
    onTap: () => {
      const side = hydrate(r);
      if (!side) { closeSheet(); toast('这条记录的数据不足'); return; }
      applyCompareSide(which, side);
    },
  }));
  if (!usable.length) {
    rows.push({ label: '还没有带关键点的记录', desc: '先做一次分析', onTap: closeSheet });
  }
  rows.push({ label: '示例 · 典型错误跑姿', desc: '对比用', onTap: () => applyCompareSide(which, demoSide('faultySagittal')) });
  rows.push({ label: '示例 · 优化后跑姿', desc: '对比用', onTap: () => applyCompareSide(which, demoSide('optimalSagittal')) });
  openSheet(which === 'a' ? '选择 A（之前）' : '选择 B（之后）', rows);
}

function applyCompareSide(which, side) {
  const c = S.cmp;
  const other = which === 'a' ? c.b : c.a;
  if (other && side.rec.id === other.rec.id) {
    closeSheet();
    toast('两边不能选同一次分析');
    return;
  }
  if (which === 'a') c.a = side; else c.b = side;
  closeSheet();
  renderCompare();
}

function cmpStop() {
  const c = S.cmp;
  if (c.raf) cancelAnimationFrame(c.raf);
  c.raf = 0;
  c.playing = false;
  const btn = $('#cmp-play');
  if (btn) btn.textContent = '播放';
}

function drawCompareSide(side, renderer) {
  const i = frameIndexAt(side, S.cmp.phase);
  const fr = side.frames[i];
  if (!fr) return;
  const st = cmpStanceAt(side, i);
  const ps = (side.result.load && side.result.load.perSide) || {};
  renderer.draw(fr, {
    coach:String(side.rec?.id).startsWith('demo:')?{frames:side.frames,ms:fr.t-side.frames[0].t,front:side.rec.view==='frontal'}:null,
    fit: side.fit,
    stanceSide: st ? st.side : null,
    sideLoad: { left: ps.left && ps.left.kli, right: ps.right && ps.right.kli },
    comVertical: true,
    highlightStance: false,
  });
}

function drawCompare() {
  const c = S.cmp;
  if (!c.a || !c.b) return;
  drawCompareSide(c.a, cmpRendererA);
  drawCompareSide(c.b, cmpRendererB);
  const txt = $('#cmp-phase-txt');
  if (txt) txt.textContent = `${Math.round(c.phase)}%`;
}

function renderCompare() {
  const c = S.cmp;
  const slot = (s, tag) => {
    if (!s) return '<b>选择一次分析</b><span class="d">从记录里选，或先用示例</span><span class="pick">选择</span>';
    const isCur = s.rec.id === '__current';
    const isDemo = String(s.rec.id).startsWith('demo:');
    return `<b>${tag} · ${esc(stampOf(s.rec.at))}</b>
      <span class="d">${esc(s.rec.label || '分析')}${isCur ? ' · 本次' : isDemo ? ' · 示例' : ''}</span>
      <span class="d">${f1(s.result.score)} 分 · 膝负荷 ${f1(s.result.load.kli)}</span>
      <span class="pick">更换</span>`;
  };
  $('#cmp-slot-a').innerHTML = slot(c.a, 'A');
  $('#cmp-slot-b').innerHTML = slot(c.b, 'B');

  if (!c.a || !c.b) {
    $('#cmp-sub').textContent = '同一相位，左右同屏';
    $('#cmp-chart-title').textContent = '膝关节屈曲角';
    $('#cmp-chart').innerHTML = '<div class="empty" style="margin:12px">先选两次记录，或直接用示例看效果</div>';
    $('#cmp-legend').innerHTML = '';
    $('#cmp-diff').innerHTML = '';
    $('#cmp-tag-a').textContent = '';
    $('#cmp-tag-b').textContent = '';
    return;
  }

  const viewTag = (s) => `${viewText(s.result.view)}${s.result.view === 'oblique' && Number.isFinite(s.result.quality.viewYawDeg) ? ` ${s.result.quality.viewYawDeg}°` : ''}`;
  $('#cmp-sub').textContent = `${stampOf(c.a.rec.at)} → ${stampOf(c.b.rec.at)} · 同一相位看骨骼与曲线`;
  $('#cmp-tag-a').innerHTML = `<b>A</b>${esc(viewTag(c.a))}`;
  $('#cmp-tag-b').innerHTML = `<b>B</b>${esc(viewTag(c.b))}`;

  const box = $('#cmp-chart');
  const ch = chartFor(c.a, c.b, c.joint, Math.max(280, Math.round(box.clientWidth || 320)));
  $('#cmp-chart-title').textContent = ch.title;
  box.innerHTML = ch.empty ? `<div class="empty" style="margin:12px">${esc(ch.empty)}</div>` : ch.svg;
  $('#cmp-legend').innerHTML = ch.empty ? '' : `
    <span><i style="background:#8e96a3"></i>A · ${dateOf(c.a.rec.at)}</span>
    <span><i style="background:#2f6df0"></i>B · ${dateOf(c.b.rec.at)}</span>
    ${c.joint === 'knee' ? '<span><i class="band-swatch"></i>参考区间</span>' : ''}
    <span class="legend-hint">双侧中位数曲线</span>`;
  $$('.chart-tools [data-cj]').forEach((b) => b.classList.toggle('on', b.dataset.cj === c.joint));

  $('#cmp-diff').innerHTML = diffBlock(c.a, c.b);

  drawCompare();
  // 切页时 ResizeObserver 会在首帧之后才把画布尺寸从 1×1 改过来（并清空），
  // 所以这里补两次重绘：一次紧跟布局，一次等尺寸稳定。
  const redraw = () => {
    cmpRendererA.resize();
    cmpRendererB.resize();
    drawCompare();
  };
  requestAnimationFrame(redraw);
  setTimeout(redraw, 160);
}

['a', 'b'].forEach((w) => {
  const el = $(`#cmp-slot-${w}`);
  if (el) el.addEventListener('click', () => pickCompareSide(w));
});
$('#cmp-back').addEventListener('click', () => go(S.cmp.ret || 'me'));
$('#cmp-to-report').addEventListener('click', () => go('report'));
$('#cmp-play').addEventListener('click', () => {
  const c = S.cmp;
  if (!c.a || !c.b) { toast('先选两次记录'); return; }
  if (c.playing) { cmpStop(); return; }
  c.playing = true;
  c.last = performance.now();
  $('#cmp-play').textContent = '暂停';
  const tick = (now) => {
    if (!c.playing || S.page !== 'compare') { c.raf = 0; return; }
    const dt = Math.min(90, now - c.last);
    c.last = now;
    c.phase = (c.phase + (dt / 1000) * 66.7) % 100; // 1.5 秒一个步态周期
    const sl = $('#cmp-phase');
    if (sl) sl.value = String(Math.round(c.phase));
    drawCompare();
    c.raf = requestAnimationFrame(tick);
  };
  c.raf = requestAnimationFrame(tick);
});
$('#cmp-phase').addEventListener('input', (e) => {
  cmpStop();
  S.cmp.phase = Number(e.target.value) || 0;
  drawCompare();
});
$$('.chart-tools [data-cj]').forEach((b) => b.addEventListener('click', () => {
  S.cmp.joint = b.dataset.cj;
  renderCompare();
}));

// ---------------------------------------------------------------- 分享卡片
let shareBlob = null;
let shareUrl = null;

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出图片失败'))), 'image/png');
  });
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 900);
}

async function openShareCard() {
  const r = S.run.result;
  if (!r || !r.quality.sufficient) {
    toast('先做一次能算分的跑步分析');
    return;
  }
  try {
    const canvas = buildShareCard({
      result: r,
      frames: S.run.frames,
      fit: S.run.fit,
      dateStr: (r.source==="demo" ? "示例数据 · " : "") + new Date(S.run.at).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }),
    });
    shareBlob = await canvasToBlob(canvas);
    if (shareUrl) URL.revokeObjectURL(shareUrl);
    shareUrl = URL.createObjectURL(shareBlob);
    $('#share-img').src = shareUrl;
    $('#share-view').hidden = false;
    let canShare = false;
    try {
      const file = new File([shareBlob], 'achen-running.png', { type: 'image/png' });
      canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    } catch (e) { canShare = false; }
    $('#share-share').hidden = !canShare;
  } catch (e) {
    toast('生成图片失败，可以先用「存为 PDF」', 3200);
  }
}

$('#run-share').addEventListener('click', openShareCard);
$('#share-close').addEventListener('click', () => { $('#share-view').hidden = true; });
$('#share-view').addEventListener('click', (e) => {
  if (e.target === $('#share-view')) $('#share-view').hidden = true;
});
$('#share-save').addEventListener('click', () => {
  if (!shareBlob) return;
  saveBlob(shareBlob, timestampName('achen-running-card', 'png'));
  toast('已保存到相册/下载');
});
$('#share-share').addEventListener('click', async () => {
  if (!shareBlob) return;
  try {
    const file = new File([shareBlob], 'achen-running.png', { type: 'image/png' });
    await navigator.share({ files: [file], title: '我的跑姿分析' });
  } catch (e) {
    if (e && e.name !== 'AbortError') toast('分享失败，已改为保存图片');
    if (!e || e.name !== 'AbortError') saveBlob(shareBlob, timestampName('achen-running-card', 'png'));
  }
});

// ---------------------------------------------------------------- 历史
let sessions = [];
const day = at => new Date(at).toLocaleDateString('sv-SE');
const newId = () => globalThis.crypto?.randomUUID?.() || String(Date.now());
function loadHistory() { return sessions.filter(r=>r.kind!=='test'); }
function refreshTests() {
  S.done = {};
  for (const r of sessions) if(r.kind==='test' && !S.done[r.type]) S.done[r.type]=r.result;
}
function remember(row) {
  const move=row.kind==='test'?row.type:'retest';
  Object.assign(row,linksFor(readState().plan,localDay(row.at),move),{exerciseId:row.type||'run'});
  sessions.unshift(row);
  refreshTests();
  archive.put([row]).catch(()=>toast('存储失败，本次仅在当前页面可用，请导出备份',6000));
}
function runRow(raw,result,meta) {
  return {...meta, version:2, kind:'run', frames:archive.pack(raw), result, view:result.view,
    score:result.score, kli:result.load.kli, cadence:result.metrics.cadence, faults:result.faults.length};
}
function saveHistory() {
  const r=S.run;
  if (!r.result?.quality.sufficient || r.source==='demo') return;
  r.prev=loadHistory().find(x=>x.view===r.view);
  r.saved=runRow(r.raw,r.result,{id:newId(),at:r.at,label:r.label,height:S.height,mass:S.mass,fps:r.fps,aspect:r.aspect,source:r.source});
  remember(r.saved);
}
function restoreRow(x) {
  const raw=normalizeFrames(x.frames);
  const height=Number.isFinite(x.height)?clamp(x.height,120,220):172;
  const fps=Number.isFinite(x.fps)&&x.fps>0?x.fps:30;
  const mass=Number.isFinite(x.mass)?x.mass:null;
  const speeds=Array.isArray(x.speeds)?x.speeds.filter(p=>Number.isFinite(p?.speed)&&p.speed>0&&p.speed<=5&&Number.isFinite(p.distance)&&p.distance>0&&p.distance<5&&Number.isFinite(p.seconds)&&p.seconds>0&&p.seconds<=8).slice(0,200):[];
  const capture=x.capture;
  const meta={source:['camera','video','demo','sample'].includes(x.source)?x.source:'import',
    ...Object.fromEntries(['planId','taskId','exerciseId','sessionId'].filter(k=>typeof x[k]==='string').map(k=>[k,x[k]])),
    capture:capture&&[capture.fps,capture.frames,capture.percent].every(Number.isFinite)?capture:null,aspect:Number.isFinite(x.aspect)?x.aspect:1,speeds,reference:reference(x.reference,speeds),id:x.id,at:x.at,height,mass,fps,weight:Number.isFinite(x.weight)?x.weight:null,label:String(x.label||'导入记录'),view:x.view};
  if (x.kind==='test') {
    const result=analyzeTest(metricFrames(raw,meta.aspect),{type:x.type,view:x.view,heightCm:height});result.createdAt=x.at;
    return {...meta,kind:'test',type:x.type,label:result.name,result,score:result.score,frames:archive.pack(raw)};
  }
  const result=analyzeSession(metricFrames(smoothFrames(raw).frames,meta.aspect),{view:x.view,heightCm:height,bodyMassKg:mass,source:'import',label:meta.label,fps,smooth:false});
  return runRow(raw,result,meta);
}

function renderHistoryTrend(list,metric,label) {
  if (!list || list.length < 2) return '';
  const rows = list.slice().reverse();
  const box = $('#history-body');
  const w = Math.max(260, Math.round((box ? box.clientWidth : 330) - 30));
  const labels = rows.map((r) => new Date(r.at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }));
  const xLabels = rows.length <= 5
    ? labels
    : [labels[0], labels[Math.floor((labels.length - 1) / 2)], labels[labels.length - 1]];
  const svg = lineChart({
    width: w,
    height: 150,
    series: [{ label, color: '#448edc', values: rows.map((r) => r[metric]) }],
    dots: true,
    xLabels,
    yUnit: label,
    minRange: 20,
  });
  return `<div class="card">
    <div class="card-head"><h3>${label}趋势</h3><span class="sub">最近 ${rows.length} 次</span></div>
    <div class="chart-wrap">${svg}</div>
  </div>`;
}

function compareEntry(list) {
  const enough = list.length >= 2;
  return `<div class="card">
    <div class="card-head"><h3>两次对比</h3><span class="sub">骨骼 + 曲线同屏</span></div>
    <div class="card-body">
      <p class="p-sub" style="margin-top:0">改动作前后各测一次，同一相位并排看：评分、膝负荷、触地角、左右差异，直接看出有没有用。</p>
      <button class="btn primary block sm" style="margin-top:10px" id="btn-open-cmp">${enough ? '选两次记录对比' : '用示例看对比'}</button>
    </div>
  </div>`;
}

function wireCompareEntry() {
  const b = $('#btn-open-cmp');
  if (b) b.addEventListener('click', defaultCompare);
}

function renderHistory() {
  const {logs,activities}=readState();
  const extra=[...logs.map(x=>({kind:'test',at:x.at,route:'summary',label:findMove(x.move)?.name||x.exerciseName||'训练',detail:x.seconds+' 秒 · '+x.feel})),...activities.map(a=>({kind:'test',at:a.at,route:'activity',label:a.name,detail:a.km.toFixed(2)+' km'}))];
  const list = progress($("#progress"),[...sessions,...extra].sort((a,b)=>b.at-a.at),renderHistory,renderHistoryTrend);
  if (!list.length) {
    $('#history-body').innerHTML = compareEntry(list) + '<div class="empty">还没有记录。做完一次跑步分析会自动保存。</div>';
    wireCompareEntry();
    return;
  }
  $('#history-body').innerHTML = compareEntry(loadHistory()) + list.map((h, i) => {
    if(h.route)return `<div class="hist"><div class="m"><b>${esc(h.label)}</b><span>${day(h.at)} · ${esc(h.detail)}</span></div><button class="btn sm" data-history-route="${h.route}">详情</button></div>`;
    const prev = list.slice(i+1).find(x=>x.view===h.view && x.kind===h.kind && x.type===h.type);
    const d = prev && Number.isFinite(prev.score) && Number.isFinite(h.score) ? h.score - prev.score : NaN;
    const delta = Number.isFinite(d) && Math.abs(d) > 0.5
      ? ` · <b class="${d > 0 ? 'down' : 'up'}">${d > 0 ? '+' : ''}${d.toFixed(0)}</b>`
      : '';
    return `
    <div class="hist">
      <div class="sc" style="color:${h.score >= 80 ? 'var(--good)' : h.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${f1(h.score)}</div>
      <div class="m">
        <b>${esc(h.label)}</b>
        <span>${new Date(h.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${h.kind==='test'?'动作测试':h.faults+' 处待调整 · 步频 '+f1(h.cadence)}${delta}</span>
      </div>
      <button class="btn sm" data-load="${esc(h.id)}">查看</button><button class="link-btn" data-remove="${esc(h.id)}">删除</button>
    </div>`;
  }).join('');
  wireCompareEntry();
  $$('[data-history-route]').forEach(b=>b.onclick=()=>go(b.dataset.historyRoute));
  $$('#history-body [data-load]').forEach(b=>b.onclick=()=>openRecord(sessions.find(x=>x.id===b.dataset.load)));
  $$('#history-body [data-remove]').forEach(b=>b.onclick=()=>deleteRecord(b.dataset.remove));
}
function openRecord(rec,silent=false) {
  if(!rec) return;
  if(rec.kind==='test'){
    go('test'); openTest(rec.type,rec); return;
  }
  S.height=rec.height||172;
  S.mass=rec.mass??null;
  S.view=rec.view==='oblique'?'auto':rec.view;
  renderFields();
  setActiveSrc('import');
  loadRunFrames(rec.frames,{label:rec.label,source:'import',fps:rec.fps||30,noSave:true,saved:rec});
  S.run.prev=loadHistory().find(x=>x.at<rec.at && x.view===rec.view);
  renderSummary();
  if(!silent) go('run');
}
async function deleteRecord(id) {
  if (!confirm(id?'删除这条记录？':'清空全部跑步与测试记录？')) return;
  try { await archive.remove(id); } catch { toast('删除失败，请检查浏览器存储权限'); return; }
  sessions=sessions.filter(x=>id && x.id!==id);
  refreshTests();
  if (!id || S.run.saved?.id===id) runDemo(S.preset);
  if (!id || S.run.prev?.id===id) S.run.prev=null;
  S.cmp.a=S.cmp.b=null;
  $('#test-back').click();
  renderHistory(); toast('已删除');
}
$('#btn-export-all').onclick=()=>{
  downloadFile(timestampName('achen-running-history','json'),JSON.stringify(snapshot(sessions)),'application/json');
};
$('#btn-clear').onclick=()=>deleteRecord();
$('#restore').onchange=async e=>{
  const file=e.target.files[0]; e.target.value='';
  if(!file) return;
  try {
    const ids=new Set(sessions.map(x=>x.id));
    const backup=JSON.parse(await file.text());
    if(backup.prefs){
      if(confirm('合并 '+backup.records.length+' 条测试，覆盖备份中的训练、图表、档案和设置？取消后可选择只导入测试。'))return await restoreCloud(backup);
      if(!confirm('只合并测试记录？'))return;
    }
    const rows=archive.validateBackup(backup,TESTS).filter(x=>!ids.has(x.id)&&real(x)).map(restoreRow);
    if (!rows.length) return toast('没有新记录');
    if(!confirm('合并 '+rows.length+' 条记录？将按当前算法重新计算，保留已有记录。')) return;
    await archive.put(rows);
    sessions=[...sessions,...rows].sort((a,b)=>b.at-a.at);
    refreshTests(); renderHistory(); toast('恢复完成');
  } catch {toast('无法恢复，请检查备份格式与存储空间',4000);}
};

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
$('#sheet-close').addEventListener('click', ()=>{stopStream();closeSheet();});
$('#sheet-mask').addEventListener('click', ()=>{stopStream();closeSheet();});

// ---------------------------------------------------------------- 模型状态
function trackModel() {
  const chip = $('#model-chip');
  const txt = $('#model-chip-text');
  import('./io/poseSource.js').then((mod) => {
    mod.preloadPoseKit(({ pct, phase }) => {
      chip.hidden = false;
      chip.classList.remove('ready', 'fail');
      txt.textContent = pct >= 100 ? '模型就绪' : `${phase} ${pct}%`;
    });
    const timer = setInterval(() => {
      const st = mod.poseKitState;
      if (st.ready) {
        clearInterval(timer);
        chip.hidden = false;
        chip.classList.add('ready');
        txt.textContent = `模型就绪 · ${st.delegate}`;
        setTimeout(() => { chip.hidden = true; }, 3200);
      } else if (st.error) {
        clearInterval(timer);
        chip.classList.add('fail');
        txt.textContent = '模型未就绪';
      }
    }, 600);
  }).catch(() => {});
}

function registerSW() {
  $('#offline').textContent='请使用 HTTPS 或本机地址启用离线缓存。';
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return;
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{
    $('#offline').textContent='离线页面已就绪';
  }).catch(()=>{$('#offline').textContent='离线缓存不可用。';});
}

// ---------------------------------------------------------------- 键盘
document.addEventListener('keydown', (e) => {
  if (S.page !== 'run' || !S.run.frames) return;
  const tag = e.target && e.target.tagName;
  if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    setPlay(!S.run.playing);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    seekTo(S.run.tMs + 1000 / 30, true);
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    seekTo(S.run.tMs - 1000 / 30, true);
  }
});

// ---------------------------------------------------------------- 启动
async function init() {
  try { sessions=await archive.openArchive(HISTORY_KEY); refreshTests(); }
  catch { toast('本地存储不可用，记录可能无法保存',5000); }
  if (new URLSearchParams(location.search).get('probe') === '1') {
    import('./io/poseSource.js').then(async (m) => {
      try {
        await m.loadPoseKit();
        const st = window.__app && window.__app.run;
        document.title = `PROBE OK ${m.poseKitState.source}/${m.poseKitState.delegate} ${m.poseKitState.ms || 0}ms n=${st && st.frames ? st.frames.length : 0} c=${st && st.result ? st.result.quality.cycles : 0} err=${(window.__err || []).length}`;
      } catch (e) {
        document.title = `PROBE FAIL ${m.poseKitState.error || e.message}`;
      }
    });
  }

  loadSettings();
  renderOnboard();
  renderEnvTip();
  renderFields();
  renderTestList();
  renderHistory();
  // 记住了「正面/侧面」的话，首屏示例也换成同视角的那一组，
  // 否则会出现「按钮写着正面、画面却是侧面」的错位
  if (S.view !== 'auto') {
    const tier = String(S.preset).startsWith('faulty') ? 'faulty' : 'optimal';
    const key = `${tier}${S.view === 'frontal' ? 'Frontal' : 'Sagittal'}`;
    if (DEMO_PRESETS[key]) S.preset = key;
  }
  runDemo(S.preset);

  // 示例对比可以直接用链接分享/自测：?cmp=faultySagittal,optimalSagittal
  const cmpParam = new URLSearchParams(location.search).get('cmp');
  if (cmpParam) {
    const [ka, kb] = cmpParam.split(',');
    openCompare(demoSide(ka || 'faultySagittal'), demoSide(kb || 'optimalSagittal'), 'me');
  }

  try{await exchange();}catch(e){toast(e.message,5000);}
  const p = location.hash.slice(1);
  if (p || !cmpParam) go(p||'home', { silent: true });
  if (location.hash === '#compare' && (!S.cmp.a || !S.cmp.b)) defaultCompare();

  registerSW();
  trackModel();

  // 便于排查与自动化验证
  window.__app = S;

  let rt = 0;
  window.addEventListener('resize', () => {
    runRenderer.resize();
    testRenderer.resize();
    cmpRendererA.resize();
    cmpRendererB.resize();
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (S.run.frames) renderChart();
      if (S.page === 'test' && S.test.active) drawTest();
      if (S.page === 'run' && S.run.frames) drawRun();
      if (S.page === 'compare') drawCompare();
    }, 180);
  });
}

init();

function profileData(){
  try{return JSON.parse(localStorage.getItem('achen.profile'))||{};}catch{return {};}
}
function showProfile(){
  athlete($('#athlete'),{profile:profileData(),state:readState(),records:sessions,go,esc,toast,openTest});
  growth($('#athlete'),sessions,go);
  validationCard($('#athlete'),sessions,()=>{go('test');openTest('backSquat')});
  const fields=$('#profile').elements;
  Object.entries({...profileData(),height:S.height,mass:S.mass??''}).forEach(([k,v])=>{if(fields.namedItem(k))fields.namedItem(k).value=v;});
}
$('#profile').onsubmit=e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(e.target));
  try {localStorage.setItem('achen.profile',JSON.stringify(data));}catch{return toast('档案保存失败');}
  S.height=Number(data.height); S.mass=Number(data.mass)||null;
  saveSettings();renderFields();toast('已保存');showProfile();$('#profile').closest('details').open=false;window.scrollTo(0,0);
};
function applyTheme(value){
  document.documentElement.dataset.theme=value;
  $('meta[name="theme-color"]').content=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}
try {applyTheme(localStorage.getItem('achen.theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));}catch{applyTheme('dark');}
function theme(){
  applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
  try{localStorage.setItem('achen.theme',document.documentElement.dataset.theme);}catch{}
}
$('#theme').onclick=theme;
$('#brand').onclick=()=>go('home');
let installPrompt;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});
$('#install').onclick=async()=>{
  if(installPrompt){await installPrompt.prompt();installPrompt=null;}
  else toast('在 Safari 分享菜单中选择「添加到主屏幕」，或在 Chrome 菜单中选择「安装应用」',5500);
};
function showAtlas(){
  const profile=profileData();
  atlas($('#atlas'),id=>{
    if(id.startsWith('chart:')){go('profile');$('.lab-entry').click();$('[data-chart="'+id.slice(6)+'"]')?.click();return;}
    if(id==='compare'){defaultCompare();S.cmp.ret='home';return;}
    if(['calendar','trend','backup'].includes(id)){
      go('me');requestAnimationFrame(()=>$(id==='backup'?'#btn-export-all':'#'+id)?.scrollIntoView({block:'center'}));return;
    }
    if(id==='test'||id==='strength'||TESTS.some(t=>t.id===id)){
      go('test');$('#test-back').click();
      if(id==='strength')$('#strength-list').scrollIntoView({block:'center'});
      else if(id!=='test')openTest(id);
      return;
    }
    if(['camera','video','import','tips','demo'].includes(id)){
      go('run');S.pendingFor='run';
      if(id==='tips')$('#btn-shot-tip').click();
      else if(id==='demo')openPresetSheet();
      else if(id==='camera')startCam();
      else $(id==='video'?'#file-video':'#file-pose').click();
      return;
    }
    go(id);
  },theme,(profile.nickname||'我的档案')+' · '+sessions.length+' 条记录',
  [...sessions.map(r=>({...r,short:new Date(r.at).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})+' '+(r.kind==='test'?r.label:'跑姿'),open:()=>openRecord(r)})),
   ...readState().logs.map(l=>({kind:'task',at:l.at,type:l.move,short:findMove(l.move)?.name||l.exerciseName||'训练',open:()=>go('summary')}))]
   .sort((a,b)=>b.at-a.at));

}
document.addEventListener('keydown',e=>{
  if(S.page==='home'&&e.key==='/'&&e.target.tagName!=='INPUT'){e.preventDefault();$('#find').click();}
});
addEventListener('pagehide',stopStream);

async function restoreCloud(snapshot){
  const ids=new Set(sessions.map(x=>x.id));
  const rows=archive.validateBackup(snapshot,TESTS).filter(x=>!ids.has(x.id)&&real(x)).map(restoreRow);
  const changes=restorePrefs(snapshot.prefs);
  await archive.put(rows);
  try{savePrefs(changes)}catch(err){await Promise.all(rows.map(r=>archive.remove(r.id)));throw err}
  location.reload();
}
