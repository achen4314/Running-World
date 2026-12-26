// Clockwise quarter turns *after* the decoder has applied the container's
// display matrix. Never rotate the original file or change its timestamps.
export const turnOf=value=>Number.isInteger(value) && value>=0 && value<4?value:0;
export const turnedAspect=(aspect,turn)=>turnOf(turn)%2?1/aspect:aspect;

// The picker and all saved landmarks live on the displayed, upright frame.
// Invert this mapping only when extracting a rectangle from source pixels.
export function turnedBox(box,steps) {
  if(!box)return null;
  let {x,y,w,h}=box;
  for(let i=0;i<((steps%4)+4)%4;i++){
    [x,y,w,h]=[Math.max(0,1-y-h),x,h,w];
  }
  return {x,y,w,h};
}

export function drawOriented(ctx,source,x,y,w,h,turn=0,area=null) {
  turn=turnOf(turn);
  if(!turn && !area){ctx.drawImage(source,x,y,w,h);return;}
  const sw=source.videoWidth || source.width, sh=source.videoHeight || source.height;
  const dw=turn%2?h:w, dh=turn%2?w:h;
  const rect=area||{x:0,y:0,w:1,h:1};
  if(!turn){ctx.drawImage(source,rect.x*sw,rect.y*sh,rect.w*sw,rect.h*sh,x,y,w,h);return;}
  ctx.save();
  try {
    ctx.translate(x+w/2,y+h/2);
    ctx.rotate(turn*Math.PI/2);
    ctx.drawImage(source,rect.x*sw,rect.y*sh,rect.w*sw,rect.h*sh,-dw/2,-dh/2,dw,dh);
  } finally {ctx.restore();}
}

// The displayed skeleton, marker picker and calibration use one transform.
// Returns the active picture rectangle, excluding the letterbox.
export function drawContained(ctx,source,w,h,steps=0) {
  const turn=turnOf(steps);
  const vw=source.videoWidth??source.width, vh=source.videoHeight??source.height;
  const width=turn%2?vh:vw, height=turn%2?vw:vh;
  const s=Math.min(w/width,h/height);
  const dw=width*s, dh=height*s, dx=(w-dw)/2, dy=(h-dh)/2;
  drawOriented(ctx,source,dx,dy,dw,dh,turn);
  return {dx,dy,dw,dh};
}

// Only suggest a second decode. An upright trunk alone cannot tell a
// sideways runner from a horizontal exercise. Require a sustained direction,
// visible feet below the pelvis in that direction and repeated leg swings.
// The corrected pass must then pass the normal gait checks independently.
function bodyTurn(frames,aspect,requireSwing) {
  if(!Number.isFinite(aspect)||aspect<=0||frames.length<20||
      frames.at(-1).t-frames[0].t<900)return 0;
  const votes=[0,0,0,0],wide=[false,false,false,false],cycles=[0,0,0,0];
  for(const {lm:p} of frames){
    if(!p || ![11,12,23,24,27,28].every(i=>p[i]?.v>=.2))continue;
    const dx=(p[23].x+p[24].x-p[11].x-p[12].x)*aspect/2;
    const dy=(p[23].y+p[24].y-p[11].y-p[12].y)/2;
    const size=Math.hypot(dx,dy);
    if(!(size>.025))continue;
    const k=(p[27].x+p[28].x-p[11].x-p[12].x)*aspect/2;
    const l=(p[27].y+p[28].y-p[11].y-p[12].y)/2;
    const turn=Math.abs(dx)>Math.abs(dy)?(dx>0?1:3):(dy>0?0:2);
    if(!turn||Math.max(Math.abs(dx),Math.abs(dy))<.8*size ||
        [l,k,-l,-k][turn]<1.5*size)continue;
    votes[turn]++;
    // Ankle separation relative to trunk length is independent of crop,
    // resolution and temporary swaps of left/right labels.
    const spread=Math.abs(turn%2?p[27].y-p[28].y:(p[27].x-p[28].x)*aspect)/size;
    if(spread>.8)wide[turn]=true;
    if(wide[turn] && spread<.45){cycles[turn]++;wide[turn]=false;}
  }
  return [1,2,3].find(q=>votes[q]>=frames.length*(requireSwing ? .72 : .85) && (!requireSwing||cycles[q]>=3))||0;
}

export const runningTurn=(frames,aspect)=>bodyTurn(frames,aspect,true);

// These movements have an upright reference. A strong disagreement is
// only a prompt: keep the source unmodified until the athlete confirms.
const upright=new Set(['posture','squat','airSquat','backSquat','balance','calf',
  'pullup','press','curl','lunge','split','lateral','jump']);
export const standingTurn=(frames,aspect,type)=>upright.has(type)?bodyTurn(frames,aspect,false):0;
