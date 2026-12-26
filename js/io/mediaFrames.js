// Presentation timestamps come from the video stream, not inference speed,
// requestAnimationFrame or wall time. Keep just a small pool of decoded frames.
import { drawOriented,turnOf,turnedBox,turnedAspect } from '../core/orientation.js';
import { abortCheck, bounded } from './modelAssets.js';

export function interval(start, end, options) {
  const minimum = Math.max(start, Number(options.startSec) || 0);
  const maximum = Math.min(end, minimum + (options.maxSeconds ?? Infinity));
  if (!Number.isFinite(minimum + maximum) || maximum <= minimum) throw Error('未读到有效的视频时长');
  return { start: minimum, end: maximum, duration: maximum - minimum };
}

// Some transport streams start at a non-zero PTS. Show elapsed video time,
// keeping the original offset in the exported capture for reconstruction.
export function trackClock(first,end,options={}) {
  const ptsOrigin=Math.max(0,first);
  const total=end-ptsOrigin;
  return {...interval(0,total,options),ptsOrigin,total};
}

export function surface(w, h, options) {
  if (![w,h].every((n) => n > 0 && Number.isFinite(n))) throw Error('视频尺寸异常');
  const turn=turnOf(options.turn);
  const area=options.crop || {x:0,y:0,w:1,h:1};
  if (!(area.w > 0 && area.h > 0 && area.x >= 0 && area.y >= 0 &&
    area.x + area.w <= 1.001 && area.y + area.h <= 1.001)) throw Error('请重新框选画面');
  const raw=turnedBox(area,-turn);
  const width=area.w*(turn%2?h:w), height=area.h*(turn%2?w:h);
  const scale = Math.min(1, 720/Math.max(width,height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(2, Math.round(width*scale));
  cv.height = Math.max(2, Math.round(height*scale));
  const ctx = cv.getContext('2d',{willReadFrequently:true,alpha:false});
  return {
    canvas:cv,aspect:turnedAspect(w/h,turn),
    draw(src) {
      drawOriented(ctx,src,0,0,cv.width,cv.height,turn,raw);
      return cv;
    },
  };
}

export function makeSchedule(start, fps) {
  let next = start, previous = -Infinity;
  const interval = 1 / Math.max(6, Math.min(60, fps || 30));
  return (t) => {
    if (!Number.isFinite(t) || t-previous < 0.001 || t+0.001 < next) return false;
    previous = t;
    next = start + (Math.floor((t - start + 0.001)/interval)+1)*interval;
    return true;
  };
}

let hevcReady;
async function enableSoftware() {
  if(!hevcReady) hevcReady=import('../../vendor/media/hevc-0.2.0.mjs')
    .then(({registerHevcDecoder})=>registerHevcDecoder({force:true}))
    .catch(e=>{hevcReady=null;throw e;});
  await hevcReady;
}

// A browser may not be able to play a movie it can decode. In this case
// use the same decoder for subject selection, reading just the requested frame.
export async function previewTrack(file, signal) {
  try {
    return await previewWithSink(file,signal);
  } catch(e) {
    abortCheck(signal);
    if(file.size<128)throw e;
    const {compatiblePreview}=await import('./compatDecode.js');
    return compatiblePreview(file,signal);
  }
}
async function previewWithSink(file,signal) {
  const wait=p=>bounded(p,18000,signal,'读取预览超时');
  const {Input,ALL_FORMATS,BlobSource,CanvasSink}=await wait(import('../../vendor/media/mediabunny-1.66.8.mjs'));
  abortCheck(signal);
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(file)});
  const close=()=>input.dispose();
  signal.addEventListener('abort',close,{once:true});
  try {
    const track=await wait(input.getPrimaryVideoTrack());
    if(!track)throw Error('没有可预览轨道');
    const [first,end,w,h,codec]=await wait(Promise.all([
      track.getFirstTimestamp(),track.computeDuration(),track.getDisplayWidth(),
      track.getDisplayHeight(),track.getCodec(),
    ]));
    if(!(await wait(track.canDecode()))) {
      if(codec==='hevc')await wait(enableSoftware());
      else throw Error('需要兼容预览');
    }
    const clock=trackClock(first,end);
    const sink=new CanvasSink(track,{poolSize:1,width:Math.max(2,Math.round(w*Math.min(1,960/Math.max(w,h))))});
    return {
      first:0, end:clock.total, aspect:w/h,
      async show(t,canvas) {
        const frame=await wait(sink.getCanvas(t+clock.ptsOrigin));
        if(!frame)throw Error('取不到预览帧');
        abortCheck(signal);
        canvas.width=frame.canvas.width;
        canvas.height=frame.canvas.height;
        canvas.getContext('2d').drawImage(frame.canvas,0,0);
      },
    };
  } catch(e) {
    if(!signal.aborted)close();
    signal.removeEventListener('abort',close);
    throw e;
  }
}

