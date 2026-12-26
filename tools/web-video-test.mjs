import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { comparisonIssue, matchedRuns } from '../js/core/comparison.js';
import { baseline } from '../js/core/journey.js';
import { explain } from '../js/core/training.js';
import { checkRunClock } from '../js/core/gait.js';
import {bracket,checkSupports,checkText,displayedContact,reviewCSV,uncertainPairs} from '../js/core/supportReview.js';
import {footRegion} from '../js/ui/videoReview.js';
import { markerSpeed,matchPatch } from '../js/ui/bench.js';
import { clipWindow,scanOptions,slowFactor,sourceTime,motionFrames,motionRate,cutObservations,validateClipTiming } from '../js/core/clip.js';
import { diffBlock,alignedCycles,frameIndexAt } from '../js/ui/compare.js';
import { cachedAsset,resources,engines,hasAssets,matches,bounded,asset,assetSession,group,installModelPack } from '../js/io/modelAssets.js';
import { interval,makeSchedule,trackClock } from '../js/io/mediaFrames.js';
import { candidates,newTrack,stampPose } from '../js/io/poseTrack.js';
import { continuousLegs,normalizeFrames } from '../js/core/landmarks.js';
import { detectContacts,buildCycles,stepRhythm,airborneTime,observedSupports,supportTiming } from '../js/core/gait.js';
import { analyzeSession } from '../js/core/analyze.js';
import { synthesizeGait } from '../js/core/demoGait.js';
import { analyzeTest } from '../js/core/tests.js';
import { TEST_DEMOS } from '../js/core/demoTest.js';
import { videoCapture,scanText,supportSummary,stillFlexion } from '../js/ui/videoReview.js';
import { reportHTML,reportMarkdown } from '../js/ui/reportview.js';
import { parsePoseFile } from '../js/io/poseIO.js';
import { pack,validateBackup } from '../js/io/archive.js';
import { sampleAxis,lineChart,readGeom } from '../js/ui/charts.js';
import { drawContained,runningTurn,standingTurn,turnedAspect,turnedBox,turnOf } from '../js/core/orientation.js';

test('clockwise frame and crop coordinates round-trip without changing aspect or timestamps',()=>{
  const box={x:.125,y:.25,w:.5,h:.25};
  assert.deepEqual(turnedBox(box,1),{x:.5,y:.125,w:.25,h:.5});
  for(const q of [0,1,2,3]){
    assert.deepEqual(turnedBox(turnedBox(box,q),-q),box);
    assert.equal(turnedAspect(16/9,q),q%2?9/16:16/9);
  }
  for(const invalid of ['1',-1,4,NaN,null,1.5])assert.equal(turnOf(invalid),0);
  const info={turn:3,autoTurn:true,segments:[[]],sampled:2,visible:2,videoDurationMs:1234};
  const capture=videoCapture(info,[{t:500},{t:540}]);
  assert.equal(capture.fps,25);
  assert.match(scanText(capture),/自动向左转 90°/);
  assert.doesNotMatch(scanText({...capture,turn:'<script>'}),/script/);
});

test('automatic rotation needs sustained leg motion and a single consistent body axis',()=>{
  function clip(q,still=false){
    const point=(x,y)=>{
      for(let i=0;i<q;i++)[x,y]=[1-y,x];
      return {x,y,v:1};
    };
    return Array.from({length:60},(_,i)=>{
      const lm=[];
      const split=still ? .02 : Math.sin(i*Math.PI/10)*.17;
      for(let side=0;side<2;side++){
        lm[11+side]=point(.5,.2);
        lm[23+side]=point(.5,.45);
        lm[27+side]=point(.5+(side?1:-1)*split,.88);
      }
      return {t:i*33,lm};
    });
  }
  for(const q of [0,1,2,3]){
    assert.equal(runningTurn(clip(q),1),(4-q)%4);
    assert.equal(runningTurn(clip(q,true),1),0);
    assert.equal(standingTurn(clip(q,true),1,'airSquat'),(4-q)%4);
    for(const type of ['pushup','situp','bench','dbBench','glute','thrust']){
      assert.equal(standingTurn(clip(q,true),1,type),0);
    }
    assert.equal(runningTurn(clip(q).slice(0,19),1),0);
  }
  assert.equal(runningTurn([...clip(1),...clip(3)],1),0);
  const weak=clip(1);
  for(const f of weak)f.lm[27].v=.1;
  assert.equal(runningTurn(weak,1),0);
});

test('variable timestamps align the chart, cursor and nearest frame even with an offset',()=>{
  const frames=[{t:900},{t:920},{t:1000}], axis=sampleAxis(frames,3);
  assert.equal(axis.ratioAt(1),.2);
  assert.equal(axis.indexAt(.31),1);
  assert.equal(axis.indexAt(.7),2);
  assert.equal(axis.indexAt(-1),0);
  assert.equal(axis.indexAt(2),2);
  assert.equal(sampleAxis([{t:40},{t:40},{t:44}],3).ratioAt(1),.5);
  assert.equal(sampleAxis(null,101).indexAt(.32),32);
  const svg=lineChart({series:[{values:[1,2,3],color:'#333'}],frames,width:356,height:180});
  assert.match(svg,/L100\.0,/);
  const geom=readGeom({dataset:{w:356,h:180,padl:40,padr:16,padt:18,padb:26,n:3,lo:0,hi:4}},frames);
  assert.equal(geom.xOf(1),100);
  assert.equal(geom.indexAt(.31),1);
});

