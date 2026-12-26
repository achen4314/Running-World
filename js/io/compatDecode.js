// Optional local decoder for videos without a primary frame reader. Only one frame is outstanding, to bound peak memory.
import { asset,abortCheck,bounded,resources } from './modelAssets.js';
import { makeSchedule,surface } from './mediaFrames.js';

async function open(file,edge,signal,notify) {
  abortCheck(signal);
  const item=await bounded(asset('formats',n=>notify?.('formats',n/resources.formats[1])),0,signal);
  abortCheck(signal);
  const worker=new Worker(new URL('./codecWorker.js',import.meta.url),{type:'module'});
  let stopped=false,fail;
  const stop=()=>{
    if(stopped)return;
    stopped=true;
    worker.terminate();
    signal?.removeEventListener('abort',stop);
    fail?.(Error('停止解码'));
  };
  signal?.addEventListener('abort',stop,{once:true});
  const request=async (data={})=>{
    abortCheck(signal);
    if(stopped)throw Error('已关闭解码');
    try {
      return await bounded(new Promise((ok,bad)=>{
        fail=bad;
        worker.onerror=()=>bad(Error('无法启动兼容解码'));
        worker.onmessage=({data:result})=>{
          if(result.error)bad(Error('未读到完整视频帧'));
          else ok(result);
        };
        worker.postMessage(data);
      }),18000,signal,'读取视频超时');
    } catch(e) {
      stop();
      abortCheck(signal);
      throw e;
    } finally {fail=null;}
  };
  try {
    const first=await request({file,edge,bytes:item.bytes});
    const {width,height,turn,duration,origin}=first;
    const frame=document.createElement('canvas');
    frame.width=width;
    frame.height=height;
    const ctx=frame.getContext('2d',{alpha:false});
    const rotated=turn ? document.createElement('canvas') : frame;
    rotated.width=turn%2?height:width;
    rotated.height=turn%2?width:height;
    const draw=sample=>{
      ctx.putImageData(new ImageData(new Uint8ClampedArray(sample.pixels),width,height),0,0);
      if(turn) {
        const dest=rotated.getContext('2d',{alpha:false});
        dest.setTransform(1,0,0,1,rotated.width/2,rotated.height/2);
        dest.rotate(turn*Math.PI/2);
        dest.drawImage(frame,-width/2,-height/2);
      }
      return rotated;
    };
    return { first, duration, origin, draw, request, stop, w:rotated.width, h:rotated.height };
  } catch(e) {stop();throw e;}
}

export async function compatiblePreview(file,signal) {
  const src=await open(file,960,signal);
  return {
    first:0,end:src.duration,aspect:src.w/src.h,
    async show(t,canvas){
      const sample=t<Math.max(0.001,src.first.span) ? src.first : await src.request({seek:t});
      if(sample.done)throw Error('画面已结束');
      canvas.width=src.w;
      canvas.height=src.h;
      canvas.getContext('2d').drawImage(src.draw(sample),0,0);
    },
  };
}

export async function decodeCompatible(file,options,visit) {
  const {signal}=options;
  options.onMode?.('formats',0);
  const src=await open(file,options.crop?1440:720,signal,options.onMode);
  try {
    const scaled=surface(src.w,src.h,options);
    const start=Math.max(0,Number(options.startSec)||0), stopAt=start+(options.maxSeconds??Infinity);
    const info={
      start, total:src.duration, end:Math.min(stopAt,src.duration), aspect:scaled.aspect,
      decoder:'compat', ptsOrigin:src.origin, decoded:0,
    };
    info.duration=info.end-start;
    if(!(info.duration>0))throw Error('未读到有效的视频时长');
    options.onMode?.('compatible');
    // A late interval should not copy every earlier picture out of the
    // decoder. The reader seeks back to a keyframe and decodes up to start.
    let sample=start>0 ? await src.request({seek:start}) : src.first, previous=-Infinity, readTo=0;
    const take=makeSchedule(start,options.stepFps);
    while(!sample.done) {
      abortCheck(signal);
      const {t,span}=sample;
      if(!Number.isFinite(t)||t<previous-0.001)throw Error('视频时间戳异常');
      if(Math.round(t*1000)>=Math.round(stopAt*1000))break;
      previous=t;
      info.decoded++;
      readTo=t+Math.max(span,0);
      if(Math.round(t*1000)>=Math.round(start*1000) && take(t))await visit(scaled.draw(src.draw(sample)),t,info);
      sample=await src.request();
    }
    // Container duration can include an audio tail. Verify completion, then
    // present the time of the video track, never a nominal frame-count clock.
    if(!info.decoded||readTo<info.end-.18)throw Error('未读完视频画面');
    if(!Number.isFinite(stopAt) && readTo>0 && readTo>previous) {
      info.total=info.end=readTo;
      info.duration=readTo-start;
    }
    return info;
  } finally {src.stop();}
}