export async function decodeTrack(file, options, visit, useSoftware = false) {
  const { signal } = options;
  const wait = (p) => bounded(p, 18000, signal, '视频解码没有响应');
  const { Input, ALL_FORMATS, BlobSource, CanvasSink } = await wait(import('../../vendor/media/mediabunny-1.66.8.mjs'));
  abortCheck(signal);
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  let stream;
  try {
    const track = await wait(input.getPrimaryVideoTrack());
    if (!track) throw Error('文件没有视频轨道');
    const [codec, first, last, w, h] = await wait(Promise.all([
      track.getCodec(), track.getFirstTimestamp(), track.computeDuration(),
      track.getDisplayWidth(), track.getDisplayHeight(),
    ]));
    const hevc = codec === 'hevc';
    let software = false;
    if (hevc && (hevcReady || useSoftware || !(await wait(track.canDecode())))) {
      options.onMode?.('hevc');
      await wait(enableSoftware());
      software = true;
    } else if (!(await wait(track.canDecode()))) throw Error('浏览器未提供此编码的逐帧解码');
    const range = trackClock(first, last, options);
    const scaled = surface(w,h,options);
    const info = { ...range, aspect:scaled.aspect, decoder: software?'HEVC-WASM':'WebCodecs', codec };
    const cap = (options.crop ? 1440 : 720) / Math.max(w,h);
    const sink = new CanvasSink(track, { poolSize:2, width:Math.max(2, Math.round(w*Math.min(1,cap))) });
    const take = makeSchedule(range.start, options.stepFps);
    options.onMode?.(software?'hevc':'decode');
    let decoded = 0, prev = -Infinity, readTo = range.start;
    stream = sink.canvases(range.start+range.ptsOrigin, range.end+range.ptsOrigin);
    try {
      for (;;) {
        const item = await wait(stream.next());
        if (item.done) break;
        const { timestamp, duration, canvas } = item.value;
        const t=timestamp-range.ptsOrigin;
        if (!Number.isFinite(t) || t < prev - 0.001) throw Error('视频时间戳异常');
        prev = t;
        decoded++;
        readTo = t + (Number.isFinite(duration) ? duration : 0);
        // Respect the selected boundaries on the same millisecond grid
        // as saved frames, even when the sink includes an earlier keyframe.
        if (Math.round(t*1000)<Math.round(range.start*1000) ||
            Math.round(t*1000)>=Math.round(range.end*1000) || !take(t)) continue;
        await visit(scaled.draw(canvas), t, info);
      }
      if (!decoded || readTo < range.end - 0.18) throw Error('视频读取不完整');
      return { ...info, decoded };
    } catch (e) {
      if (hevc && !software && !signal?.aborted && !e.code) e.retryHevc = true;
      throw e;
    }
  } finally {
    stream?.return?.().catch(() => {});
    input.dispose();
  }
}