const file=path=>readFile(new URL('../vendor/'+path,import.meta.url));
for(const [name,[path]] of Object.entries(resources)){
  test('verified asset · '+name,async()=>{
    const bytes=await file(path);
    assert.ok(await matches(bytes,name));
    bytes[bytes.length>>1]^=1;
    assert.equal(await matches(bytes,name),false);
    assert.equal(await matches(bytes.subarray(1),name),false);
  });
}
test('corrupt cached bytes evicted and replaced once, unavailable storage cannot block analysis',async t=>{
  const old=globalThis.caches, good=await file(resources.scalar[0]);
  t.after(()=>{if(old)globalThis.caches=old;else delete globalThis.caches;});
  let removed=0, stored=0, calls=0;
  globalThis.caches={open:async()=>({
    match:async()=>new Response(new Uint8Array(good.length)),
    delete:async()=>{removed++;},
    put:async(_,res)=>{assert.equal(await matches(await res.arrayBuffer(),'scalar'),true);stored++;},
  })};
  t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response(good);});
  const read=assetSession();
  const [a,b]=await Promise.all([read('scalar'),read('scalar')]);
  assert.equal(a,b);
  assert.equal(a.saved,true);
  assert.deepEqual([calls,removed,stored],[1,1,1]);
  globalThis.caches.open=async()=>{throw Error('private browsing');};
  const r=await asset('scalar');
  assert.equal(r.saved,false);
  assert.ok(await matches(r.bytes,'scalar'));
});
test('one cancellation does not affect another waiter',async()=>{
  let done;
  const shared=new Promise(r=>{done=r;});
  const ctl=new AbortController();
  const a=bounded(shared,1000,ctl.signal), b=bounded(shared,1000);
  ctl.abort();done(7);
  await assert.rejects(a,{name:'AbortError'});
  assert.equal(await b,7);
  await assert.rejects(bounded(new Promise(()=>{}),5),/超时/);
});
test('decode window has no fixed duration cap and does not repeat duplicate PTS',()=>{
  assert.equal(interval(0,127,{}).duration,127);
  assert.equal(interval(1,20,{startSec:8,maxSeconds:8}).end,16);
  assert.throws(()=>interval(10,8,{}));
  assert.equal(Array.from({length:120},(_,i)=>i/120).filter(makeSchedule(0,60)).length,60);
  assert.deepEqual([0,.033,.033,.02,.066,.1].filter(makeSchedule(0,60)),[0,.033,.066,.1]);
});
const pose=(x=.5,hip=.56)=>Array.from({length:33},(_,i)=>({
  x:x+(i%2?.03:-.03), y:i===11||i===12?.32:i<23?.21:i<25?hip:.78, z:0,visibility:.95,
}));
const canvas={width:500,height:500};
const run=parts=>{
  const t=newTrack();
  parts.forEach((f,i)=>t.push(f,canvas,i*33));
  return t.finish();
};
const many=(f,n=20)=>Array.from({length:n},()=>f);
test('duplicate detections, simultaneous athletes and remapped crop',()=>{
  assert.equal(candidates([pose(),pose(.504)],500,500).length,1);
  const both=run(many([pose(.25),pose(.75)]));
  assert.equal(both.frames.length,0);
  assert.equal(both.crowded,20);
  const src=pose();src[12].x=-.01;
  const one=stampPose({p:src},{x:.5,y:0,w:.5,h:1},321);
  assert.equal(one.lm[0].x,.5+.5*src[0].x);
  assert.equal(one.lm[12].v,0);
});
test('discard transient false body, break sustained ambiguity, gap and genuine subject change',()=>{
  const a=many([pose(.2)]),b=many([pose(.8)]),both=[pose(.23),pose(.36)];
  const r=run([...a,b[0],b[0],...a]);
  assert.equal(r.segments.length,1);
  assert.equal(r.frames.length,40);
  assert.equal(r.jumps,2);
  assert.ok(r.frames.every(f=>f.lm[23].x<.3));
  assert.equal(run([...a,both,...a]).segments.length,1);
  for(const data of [[...a,...many(both,6),...a],[...a,...b],[...a,...many([],9),...a]]){
    const out=run(data);
    assert.deepEqual(out.segments.map(f=>f.length),[20,20]);
    assert.equal(out.visible+out.empty+out.jumps+out.crowded,out.sampled);
  }
});
test('5 fps recordings preserve every isolated observation but never become a scored track',()=>{
  const a=newTrack();
  for(let i=0;i<25;i++)a.push([pose()],canvas,i*200);
  const r=a.finish();
  assert.equal(r.visible,25);
  assert.equal(r.segments.length,0);
  assert.equal(r.frames.length,1);
  assert.deepEqual(r.stills.map(f=>f.t),Array.from({length:25},(_,i)=>i*200));
  assert.equal(new Set(r.stills.map(f=>f.lm)).size,25);
});
test('retained single frames are limited to short unambiguous sequences',()=>{
  assert.equal(run(many([pose()],1)).stills.length,1);
  assert.equal(run(many([pose()],14)).stills.length,14);
  assert.equal(run(many([pose()],15)).stills,null);
  assert.equal(run([...many([pose()],10),[pose(.25),pose(.75)]]).stills,null);
  assert.equal(run(many([])).stills,null);
});
test('projected flexion uses the actual image ratio and withholds obscured or degenerate limbs',()=>{
  const lm=Array.from({length:33},()=>({x:.5,y:.5,v:1}));
  lm[23]={x:.25,y:0,v:.85};
  lm[27]={x:.5,y:1,v:.85};
  assert.equal(stillFlexion({lm},2,25),45);
  assert.equal(stillFlexion({lm},1,25),27);
  assert.equal(stillFlexion({lm},2,26),null);
  assert.equal(stillFlexion({lm},2,11),null);
  lm[23].v=.3;
  assert.equal(stillFlexion({lm},2,25),null);
  lm[11]={x:.5,y:0,v:1};
  lm[15]={x:1,y:.5,v:1};
  assert.equal(stillFlexion({lm},1,13),90);
  lm[15]={x:.5,y:.9,v:1};
  assert.equal(stillFlexion({lm},1,13),0);
  lm[15].x=-.2;
  assert.equal(stillFlexion({lm},1,13),null);
});
test('leg reassignment preserves original observations',()=>{
  const frames=normalizeFrames(many(null).map((_,i)=>({lm:pose(),t:i*33})));
  for(const f of frames)for(let k=25;k<=31;k+=2){
    f.lm[k].x=.2;f.lm[k+1].x=.8;
  }
  for(let k=23;k<=31;k+=2)[frames[6].lm[k],frames[6].lm[k+1]]=[frames[6].lm[k+1],frames[6].lm[k]];
  const result=continuousLegs(frames);
  assert.equal(result.frames[6].lm[27].x,.2);
  assert.equal(frames[6].lm[27].x,.8);
});
test('irregular 3 Hz ankle pattern yields 180 steps/min, no motion yields no rate',()=>{
  const loc=Array.from({length:180},(_,i)=>{
    const t=i*33+Math.sin(i)*5;
    return {t,27:{x:.45*Math.sin(3*Math.PI*t/1000)},28:{x:0}};
  }).filter((_,i)=>i%8!==4);
  const pre={frames:loc.map(()=>({lm:pose().map(p=>({...p,v:1}))})),loc,durationSec:5.9,fps:26};
  assert.ok(Math.abs(stepRhythm(pre).rate-180)<=1);
  loc.forEach(row=>row[27].x=.23);
  assert.equal(stepRhythm(pre),null);
});
test('contact transitions use the midpoint of PTS pairs, flight crosses legs, missing frames split cycles',()=>{
  const t=[0,40,81,117,155,198,240,280,321,362,403,448,481,520,560,605,640,680,720,761];
  const heights=t.map((_,i)=>(i>=2&&i<=6)||(i>=13&&i<=16)?0:.2);
  const pre={loc:t.map(t=>({t})),fps:25,frames:t.map(()=>({lm:pose().map(p=>({...p,v:0}))})),smooth:{footHeight_left:heights}};
  const cs=detectContacts(pre,'left',true);
  assert.equal(cs[0].tdT,60.5);
  assert.equal(cs[0].toT,260);
  assert.equal(cs[0].durMs,199.5);
  assert.deepEqual(supportTiming([cs[0]]),{count:1,meanMs:199.5,lowMs:159,highMs:240});
  assert.equal(observedSupports(cs,buildCycles(pre,cs)).length,2);
  assert.equal(buildCycles(pre,cs).length,1);
  pre.loc[10].t+=200;
  assert.equal(buildCycles(pre,cs).length,0);
  const steps=[0,1,2].map(i=>({side:i%2?'left':'right',tdT:i*330,toT:i*330+220}));
  assert.equal(airborneTime(steps,330),110);
});
test('sparse observations with no movement yield no gait score or inferred travel speed',()=>{
  const f=normalizeFrames(TEST_DEMOS.posture({}));
  const r=analyzeSession(f,{source:'video',view:'auto'});
  assert.equal(r.quality.sufficient,false);
  assert.ok(Number.isNaN(r.score));
  assert.ok(Number.isNaN(r.metrics.speedMs));
  assert.deepEqual(r.faults,[]);
});
for(const type of ['squat','airSquat','balance','calf','pushup','pullup','situp']){
  test('still cannot be graded as a '+type,()=>{
    const original=TEST_DEMOS[type]({});
    const still=original.map(f=>({t:f.t,lm:original[0].lm}));
    const r=analyzeTest(still,{type});
    assert.equal(r.valid,false);
    assert.ok(!Number.isFinite(r.score));
  });
}
test('side squat cannot produce a frontal knee diagnosis',()=>{
  const data=TEST_DEMOS.airSquat({});
  const r=analyzeTest(data,{type:'squat',view:'frontal'});
  assert.equal(r.valid,false);
  assert.equal(r.suggestion,'airSquat');
  assert.ok(!r.metrics.some(m=>m.key==='valgus'));
  assert.ok(analyzeTest(data,{type:'airSquat',view:'sagittal'}).valid);
});
test('calibrated speed, track ambiguity, report and joint file round trip',()=>{
  const frames=normalizeFrames(synthesizeGait().frames);
  const params={source:'video',view:'sagittal',reassigned:frames.length*.25};
  for(const kmh of [undefined,-1,0,51,'10.8']){
    const r=analyzeSession(frames,{...params,beltKmh:kmh});
    assert.ok(Number.isNaN(r.metrics.speedMs)&&Number.isNaN(r.metrics.strideLenM));
  }
  const r=analyzeSession(frames,{...params,beltKmh:10.8});
  assert.ok(r.quality.sufficient);
  assert.equal(r.metrics.speedMs,3);
  assert.equal(r.metrics.strideLenM,3*r.metrics.strideMs/1000);
  assert.ok(Number.isNaN(r.metrics.asymPct));
  assert.deepEqual(r.perSide,{});
  const info={sampled:frames.length+3,visible:frames.length,segments:[frames],videoDurationMs:frames.at(-1).t+33,crowded:0};
  r.quality.capture=videoCapture(info,frames);
  const ctx={run:r,tests:{},dateStr:'test',height:172};
  for (const report of [reportMarkdown(ctx),reportHTML(ctx)]){
    assert.ok(report.includes(scanText(r.quality.capture)));
    assert.match(supportSummary(r.quality),/帧间范围/);
    assert.ok(report.includes(supportSummary(r.quality)));
    assert.match(report.replace(/<[^>]*>/g,' ').replace(/\s+/g,' '),/跑台输入 10\.8 km\/h/);
    assert.doesNotMatch(report,/左右腿对照|两侧比较一致|NaN|undefined/);
  }
  const parsed=parsePoseFile(JSON.stringify({meta:{capture:r.quality.capture,aspect:.5625},frames:pack(frames)}));
  assert.equal(parsed.meta.aspect,.5625);
  assert.deepEqual(pack(parsed.frames),pack(frames));
});
for (const type of ['calf','squat','airSquat','pullup','pushup','jump']) {
  test('do not save '+type+' as gait even with alternating tracking noise',()=>{
    const frames=TEST_DEMOS[type]({}).map((f,i)=>({t:f.t,lm:f.lm.map((p,k)=>({
      ...p,y:p.y+(k===27||k===28?.004*Math.cos(i*.23+k):0)
    }))}));
    const r=analyzeSession(frames,{source:'video',view:'auto'});
    assert.equal(r.quality.sufficient,false);
    assert.ok(!Number.isFinite(r.metrics.cadence));
    assert.ok(!Number.isFinite(r.score));
  });
}
test('interrupted model resumes at the first missing byte, including one lost range',async t=>{
  const fileBytes=await file(resources.lite[0]);
  const prefix=219837, offsets=[];
  let failed=false;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    if(!options.headers.Range) return new Response(fileBytes.subarray(0,prefix));
    const [start,end]=options.headers.Range.slice(6).split('-').map(Number);
    offsets.push(start);
    if (start>prefix && !failed){failed=true;throw new Error('connection lost');}
    return new Response(fileBytes.subarray(start,end+1),{status:206,headers:{
      'Content-Range':'bytes '+start+'-'+end+'/'+fileBytes.length,
    }});
  });
  const result=await asset('lite');
  assert.equal(offsets[0],prefix);
  assert.ok(offsets.length>=10&&failed);
  assert.equal(new Set(offsets).size,offsets.length-1);
  assert.ok(await matches(result.bytes,'lite'));
});
test('a server ignoring Range returns a whole response with no partial concatenation',async t=>{
  const data=await file(resources.pose[0]);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    return new Response(calls===1?data.subarray(0,30000):data);
  });
  assert.ok(await matches((await asset('pose')).bytes,'pose'));
  assert.equal(calls,2);
});
test('a corrupt prefix never escapes verification after range recovery',async t=>{
  const data=await file(resources.pose[0]);
  let calls=0;
  t.mock.method(globalThis,'fetch',async(_url,opts)=>{
    calls++;
    const offset=data.length-1234;
    if(calls===1)return new Response(new Uint8Array(offset));
    if(calls===2){
      assert.equal(opts.headers.Range,'bytes='+offset+'-'+(data.length-1));
      return new Response(data.subarray(offset),{status:206,headers:{'Content-Range':'bytes '+offset+'-'+(data.length-1)+'/'+data.length}});
    }
    return new Response(data);
  });
  assert.ok(await matches((await asset('pose')).bytes,'pose'));
  assert.equal(calls,3);
});

