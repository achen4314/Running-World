export { loadPoseKit, loadVideoKit, preloadPoseKit, observePoseKit, poseKitState } from './poseEngine.js';

/** 浏览器支持的无声回放格式 */
export function pickMime() {
  const list = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const m of list) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

import { poseKitState } from './poseEngine.js';
import { abortCheck, bounded } from './modelAssets.js';
import { interval, surface, makeSchedule, decodeTrack } from './mediaFrames.js';
import { newTrack } from './poseTrack.js';

function resetVideo(el) {
  try { el.pause(); } catch {}
  try { el.removeAttribute('src'); } catch {}
  try { el.srcObject = null; } catch {}
  try { el.load(); } catch {}
}
export function releaseVideo(el) {
  const url = el.dataset?.blobUrl || el.src;
  resetVideo(el);
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  if (el.dataset) delete el.dataset.blobUrl;
  el.classList.remove('visible');
}

// Install handlers before every source change and remove on *all* exits. In
// particular a timeout must not keep polling a later video using this element.
function ready(video, url, timeout, signal) {
  return new Promise((resolve,reject) => {
    const events = ['loadedmetadata','loadeddata','canplay'];
    let timer, poll;
    const finish = (error) => {
      clearTimeout(timer);
      clearInterval(poll);
      signal?.removeEventListener('abort', cancel);
      events.forEach(k=>video.removeEventListener(k,ok));
      video.removeEventListener('error',bad);
      if (error) reject(error);
      else resolve();
    };
    const ok = () => {
      if (video.readyState >= 1 && video.videoWidth && video.videoHeight) finish();
    };
    const cancel = () => finish(new DOMException('已取消','AbortError'));
    const bad = () => finish(Error('解码不可用'));
    try {
      abortCheck(signal);
      events.forEach(k=>video.addEventListener(k,ok));
      video.addEventListener('error',bad);
      signal?.addEventListener('abort',cancel,{once:true});
      timer = setTimeout(bad,timeout);
      poll = setInterval(ok,100);
      video.src = url;
    } catch (e) { finish(e); }
  });
}
async function seek(video, t, signal) {
  let handler;
  try {
    const done = new Promise((resolve) => {
      handler = resolve;
      video.addEventListener('seeked', handler);
      video.currentTime = t;
    });
    await bounded(done, 1400, signal, '视频定位超时');
    return !video.seeking && Math.abs(video.currentTime-t)<0.08;
  } catch (e) {
    abortCheck(signal);
    return false;
  } finally { video.removeEventListener('seeked',handler); }
}

async function bySeek(video, options, visit, view, info) {
  const fps = Math.min(20,options.stepFps || 20);
  const count = Math.max(1, Math.floor(info.duration * fps));
  let misses = 0, read = 0, prev = -1;
  info.decoder = 'seek';
  options.onMode?.('seek');
  for (let i = 0; i < count; i++) {
    abortCheck(options.signal);
    const t = info.start + i/fps;
    if (!(await seek(video,t,options.signal)) || video.currentTime <= prev) {
      if (++misses>=3) throw Error('取不到连续画面，请确认视频已下载到相册');
      continue;
    }
    misses = 0;
    prev = video.currentTime;
    await visit(view.draw(video), prev, info);
    read++;
  }
  if (!read) throw Error('没有读到画面');
  return { ...info, decoded:read };
}

async function byPlayback(video, options, visit, view, info) {
  options.onMode?.('play');
  const signal = options.signal, take = makeSchedule(info.start,options.stepFps);
  const rate = options.rate || 0.65;
  try { video.currentTime = info.start; video.playbackRate = rate; } catch {}
  let count = 0, last = -1, move = performance.now();
  let frame, timer;
  const clear = () => {
    clearTimeout(timer);
    if (frame == null) return;
    if (video.requestVideoFrameCallback) video.cancelVideoFrameCallback?.(frame);
    else cancelAnimationFrame(frame);
    frame = null;
  };
  try {
    await bounded(video.play(), 2200, signal, '播放没有响应');
    do {
      abortCheck(signal);
      const t = await bounded(new Promise((resolve) => {
        const go = (_,meta) => {
          clear();
          resolve(meta?.mediaTime ?? video.currentTime);
        };
        timer = setTimeout(go,250);
        if (video.requestVideoFrameCallback) frame=video.requestVideoFrameCallback(go);
        else frame=requestAnimationFrame(go);
      }), 0, signal);
      if (t>last) { last=t; move=performance.now(); }
      else if (performance.now()-move>2400 || video.error) throw Error('视频播放中断');
      if (video.seeking || t<info.start) continue;
      if (t>=info.end) break;
      if (take(t)) {
        const before = performance.now();
        await visit(view.draw(video),t,info);
        count++;
        const cost = performance.now()-before;
        const target = 800/Math.max(options.stepFps||30,1)/Math.max(1,cost);
        if (target < video.playbackRate*0.75) {
          try { video.playbackRate=Math.max(0.125,target); } catch {}
        }
      }
    } while (!video.ended);
    if (count<5 || last<info.end-0.2) throw Error('视频画面不完整');
    return { ...info, decoded:count };
  } finally {
    clear();
    video.pause();
    try { video.playbackRate=1; } catch {}
  }
}

