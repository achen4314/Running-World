// Saved frames and decoded pictures always use source PTS in milliseconds.
// Only a user-declared, constant slow-motion export changes the motion clock.
// A 120 fps capture at normal speed still has a factor of 1.
export const SLOW_FACTORS = Object.freeze([1, 2, 3, 4, 5, 6, 8, 10]);
export function slowFactor(capture) {
  return capture?.kind==='video' && SLOW_FACTORS.includes(capture.slowFactor) ? capture.slowFactor : 1;
}
export function motionFrames(frames,capture) {
  const factor=slowFactor(capture);
  return factor===1 ? frames : frames.map(f=>({...f,t:f.t/factor}));
}
export function sourceTime(ms,capture) {
  return ms*slowFactor(capture);
}
export function motionRate(fps,capture) {
  return fps*slowFactor(capture);
}

// Half-open range [start,end) on the original file. Empty fields and reversed
// bounds must never silently expand to a scan of the whole file.
export function clipWindow(first,last,totalMs,factor=1) {
  if(!SLOW_FACTORS.includes(factor))throw Error('请选择已知的慢放倍数');
  if(![first,last,totalMs].every(Number.isSafeInteger) || first<0 || last>totalMs ||
     first>=last || totalMs<=0)throw Error('请在原片内选择起止时间，终点应晚于起点');
  return {first,last,totalMs,slowFactor:factor};
}
export function scanOptions(clip) {
  if(!clip)return {};
  // Use the natural track end if the user includes the last frame. Browser
  // metadata may include audio padding or round the video duration.
  return {startSec:clip.first/1000, maxSeconds:clip.last===clip.totalMs?undefined:(clip.last-clip.first)/1000,
    slowFactor:clip.slowFactor};
}

// Reuse only completed single-person observations. Crops, split identities,
// missing frames and expansion outside the available window require a new pass.
export function cutObservations(info,clip) {
  if (!info || !clip || info.segments?.length!==1 || info.visible!==info.sampled ||
      info.frames.length!==info.sampled || info.crowded || info.jumps) return null;
  const from=Math.round((info.startSec||0)*1000);
  if(clip.first<from || clip.last>from+info.durationMs || clip.totalMs!==info.videoDurationMs)return null;
  const frames=info.frames.filter(f=>f.t>=clip.first && f.t<clip.last);
  if (frames.length<15) return null;
  for(let i=1;i<frames.length;i++){
    const dt=frames[i].t-frames[i-1].t;
    if(!(dt>0 && dt<=180*clip.slowFactor))return null;
  }
  return {...info,frames,segments:[frames],visible:frames.length,sampled:frames.length,
    // decoded counts frames actually read in the original pass, including
    // unsampled high-rate pictures. Do not invent an exact subset count.
    reused:true, startSec:clip.first/1000,durationMs:clip.last-clip.first,
    slowFactor:clip.slowFactor,sampledFps:1000*(frames.length-1)/(frames.at(-1).t-frames[0].t)};
}

export function validateClipTiming(frames,capture) {
  if(capture?.kind!=='video')return;
  if(capture.slowFactor!==undefined && !SLOW_FACTORS.includes(capture.slowFactor))
    throw Error('慢放倍数无效，请重新导出原始关节数据');
  if(!frames?.length || !frames.every((f,i)=>Number.isFinite(f.t) && f.t>=0 && (!i || f.t>frames[i-1].t)))
    throw Error('视频帧时间应按原片顺序递增');
  if(capture.slowFactor>1 && (frames.length!==capture.frames ||
    frames[0].t!==capture.startMs || frames.at(-1).t!==capture.endMs))
    throw Error('原片时间与慢动作记录不符，请核对数据');
}
