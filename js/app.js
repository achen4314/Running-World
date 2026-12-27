import {restorePrefs,savePrefs,real,linksFor,baseline} from './core/journey.js';
import {recordSet,validationCard,growth} from './ui/journey.js';
import {snapshot} from './ui/cloud.js';
import {localDay} from './core/training.js';
import {pixel} from './ui/pixels.js';
import {velocityPanel,rhythmPanel} from './ui/performance.js';
import {reference} from './core/performance.js';
import {localReplay} from './ui/localReplay.js';
import {reviewPlate} from './ui/plateReview.js';
import {athlete} from './ui/athlete.js';
import {capture,speedText} from './ui/capture.js';
import {runningTurn,standingTurn,turnOf,turnedAspect,turnedBox} from './core/orientation.js';
import {metricFrames} from './core/capture.js';
import {checkRunClock} from './core/gait.js';
import {slowFactor,motionFrames,motionRate,sourceTime,scanOptions,cutObservations} from './core/clip.js';
import {chooseClip} from './ui/clip.js';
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
import { hydrate, fromRun, chartFor, diffBlock, alignedCycles, frameIndexAt, stanceAt as cmpStanceAt, bodyFit, dateOf, stampOf } from './ui/compare.js';
import { buildShareCard } from './ui/sharecard.js';
import {checkSupports,displayedContact,checkText} from './core/supportReview.js';
import { videoCapture, chooseRegion, renderScan, showIssue, renderSupports, clearScan, showStills, suspendStills } from './ui/videoReview.js';
import { parsePoseFile, downloadFile, timestampName, NATIVE_FORMAT } from './io/poseIO.js';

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
function makeReplay(where,redraw) {
  return localReplay({
    refresh: canvas=>{
      if(S.page!==where)return;
      applyStageAspect(where,canvas);
      redraw();
    },
    failure:()=>{
      if(S.page!==where)return;
      toast('可查看关节轨迹和报告。原片需在本机播放器回看。');
      redraw();
    },
  });
}
const runReplay=makeReplay('run',drawRun),testReplay=makeReplay('test',drawTest);
const runRenderer = createRenderer($('#run-canvas'));
const testRenderer = createRenderer($('#test-canvas'));
const cmpRendererA = createRenderer($('#cmp-canvas-a'));
const cmpRendererB = createRenderer($('#cmp-canvas-b'));

// ---------------------------------------------------------------- 路由
const PAGE_TITLE = { ...routes,home:'运动图谱', profile:'我的', run: '跑步', test: '测试', report: '报告', me: '记录', compare: '对比' };
// A saved analysis already has joint coordinates. Opening it must not
// allocate a decoder or race a backup restore with a model cache write.
let needsPoseWarmup=false, schedulePoseWarmup;
function go(page, opts = {}) {
  if (!Object.hasOwn(PAGE_TITLE,page)) page = 'home';
  if(page==='report' && S.page==='run' && S.run.needsClock){
    if(opts.silent)history.replaceState(null,'','#run');
    $('#run-scan').scrollIntoView({block:'center'});
    toast('先确认原片速度，再查看报告');
    return;
  }
  document.body.dataset.page=page;
  leave();

  if(S.page!==page) {
    abortCtl?.abort();
    suspendStills();
    if(S.page==='run')runReplay.suspend();
    if(S.page==='test')testReplay.suspend();
  }
  S.page = page;
  needsPoseWarmup=!opts.review && ['run','test','profile'].includes(page);
  schedulePoseWarmup?.();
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
  if (vid && vid.src) vid.classList.remove('visible');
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
    if (kind === 'demo') { abortCtl?.abort();setActiveSrc('demo'); runDemo(S.preset); return; }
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
  const width=video?.videoWidth ?? video?.width, height=video?.videoHeight ?? video?.height;
  if (width && height) {
    const r = turnedAspect(width/height,S[where].capture?.turn);
    stage.style.aspectRatio = String(Math.min(16 / 9, Math.max(0.6, r)));
  } else {
    stage.style.aspectRatio = '';
  }
}

runVideo.addEventListener('loadedmetadata', () => applyStageAspect('run', runVideo));
testVideo.addEventListener('loadedmetadata', () => applyStageAspect('test', testVideo));