function checkpointCache(t) {
  const saved=globalThis.caches, map=new Map();
  t.after(()=>{if(saved)globalThis.caches=saved;else delete globalThis.caches;});
  const cache={
    keys:async()=>Array.from(map.keys(),url=>({url})),
    match:async url=>map.get(url)?.clone(),
    delete:async url=>map.delete(url),
    put:async(url,response)=>map.set(url,response),
  };
  globalThis.caches={open:async()=>cache};
  return map;
}

test('truncated ranges resume serially at each missing byte and shrink on a weak link',async t=>{
  const bytes=await file(resources.pose[0]), requests=[];
  let received=0,active=0,peak=0,wholes=0;
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    if(!headers.Range){
      wholes++;
      received=205701;
      return new Response(bytes.subarray(0,received));
    }
    const [a,b]=headers.Range.slice(6).split('-').map(Number);
    requests.push([a,b,received]);
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,1));
    active--;
    if(requests.length===3)return new Response(null,{status:503});
    received=Math.min(b+1,a+93451);
    return new Response(bytes.subarray(a,received),{status:206,headers:{
      'Content-Range':'bytes '+a+'-'+b+'/'+bytes.length,
    }});
  });
  const data=await asset('pose');
  assert.equal(wholes,1);
  assert.equal(peak,1);
  assert.ok(requests.every(([a,,expected])=>a===expected));
  assert.ok(requests.some(([a,b])=>b-a+1===65536));
  assert.ok(await matches(data.bytes,'pose'));
});

