import { slowFactor } from '../core/clip.js';
// Torso comparisons use pixels, so portrait and landscape have the same geometry.
function torso(p, w, h) {
  const centre = (i) => [(p[i].x + p[i+1].x)*w/2, (p[i].y + p[i+1].y)*h/2];
  const hip = centre(23), shoulders = centre(11);
  const size = Math.hypot(hip[0]-shoulders[0],hip[1]-shoulders[1]);
  const quality = [11,12,23,24,25,26,27,28].reduce((s,i) => s+(p[i].visibility ?? 1),0)/8;
  return { hip, shoulders, size, quality, p };
}
function gap(a,b) {
  const distance = (key) => Math.hypot(a[key][0]-b[key][0],a[key][1]-b[key][1]);
  return Math.max(distance('hip'),distance('shoulders'))/Math.max(1,Math.min(a.size,b.size));
}

export function candidates(poses, w, h) {
  const result = [];
  for (const body of poses.filter(p=>p?.length===33).map(p=>torso(p,w,h))
    .filter(b => Number.isFinite(b.size) && b.quality > 0.18).sort((a,b)=>b.quality-a.quality)) {
    if (!result.some((other) => gap(body,other) < 0.32)) result.push(body);
  }
  return result.sort((a,b) => b.size-a.size);
}

export function selectPose(poses, w, h, previous) {
  const bodies = candidates(poses,w,h);
  const [a,b] = bodies;
  if (!a) return { reason:'empty' };
  if (b && a.size < b.size*1.65) {
    const near = previous && bodies.filter(x => gap(previous,x)<0.38);
    // Continue only a previously unique subject, never choose between two
    // athletes who enter together or cross at the same location.
    if (!near || near.length !== 1 || bodies.some(x=>x!==near[0] && gap(x,near[0])<0.9))
      return { reason:'crowded' };
    return { body:near[0] };
  }
  return { body:a };
}

export function stampPose(body, crop, t) {
  const { x:left, y:top, w, h } = crop || { x:0, y:0, w:1, h:1 };
  return { t, lm:body.p.map((j) => {
    const inside = j.x >= 0 && j.y >= 0 && j.x <= 1 && j.y <= 1;
    return { x:left+w*j.x, y:top+h*j.y, z:w*(j.z??0), v:inside ? (j.visibility??1) : 0 };
  }) };
}

export function newTrack(opts={}) {
  let previous, prior=-Infinity, lastRead=-Infinity, ambiguousSince, pending=[];
  const parts=[];
  const factor=slowFactor({kind:'video',slowFactor:opts.slowFactor});
  let segment;
  const counts={sampled:0,visible:0,crowded:0,empty:0,jumps:0};
  const mismatch=(a,b)=>gap(a,b)>.85 || Math.min(a.size,b.size)<Math.max(a.size,b.size)*.55;
  function accept(body,t) {
    if (!previous) {
      segment=[];
      parts.push(segment);
    }
    previous=body;
    prior=t;
    counts.visible++;
    segment.push(stampPose(body,opts.crop,t));
  }
  function discard() {
    counts.jumps+=pending.length;
    pending=[];
  }
  return {
    counts,
    push(poses,canvas,t) {
      if (!Number.isFinite(t) || t<=lastRead) return;
      // Scale continuous slow-motion observations only. An intervening
      // rejected frame must still break the track at the original limit.
      const limit=lastRead===prior ? 180*factor : 180;
      lastRead=t;
      counts.sampled++;
      if (t-prior>limit) {
        previous=null;
        if (pending.length) {
          // Keep a confirmed new subject separate even when frames are sparse.
          if (pending.length>1) pending.forEach(x=>accept(x.body,x.t));
          else discard();
          pending=[];
          if (t-prior>180) previous=null;
        }
      }
      const {body,reason}=selectPose(poses,canvas.width,canvas.height,previous);
      if (!body) {
        discard();
        counts[reason]++;
        if (reason==='crowded') {
          ambiguousSince ??= t;
          if (t-ambiguousSince>=90) previous=null;
        }
        return;
      }
      if (ambiguousSince!==undefined && (t-ambiguousSince>100 || (previous && gap(previous,body)>.4))) previous=null;
      ambiguousSince=undefined;
      // Isolated partial-body detections (e.g. the head and trunk detected a
      // second time on a pull-up) must neither switch the subject nor end the
      // entire clip. Buffer the apparent switch for at most 100 ms. Never
      // interpolate missing joints or combine two sustained tracks.
      if (previous && mismatch(previous,body)) {
        if (pending.length && mismatch(pending.at(-1).body,body)) discard();
        pending.push({body,t});
        if (t-pending[0].t>=90) {
          previous=null;
          pending.forEach(x=>accept(x.body,x.t));
          pending=[];
        }
        return;
      }
      discard();
      accept(body,t);
    },
    finish() {
      discard();
      const spans=parts.filter(x=>x.length>=15);
      const longest=(spans.length?spans:parts).reduce((a,b)=>a.length>=b.length?a:b,[]);
      // Never stitch fragments into a track. A sparse clip can still supply
      // independent poses for the frame inspector, never for timing or scores.
      const stills=!spans.length && !counts.crowded && counts.visible ? parts.flat() : null;
      return {segments:spans,frames:longest,stills,...counts};
    },
  };
}