async function nativeVideo(video, url, options, create) {
  const {signal,metadataMs=6500,attempts=2} = options;
  video.playsInline = video.muted = true;
  video.loop = false;
  video.preload = 'auto';
  for (const key of ['playsinline','webkit-playsinline','x5-playsinline']) video.setAttribute?.(key,'true');
  for (let attempt=0; attempt<attempts; attempt++) {
    resetVideo(video);
    try {
      await ready(video,url,metadataMs,signal);
      break;
    } catch (e) {
      abortCheck(signal);
      if (attempt===attempts-1 || video.error?.code === 4)
        throw Object.assign(Error('浏览器打不开这段视频，请检查原片是否完整，或导出为 H.264 MP4 再试'),{
          code:'MEDIA_OPEN_FAILED', detail:{mediaError:video.error?.code,readyState:video.readyState},
        });
    }
  }
  if (!Number.isFinite(video.duration)) {
    // MediaRecorder can produce a WebM without a finite duration.
    await seek(video,1e8,signal);
  }
  const duration = Number.isFinite(video.duration) ? video.duration :
    (options.startSec||0)+options.maxSeconds;
  const range = interval(0,duration,options);
  const view = surface(video.videoWidth,video.videoHeight,options);
  const info = { ...range, aspect:view.aspect,total:duration,decoder:'playback' };
  const mayPlay = !options.uniform || (video.requestVideoFrameCallback && !options.preferSeek);
  if (mayPlay) {
    try { return await byPlayback(video, options, await create(), view, info); }
    catch (e) {
      abortCheck(signal);
      if (e.code==='MODEL_UNAVAILABLE' || e.code==='INFERENCE_FAILED') throw e;
    }
  }
  return bySeek(video, options, await create(), view, info);
}

// Each pass owns its track, including fallback after partial decoding. No
// interleaving timestamps from different decoders, clips or people.
export async function analyzeVideoFile(file, videoEl, kit, options = {}) {
  const { signal, onProgress = () => {} } = options;
  abortCheck(signal);
  if (!file?.size) throw Error('文件为空，请先从相册下载原片');
  const url = URL.createObjectURL(file);
  let track, info, lastYield = performance.now(), lastPreview = -1;
  async function create() {
    await kit.reset?.(signal);
    track = newTrack(options);
    lastPreview = -1;
    return async (canvas, seconds, range) => {
      abortCheck(signal);
      const ts = Math.round(seconds*1000);
      let result;
      try {
        result = kit.infer ? await kit.infer(canvas,ts,signal) : kit.landmarker.detectForVideo(canvas,ts);
        abortCheck(signal);
        track.push(result.landmarks,canvas,ts);
      } catch (e) {
        abortCheck(signal);
        if (e.code==='MODEL_UNAVAILABLE') throw e;
        throw Object.assign(Error('当前画面无法计算，请重试此视频'),{code:'INFERENCE_FAILED',cause:e});
      }
      if (seconds-lastPreview>=0.2) {
        options.onPreview?.(canvas,seconds);
        lastPreview = seconds;
      }
      onProgress(Math.min(0.995,(seconds-range.start)/range.duration),track.counts.visible,
        { ...track.counts, seconds, total:range.total, start:range.start,end:range.end,decoder:range.decoder });
      // Decoded video can be much faster than playback. Yield for UI,
      // cancellation and tab visibility changes even on a synchronous CPU.
      if (performance.now()-lastYield>55) {
        await new Promise(r=>setTimeout(r,0));
        lastYield=performance.now();
      }
    };
  }
  try {
    if (file instanceof Blob && !options.nativeOnly) {
      for (const software of [false,true]) {
        try {
          info = await decodeTrack(file,options,await create(),software);
          break;
        } catch (e) {
          abortCheck(signal);
          if (e.code==='MODEL_UNAVAILABLE' || e.code==='INFERENCE_FAILED') throw e;
          if (!e.retryHevc) break;
        }
      }
    }
    // Prefer a source-timestamp reader for legacy containers. Decoding
    // through real-time playback can drop frames on a busy device.
    let triedCompatibility=false;
    const eligible=!options.nativeOnly && file instanceof Blob && file.size>=128;
    const compatible=async()=>{
      triedCompatibility=true;
      const {decodeCompatible}=await import('./compatDecode.js');
      return decodeCompatible(file,options,await create());
    };
    const guard=e=>{
      abortCheck(signal);
      if(['MODEL_UNAVAILABLE','INFERENCE_FAILED'].includes(e.code))throw e;
    };
    if(!info && eligible && (typeof VideoDecoder!=='undefined' ||
        /\.(avi|flv|wmv|asf|mpe?g|rm|rmvb|vob|ogv)$/i.test(file.name||''))) {
      try { info=await compatible(); }
      catch(e) { guard(e); }
    }
    if (!info) {
      try { info=await nativeVideo(videoEl,url,options,create); }
      catch(original) {
        guard(original);
        if(!eligible)throw original;
        if(!triedCompatibility) {
          resetVideo(videoEl);
          try { info=await compatible(); }
          catch(e) {guard(e);}
        }
        if(!info) {
          if(navigator.onLine===false)throw Error('此视频需要兼容解码，请联网备好离线资源后重试原片');
          throw original;
        }
      }
    }
    abortCheck(signal);
    const out = track.finish();
    const frames = out.frames;
    const span = frames.at(-1)?.t-frames[0]?.t;
    onProgress(1,out.visible,{ ...track.counts,seconds:info.end,total:info.total,start:info.start,end:info.end,decoder:info.decoder });
    return {
      ...out, url, startSec:info.start, aspect:info.aspect, slowFactor:options.slowFactor||1,
      durationMs:Math.round(info.duration*1000), videoDurationMs:Math.round(info.total*1000),
      sampledFps:span>0 ? (frames.length-1)*1000/span : 0,
      decoder:info.decoder, decoded:info.decoded, ptsOriginMs:Math.round((info.ptsOrigin||0)*1000), codec:info.codec, model:poseKitState.model,
      delegate:kit.landmarker.__delegate || 'unknown', viaSeek:info.decoder==='seek',
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    abortCheck(signal);
    throw e;
  } finally {
    resetVideo(videoEl);
    videoEl.classList.remove('visible');
  }
}