test('an interrupted session keeps one prefix, a new session resumes it, camera and audit cannot use it',async t=>{
  const cache=checkpointCache(t);
  const raw=await file(resources.lite[0]),prefix=271413;
  const {inspectOffline}=await import('../js/io/modelAssets.js');
  const ranges=[];
  let online=false,full=0;
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    if(!headers.Range){
      full++;
      if(!online && full===1)return new Response(raw.subarray(0,prefix));
      throw Error('whole request refused');
    }
    if(!online)return new Response(null,{status:416});
    const [a,b]=headers.Range.slice(6).split('-').map(Number);
    ranges.push(a);
    return new Response(raw.subarray(a,b+1),{status:206,headers:{
      'Content-Range':'bytes '+a+'-'+b+'/'+raw.length,
    }});
  });
  await assert.rejects(asset('lite'),/whole request refused/);
  assert.equal(cache.size,1);
  assert.match([...cache.keys()][0],/partial=1$/);
  await assert.rejects(cachedAsset('lite'),/未缓存/);
  assert.equal((await inspectOffline()).valid.size,0);
  online=true;
  const progress=[];
  const out=await asset('lite',(pos,cached,continuing)=>progress.push([pos,continuing]));
  assert.deepEqual(progress[0],[prefix,true]);
  assert.equal(ranges[0],prefix);
  assert.equal(full,2);
  assert.ok(await matches(out.bytes,'lite'));
  assert.equal(cache.size,1);
  assert.doesNotMatch([...cache.keys()][0],/partial/);
  assert.equal((await cachedAsset('lite')).cached,true);
});

test('bad persisted prefix is discarded before a clean retry and storage failure cannot block inference',async t=>{
  const cache=checkpointCache(t);
  const raw=await file(resources.pose[0]),offset=raw.length-11423;
  const id=new URL('../vendor/'+resources.pose[0],import.meta.url).href+'?sha='+resources.pose[2]+'&partial=1';
  cache.set(id,new Response(new Uint8Array(offset),{headers:{'X-RW-Bytes':String(offset)}}));
  let full=0,range=0;
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    if(!headers.Range){
      full++;
      assert.equal(cache.has(id),false);
      return new Response(raw);
    }
    range++;
    assert.equal(headers.Range,'bytes='+offset+'-'+(raw.length-1));
    return new Response(raw.subarray(offset),{status:206,headers:{
      'Content-Range':'bytes '+offset+'-'+(raw.length-1)+'/'+raw.length,
    }});
  });
  (await caches.open()).put=async()=>{throw Error('quota');};
  const out=await asset('pose');
  assert.ok(await matches(out.bytes,'pose'));
  assert.equal(out.saved,false);
  assert.deepEqual([range,full],[1,1]);
  assert.equal(cache.size,0);
});