function loadRunFrames(frames, { label, source, fps = 30, mediaUrl = null, mediaKind = null, keepTime = false, noSave = false, viewOverride = null, saved = null, aspect = saved?.aspect || (keepTime && S.run.aspect) || 1,
  capture = saved?.capture || (keepTime && S.run.capture) || null,
  beltKmh = saved?.beltKmh || (keepTime && S.run.beltKmh) || null, confirmClock=false }) {
  const raw = normalizeFrames(frames);
  if (raw.length < 15) { toast('数据太少，至少需要 15 帧'); hideBusy('run'); return; }
  // 先平滑再分析：同一份数据同时用于绘制与计算，画面和曲线不会各说各话。
  // 这里用「跳变修复 + 中值 3」，它保形；EMA 会把触地瞬间的膝角从 8° 削到 24°，不能用于指标。
  const trackLegs = capture?.kind==='video' || ['video','camera'].includes(source) || ['gait-pts-2','gait-pts-3'].includes(saved?.result?.quality?.algorithm) && ['video','camera'].includes(saved.source);
  const sm = smoothFrames(motionFrames(raw,capture),{trackLegs,aspect,legacyTiming:saved?.result?.quality?.algorithm==='gait-pts-2'});
  const norm = sm.frames;
  const r = S.run;
  const prevT = r.tMs;
  r.track = { jumps: sm.jumps, jumpRate: sm.rate };

  const sameMedia = !!mediaUrl && runVideo.src === mediaUrl && !runVideo.error;
  if(!keepTime && (!mediaUrl || source!=='video'))runReplay.clear();
  r.raw = raw; r.aspect=aspect;
  r.capture=capture;
  r.beltKmh=beltKmh;
  if (!keepTime) renderScan($('#run-scan'),capture);
  if (!keepTime) { r.prev = null; r.saved = saved; r.at = saved?.at || Date.now(); }
  r.frames = norm;
  if(!keepTime)r.jointSide=null;
  r.fps = fps;
  r.label = label || '';
  r.source = source;
  r.mediaUrl = mediaUrl;
  r.mediaKind = mediaKind;
  r.busy = false;
  r.t0 = norm[0].t;
  r.durMs = Math.max(1, norm[norm.length - 1].t - norm[0].t);
  r.stanceTime=null;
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
    runVideo.onloadedmetadata=()=>{
      if (r.mediaUrl===mediaUrl) runVideo.currentTime=(sourceTime(r.t0+r.tMs,capture)+.51)/1000;
    };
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
    view: viewOverride || S.view, heightCm: S.height, bodyMassKg: S.mass, source, label, fps:motionRate(fps,capture), smooth: false, beltKmh, videoClock:trackLegs, reassigned:sm.reassigned,
  });
  if(!saved) {
    result.quality.jumpRate=sm.rate;
    if (capture) result.quality.capture=capture;
  }
  r.result = result;
  // A plausible-looking score from the playback clock must not leak into a
  // report, export or history while the video's time scale is in question.
  r.needsClock=!saved && !confirmClock && (!keepTime || r.needsClock) &&
    capture?.kind==='video' && slowFactor(capture)===1 && checkRunClock(result.metrics.cadence);
  r.view = result.view;
  r.viewAuto = !viewOverride && S.view === 'auto';
  r.pre = preprocess(metricFrames(norm,aspect), { fps:motionRate(fps,capture) });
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
  r.supportCursor=renderSupports($('#run-supports'),r.needsClock?null:result,norm,(index,side)=>{
    if(r.frames!==norm || r.busy || S.page!=='run')return;
    r.jointSide=null;
    r.reviewSide=side;
    seekTo(norm[index].t-r.t0,true,true);
  },{
    // A new clip can only be reviewed once its own record exists.
    canEdit:()=>r.frames===norm && r.saved?.result===result && !r.busy,
    source:mediaUrl?'video':'joints',
    async commit(edits){
      const record=r.saved;
      if(r.frames!==norm || !record || record.result!==result || r.busy)
        throw Error('请先保存本段，再校对触地');
      const {check,revision}=await archive.saveSupportReview(record,edits);
      record.supportEdits=check?.edits||[];
      record.supportRevision=revision;
      result.quality.supportCheck=check;
      if(r.result===result){
        renderSummary();
        if(S.page==='report')renderReport();
      }
      return check;
    },
  });
  renderJoints();
  renderChart();
  // 先存历史：saveHistory 会顺手拿到「上一次」，结论里的「和上次并排对比」才有东西可点
  if (!keepTime && !noSave && !r.needsClock) saveHistory();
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

    if (r.playing && !runReplay.waiting && !(r.mediaUrl && !videoReady(runVideo))) {
      if (r.mediaUrl && videoReady(runVideo)) {
        const vt = runVideo.currentTime * 1000 / slowFactor(r.capture) - r.t0;
        if (runVideo.ended || vt > r.durMs + 40/slowFactor(r.capture) || vt < -40/slowFactor(r.capture)) {
          seekTo(0, false);
          if (runVideo.paused) runVideo.play().catch(()=>setPlay(false));
        } else {
          r.tMs = clamp(vt, 0, r.durMs);
        }
      } else {
        r.tMs += dt/slowFactor(r.capture);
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
  const enabled=runReplay.activate(S.run.mediaUrl);
  S.run.mediaUrl = null;
  if(!enabled)toast('原片不支持浏览器回放，可继续查看关节和报告', 3200);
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
  const side=r.jointSide || r.reviewSide || st?.side || 'left';
  const limb=side==='left'?'l':'r';
  const focusIdx = {
    trunk:LM.lShoulder, hip:LM[limb+'Hip'], knee:LM[limb+'Knee'], ankle:LM[limb+'Ankle'],
  }[joint];

  const picture=r.mediaUrl && videoReady(runVideo) ? runVideo : runReplay.frame(sourceTime(fr.t,r.capture));
  r.supportCursor?.(i,r.playing,picture);
  if(picture===undefined)return;
  const sag = S.run.view !== 'frontal';
  const angles = a ? {
    knee: sag
      ? { left: a.sides.left.kneeFlex, right: a.sides.right.kneeFlex }
      : { left: a.sides.left.valgus, right: a.sides.right.valgus },
    hip: { left: a.sides.left.hipFlex, right: a.sides.right.hipFlex },
    ankle: { left: a.sides.left.ankleDorsi, right: a.sides.right.ankleDorsi },
    trunk: a.trunkLean,
  } : null;
  updateChips(angles,side);
  if(r.durMs && r.stanceTime!==r.tMs){
    r.stanceTime=r.tMs;
    $('#stance-head').style.left=(100*clamp(r.tMs/r.durMs,0,1)).toFixed(3)+'%';
  }
  const arcFocus = sag && ['knee', 'hip', 'ankle'].includes(joint) ? joint : null;

  r.lastMap = runRenderer.draw(fr, {
    coach:r.source==='demo'?{frames:r.frames,ms:r.tMs,front:!sag}:null,
    video:picture,turn:r.capture?.turn,
    fit:r.fit,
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
  ph.textContent = !r.result?.quality?.sufficient?'关节轨迹':st ? (r.result.quality.sideUncertain ? '支撑期' : st.side === 'left' ? '左腿支撑' : '右腿支撑') : '腾空';

  // 播放时游标必须跟随时间轴；暂停且鼠标悬停时，让预览优先
  // The cycle tab shows a normalized multi-stride mean, not frame i of
  // the original clip. Leave its user-selected percentage in place.
  if (!r.chart?.isCycle && (!hovering || r.playing)) setCursor(i);
}

function setPlay(v) {
  const r = S.run;
  r.playing = v;
  if (v) {hovering=false;r.reviewSide=null;} // 开始播放时退出悬停预览
  $('#run-play').setAttribute('aria-label',v?'暂停':'播放');
  $('#run-play').innerHTML = v
    ? '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1.5" width="3" height="9" rx="1"/><rect x="7" y="1.5" width="3" height="9" rx="1"/></svg>'
    : '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><path d="M2 1l9 5-9 5z"/></svg>';
  if (r.mediaUrl) {
    if (v) {
      runVideo.playbackRate = 1;
      runVideo.play().catch(e=>{if(e.name==='NotAllowedError')setPlay(false);});
    } else {
      runVideo.pause();
    }
  }
  lastRunTick = performance.now();
}

function pauseRun() { if (S.run.playing) setPlay(false); }

function seekTo(tMs, pause = true, exactFrame = false) {
  const r = S.run;
  if (!r.frames) return;
  if (pause) { setPlay(false); }
  if(!exactFrame)r.reviewSide=null;
  r.tMs = clamp(tMs, 0, r.durMs);
  r.idx = idxFromT(r.tMs);
  if (pause) r.tMs=r.frames[r.idx].t-r.t0;
  if (r.mediaUrl && runVideo.readyState>=1) {
    // Source PTS are rounded to milliseconds. Seek inside the selected
    // frame, including when two 60 fps frames are less than 20 ms apart.
    const target = (sourceTime(r.t0+r.tMs,r.capture) + (pause ? 0.51 : 0)) / 1000;
    if (pause || Math.abs(runVideo.currentTime - target) > 0.02) {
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
    [LM.lShoulder, 'trunk'], [LM.rShoulder, 'trunk'],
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
    const key=best.replace(/[LR]$/,'');
    const front=r.view==='frontal';
    if(front && key==='ankle')return;
    r.joint=front && key==='hip'?'pelvis':key;
    r.jointSide=best.endsWith('R')?'right':best.endsWith('L')?'left':null;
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
    S.run.jointSide=null;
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
    const label=angles[c.key] && typeof angles[c.key]==='object' ? (side==='left'?'左':'右') : '';
    const txt=Number.isFinite(v)?label+(S.run.view==='oblique'?'≈':'')+Math.round(v)+'°':'—';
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
  hovering=false;
  $('#chart-title').textContent = cfg.title;
  $$('.chart-tools .mini').forEach((b) => b.classList.toggle('on', b.dataset.mode === r.chartMode));

  const width = Math.max(280, Math.round(box.clientWidth || 320));
  box.innerHTML = lineChart({
    width,
    height: 208,
    frames: isCycle ? null : r.frames,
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
    + (isCycle ? '<span>平均周期 · 轻点查看相位</span>' : '<span><i class="td-swatch"></i>触地</span>')
    + (cfg.hint ? `<span class="legend-hint">${esc(cfg.hint)}</span>` : '');

  const svg = box.querySelector('svg');
  const readout = $('#run-readout');
  r.chart = svg ? {
    geom: readGeom(svg,isCycle?null:r.frames),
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
    return c.geom.indexAt((vx - c.geom.padl) / c.geom.plotW);
  };
  const timeAt = (i) => {
    const fr = S.run.frames && S.run.frames[i];
    return fr ? fr.t - S.run.t0 : 0;
  };

  let dragging = false;
  const apply = (i, seek) => {
    setCursor(i);
    if (seek && !c.isCycle) seekTo(timeAt(i),true,true);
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
      if(!c.isCycle)setCursor(S.run.idx);
    }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', () => {
    if (dragging) return;
    hovering = false;
    if(!c.isCycle)setCursor(S.run.idx);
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
  // A partial track must never lead to a different workout's report.
  $('#run-to-report').parentElement.hidden=!q.sufficient || S.run.needsClock;
  if(S.run.needsClock && q.sufficient){
    box.innerHTML='<div class="card"><div class="card-body"><button class="btn block" type="button">确认原片速度后查看指标</button></div></div>';
    box.querySelector('button').onclick=()=>$('#run-scan').scrollIntoView({block:'center'});
    return;
  }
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
        <div class="card-head"><h3>本段关节轨迹</h3><span class="sub">逐帧查看</span></div>
        <div class="card-body">
          <div class="quick-row" style="margin-bottom:10px">
            <div class="quick"><span>识别帧数</span><b>${q.frames}</b><em>帧</em></div>
            <div class="quick"><span>全身可见率</span><b>${Math.round(q.coverage * 100)}</b><em>%</em></div>
            <div class="quick"><span>完整周期</span><b>${q.cycles}</b><em>个</em></div>
          </div>
          <p class="p-main">
            膝屈中位数 ${f1(kneeAvg)}°、最大膝屈 ${f1(peakKnee)}°、躯干前倾中位数 ${f1(trunkAvg)}°。
            ${q.rhythm ? `双脚间距的周期对应约 ${f1(q.rhythm.rate)} 步/分。` : ''}连续周期或可见度不足，本次仅供逐帧查看。
          </p>
          <p class="p-sub">
            ${q.gaitMotion===false ? '未检测到清晰的双脚交替动作。如拍的是力量动作，可以直接切换分析类型。' : q.coverage < 0.5
              ? '主要是人没有完整入镜：退后一点，让头顶到脚底都进画面。'
              : '常见原因是片段太短、人或镜头在移动、或者跑动方向与镜头不平行。'}
            建议连续 6–10 秒、全身入镜、镜头固定、侧面正对。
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
    [q.supportCheck?'纳入触地均值':q.contactTiming?'平均触地估算':'触地时间', Number.isFinite(displayedContact(r)) ? String(Math.round(displayedContact(r))) : '—', 'ms'],
    ['垂直起伏', Number.isFinite(m.vertOscCm) ? `${f1(m.vertOscCm, 1)}` : '—', 'cm'],
  ];

  const warnStrip = q.limited
    ? `<div class="notice">${q.cycles} 个周期 · 可见率 ${Math.round(q.coverage * 100)}% · ${q.sideUncertain?'本段不比较左右腿':'建议复测'}</div>`
    : '';
  const obliqueStrip = q.oblique
    ? `<div class="notice">相机大约在 ${Number.isFinite(q.viewYawDeg) ? `${q.viewYawDeg}°` : '45°'} 的斜向。跨步与膝角经过投影校正，建议补拍标准侧面。</div>`
    : '';

  box.innerHTML = `
    ${warnStrip}${obliqueStrip}
    ${q.supportCheck?'<div class="scan-note">'+esc(checkText(q))+'。校对只影响触地均值，参考分按自动识别计算。</div>':''}
    ${q.speedSource==='belt'?`<div class="scan-note">跑台输入 ${f1(m.speedMs*3.6,1)} km/h · 同侧步幅估算 ${f1(m.strideLenM,2)} m</div>`:''}
    <div class="verdict">
      <div>
        <div class="num" style="color:${r.score >= 80 ? 'var(--good)' : r.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${Math.round(r.score)}<small>/100</small></div>
        <div class="lbl">${q.contactTiming?'跑姿参考分':'跑姿评分'}</div>
      </div>
      <div>
        <h4>${esc(r.summary.headline)}</h4>
        <p>${r.faults.length ? `共发现 ${r.faults.length} 处可以调整的习惯，其中 ${r.faults.filter((x) => x.severity === 3).length} 处比较明显。` : '动作整体协调，没有发现明显问题。'}</p>
        ${S.run.prev ? `<button class="link-btn" id="btn-cmp-prev" style="margin:6px 0 0;padding:0">和上次可比记录对照 →</button>` : ''}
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
  el.className = 'scan-welcome';
  el.id = 'onboard';
  el.innerHTML = `${pixel(0)}<div><b>从一段跑步视频开始</b>
    <p>侧面拍全身，保持镜头固定。原片只在本机处理。</p></div>
    <button id="ob-ok" aria-label="关闭提示">×</button>`;
  $('.source-card .card-head').after(el);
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

// ---------------------------------------------------------------- 相机和视频
function stopStream(){ S.stream?.stop(); }
function startCam(def=null){
  if(S.stream || abortCtl)return;
  pauseRun();testVideo.pause();S.test.playing=false;
  const front=(def?.view||S.view)==='frontal';
  const demo=def?TEST_DEMOS[def.id]({}):synthesizeGait({...DEMO_PRESETS[front?'optimalFrontal':'optimalSagittal'].params,heightCm:S.height}).frames;
  S.stream=capture({def,front,demo,closed:()=>{S.stream=null;},
    upload:(recording)=>{
      const target=def?'test':'run';
      if (recording) return importVideo(recording,target,null);
      S.pendingFor=target;
      $('#file-video').click();
    },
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
        loadRunFrames(frames,{label:'现场拍摄',source:'camera',fps,aspect,mediaUrl:url,mediaKind:'video',capture:quality});
      }
    }
  });
}

$('#file-video').addEventListener('change', (event) => {
  const file=event.target.files?.[0];
  event.target.value='';
  if (!file) return;
  const forTest = S.page==='test' && S.test.active && !$('#test-detail').hidden;
  S.pendingFor='run';
  importVideo(file, forTest?'test':'run', null);
});

// Keep the one-tap full-file path independent from the optional clip chooser.
const clipInput=$('#file-clip');
clipInput.accept=$('#file-video').accept;
for(const button of $$('[data-clip-open]'))button.onclick=()=>{
  if(abortCtl || S.stream)return toast('请先结束当前采集');
  clipInput.click();
};
function editWindow(file,where,options) {
  const state=S[where], frames=state.frames;
  const playing=state.playing;
  if(where==='run')pauseRun();
  else {state.playing=false;testVideo.pause();drawTest();}
  chooseClip(file,{...options,cancel:()=>{
    if(!playing||S.page!==where||state.frames!==frames||abortCtl)return;
    if(where==='run')setPlay(true);
    else if(!state.playing)$('#test-play').click();
  }});
}
clipInput.onchange=()=>{
  const file=clipInput.files?.[0];
  clipInput.value='';
  const where=S.page;
  if(!file||!['run','test'].includes(where)||abortCtl||S.stream)return;
  if(where==='test' && (!S.test.active||$('#test-detail').hidden))return;
  const scan=clip=>importVideo(file,where,null,null,{clip});
  editWindow(file,where,{accept:scan,whole:()=>scan(null)});
};

// A correction is accepted only after a new pass over the original pixels.
// Do not turn a horizontal exercise, a short glimpse or a second subject
// into a running record just because the body axis was horizontal.
function confirmedRun(candidate,original) {
  if(candidate.segments.length!==1 || candidate.crowded ||
    candidate.frames.length<original.frames.length*.9)return false;
  const aspect=candidate.aspect;
  const clock={kind:'video',slowFactor:candidate.slowFactor};
  const sm=smoothFrames(motionFrames(normalizeFrames(candidate.frames),clock),{trackLegs:true,aspect});
  const run=analyzeSession(metricFrames(sm.frames,aspect),{source:'video',view:S.view,
    heightCm:S.height,bodyMassKg:S.mass,fps:motionRate(candidate.sampledFps,clock),videoClock:true,
    smooth:false,reassigned:sm.reassigned});
  return run.quality.sufficient && run.quality.cycles>=2;
}
async function importVideo(file, where, crop, reuse=null, settings={}) {
  if (abortCtl || S.stream) return toast('请先结束当前采集');
  const testing=where==='test';
  const selectedTest=testing ? TESTS.find(t=>t.id===S.test.active) : null;
  if (testing && !selectedTest) return;
  const panel=$('#'+where+'-scan'), stage=$('#'+where+'-stage');
  const belt=$('#run-belt');
  const priorBelt=reuse?.beltKmh??settings.beltKmh;
  const beltKmh=testing ? null : (priorBelt===undefined ? (Number(belt.value)||null) : priorBelt);
  let turn=turnOf(reuse?.res?.turn??settings.turn);
  const records=reuse?.records||settings.records||new Map();
  const clip=reuse?.clip??settings.clip;
  const lockedSpeed=reuse!=null || Object.hasOwn(settings,'beltKmh');
  if (!testing && !lockedSpeed && !belt.checkValidity()) {
    belt.closest('details').open=true;
    belt.reportValidity();
    showIssue(panel,'跑台速度超出范围',{retry:()=>importVideo(file,where,crop,reuse,settings),
      replace:()=>$('#file-video').click(),previous:S.run.source!=='demo'});
    return;
  }
  const controller=new AbortController(), signal=controller.signal;
  const current=()=>!signal.aborted && S.page===where && (!testing ||
    (S.test.active===selectedTest.id && !$('#test-detail').hidden));
  abortCtl=controller;
  clearTimeout(toastT);
  $('#toast').classList.remove('on');
  $('#toast').textContent='';
  const previous=S[where].source!=='demo';
  const oldPlaying=S[where].playing;
  if (testing) { S.test.playing=false;testVideo.pause(); }
  else { pauseRun();S.run.busy=true; }
  const priorFrames=S[where].frames;
  const previousControls=!panel.hidden && !panel.querySelector('[role=alert],.still-image') ? [...panel.childNodes] : [];
  const restoreControls=()=>{
    if(!previousControls.length||S[where].frames!==priorFrames)return;
    clearScan(panel);
    panel.replaceChildren(...previousControls);
    panel.hidden=false;
  };
  clearScan(panel);
  const preview=document.createElement('canvas');
  preview.className='scan-preview';
  preview.setAttribute('aria-hidden','true');
  stage.insertBefore(preview,stage.querySelector('.stage-busy'));
  const onPreview=(canvas)=>{
    if (!current()) return;
    if (canvas.width!==preview.width || canvas.height!==preview.height) {
      preview.width=canvas.width;
      preview.height=canvas.height;
    }
    preview.getContext('2d').drawImage(canvas,0,0);
  };
  const update=(name,detail,progress)=>{
    if (current()) showBusy(where,name,detail,progress);
  };
  const rescan=(region,next)=>{
    if(!current() || abortCtl)return;
    return importVideo(file,where,region,null,{turn:next,beltKmh:beltKmh??priorBelt??null,records,clip});
  };
  const focus=()=>chooseRegion(file,crop,region=>rescan(region,turn),turn,clip);
  const rotate=next=>rescan(turnedBox(crop,next-turn),next);
  const retry=()=>rescan(crop,settings.turn);
  const replace=()=>$('#file-video').click();
  let res, retained=false, reviewing=false, off, pack, offerPack;
  const edit=()=>{
    if(!current()||abortCtl)return;
    const base=reuse?.base||res;
    const change=next=>{
      if(!current()||abortCtl)return;
      const slice=cutObservations(base,next);
      const keep={records,clip:next,beltKmh:beltKmh??priorBelt??null};
      if (slice) return importVideo(file,where,crop,{...keep,base,res:slice,index:0});
      return importVideo(file,where,crop,null,{...keep,turn});
    };
    editWindow(file,where,{duration:res.videoDurationMs,turn,crop,clip,accept:change,
      whole:()=>importVideo(file,where,crop,null,{records,turn,beltKmh:beltKmh??priorBelt??null})});
  };
  try {
    if (reuse) {
      res={...reuse.res,url:URL.createObjectURL(file)};
    } else {
      update('正在打开视频','原片仅在本机处理',0);
      setBusyCancel(where,true);
      stage.scrollIntoView({block:'center',behavior:'instant'});
      const mod=await import('./io/poseSource.js');
      off=mod.observePoseKit(({loading,phase,pct,detail})=>{
        if(loading) update(phase+' · '+pct+'%',(detail?detail+' · ':'')+'准备后自动继续',pct/100);
      });
      // The user can unblock a stalled download with the verified local
      // archive. This control belongs to this import, never to the next one.
      const showPack=()=>{
        if(pack || !current() || !('caches' in globalThis))return;
        pack=document.createElement('div');
        pack.className='waiting-pack';
        const button=document.createElement('button'),status=document.createElement('small');
        button.type='button';
        button.textContent='从离线包导入';
        status.setAttribute('role','status');
        button.onclick=()=>chooseModelPack(button,status,()=>{});
        pack.append(button,status);
        $('#'+where+'-busy-cancel').before(pack);
      };
      offerPack=setTimeout(showPack,6000);
      const kit=await mod.loadVideoKit(signal,phase=>{
        update(phase,'原片已保留，连接后自动继续',0);
        showPack();
      });
      clearTimeout(offerPack);
      pack?.remove();
      if (!current()) return;
      update('读取视频','正在解码首帧',0);
      let phase='逐帧分析';
      const read=q=>mod.analyzeVideoFile(file,document.createElement('video'),kit,{
        ...scanOptions(clip),signal,crop,turn:q,stepFps:60,uniform:true,onPreview,
        onMode: (mode,fraction)=>{
          if(mode==='formats')return update('准备兼容解码',Math.round(100*fraction)+'% · 仅在本机处理',fraction);
          phase=({compatible:'本机兼容解码',hevc:'HEVC 兼容解码',play:'播放采样',seek:'逐帧定位',decode:'逐帧分析'})[mode]||'读取视频';
          update(phase,'读取画面',0);
        },
        onProgress:(p,n,meta)=>{
          const pct=Math.floor(p*100);
          const timeline=clip ? '片段 '+Math.max(0,meta.seconds-meta.start).toFixed(1)+' / '+(meta.end-meta.start).toFixed(1) :
            meta.seconds.toFixed(1)+' / '+meta.total.toFixed(1);
          update((q?'校正方向 · ':'')+phase+' · '+pct+'%',timeline+' 秒 · 已识别 '+n+' 帧',p);
        },
      });
      res=await read(turn);
      const suggestion=!testing && settings.turn==null && !crop && !res.crowded &&
        res.segments.length===1 && runningTurn(res.frames,res.aspect);
      if(suggestion && current()) {
        let candidate;
        try {
          candidate=await read(suggestion);
          if(current() && confirmedRun(candidate,res)){
            URL.revokeObjectURL(res.url);
            turn=suggestion;
            res=candidate;
            res.autoTurn=true;
          }
        } catch(e) {
          if(signal.aborted || e.name==='AbortError')throw e;
          // Keep the first observations if the optional pass cannot decode.
        } finally {
          if(candidate && candidate!==res)URL.revokeObjectURL(candidate.url);
        }
      }
      res.turn=turn;
    }
    if (!current()) return;
    if (res.stills?.length) {
      // Keep the prior result intact. There is no valid time series to
      // analyse, autoplay, export, save or attach to an athlete.
      showStills(panel,file,res,{edit,focus,rotate,replace,previous,reset:crop?()=>rescan(null,turn):null});
      reviewing=true;
      if(!testing)belt.value='';
      return;
    }
    if (res.frames.length<15) {
      const why=res.crowded>0 ? '画面中有多个候选，请框选要分析的人' :
        res.visible>0 ? '人体连续可见不足 15 帧，请框选清晰的人物' : '已读完画面，未找到清晰的人体';
      showIssue(panel,why,{retry,replace,focus,edit,info:res,previous,rotate,turn,back:previousControls.length?restoreControls:null});
      return;
    }
    const spans=res.segments;
    const type=selectedTest?.id || 'run';
    const region=crop?[crop.x,crop.y,crop.w,crop.h].map(n=>n.toFixed(6)).join(','):'full';
    const recordKey=[type,turn,region,res.slowFactor||1].join('/');
    if(!records.has(recordKey))records.set(recordKey,new Map());
    const saved=records.get(recordKey);
    const choices=[{id:'run',name:'跑步分析'},...TESTS];
    const select=(i,save=false,confirmed=false)=>{
      if (!current() || !spans[i]) return;
      const frames=spans[i];
      const capture=videoCapture(res,frames,crop);
      const spanKey=frames[0].t+'-'+frames.at(-1).t;
      const prior=saved.get(spanKey);
      const suggested=testing && !prior && !confirmed ? standingTurn(frames,res.aspect,type) : 0;
      const shouldSave=save && !prior && !suggested;
      let valid;
      (testing?testReplay:runReplay).bind(file,res.url,res.decoder);
      if (testing) {
        S.test.source='video';
        $$('#test-src-row .chip-btn').forEach(b=>b.classList.toggle('active',b.dataset.tsrc==='video'));
        loadTestFrames(frames,selectedTest,res.url,null,res.aspect,[],capture,!shouldSave);
        valid=S.test.result.valid!==false;
        if (valid && shouldSave) saved.set(spanKey,true);
      } else {
        setActiveSrc('video');
        const result=loadRunFrames(frames,{
          label:file.name,source:'video',fps:capture.fps,aspect:res.aspect,mediaUrl:res.url,
          mediaKind:'video',noSave:!shouldSave,capture,beltKmh,confirmClock:confirmed || !!prior,saved:prior||null,
        });
        valid=result.quality.sufficient;
        if (valid && shouldSave && S.run.saved) saved.set(spanKey,S.run.saved);
        if (prior) {
          S.run.saved=prior;
          S.run.at=prior.at;
          S.run.prev=baseline(loadHistory(),prior);
          renderSummary();
        }
      }
      retained=true;
      renderScan(panel,capture,{
        spans,index:i,select,focus,rotate,edit,showTurn:!valid || !!suggested,
        clockCheck:!testing && S.run.needsClock,
        suggestedTurn:suggested?(suggested+turn)%4:null,
        reset:crop?()=>rescan(null,turn):null,
        type,choices,suggestion:testing?S.test.result.suggestion:null,
        change:(next)=>{
          if (next===type || !current() || abortCtl || !choices.some(item=>item.id===next)) return;
          const page=next==='run'?'run':'test';
          go(page);
          if (page==='test') openTest(next);
          // Each player owns a distinct object URL. Reuse the original
          // joint observations in memory. Don't infer the new task again.
          importVideo(file,page,crop,{res,records,index:i,clip,base:reuse?.base,beltKmh:beltKmh??priorBelt??null});
        },
        exportPoints:()=>{
          const result=S[where].result;
          const meta={aspect:res.aspect,fps:capture.fps,capture,type,beltKmh,heightCm:S.height};
          const data={format:NATIVE_FORMAT,view:result.view,meta,frames:archive.pack(frames)};
          downloadFile(timestampName('running-world-'+type+'-joints'),JSON.stringify(data));
        },
        report:valid && saved.has(spanKey) ? ()=>{go('report');if(testing) renderReport(S.test.result);} : null,
        save:valid && !saved.has(spanKey) ? ()=>select(i,true,true) : null,
      });
      if (!valid) toast(testing?'已提取关节，可查看动作曲线':S.run.result.quality.gaitMotion===false?'已提取关节，可切换到其他动作':'已提取关节，可逐帧查看角度',3500);
      else if (shouldSave && saved.has(spanKey)) toast('分析完成');
    };
    // Ambiguity or multiple intervals must be resolved explicitly before a
    // record is attached to the athlete. Reopening a span never appends it again.
    select(reuse?.index??spans.indexOf(res.frames),!reuse && !clip && settings.turn==null && spans.length===1 && !res.crowded && !crop);
    if (!testing) belt.value='';
    panel.scrollIntoView({block:'nearest'});
  } catch (err) {
    if (signal.aborted || err.name==='AbortError') {
      restoreControls();
      if (S.page===where) toast('已取消，本次没有写入记录');
    } else if (current()) {
      const message=err.code==='MEDIA_OPEN_FAILED' || err.code==='MODEL_UNAVAILABLE' || err.code==='INFERENCE_FAILED' ||
          /画面|时长|文件为空|帧率/.test(err.message) ? err.message : '视频处理被中断，原片仍在，可直接重试';
      const restore=err.code==='MODEL_UNAVAILABLE' && err.retryable && ("caches" in globalThis)
        ? (button,status)=>chooseModelPack(button,status,()=>{if(current() && !abortCtl)retry();}) : null;
      showIssue(panel,message,{retry,replace,previous,restore,back:previousControls.length?restoreControls:null});
    }
  } finally {
    clearTimeout(offerPack);
    pack?.remove();
    off?.();
    if (res?.url && !retained) URL.revokeObjectURL(res.url);
    preview.remove();
    setBusyCancel(where,false);
    hideBusy(where);
    if (!retained && !reviewing && oldPlaying && current()) {
      if (testing) {
        S.test.playing=true;
        if(S.test.mediaUrl)testVideo.play().catch(()=>{});
      } else setPlay(true);
    }
    if (!testing) S.run.busy=false;
    if (abortCtl===controller) abortCtl=null;
  }
}

$('#file-pose').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  e.target.value = '';
  try {
    const text = await f.text();
    const parsed = parsePoseFile(text, f.name);
    const meta=parsed.meta;
    const aspect=Number.isFinite(meta.aspect)&&meta.aspect>=.05&&meta.aspect<=20?meta.aspect:1;
    const capture=meta.capture?.kind==='video' && meta.capture.frames===parsed.frames.length?meta.capture:null;
    const def=TESTS.find(t=>t.id===meta.type);
    if (def) {
      go('test');
      openTest(def.id);
      S.test.source='import';
      $$('#test-src-row .chip-btn').forEach(b=>b.classList.remove('active'));
      loadTestFrames(parsed.frames,def,null,null,aspect,[],capture,true);
      return toast('已重新计算本段关节数据');
    }
    S.view = parsed.view==='oblique'?'auto':parsed.view;
    renderFields();
    setActiveSrc('import');
    const speed=Number.isFinite(meta.beltKmh)&&meta.beltKmh>0&&meta.beltKmh<=50?meta.beltKmh:null;
    const fromVideo=!!capture;
    const review=(save=false)=>{
      const result=loadRunFrames(parsed.frames,{label:f.name,source:'import',fps:meta.fps,aspect,
        capture,beltKmh:speed,noSave:fromVideo&&!save,confirmClock:save});
      if(!fromVideo || !result?.quality.sufficient)return;
      renderScan($('#run-scan'),capture,{
        pointsOnly:true,clockCheck:S.run.needsClock,
        save:!S.run.saved?()=>review(true):null,report:S.run.saved?()=>go('report'):null,
      });
      if(S.run.saved)toast('已保存本段');
    };
    review();
    toast(fromVideo?'已复算关节数据，未新增记录':'分析完成');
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
  testReplay.clear();
  renderScan($('#test-scan'),null);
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
  abortCtl?.abort();
  S.test.source='demo';
  const def = TESTS.find((t) => t.id === id);
  if (!def) return;
  const frames = TEST_DEMOS[id]({});
  loadTestFrames(frames, def, null);
}

function loadTestFrames(frames, def, mediaUrl, replay = null, aspect=replay?.aspect||1, speeds=replay?.speeds||[],captureQuality=replay?.capture||null,noSave=false) {
  renderScan($('#test-scan'),captureQuality);
  const raw = normalizeFrames(frames);
  const norm = motionFrames(raw,captureQuality);
  const t = S.test;
  if(!mediaUrl || t.source!=='video')testReplay.clear();
  t.bench?.stop();t.bench=null;
  t.frames = norm;
  t.capture=captureQuality;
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
    testVideo.onerror=()=>{
      if(t.mediaUrl!==mediaUrl)return;
      const enabled=testReplay.activate(mediaUrl);
      t.mediaUrl=null;
      URL.revokeObjectURL(mediaUrl);
      if(!enabled)toast('可查看关节轨迹和结果，浏览器无法播放原片');
    };
    // A fast tap on a rep can precede loadedmetadata (particularly WebKit).
    // Honour the selected source frame, even when it changed during loading.
    const align=()=>{
      if(t.mediaUrl!==mediaUrl || t.frames!==norm)return;
      applyStageAspect('test',testVideo);
      testVideo.currentTime=(raw[t.idx].t+.51)/1000;
      $('#speed').onchange();
    };
    testVideo.onloadedmetadata=align;
    if(testVideo.src===mediaUrl && !testVideo.error){
      if(testVideo.readyState>=1)align();
    }else testVideo.src=mediaUrl;
    testVideo.muted = true;
    testVideo.playsInline = true;
    testVideo.classList.remove('visible');
  } else {
    testVideo.classList.remove('visible');
    testVideo.onloadedmetadata=testVideo.onerror=null;
    testVideo.removeAttribute('src');
    testVideo.load();
    applyStageAspect('test', null);
  }

  const r = replay?.result || analyzeTest(metricFrames(norm,aspect), { type: def.id, view: def.view, heightCm: S.height });
  if (captureQuality) r.capture=captureQuality;
  t.result = r;
  if (!noSave && t.source !== 'demo' && !replay && r.valid!==false) {
    const row = {aspect,speeds,source:t.source,capture:captureQuality,kind:'test',type:def.id,view:def.view,label:def.name,id:newId(),at:Date.now(),height:S.height,frames:archive.pack(raw),result:r,score:r.score,version:2};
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
      row.weight=weight.value===''?null:Number(weight.value);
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
    if (S.page !== 'test' || !t.frames || !t.playing || testReplay.waiting) return;
    if (t.mediaUrl) {
      if(!videoReady(testVideo) || testVideo.seeking)return;
      const elapsed=testVideo.currentTime*1000/slowFactor(t.capture)-t.frames[0].t;
      t.tMs = clamp(elapsed,0,t.durMs);
      if (elapsed > t.durMs+20/slowFactor(t.capture) || testVideo.ended) {
        testVideo.currentTime = sourceTime(t.frames[0].t,t.capture)/1000;
        testVideo.play().catch(()=>{});
        t.tMs = 0;
      }
      t.idx = testFrame(t);
    } else {
      t.tMs = (t.tMs + dt*Number($('#speed').value)/slowFactor(t.capture)) % t.durMs;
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
  const picture=t.mediaUrl && videoReady(testVideo) ? testVideo : testReplay.frame(sourceTime(t.frames[i].t,t.capture));
  if(picture===undefined)return;
  const useVideo=!!picture;
  const lift=Array.isArray(t.result?.reps)?t.result:null;
  if(lift && $('#arm-now')){
    $('#arm-now').textContent=lift.chart.series.map(a=>a.label+' '+f1(a.values[i])+'°').join(' · ');
    $$('.reps button').forEach((b,k)=>b.classList.toggle('current',i>=lift.reps[k].start&&i<=lift.reps[k].end));
  }
  testRenderer.draw(t.frames[i], {
    coach:t.source==='demo'?{frames:t.frames,ms:t.tMs,id:t.active,front:TESTS.find(d=>d.id===t.active)?.view==='frontal'}:null,
    trail:lift?t.frames.slice(Math.max(0,i-20),i+1).map(f=>f.lm[15+lift.side]).filter(p=>p.v>.35):null,
    video:picture,turn:t.capture?.turn,
    fit:t.fit,
    grid: !useVideo,
    groundY: useVideo ? null : 0.9,
    comVertical: !useVideo,
    highlightStance: false,
  });
  t.cursor?.(i);
  t.bench?.draw(i,picture);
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
  t.tMs = t.frames[t.idx].t-t.frames[0].t;
  if (t.mediaUrl && testVideo.readyState>=1) {
    try { testVideo.currentTime = (sourceTime(t.frames[t.idx].t,t.capture)+0.51) / 1000; } catch (err) { /* ignore */ }
  }
  drawTest();
});

function renderTestResult(r, def) {
  const cls = r.level;
  $('#test-result').innerHTML = `
    <div class="verdict">
      <div>
        <div class="num" style="color:${cls === 'good' ? 'var(--good)' : cls === 'warn' ? 'var(--warn)' : 'var(--bad)'}">${Number.isFinite(r.score)?f1(r.score)+'<small>/100</small>':'—'}</div>
        <div class="lbl">${r.levelText}</div>
      </div>
      <div><h4>${esc(r.name)}</h4><p>${esc(r.summary)}</p></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${esc(r.chart.title)}</h3><span class="sub">${esc(r.chart.unit)}</span></div>
      <div class="chart-wrap"><div id="test-chart"></div></div>
      <div class="legend">${r.chart.series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
    </div>

    <div class="card" ${r.metrics.length?'':'hidden'}>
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
      <div class="card-head"><h3>${r.valid===false?"取景建议":Array.isArray(r.reps)?"如何计算":"可能的原因"}</h3></div>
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
      if(testVideo.readyState>=1)testVideo.currentTime=(sourceTime(t.frames[i].t,t.capture)+0.51)/1000;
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
      frames: S.test.frames,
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
  const run = !S.run.needsClock && S.run.result?.quality.sufficient ? S.run.result : null;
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
  const recordId=ctx.run?S.run.saved?.id:sessions.find(x=>x.result===(test||Object.values(ctx.tests)[0]))?.id;
  if(hasAny && ctx.run?.source!=='demo' && recordId){
    const coach=document.createElement('button');
    coach.className='btn rw-coach-link';coach.textContent='请教练解读';
    coach.onclick=()=>go('coach',{context:{recordId}});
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

function drawCompareSide(side, renderer, cycle) {
  const i = frameIndexAt(side, S.cmp.phase,cycle);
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
  drawCompareSide(c.a, cmpRendererA,c.cycles?.a??null);
  drawCompareSide(c.b, cmpRendererB,c.cycles?.b??null);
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
  c.cycles=alignedCycles(c.a,c.b);
  const foot=c.cycles?.foot==='left'?'左脚':'右脚';
  const mode=c.cycles?foot+'触地对齐 · 一个步态周期':'同侧周期不足 · 按各自全程回放';
  $('#cmp-sub').textContent = `${stampOf(c.a.rec.at)} → ${stampOf(c.b.rec.at)} · ${mode}`;
  $('.cmp-phase-meta span:first-child').textContent=c.cycles?'0% '+foot+'触地':'0% 起点';
  $('.cmp-phase-meta span:last-child').textContent=c.cycles?'100% 再次触地':'100% 终点';
  $('#cmp-phase').setAttribute('aria-label',c.cycles?'步态相位':'各自全程进度');
  $('#cmp-play').setAttribute('aria-label',c.cycles?'播放一个步态周期':'并排播放全程');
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
  if (S.run.needsClock || !r || !r.quality.sufficient) {
    toast(S.run.needsClock?'先确认原片速度':'先做一次能算分的跑步分析');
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
  r.saved=runRow(r.raw,r.result,{id:newId(),at:r.at,label:r.label,height:S.height,mass:S.mass,fps:r.fps,aspect:r.aspect,source:r.source,capture:r.capture,beltKmh:r.beltKmh});
  r.prev=baseline(loadHistory(),r.saved);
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
    beltKmh:Number.isFinite(x.beltKmh)&&x.beltKmh>0&&x.beltKmh<=50?x.beltKmh:null,
    capture:capture&&[capture.fps,capture.frames,capture.percent].every(Number.isFinite)?capture:null,aspect:Number.isFinite(x.aspect)?x.aspect:1,speeds,reference:reference(x.reference,speeds),id:x.id,at:x.at,height,mass,fps,weight:Number.isFinite(x.weight)?x.weight:null,label:String(x.label||'导入记录'),view:x.view};
  if (x.kind==='test') {
    const result=analyzeTest(metricFrames(motionFrames(raw,meta.capture),meta.aspect),{type:x.type,view:x.view,heightCm:height});result.createdAt=x.at;
    if(meta.capture) result.capture=meta.capture;
    return {...meta,kind:'test',type:x.type,label:result.name,result,score:result.score,frames:archive.pack(raw)};
  }
  const videoClock=meta.capture?.kind==='video'||['video','camera'].includes(meta.source);
  const aligned=smoothFrames(motionFrames(raw,meta.capture),{trackLegs:videoClock,aspect:meta.aspect});
  const result=analyzeSession(metricFrames(aligned.frames,meta.aspect),{view:x.view,heightCm:height,bodyMassKg:mass,source:'import',label:meta.label,fps:motionRate(fps,meta.capture),smooth:false,videoClock,beltKmh:meta.beltKmh,reassigned:aligned.reassigned});
  if(meta.capture)result.quality.capture=meta.capture;
  result.quality.jumpRate=aligned.rate;
  if(x.supportEdits?.length){
    const check=checkSupports(result,aligned.frames,x.supportEdits);
    result.quality.supportCheck=check;
    meta.supportEdits=check.edits;
  }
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
      <p class="p-sub" style="margin-top:0">选两段跑步记录，在同一相位回看关节和步态曲线。</p>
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
    const prev = baseline(list.slice(i+1),h);
    const d = prev && Number.isFinite(prev.score) && Number.isFinite(h.score) ? h.score - prev.score : NaN;
    const delta = Number.isFinite(d) && Math.abs(d) > 0.5
      ? ` · <b class="${d > 0 ? 'down' : 'up'}">${d > 0 ? '+' : ''}${d.toFixed(0)}</b>`
      : '';
    return `
    <div class="hist">
      <div class="sc" style="color:${h.score >= 80 ? 'var(--good)' : h.score >= 60 ? 'var(--warn)' : 'var(--bad)'}">${f1(h.score)}</div>
      <div class="m">
        <b>${esc(h.label)}</b>
        <span>${new Date(h.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${h.kind==='test'?'动作测试':h.faults+' 处待调整 · 步频 '+f1(h.cadence)+(h.result?.quality?.limited?' · 样本有限':'')}${delta}</span>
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
    go('test',{review:true}); openTest(rec.type,rec); return;
  }
  S.height=rec.height||172;
  S.mass=rec.mass??null;
  S.view=rec.view==='oblique'?'auto':rec.view;
  renderFields();
  setActiveSrc('import');
  loadRunFrames(rec.frames,{label:rec.label,source:'import',fps:rec.fps||30,noSave:true,saved:rec});
  S.run.prev=baseline(loadHistory(),rec);
  renderSummary();
  if(!silent)go('run',{review:true});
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
// The optional rescue ZIP is read locally. It contains no training data.
function chooseModelPack(button,status,done) {
  // Web views need the input to stay attached until the native chooser
  // returns. Clear the value so a retry can pick the same ZIP again.
  const input=$('#file-models');
  input.value='';
  input.oncancel=()=>{input.onchange=null;};
  input.onchange=async()=>{
    const file=input.files[0];
    input.value='';
    input.onchange=null;
    if(!file)return;
    button.disabled=true;
    status.textContent='正在校验离线资源…';
    try {
      const {installModelPack}=await import('./io/modelAssets.js');
      await installModelPack(file,p=>{status.textContent='正在校验并保存 · '+p+'%';});
      status.textContent='识别和兼容解码资源均已校验并缓存。';
      if(button.isConnected)done();
    }catch(e){
      status.textContent=/^(请选择完整|浏览器无法保存|请用 HTTPS)/.test(e.message)
        ?e.message:'无法读取离线包，请检查 ZIP 是否完整或更新浏览器。';
    }finally{button.disabled=false;}
  };
  input.click();
}

function trackModel() {
  // The offline shell is optional. Let first-use models and the media parser
  // get the connection before the service worker fetches the rest of the app.
  let started=false;
  const setupOffline=()=>{
    if (started) return;
    started=true;
    registerSW();
  };
  if(needsPoseWarmup)$('#offline').textContent='识别资源准备后将缓存离线页面。';
  else setupOffline();
  const prepare=$('#cache-models');
  const summary=$('#cache-result');
  const restore=$('#import-models');
  const check=$('#check-models');
  const present=$('#model-files');
  const audit=async()=>{
    check.disabled=prepare.disabled=true;
    summary.textContent='正在核对本机文件…';
    try {
      const {inspectOffline,hasAssets,resources}=await import('./io/modelAssets.js');
      const {valid,damaged}=await inspectOffline((n,total)=>{summary.textContent='本机校验 '+n+' / '+total;});
      const groups=[['全身 33 点',['full']],['轻量 33 点',['lite']],['独立识别',['simd','scalar']],['兼容解码',['formats']]];
      present.replaceChildren(...groups.map(([title,names])=>{
        const cell=document.createElement('div'),label=document.createElement('b'),state=document.createElement('span');
        const ready=names.some(k=>hasAssets(valid,k));
        cell.dataset.ready=String(ready);
        label.textContent=title;
        state.textContent=ready?'文件已校验':'待补齐';
        cell.append(label,state);
        return cell;
      }));
      present.hidden=false;
      const missing=Object.keys(resources).filter(k=>!valid.has(k));
      const mb=missing.reduce((a,k)=>a+resources[k][1],0)/1000000;
      summary.textContent=missing.length===0?'识别与兼容解码均已缓存 · '+valid.size+'/'+valid.size+' 校验通过':
        '已校验 '+valid.size+'/'+Object.keys(resources).length+' 个文件'+(damaged.length?'，'+damaged.length+' 个需重新下载':'')+
        '。补齐'+(mb<.1?'不到 0.1':'约 '+mb.toFixed(1))+' MB。';
      if(navigator.serviceWorker?.controller)await showOffline();
    }catch {summary.textContent='无法读取离线资源，仍可联网分析。';}
    finally{check.disabled=prepare.disabled=false;}
  };
  check.onclick=audit;
  $('#check-update').onclick=checkUpdate;
  window.addEventListener('rw-models-ready',()=>{
    if(!check.disabled && S.page==='profile')audit();
    else present.hidden=true;
    setupOffline();
  });

  restore.onclick=()=>chooseModelPack(restore,summary,()=>{
    import('./io/poseSource.js').then(m=>m.preloadPoseKit()).catch(()=>{});
  });
  prepare.onclick=async()=>{
    prepare.disabled=check.disabled=true;
    summary.textContent='正在检查本机资源…';
    try {
      const { prepareOffline }=await import('./io/modelAssets.js');
      const ok=await prepareOffline(p=>{summary.textContent='正在准备离线识别 · '+p+'%';});
      if(ok){
        setupOffline();
        await audit();
      }else summary.textContent='本次可用，存储空间不足或浏览器限制了离线保存。';
    } catch {
      summary.textContent='下载未完成。联网后再点一次，已保存的部分可复用。';
    } finally { prepare.disabled=check.disabled=false; }
  };
  const chip=$('#model-chip'), txt=$('#model-chip-text');
  import('./io/poseSource.js').then((mod)=>{
    let timer;
    mod.observePoseKit(st=>{
      clearTimeout(timer);
      chip.hidden=st.phase==='idle' || !!st.error;
      chip.classList.toggle('ready',st.ready);
      if(st.ready) setupOffline();
      else if(st.error) timer=setTimeout(setupOffline,8000);
      if(st.ready) {
        txt.textContent='本机识别已就绪';
        timer=setTimeout(()=>{chip.hidden=true;},3600);
      } else if(st.loading) txt.textContent='准备中 '+st.pct+'%';
      const status=$('#offline-vision');
      const name={full:'全身 33 点',lite:'轻量 33 点',simd:'独立识别',scalar:'通用识别'}[st.model];
      if(status)status.textContent=st.ready?name+' · '+(st.offline?'本机可用':'本次可用'):
        st.error?'联网或导入离线包后可继续':st.loading?st.phase+' · '+st.pct+'%':'选片后自动准备识别';
    });
    // Selection and live capture call the loader directly. Delay only
    // speculative work, so a quick switch or reload cannot start a 19 MB
    // transfer and CacheStorage writes in a document that is closing.
    let warmup;
    const cancelWarmup=()=>clearTimeout(warmup);
    schedulePoseWarmup=()=>{
      cancelWarmup();
      if(!needsPoseWarmup){setupOffline();return;}
      if(document.hidden || mod.poseKitState.ready || mod.poseKitState.loading)return;
      warmup=setTimeout(()=>{
        if(needsPoseWarmup && !document.hidden && !mod.poseKitState.loading && !mod.poseKitState.ready)
          mod.loadPoseKit().catch(()=>{});
      },1250);
    };
    window.addEventListener('pagehide',cancelWarmup);
    window.addEventListener('pageshow',e=>{if(e.persisted)schedulePoseWarmup();});
    document.addEventListener('visibilitychange',schedulePoseWarmup);
    window.addEventListener('online',()=>{if(!abortCtl && mod.poseKitState.error)schedulePoseWarmup();});
    schedulePoseWarmup();
  }).catch(()=>{chip.hidden=true;setupOffline();});
}

// Report what the active service worker actually has on this device. The
// model pack is checked separately. Keep other tabs and recordings untouched.
// A cached response carries its own URL, which may lose the request's ?v=
// or replace it with ?release=. Read the entry actually named by this page.
const entryScript=document.querySelector('script[type="module"][src^="js/app.js"]');
const releaseCode=new URL(entryScript?.src||import.meta.url).searchParams.get('v');
const cacheRelease='running-world-web-'+releaseCode;
function releaseStatus(worker,repair){
  return new Promise(resolve=>{
    if(!worker){resolve(null);return;}
    const channel=new MessageChannel();
    const done=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
    const timer=setTimeout(()=>done(null),repair?27000:3000);
    channel.port1.onmessage=e=>done(e.data);
    try{worker.postMessage(repair?'running-world-repair':'running-world-offline',[channel.port2]);}
    catch{done(null);}
  });
}
async function showOffline(repair=false){
  const sw=navigator.serviceWorker;
  const worker=sw?.controller;
  if(!worker)return;
  const info=await releaseStatus(worker,repair===true);
  if(worker!==sw.controller)return;
  const status=$('#offline');
  if(!info || !Number.isInteger(info.missing)){
    status.textContent='离线页面尚未确认，请在联网时复查。';
    return info;
  }
  const ready=info.missing===0;
  status.textContent=ready?'离线页面已就绪 · '+info.total+' 个文件':'离线页面缺少 '+info.missing+' 个文件，联网后点「检查网页更新」补齐。';
  if(releaseCode && info.app!==cacheRelease && ready && Number(info.app.split('-').at(-1))>Number(releaseCode)){
    const hint=$('#update-hint');
    hint.hidden=false;
    $('button',hint).onclick=()=>hint.hidden=true;
    $('#version-result').textContent='新版已备好，可在新页面打开';
  }
  return info;
}
function registerSW(){
  const status=$('#offline');
  const sw=navigator.serviceWorker;
  if(!sw || (!window.isSecureContext && location.hostname!=='localhost')){
    status.textContent='当前浏览器不支持离线重开网页。';
    return;
  }
  status.textContent='正在缓存离线页面…';
  sw.addEventListener('controllerchange',showOffline);
  if(sw.controller)showOffline();
  sw.register('./sw.js',{updateViaCache:'none'}).then(()=>sw.ready)
    .then(showOffline).catch(()=>{
      if(!sw.controller)status.textContent='离线页面未缓存，联网后可重试。';
    });
}

// Only the user-initiated button checks the network. A browser which cannot
// install workers can still use the ordinary online entry.
async function checkUpdate(){
  const btn=$('#check-update'),status=$('#version-result');
  const sw=navigator.serviceWorker;
  if(!sw || !navigator.onLine){
    status.textContent=sw?'联网后可检查更新':'当前浏览器仅支持在线打开';
    return;
  }
  btn.disabled=true;
  status.textContent='检查中…';
  try{
    const reg=await sw.getRegistration('./') || await sw.register('./sw.js',{updateViaCache:'none'});
    if(!reg.installing)await reg.update();
    const worker=reg.installing||reg.waiting;
    if(worker) {
      status.textContent='正在准备离线页面…';
      await new Promise((ok,fail)=>{
        function changed(){
          if(!['activated','redundant'].includes(worker.state))return;
          clearTimeout(timer);
          worker.removeEventListener('statechange',changed);
          worker.state==='activated'?ok():fail();
        }
        const timer=setTimeout(()=>{
          worker.removeEventListener('statechange',changed);
          fail();
        },90000);
        worker.addEventListener('statechange',changed);
        changed();
      });
    }
    const state=await showOffline(true);
    if(!state || !Number.isInteger(state.missing))status.textContent='暂时无法确认，请稍后重试。';
    else if(state.missing>0)status.textContent='离线页面未补齐，请联网后重试。';
    else if(state.app===cacheRelease)status.textContent='当前已是最新版';
  }catch {status.textContent='未能检查更新，可继续使用当前版本。';}
  finally {btn.disabled=false;}
}

// ---------------------------------------------------------------- 键盘
document.addEventListener('keydown', (e) => {
  if (S.page !== 'run' || !S.run.frames) return;
  const tag = e.target && e.target.tagName;
  if ((tag === 'BUTTON' && !document.activeElement?.closest('#run-supports')) || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space' && tag!=='BUTTON') {
    e.preventDefault();
    setPlay(!S.run.playing);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    seekTo(S.run.frames[Math.min(S.run.frames.length-1,S.run.idx+1)].t-S.run.t0,true,true);
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    seekTo(S.run.frames[Math.max(0,S.run.idx-1)].t-S.run.t0,true,true);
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
addEventListener('pagehide',()=>{stopStream();suspendStills();runReplay.suspend();testReplay.suspend();});

async function restoreCloud(snapshot){
  const ids=new Set(sessions.map(x=>x.id));
  const rows=archive.validateBackup(snapshot,TESTS).filter(x=>!ids.has(x.id)&&real(x)).map(restoreRow);
  const changes=restorePrefs(snapshot.prefs);
  await archive.put(rows);
  try{savePrefs(changes)}catch(err){await Promise.all(rows.map(r=>archive.remove(r.id)));throw err}
  location.reload();
}