test('MPEG transport timestamps preserve their origin without adding it to elapsed duration',()=>{
  const clock=trackClock(1.4666667,3.8000000,{});
  assert.equal(clock.ptsOrigin,1.4666667);
  assert.equal(Math.round(clock.total*1000),2333);
  assert.equal(clock.start,0);
  const cropped=trackClock(6,12,{startSec:2,maxSeconds:1});
  assert.deepEqual(cropped,{start:2,end:3,duration:1,total:6,ptsOrigin:6});
  assert.throws(()=>trackClock(8,6));
});
test('optional camera worker never downloads missing resources a second time',async t=>{
  const saved=globalThis.caches;
  t.after(()=>{if(saved)globalThis.caches=saved;else delete globalThis.caches;});
  globalThis.caches={open:async()=>({match:async()=>undefined})};
  const get=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected request');});
  await assert.rejects(cachedAsset('full'),/未缓存/);
  assert.equal(get.mock.callCount(),0);
  const bytes=await file(resources.scalar[0]);
  globalThis.caches.open=async()=>({match:async()=>new Response(bytes)});
  const hit=await cachedAsset('scalar');
  assert.ok(hit.cached);
  assert.equal(get.mock.callCount(),0);
});
test('optional FFmpeg module takes bounded local reads and rejects empty or non-video bytes',async()=>{
  const {openReader}=await import('../js/io/codecRuntime.js');
  const payload=await file(resources.formats[0]);
  const module=await WebAssembly.compile(payload);
  const custom=WebAssembly.Module.imports(module).filter(e=>e.module!=='wasi_snapshot_preview1');
  assert.deepEqual(custom.map(e=>[e.module,e.name]),[['local','read_at']]);
  const calls=[];
  await assert.rejects(openReader(payload,2000,(pos,size)=>{
    calls.push([pos,size]);
    return new Uint8Array(size);
  },720),/无法打开轨道/);
  assert.ok(calls.length>0&&calls.every(([p,s])=>p>=0&&s>0&&p+s<=2000));
  await assert.rejects(openReader(payload,0,()=>assert.fail(),720),/无法打开轨道/);
});

test('first-use connection serializes large resources and keeps fallback progress monotone',async()=>{
  let active=0,peak=0;
  const order=[],events=[];
  const take=async(key,notify)=>{
    if(resources[key][1]>512*1024){
      order.push(key);peak=Math.max(++active,peak);
      notify(1024);notify(512);
      await new Promise(ok=>setTimeout(ok,3));
      active--;
    }
    return {bytes:key,cached:true};
  };
  const r=await group(['wasm','glue','bundle','full'],n=>events.push(n),take);
  assert.equal(peak,1);
  assert.deepEqual(order,['wasm','full']);
  assert.equal(events.at(-1),1);
  assert.ok(events.every((n,i)=>n>=0&&n<=1&&(!i || n>=events[i-1])));
  assert.equal(r.cached && r.offline,true);
  assert.equal(r.bytes.full,'full');
  const attempted=[];
  await assert.rejects(group(['wasm','glue','bundle','lite'],()=>{},async key=>{
    attempted.push(key);
    if(key==='wasm')throw Error('disconnected');
    return {bytes:key};
  }),/disconnected/);
  assert.equal(attempted.includes('lite'),false);
});

test('unsafe, incomplete and tampered offline packs never install unverified bytes',async t=>{
  const old=globalThis.caches;
  t.after(()=>{if(old)globalThis.caches=old;else delete globalThis.caches;});
  let writes=0;
  globalThis.caches={open:async()=>({put:async()=>{writes++;}})};
  const {deflateRawSync}=await import('node:zlib');
  // Model-like directory with a corrupt first entry. The directory lists
  // the true sizes, so the SHA and expanded size checks both get exercised.
  function pack({extra=0,dup=false,omit=false}={}){
    const keys=Object.keys(resources);
    if(dup)keys.push(keys[0]);
    if(omit)keys.shift();
    const payload=deflateRawSync(Buffer.alloc(resources.bundle[1]+extra));
    const header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50,0);
    header.writeUInt16LE(8,8);
    const dir=Buffer.concat(keys.map(key=>{
      const name=Buffer.from('Running-World-gh-pages/vendor/'+resources[key][0]);
      const head=Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50,0);
      head.writeUInt16LE(8,10);
      head.writeUInt32LE(payload.length,20);
      head.writeUInt32LE(resources[key][1],24);
      head.writeUInt16LE(name.length,28);
      return Buffer.concat([head,name]);
    }));
    const end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(keys.length,8);
    end.writeUInt16LE(keys.length,10);
    end.writeUInt32LE(dir.length,12);
    end.writeUInt32LE(header.length+payload.length,16);
    return new Blob([header,payload,dir,end]);
  }
  for(const input of [pack(),pack({dup:true}),pack({omit:true}),pack({extra:8192}),
    pack().slice(0,-5),new Blob([]),{size:200*1024*1024}]) {
    await assert.rejects(installModelPack(input),/请选择完整/);
  }
  assert.equal(writes,0);
});

test('two dropped samples per gap do not turn ordinary leg travel into an identity swap',()=>{
  const frames=Array.from({length:13},(_,i)=>{
    const lm=pose().map(p=>({...p,v:1}));
    for(const k of [25,27,29,31]){
      lm[k].x=i===6?.6:.4;
      lm[k+1].x=i===6?.4:.6;
    }
    return {t:i*33+(i>=6?66:0)+(i>=7?66:0),lm};
  });
  assert.equal(continuousLegs(frames,1,true).frames[6].lm[27].x,.4);
  const aligned=continuousLegs(frames);
  assert.equal(aligned.frames[6].lm[27].x,.6);
  assert.equal(aligned.reassigned,0);
  assert.deepEqual(frames.map(f=>f.t),aligned.frames.map(f=>f.t));
});

test('adjacent strides share one support, cropped and missing transitions are excluded',()=>{
  const c=(tdIdx,durMs,partial=false)=>({tdIdx,durMs,partial,lowMs:durMs-25,highMs:durMs+25});
  const rows=[c(1,135),c(4,145),c(8,160),c(11,320,true),c(19,180)];
  const valid=observedSupports(rows,[{startIdx:1,endIdx:4},{startIdx:4,endIdx:8},{startIdx:8,endIdx:11}]);
  assert.deepEqual(valid.map(v=>v.tdIdx),[1,4,8]);
  assert.deepEqual(supportTiming(valid),{count:3,lowMs:365/3,meanMs:440/3,highMs:515/3});
  assert.equal(supportTiming([]),null);
  assert.equal(supportSummary({contactTiming:{count:1,lowMs:250,highMs:200,meanMs:225}}),'');
  const times=[0,40,280,320,360,400,440,480,520,560,600,640,680,720,760,800];
  const example={loc:times.map(t=>({t})),frames:times.map(()=>({lm:pose().map(p=>({...p,v:0}))})),
    fps:25,smooth:{footHeight_left:times.map((_,i)=>(i>=2&&i<=5)||(i>=10&&i<=13)?0:.25)}};
  const contacts=detectContacts(example,'left',true);
  assert.equal(contacts[0].partial,true);
  assert.equal(buildCycles(example,contacts).length,0);
});

test('camera and measured video agree on support bounds, printed report and source time',()=>{
  const frames=normalizeFrames(synthesizeGait().frames);
  const original=structuredClone(frames);
  const runs=['camera','video'].map(source=>analyzeSession(frames,{source,view:'sagittal'}));
  assert.deepEqual(frames,original);
  for(const r of runs){
    const t=r.quality.contactTiming;
    assert.ok(r.quality.sufficient);
    assert.equal(r.quality.algorithm,'gait-pts-3');
    const rows=r.contacts.filter(c=>c.measured);
    assert.equal(rows.length,t.count);
    assert.equal(r.metrics.contactTimeMs,t.meanMs);
    assert.ok(Math.abs(t.lowMs+t.highMs-2*t.meanMs)<1e-6);
    for(const row of rows){
      assert.equal(row.partial,false);
      assert.ok(row.tdIdx>0 && row.toIdx<frames.length-1);
      assert.equal(row.lowMs,frames[row.toIdx].t-frames[row.tdIdx].t);
      assert.equal(row.highMs,frames[row.toIdx+1].t-frames[row.tdIdx-1].t);
    }
    assert.equal(new Set(rows.map(c=>c.side+c.tdIdx)).size,rows.length);
    assert.equal(r.quality.contactSidesResolved,false);
    const ctx={run:r,tests:{},height:172,dateStr:'test'};
    for(const text of [reportHTML(ctx),reportMarkdown(ctx)]){
      assert.ok(text.includes(supportSummary(r.quality)));
      assert.doesNotMatch(text,/NaN|膝关节承受了明显偏高|undefined/);
    }
  }
  assert.deepEqual(runs[0].quality.contactTiming,runs[1].quality.contactTiming);
});

function comparisonFixture(at, score, quality = {}) {
  const view = 'sagittal';
  return { id: 'row' + at, kind: 'run', source: 'video', at, view, score, cadence: 180,
    result: { score, view, load: { kli: 75 }, metrics: { cadence: 180 },
      quality: { sufficient: true, algorithm: 'gait-pts-3', capture: { model: 'full' }, ...quality } } };
}

for (const [reason, change] of [
  ['样本有限', row => { row.result.quality.limited = true; }],
  ['样本有限', row => { row.result.quality.sideUncertain = true; }],
  ['计算版本', row => { row.result.quality.algorithm = 'gait-pts-2'; }],
  ['机位不同', row => { row.result.view = row.view = 'frontal'; }],
  ['左右触地', row => { row.result.quality.contactSidesResolved = false; }],
  ['识别模型', row => { row.result.quality.capture.model = 'lite'; }],
  ['只有一段', row => { row.beltKmh = 12; }],
  ['有效周期不足', row => { row.result.quality.sufficient = false; }],
]) {
  test('跑姿记录保留原值但不判断进退 · ' + reason, () => {
    const a = comparisonFixture(100, 36), b = comparisonFixture(200, 65);
    change(b);
    const original = structuredClone([a,b]);
    assert.match(comparisonIssue(a,b), new RegExp(reason));
    assert.equal(baseline([b,a],b), undefined);
    const table = diffBlock(a,b);
    assert.match(table, /保留两次测量值/);
    assert.ok(table.includes('36') && table.includes('65'));
    assert.doesNotMatch(table, /\+29|num (up|down)|更省力|退步/);
    assert.doesNotMatch(explain('评分',[b,a],[],[]), /增加 29/);
    assert.deepEqual([a,b], original);
  });
}

test('只对比相同跑速、相同识别模型的可用记录，不混用旧版本或受限样本', () => {
  const a = comparisonFixture(100, 65), b = comparisonFixture(200, 90), c = comparisonFixture(300, 67);
  a.beltKmh = c.beltKmh = 12; b.beltKmh = 12.5;
  assert.equal(baseline([a,b,c],c),a);
  assert.match(comparisonIssue(a,b),/跑台速度不同/);
  assert.deepEqual(matchedRuns([c,b,a]),[c,a]);
  assert.deepEqual(matchedRuns([c,b,a],'cadence'),[c,a]);
  a.result.quality.capture.model = 'simd';
  c.result.quality.capture.model = 'scalar';
  assert.equal(comparisonIssue(a,c),'');
  assert.match(explain('评分',[c,b,a],[],[]),/增加 2\.0/);
  assert.match(diffBlock(a,c),/\+2/);
  b.result.quality.limited=true;
  assert.deepEqual(matchedRuns([b,c,a]),[c,a]);
  assert.deepEqual(matchedRuns([b]),[]);
});

test('回看报告、文字导出与并排比较同步隐藏不可靠分差', () => {
  const run=analyzeSession(normalizeFrames(synthesizeGait().frames),{source:'video',view:'sagittal'});
  const prev={at:100,view:run.view,result:structuredClone(run),score:run.score-6,cadence:172};
  const ctx={run,prev,tests:{},height:172,dateStr:'test'};
  assert.ok(run.quality.sufficient && !run.quality.limited);
  for(const render of [reportHTML,reportMarkdown]) assert.match(render(ctx),/上次可比记录/);
  run.quality.limited=true;
  for(const render of [reportHTML,reportMarkdown]) {
    const out=render(ctx);
    assert.doesNotMatch(out,/上次可比记录/);
    assert.match(out,/样本有限/);
  }
  assert.equal(comparisonIssue({view:'sagittal'},{view:'sagittal'}),'旧记录缺少计算版本');
});

test('edited clips use a half-open original-PTS window, never default invalid input to full duration',()=>{
  assert.deepEqual(scanOptions(clipWindow(1900,4500,8000,4)),{startSec:1.9,maxSeconds:2.6,slowFactor:4});
  assert.equal(scanOptions(clipWindow(1900,8000,8000)).maxSeconds,undefined);
  for(const bad of [[1,0,5],[1,1,5],[-1,2,10],[1,6,5],[NaN,1,5],[.25,2,5],[0,2,0],[0,2,5,7],[0,2,5,'2']])
    assert.throws(()=>clipWindow(...bad));
  const frames=Array.from({length:100},(_,j)=>({t:j*40}));
  const info={segments:[frames],frames,visible:100,sampled:100,durationMs:4000,videoDurationMs:4000};
  const cut=cutObservations(info,clipWindow(400,1200,4000,2));
  assert.equal(cut.frames.length,20);
  assert.equal(cut.frames[0].t,400);
  assert.equal(cut.frames.at(-1).t,1160);
  assert.equal(cut.durationMs,800);
  assert.equal(cut.sampledFps,25);
  assert.equal(cut.slowFactor,2);
  assert.ok(cut.reused);
  for(const change of [{crowded:1},{visible:99},{jumps:1},{segments:[frames,frames]},{durationMs:1000}])
    assert.equal(cutObservations({...info,...change},clipWindow(400,1200,4000)),null);
  assert.equal(cutObservations(cut,clipWindow(200,1200,4000)),null);
  assert.equal(cutObservations(info,clipWindow(0,400,4000)),null);
  assert.equal(frames.length,100);
});

test('declared slow motion corrects the movement clock exactly once, preserving source time and rate',()=>{
  const frames=[{t:8000},{t:8100},{t:8200}];
  const capture={kind:'video',slowFactor:4};
  assert.equal(slowFactor({kind:'camera',slowFactor:4}),1);
  assert.equal(slowFactor({kind:'video',fps:240}),1);
  assert.equal(motionRate(10,capture),40);
  const scaled=motionFrames(frames,capture);
  assert.deepEqual(scaled.map(f=>f.t),[2000,2025,2050]);
  assert.deepEqual(scaled.map(f=>sourceTime(f.t,capture)),[8000,8100,8200]);
  assert.equal(frames[1].t,8100);
  assert.equal(motionFrames(frames,null),frames);
  for(const n of [78,89.99,301])assert.equal(checkRunClock(n),true);
  for(const n of [90,143,300,null,NaN])assert.equal(checkRunClock(n),false);
});

test('slow motion is preserved on joints, report and backup round trips, corrupted clocks rejected',()=>{
  const original=normalizeFrames(synthesizeGait().frames);
  const raw=original.map(f=>({...f,t:f.t*2+1000}));
  const n=raw.length;
  const capture=videoCapture({sampled:n,visible:n,segments:[raw],videoDurationMs:raw.at(-1).t+20,slowFactor:2},raw);
  const session={view:'sagittal',meta:{capture,type:'run',fps:capture.fps},frames:pack(raw)};
  const parsed=parsePoseFile(JSON.stringify(session));
  assert.deepEqual(pack(parsed.frames),session.frames);
  const run=analyzeSession(motionFrames(parsed.frames,parsed.meta.capture),{source:'video',view:'sagittal',videoClock:true});
  const base=analyzeSession(original,{source:'video',view:'sagittal',videoClock:true});
  assert.ok(Math.abs(run.metrics.cadence-base.metrics.cadence)<1e-6);
  run.quality.capture=capture;
  for(const render of [reportHTML,reportMarkdown]) {
    assert.match(render({run,tests:{},dateStr:'test',height:172}),/已校正 2 倍慢放/);
  }
  const row={id:'roundtrip',at:1,kind:'run',capture,frames:JSON.parse(JSON.stringify(session.frames)),view:'sagittal'};
  const backup={app:'Achen Running',records:[row]};
  assert.equal(validateBackup(backup,[]).length,1);
  for(const bad of [{slowFactor:0},{slowFactor:7},{slowFactor:'2'},{startMs:1},{endMs:NaN},{frames:n-1}]){
    const broken={...capture,...bad};
    assert.throws(()=>validateBackup({...backup,records:[{...row,capture:broken}]},[]));
    assert.throws(()=>parsePoseFile(JSON.stringify({...session,meta:{capture:broken}})));
  }
  const repeated=raw.map((v,i)=>i===3?raw[2]:v);
  assert.throws(()=>validateClipTiming(repeated,capture),/顺序/);
  assert.throws(()=>validateClipTiming([{t:-1}],{kind:'video'}));
});

test('compare interleaved feet at the same touchdown, using elapsed time on variable frame rates',()=>{
  const make=(times,offset=0)=>{
    const frames=times.map(t=>({t:t+offset}));
    const contacts=[1,4,9,12].map((tdIdx,j)=>({tdIdx,tdT:frames[tdIdx].t,side:j%2?'right':'left',durMs:150}));
    return {frames,result:{contacts,quality:{sufficient:true},metrics:{strideMs:600}}};
  };
  const a=make([0,80,190,310,380,405,460,545,610,680,766,898,1020,1133]);
  const b=make([0,80,170,214,279,302,380,480,581,680,770,860,900,1010],2500);
  const pair=alignedCycles(a,b);
  assert.equal(pair.foot,'left');
  assert.equal(frameIndexAt(a,0,pair.a),1);
  assert.equal(frameIndexAt(a,50,pair.a),4);
  assert.equal(frameIndexAt(b,50,pair.b),6);
  assert.equal(frameIndexAt(b,100,pair.b),9);
  a.result.contacts[0].partial=true;
  assert.equal(alignedCycles(a,b).foot,'right');
  b.result.quality.sideUncertain=true;
  assert.equal(alignedCycles(a,b),null);
  assert.equal(frameIndexAt(a,100,null),13);
  assert.equal(frameIndexAt(a,0,null),0);
  b.result.quality.sideUncertain=false;
  b.frames[8].t+=110;
  assert.equal(alignedCycles(a,b),null);
});

test('offline model completeness requires all of each engine’s own weights and runtime',()=>{
  for(const [name,required] of Object.entries(engines)){
    const set=new Set(required);
    assert.ok(hasAssets(set,name));
    for(const key of required){
      set.delete(key);
      assert.equal(hasAssets(set,name),false);
      set.add(key);
    }
  }
  assert.equal(hasAssets(new Set(engines.lite),'full'),false);
  assert.equal(hasAssets(new Set(engines.scalar),'simd'),false);
});

test('rotated marker calibration uses the picture rectangle and skips repeats and gaps',()=>{
  const calls=[];
  const ctx={translate:(...v)=>calls.push(v),rotate:q=>calls.push(q),drawImage(){},save(){},restore(){}};
  const size=drawContained(ctx,{videoWidth:640,videoHeight:320},420,600,1);
  assert.deepEqual(size,{dx:60,dy:0,dw:300,dh:600});
  assert.deepEqual(calls,[[210,300],Math.PI/2]);
  const trace=[[0,10,0],[0,8,30],[0,7,60]];
  assert.equal(markerSpeed(trace,.01),.5);
  assert.equal(markerSpeed([[10,10,0],[10,10,70]],.01),0);
  for(const dt of [0,-1,20,101,NaN])assert.ok(Number.isNaN(markerSpeed([[0,0,0],[0,5,dt]],.01)));
  assert.ok(Number.isNaN(markerSpeed(trace,null)));
});
test('adjacent side hand-off is held for review, including one frame of sampling uncertainty',()=>{
  const frames=Array.from({length:81},(_,i)=>({t:i*40}));
  const episode=(i,a,b)=>({...bracket(frames,a,b),side:i%2?'right':'left',measured:true});
  const items=[episode(0,3,8),episode(1,13,18),episode(2,19,22),episode(3,29,35)];
  const rhythm={rate:150,fit:.7};
  // Six frames between midpoint touchdowns, five at their nearest bounds.
  assert.deepEqual([...uncertainPairs(items,rhythm,frames)],[1,2]);
  assert.equal(uncertainPairs(items,null,frames).size,0);
  assert.equal(uncertainPairs(items,{...rhythm,fit:.38},frames).size,0);
  assert.equal(uncertainPairs([items[1],episode(2,20,22)],rhythm,frames).size,0);
  assert.equal(uncertainPairs([items[1],episode(1,19,22)],rhythm,frames).size,0);
  const result={quality:{rhythm,contactTiming:supportTiming(items),capture:{kind:'video',slowFactor:2}},
    contacts:items,metrics:{contactTimeMs:230}};
  const automatic=structuredClone(result);
  const q=checkSupports(result,frames);
  assert.deepEqual(q.timing,{count:2,meanMs:260,lowMs:220,highMs:300});
  assert.equal(q.pending,2);
  const change=(i,first,last)=>({index:i,tdIdx:items[i].tdIdx,toIdx:items[i].toIdx,side:items[i].side,
    source:'video',at:1700000000000,...(first?{first,last,action:'take'}:{action:'ignore'})});
  const clean=checkSupports(result,frames,[change(1,14,21),change(2)]);
  assert.deepEqual(clean.timing,{count:3,meanMs:280,lowMs:240,highMs:320});
  assert.deepEqual([clean.pending,clean.manual,clean.ignored],[0,1,1]);
  assert.deepEqual(result,automatic);
  const reviewed={...result,quality:{...result.quality,supportCheck:clean}};
  assert.equal(displayedContact(reviewed),280);
  assert.equal(displayedContact(result),230);
  assert.match(checkText(reviewed.quality),/1 次已排除/);
  assert.match(supportSummary(reviewed.quality),/均值约 280 ms.*自动识别原值.*230 ms/);
  assert.match(reviewCSV(reviewed,frames),/已确认,13,18,240,14,21,1120.00,1680.00,320,280,360,视频/);
  assert.throws(()=>checkSupports(result,frames,[change(1,14,20),change(2,19,22)]),/重合/);
  assert.throws(()=>checkSupports(result,frames,[change(1,18,17)]),/一帧/);
  assert.throws(()=>checkSupports(result,frames,[change(1,14,28)]),/调整幅度/);
  assert.throws(()=>checkSupports(result,frames,[change(1),change(1)]),/不匹配/);
  for(const f of [{side:'left'},{index:NaN},{source:'incorrect'},{at:-1},{tdIdx:1},{action:'tampered'}])
    assert.throws(()=>checkSupports(result,frames,[{...change(1),...f}]),/不匹配/);
  const none=checkSupports(result,frames,items.map((_,i)=>change(i)));
  assert.equal(none.timing,null);
  assert.ok(Number.isNaN(displayedContact({quality:{supportCheck:none},metrics:{contactTimeMs:230}})));
});
test('review uses neighboring timestamps across variable rates, not a mean fps',()=>{
  const rows=[1,23,60,94,145,184,201].map(t=>({t}));
  assert.deepEqual(bracket(rows,2,4),{tdIdx:2,toIdx:4,tdT:41.5,toT:164.5,durMs:123,lowMs:85,highMs:161});
  assert.throws(()=>bracket(rows,0,4));
  assert.throws(()=>bracket(rows,1,6));
  rows[3].t=400;
  assert.throws(()=>bracket(rows,2,4),/缺帧/);
  const frames=Array.from({length:8},()=>({lm:Array.from({length:33},(_,i)=>({x:i%2?.1:.78,y:.95,v:1}))}));
  for(const aspect of [.5625,16/9,2.4,3]){
    const {x,y,w,h}=footRegion(frames,{tdIdx:2,toIdx:5},aspect);
    assert.ok(x>=0&&x+w<=1.00001&&y>=0&&y+h<=1.00001);
    assert.ok(Math.abs(w*aspect/h-2.4)<1e-7);
  }
});
test('short marker relock needs a unique patch and never authorizes a speed across missing time',()=>{
  function dot(data,width,cx,cy){
    for(let y=cy-2;y<=cy+2;y++)for(let x=cx-3;x<=cx+3;x++)data.fill(20,4*(x+y*width),4*(x+y*width+1));
  }
  const patch=new Uint8ClampedArray(11*11*4).fill(223);
  dot(patch,11,5,5);
  const data=new Uint8ClampedArray(59*59*4).fill(223), ctx={getImageData:()=>({data})};
  assert.equal(matchPatch(ctx,29,29,patch,true),null);
  dot(data,59,29,13);
  assert.deepEqual(matchPatch(ctx,29,29,patch,true),[29,13]);
  dot(data,59,29,45);
  assert.equal(matchPatch(ctx,29,29,patch,true),null);
  assert.ok(Number.isNaN(markerSpeed([[9,10,0],[9,9,320]],.01)));
  assert.ok(Number.isNaN(markerSpeed([[9,9,320],[9,7,360]],.01)));
  assert.equal(markerSpeed([[9,9,320],[9,7,360],[9,5,400]],.01),.5);
});
