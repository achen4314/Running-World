// Do not persist the File, the blob URL, frames from other people or the
// temporary crop preview. The report stores only the selected interval.
import {measuredContacts,bracket,checkSupports,reviewCSV,checkText} from '../core/supportReview.js';
import {turnOf,turnedAspect,turnedBox,drawOriented} from '../core/orientation.js';
import { sampleRate } from '../core/capture.js';
import { slowFactor, sourceTime, motionRate } from '../core/clip.js';
import { interiorAngle } from '../core/geom.js';
import { createRenderer } from './skeleton.js';
import { localReplay } from './localReplay.js';

const secs = (ms) => (ms/1000).toFixed(2);
const label = (span) => secs(span[0].t)+' – '+secs(span.at(-1).t)+' 秒';
const models = { full:'全身 33 点', lite:'轻量 33 点', simd:'本机 33 点', scalar:'通用 33 点' };
const channels = { compat:'本机兼容解码', WebCodecs:'逐帧解码', 'HEVC-WASM':'HEVC 兼容解码', playback:'播放采样', seek:'定位采样' };
function button(root, name, click) {
  const b = document.createElement('button');
  b.type='button';
  b.textContent=name;
  b.onclick=click;
  root.append(b);
  return b;
}
function part(root, tag, text, css='') {
  const el=document.createElement(tag);
  el.className=css;
  el.textContent=text;
  root.append(el);
  return el;
}
export function videoCapture(info, frames, crop) {
  return {
    ...(turnOf(info.turn)?{turn:info.turn,autoTurn:!!info.autoTurn}:{}),
    kind:'video', version:3, model:info.model, delegate:info.delegate, decoder:info.decoder,
    slowFactor:slowFactor({kind:'video',slowFactor:info.slowFactor}),
    ...(Number.isFinite(info.durationMs) ? {rangeStartMs:Math.round((info.startSec||0)*1000),
      rangeEndMs:Math.round((info.startSec||0)*1000)+info.durationMs}:{}),
    ...(info.reused?{reused:true}:{}),
    fps:sampleRate(frames), frames:frames.length, totalMs:info.videoDurationMs,
    ptsOriginMs:info.ptsOriginMs||0, decoded:info.decoded,
    startMs:frames[0].t, endMs:frames.at(-1).t, sampled:info.sampled, visible:info.visible,
    percent:info.sampled ? Math.floor(100*info.visible/info.sampled) : 0,
    segments:info.segments.length, cropped:!!crop, ambiguous:info.crowded,
  };
}
export function scanText(capture) {
  if (capture?.kind!=='video' || ![capture.sampled,capture.visible,capture.totalMs,capture.startMs,
      capture.endMs,capture.frames,capture.fps].every(Number.isFinite)) return '';
  const turn=turnOf(capture.turn);
  const direction=turn?' · '+(capture.autoTurn?'自动':'已')+['','向右转 90°','旋转 180°','向左转 90°'][turn]:'';
  const factor=slowFactor(capture);
  const motion=factor===1?'':' · 已校正 '+factor+' 倍慢放 · 动作约 '+secs((capture.endMs-capture.startMs)/factor)+' 秒';
  return '原片 '+secs(capture.totalMs)+' 秒 · 识别 '+capture.visible+'/'+capture.sampled+
    ' 帧 · 本段 '+secs(capture.startMs)+'–'+secs(capture.endMs)+' 秒 · '+capture.fps.toFixed(1)+' 帧/秒'+motion+direction;
}

function directionPicker(root,turn,change,suggested) {
  if(!change)return;
  const row=part(root,'div','','scan-line scan-turn');
  const pick=part(row,'select','');
  pick.setAttribute('aria-label','画面方向');
  for(const [i,name] of ['原方向','向右转 90°','旋转 180°','向左转 90°'].entries()) {
    part(pick,'option',name).value=String(i);
  }
  pick.value=String(turnOf(suggested??turn));
  const apply=button(row,'旋转并识别',()=>change(Number(pick.value)));
  if(suggested!=null)apply.className='scan-primary';
  pick.onchange=()=>{apply.disabled=Number(pick.value)===turnOf(turn);};
  pick.onchange();
}
// A still is a single observation. No interpolation, cross-frame smoothing,
// left/right reassignment or assumption of a shared identity across a gap.
export function stillFlexion(frame, aspect, joint) {
  if (![13,14,25,26].includes(joint) || !(aspect>0 && Number.isFinite(aspect)))return null;
  const points=[joint-2,joint,joint+2].map(i=>frame.lm[i]);
  if (!points.every(p=>p?.v>=.5 && p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1))return null;
  const angle=interiorAngle(...points.map(p=>({x:p.x*aspect,y:p.y})));
  return Number.isFinite(angle)?Math.round(180-angle):null;
}

const inspectors=new Map();
export function suspendStills() {
  for (const view of inspectors.values())view.suspend();
}
export function clearScan(root) {
  inspectors.get(root)?.dispose();
  inspectors.delete(root);
  root.hidden=true;
  root.replaceChildren();
}
export function showStills(root,file,info,{focus,rotate,replace,previous,reset,edit}) {
  clearScan(root);
  const frames=info.stills, end=frames.length-1, page=root.closest('.page');
  const header=part(root,'div','','scan-line');
  part(header,'b','单帧查看 · 识别 '+info.visible+'/'+info.sampled+' 帧');
  button(header,previous?'返回上次结果':'返回示例',()=>clearScan(root));
  const canvas=part(root,'canvas','','still-image');
  canvas.setAttribute('aria-label','当前画面与关节位置');
  const note=part(root,'div','','scan-line');
  const stamp=part(note,'b','');
  const status=part(note,'span','');
  const controls=part(root,'div','','still-step');
  const before=button(controls,'上一帧',()=>select(index-1));
  const slider=part(controls,'input','');
  slider.type='range';
  slider.min='0';
  slider.max=String(end);
  slider.disabled=end===0;
  slider.setAttribute('aria-label','选择已识别画面');
  slider.oninput=()=>select(Number(slider.value));
  const after=button(controls,'下一帧',()=>select(index+1));
  const values=part(root,'div','','still-values');
  const joints=[['左膝',25],['右膝',26],['左肘',13],['右肘',14]].map(([name,j])=>{
    const item=part(values,'span',name);
    return [part(item,'b',''),j];
  });
  part(root,'small','画面屈曲角估计 · 伸直为 0° · 遮挡时留空');
  part(root,'p','最长连续 '+info.frames.length+' 帧，单帧可查看角度。计次和测速请使用连续原速视频。');
  const options=part(root,'div','','scan-line');
  if(edit)button(options,'调整片段',edit);
  button(options,'框选人物',focus);
  if(reset)button(options,'恢复全画面',reset);
  button(options,'换个视频',replace);
  const details=part(root,'details','');
  part(details,'summary','识别详情 · 调整方向');
  directionPicker(details,info.turn,rotate);
  part(details,'p',[models[info.model]||'姿态识别',channels[info.decoder]||'视频解码',
    '原片 '+secs(info.videoDurationMs)+' 秒','本次不写入记录'].join(' · '));

  root.hidden=false;
  page.dataset.stills='true';
  let index=0,closed=false;
  const renderer=createRenderer(canvas);
  const replay=localReplay({refresh:draw,failure:draw});
  // The decoder reads the File directly. The main import can safely revoke
  // its temporary URL as soon as this panel is displayed.
  replay.bind(file,info.url,info.decoder);
  replay.activate(info.url);
  function draw() {
    if(closed || !canvas.clientWidth)return;
    const f=frames[index],picture=replay.frame(f.t);
    // Clear the previous picture immediately during long seeks.
    status.textContent=picture===undefined?'读取画面…':picture?'原片叠加':'关节位置';
    if(picture)renderer.draw(f,{video:picture,turn:info.turn});
    else renderer.draw({lm:f.lm.map(p=>({...p,x:p.x*info.aspect}))},{
      grid:true,fit:{x0:0,y0:0,x1:info.aspect,y1:1},
    });
  }
  function select(i) {
    index=Math.max(0,Math.min(end,i));
    const f=frames[index];
    before.disabled=index===0;
    after.disabled=index===end;
    slider.value=String(index);
    stamp.textContent=(index+1)+' / '+frames.length+' · '+(f.t/1000).toFixed(3)+' 秒';
    slider.setAttribute('aria-valuetext',stamp.textContent);
    for(const [node,j] of joints) {
      const deg=stillFlexion(f,info.aspect,j);
      node.textContent=deg===null?'—':deg+'°';
    }
    draw();
  }
  const observer=new ResizeObserver(draw);
  observer.observe(canvas);
  inspectors.set(root,{suspend:replay.suspend,dispose(){
    closed=true;
    observer.disconnect();
    renderer.dispose();
    replay.clear();
    delete page.dataset.stills;
  }});
  select(0);
  root.scrollIntoView({block:'start',behavior:'instant'});
}

export function renderScan(root, capture, actions = {}) {
  clearScan(root);
  root.hidden=!scanText(capture);
  if (root.hidden) return;
  const { spans, select, index, focus, reset, report, save }=actions;
  const head=part(root,'div','','scan-line');
  part(head,'b',actions.pointsOnly?'关节数据已复算':capture.segments>1?'已分段分析':'视频已读取');
  if (actions.edit) button(head,'调整片段',actions.edit);
  if (focus) button(head,'框选人物',focus);
  if (reset) button(head,'恢复全画面',reset);
  part(root,'p',scanText(capture));
  if (actions.clockCheck) {
    part(root,'div',actions.pointsOnly?'请确认计时。若原片为慢放，请用「选段与慢动作」重新读取视频。':'请确认原片速度。步频超出识别范围，慢放视频可点「调整片段」校正。','clip-check');
  }
  if (spans?.length>1) {
    const row=part(root,'div','','scan-line');
    part(row,'span','连续片段');
    const picker=part(row,'select','');
    picker.setAttribute('aria-label','查看连续片段');
    spans.forEach((span, i) => {
      const item=part(picker,'option',(i+1)+' · '+label(span));
      item.value=String(i);
    });
    picker.value=String(index);
    picker.onchange=()=>select(Number(picker.value));
    part(root,'small','各片段单独计算，切换时可查看相应画面。');
  }
  if (actions.change) {
    const row=part(root,'div','','scan-line');
    const pick=part(row,'select','');
    pick.setAttribute('aria-label','用本段关节数据分析动作');
    for (const choice of actions.choices) {
      const item=part(pick,'option',choice.name);
      item.value=choice.id;
    }
    pick.value=actions.suggestion || actions.type;
    const swap=button(row,'切换分析',()=>actions.change(pick.value));
    pick.onchange=()=>{swap.disabled=pick.value===actions.type;};
    pick.onchange();
    if (actions.suggestion) part(root,'small','可直接切换到徒手深蹲，复用本段关节轨迹。');
  }
  const details=part(root,'details','');
  part(details,'summary','识别详情 · 调整方向');
  if(actions.suggestedTurn!=null)part(details,'p','请检查画面方向。头在上、脚在下时可直接保存。');
  directionPicker(details,capture.turn,actions.rotate,actions.suggestedTurn);
  part(details,'p',[models[capture.model]||'姿态识别', channels[capture.decoder]||'视频解码',
    capture.cropped?'框选画面':'全画面',capture.ambiguous>0?'跳过 '+capture.ambiguous+' 帧主体不明确的画面':''].filter(Boolean).join(' · '));
  if (capture.fps>0) part(details,'p','相邻采样约 '+Math.round(1000/motionRate(capture.fps,capture))+' 毫秒。'+
    (slowFactor(capture)>1?'按手动选择的慢放倍数计算。回放按文件速度，时间读数按动作时间。':'按原速计算。慢放视频请先设置播放速度。'));
  if (capture.reused)part(details,'small','已复用本次识别的关节数据。');
  if (capture.rangeStartMs>0 || capture.rangeEndMs<capture.totalMs-1)
    part(details,'p','选取原片 '+secs(capture.rangeStartMs)+'–'+secs(capture.rangeEndMs)+' 秒');
  if (actions.rotate && actions.showTurn)details.open=true;
  if (actions.exportPoints) button(details,'导出本段关节数据',actions.exportPoints);
  if (report || save) {
    const row=part(root,'div','','scan-line');
    if (report) button(row,'查看报告',report).className='scan-primary';
    if (save && actions.clockCheck) button(row,'确认原速并保存',save);
    else if (save && actions.suggestedTurn!=null) button(row,'按当前画面保存',save);
    else if (save) button(row,'保存本段',save).className='scan-primary';
  }
}
export function showIssue(root, message, { retry, focus, replace, info, previous, restore, rotate, turn, edit, back }) {
  clearScan(root);
  root.hidden=false;
  part(root,'b',message).setAttribute('role','alert');
  if (info) part(root,'p','已读 '+secs(info.durationMs||info.videoDurationMs)+' 秒 · 识别 '+info.visible+'/'+info.sampled+' 帧');
  part(root,'small',previous?'下方保留上次结果，本次没有写入记录。':'下方为动作示例，本次没有写入记录。');
  const row=part(root,'div','','scan-line');
  if (edit) button(row,'调整片段',edit);
  if (focus) button(row,'框选人物',focus);
  button(row,'重试原片',retry);
  button(row,'换个视频',replace);
  if(back)button(row,'返回上次结果',back);
  if(info)directionPicker(root,turn,rotate);
  if (restore) {
    const detail=part(root,'small','');
    detail.setAttribute('aria-live','polite');
    const pack=button(row,'从离线包导入',()=>restore(pack,detail));
  }
  root.scrollIntoView({block:'nearest'});
}

// A fixed region isolates one person. Coordinates are fractions of the
// orientation-corrected frame. Inference is remapped to the original overlay.
export function chooseRegion(file, initial, accept, turn=0,clip=null) {
  const d=document.createElement('dialog');
  d.className='scan-focus';
  d.innerHTML='<header><b>框选一人</b><button type="button" aria-label="关闭">×</button></header>'+
    '<p>轻点人物中心，调整范围，让头和脚都在框内。</p>'+
    '<div class="scan-frame"><video muted playsinline preload="auto"></video><i></i></div>'+
    '<label>预览时间<input type="range" min="0" max="1" step=".01" value="0"></label>'+
    '<label>选框宽度<input type="range" min=".12" max="1" step=".01"></label>'+
    '<label>选框高度<input type="range" min=".12" max="1" step=".01"></label>'+
    '<button type="button" class="scan-primary" disabled>分析选中区域</button>';
  document.body.append(d);
  const frame=d.querySelector('.scan-frame'), v=d.querySelector('video'), box=d.querySelector('i');
  const [time,w,h]=d.querySelectorAll('input'), submit=d.querySelector('.scan-primary');
  const src=URL.createObjectURL(file);
  const ctl=new AbortController();
  const hint=d.querySelector('p');
  const instructions=hint.textContent;
  let fallback=false,watch;
  let cx=initial?initial.x+initial.w/2:0.5, cy=initial?initial.y+initial.h/2:0.5, crop;
  w.value=initial?.w??0.5;
  h.value=initial?.h??1;
  function update() {
    const width=Number(w.value), height=Number(h.value);
    const x=Math.min(1-width,Math.max(0,cx-width/2)), y=Math.min(1-height,Math.max(0,cy-height/2));
    crop={x,y,w:width,h:height};
    Object.assign(box.style,{left:x*100+'%',top:y*100+'%',width:width*100+'%',height:height*100+'%'});
  }
  frame.onclick=e=>{
    const rect=frame.getBoundingClientRect();
    cx=(e.clientX-rect.left)/rect.width;
    cy=(e.clientY-rect.top)/rect.height;
    update();
  };
  w.oninput=h.oninput=update;
  const cursor=document.createElement('output');
  time.before(cursor);
  const stamp=()=>{cursor.textContent=' · '+Number(time.value).toFixed(2)+' 秒';};
  function bounds(first,end){
    const start=Math.max(first,(clip?.first||0)/1000);
    time.min=String(start);
    time.max=String(Math.max(start,Math.min(end-.04,(clip?.last??Infinity)/1000-.001)));
    time.value=time.min;
    stamp();
  }
  time.oninput=()=>{stamp();v.currentTime=Number(time.value);};
  const close=()=>d.close();
  d.querySelector('header button').onclick=close;
  d.onclose=()=>{
    clearTimeout(watch);
    ctl.abort();
    window.removeEventListener('pagehide',close);
    window.removeEventListener('hashchange',close);
    v.onerror=v.onloadeddata=null;
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(src);
    d.remove();
  };
  window.addEventListener('pagehide',close);
  window.addEventListener('hashchange',close);
  const size=(media,aspect)=>{
    const display=turnedAspect(aspect,turn);
    frame.style.width='min(100%, '+(40*display)+'vh)';
    if(!turn)return;
    frame.style.aspectRatio=String(display);
    Object.assign(media.style,{
      position:'absolute',top:'50%',left:'50%',maxWidth:'none',maxHeight:'none',
      width:(turn%2?aspect:1)*100+'%',height:(turn%2?1/aspect:1)*100+'%',
      transform:'translate(-50%,-50%) rotate('+turn*90+'deg)',
    });
  };
  v.onloadeddata=()=>{
    clearTimeout(watch);
    if(fallback)return;
    size(v,v.videoWidth/v.videoHeight);
    if(Number.isFinite(v.duration)){
      bounds(0,v.duration);
      if(clip?.first>0)v.currentTime=Number(time.value);
    }else time.disabled=true;
    update();
    submit.disabled=false;
  };
  const software=async()=>{
    if(fallback || ctl.signal.aborted)return;
    fallback=true;
    v.onerror=v.onloadeddata=null;
    hint.textContent='正在读取兼容预览…';
    v.remove();
    const canvas=document.createElement('canvas');
    frame.prepend(canvas);
    try {
      const {previewTrack}=await import('../io/mediaFrames.js');
      const source=await previewTrack(file,ctl.signal);
      size(canvas,source.aspect);
      bounds(source.first,source.end);
      let moving=false;
      time.oninput=async()=>{
        stamp();
        if(moving)return;
        moving=true;
        submit.disabled=true;
        try {
          let t;
          do {
            t=Number(time.value);
            await source.show(t,canvas);
          } while(!ctl.signal.aborted && t!==Number(time.value));
          update();
          hint.textContent=instructions;
          submit.disabled=false;
        } catch {hint.textContent='拖动时间条选择其他画面。';}
        finally {moving=false;}
      };
      await time.oninput();
    } catch {hint.textContent='此文件无法预览，请先确认本机保存了完整原片。';}
  };
  v.onerror=software;
  watch=setTimeout(software,5000);
  submit.onclick=()=>{close();accept(crop);};
  v.muted=true;
  v.src=src;
  d.showModal();
}

// Bounds quantify the uncertainty of sampling a transition between two
// adjacent images, not anatomical precision or a statistical confidence band.
export function supportSummary(q) {
  const t=q?.contactTiming;
  if (!t || ![t.count,t.lowMs,t.highMs,t.meanMs].every(Number.isFinite) ||
      !(t.count>=1 && t.lowMs>=0 && t.lowMs<=t.meanMs && t.meanMs<=t.highMs))return '';
  const original=t.count+' 次完整支撑 · 平均触地约 '+Math.round(t.meanMs)+' ms · 帧间范围 '+
    Math.floor(t.lowMs)+'–'+Math.ceil(t.highMs)+' ms';
  return q.supportCheck?checkText(q)+'。自动识别原值 '+original+'。参考分沿用自动识别。':original;
}

// Keep a stable view of both feet for the whole stance. Crop from the
// displayed original, not from a screenshot with a skeleton drawn on it.
export function footRegion(frames,c,aspect){
  let left=1,right=0,bottom=0;
  for(let i=c.tdIdx-1;i<=c.toIdx+1;i++){
    for(const p of frames[i].lm.slice(27,33)){
      if(p.v<.3 || !(p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1))continue;
      left=Math.min(left,p.x);right=Math.max(right,p.x);
      bottom=Math.max(bottom,p.y);
    }
  }
  const w=Math.min(1,Math.max(.55,right-left+.24),2.4/aspect),h=w*aspect/2.4;
  const x=Math.max(0,Math.min(1-w,(left+right-w)/2));
  const y=Math.max(0,Math.min(1-h,(bottom||.88)-.76*h));
  return {x,y,w,h};
}

export function renderSupports(root,result,frames,jump,review={}) {
  root.replaceChildren();
  root.hidden=true;
  if(!supportSummary(result?.quality))return;
  const items=measuredContacts(result), q=result.quality;
  if(items.length!==q.contactTiming.count || items.some(c=>
    !(c.tdIdx>0 && c.toIdx+1<frames.length && c.tdIdx<=c.toIdx)))return;
  root.hidden=false;
  const fold=part(root,'details','');
  const title=part(fold,'summary','逐次触地回看');
  const badge=part(title,'span','');
  const select=part(fold,'select','');
  select.setAttribute('aria-label','选择要复核的支撑期');
  const buttons=part(fold,'div','','foot-frames');
  const status=part(fold,'p','');
  status.setAttribute('aria-live','polite');
  const at=index=>(sourceTime(frames[index].t,q.capture)/1000).toFixed(3)+' 秒';
  const current=()=>items[select.selectedIndex];
  const checked=()=>q.supportCheck;
  const editAt=i=>checked()?.edits.find(e=>e.index===i);
  const pending=i=>checked()?.flags.includes(i) && !editAt(i);
  let last=-1, first,end,busy=false;
  const bounds=()=>[first-1,first,end,end+1];
  function show(which){
    last=-2;
    jump(bounds()[which],current().side);
  }
  ['触地前','触地后','离地前','离地后'].forEach((name,index)=>{
    const btn=button(buttons,name,()=>show(index));
    btn.dataset.phase=String(index);
  });
  const warning=part(fold,'p','','foot-reason');
  const actions=part(fold,'div','','foot-options');
  const edit=button(actions,'逐帧校对',()=>{
    if(busy)return;
    if(!panel.hidden){reset();show(1);return;}
    if(!review.canEdit?.()){message.textContent='请先保存本段，或从记录打开已保存的分析。';return;}
    panel.hidden=false;
    edit.textContent='取消调整';
    edit.setAttribute('aria-expanded','true');
    message.textContent='';
    controls();
    show(1);
    panel.scrollIntoView({block:'center',behavior:'instant'});
  });
  edit.dataset.review='edit';
  edit.hidden=q.sufficient===false;
  const next=button(actions,'下一处待核对',()=>{
    for(let n=1;n<=items.length;n++){
      const i=(select.selectedIndex+n)%items.length;
      if(pending(i)){select.selectedIndex=i;reset();show(1);return;}
    }
  });
  const dump=button(actions,'导出明细',()=>{
    const url=URL.createObjectURL(new Blob([reviewCSV(result,frames)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');
    a.download='running-world-support.csv';
    a.href=url;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  dump.dataset.review='export';
  const panel=part(fold,'div','','foot-editor');
  panel.hidden=true;
  part(panel,'small',review.source==='video'?'原片时间 · 选择鞋底接触的第一帧和最后一帧。':'仅有骨架，校对依据将记为关节。');
  const zoom=part(panel,'canvas','','foot-zoom');
  zoom.setAttribute('aria-label','当前帧足部放大');
  zoom.width=720;
  zoom.height=300;
  zoom.hidden=review.source!=='video';
  function magnify(i,playing,picture){
    if(zoom.hidden || panel.hidden)return;
    const ready=!playing && picture && !picture.seeking &&
      (picture.currentTime==null || Math.abs(picture.currentTime*1000-sourceTime(frames[i].t,q.capture))<8);
    const key=ready?String(i):'waiting';
    if(zoom.dataset.frame===key)return;
    const ctx=zoom.getContext('2d');
    zoom.dataset.frame=key;
    if(!ready){
      ctx.clearRect(0,0,720,300);
      ctx.fillStyle='#fff';
      ctx.font='28px system-ui';
      ctx.fillText(playing?'暂停后可校对':'正在定位原片…',28,160);
      keep.disabled=true;
      return;
    }
    const turn=turnOf(q.capture?.turn);
    const aspect=turnedAspect((picture.videoWidth||picture.width)/(picture.videoHeight||picture.height),turn);
    const bounds=turnedBox(footRegion(frames,current(),aspect),-turn);
    drawOriented(ctx,picture,0,0,720,300,turn,bounds);
    controls();
  }
  const rows=['触地后','离地前'].map((title,j)=>{
    const line=part(panel,'div','','foot-time');
    part(line,'b',title);
    const adjust=step=>{
      if(j)end+=step;else first+=step;
      message.textContent='';
      controls();
      show(j+1);
    };
    const prev=button(line,'−',()=>adjust(-1));
    const time=button(line,'',()=>show(j+1));
    const after=button(line,'＋',()=>adjust(1));
    prev.setAttribute('aria-label',title+'往前一帧');
    after.setAttribute('aria-label',title+'往后一帧');
    return {prev,after,time};
  });
  const preview=part(panel,'p','');
  const ops=part(panel,'div','','foot-options');
  const keep=button(ops,'确认本次',()=>commit('take'));
  const ignore=button(ops,'排除本次',()=>commit('ignore'));
  const undo=button(ops,'还原本次',()=>commit('undo'));
  keep.dataset.review='take';
  ignore.dataset.review='ignore';
  undo.dataset.review='undo';
  const message=part(fold,'p','','foot-feedback');
  message.setAttribute('role','status');
  const footer=part(fold,'small','');
  function controls(){
    rows.forEach(({prev,time,after},j)=>{
      const i=j?end:first;
      time.textContent=at(i);
      prev.disabled=busy || i<=(j?first:1);
      after.disabled=busy || i>=(j?frames.length-2:end);
      time.disabled=busy;
    });
    try{
      const d=bracket(frames,first,end);
      preview.textContent='本次约 '+Math.round(d.durMs)+' ms · 自动估计 '+Math.round(current().durMs)+' ms';
      keep.disabled=busy || (!zoom.hidden && (!zoom.dataset.frame||zoom.dataset.frame==='waiting'));
    }catch(e){preview.textContent=e.message;keep.disabled=true;}
    edit.disabled=select.disabled=next.disabled=busy;
    undo.hidden=!editAt(select.selectedIndex);
    ignore.disabled=busy || editAt(select.selectedIndex)?.action==='ignore';
    undo.disabled=busy;
  }
  function labelAll(){
    const check=checked(),t=check?check.timing:q.contactTiming;
    badge.textContent=(t?t.count+' 次 · 均值约 '+Math.round(t.meanMs)+' ms':'暂无纳入')+
      (check?.pending?' · '+check.pending+' 待核对':'');
    const changes=new Map(check?.edits.map(e=>[e.index,e]));
    const flags=new Set(check?.flags);
    next.hidden=!check?.pending;
    items.forEach((c,i)=>{
      const e=changes.get(i);
      const state=e?(e.action==='take'?'已确认':'已排除'):flags.has(i)?'待核对':'';
      const side=q.sideUncertain?'':c.side==='left'?' · 左':' · 右';
      const ci=e?.action==='take'?bracket(frames,e.first,e.last):c;
      const option=select.options[i]||part(select,'option','');
      option.textContent=(state?state+' · ':'')+'第 '+(i+1)+' 次'+side+' · '+secs(sourceTime(ci.tdT,q.capture))+' s · '+Math.round(ci.durMs)+' ms';
      option.value=String(i);
    });
    footer.textContent=check?checkText(q)+'。校对只影响触地均值。':'帧间范围仅反映采样间隔，关节点偏移也会影响结果。';
  }
  function reset(){
    const c=current(),i=select.selectedIndex,e=editAt(i);
    first=e?.first??c.tdIdx;
    end=e?.last??c.toIdx;
    panel.hidden=true;
    delete zoom.dataset.frame;
    edit.textContent='逐帧校对';
    edit.setAttribute('aria-expanded','false');
    message.textContent='';
    warning.hidden=!pending(i);
    warning.textContent=pending(i)?'两次落地过近，暂不计入均值。请核对是否为同一次支撑。':'';
    last=-2;
  }
  async function commit(action){
    if(busy||!review.canEdit?.())return;
    const i=select.selectedIndex,{side,tdIdx,toIdx}=current();
    const edits=(checked()?.edits||[]).filter(e=>e.index!==i);
    if(action!=='undo')edits.push({index:i,side,tdIdx,toIdx,action,source:review.source,at:Date.now(),
      ...(action==='take'?{first,last:end}:{})});
    busy=true;
    controls();
    message.textContent='保存中…';
    try{
      checkSupports(result,frames,edits);
      await review.commit(edits);
      if(!root.contains(fold))return;
      labelAll();
      reset();
      show(1);
      message.textContent=action==='undo'?'已还原自动判断':action==='ignore'?'已排除本次，可再次校对':'校对已保存';
    }catch(e){
      message.textContent=e instanceof DOMException?'本机保存失败，请重试':e.message;
    }finally{busy=false;controls();}
  }
  labelAll();
  reset();
  select.onchange=()=>{reset();show(1);};
  fold.ontoggle=()=>{if(fold.open && root.contains(fold))show(1);};
  return (frame,playing,picture)=>{
    if(!fold.open)return;
    magnify(frame,playing,picture);
    const index=playing?-1:bounds().indexOf(frame);
    if(index===last)return;
    last=index;
    for(const b of buttons.children)b.setAttribute('aria-pressed',String(Number(b.dataset.phase)===index));
    if(index===-1){status.textContent='选择画面，暂停并定位到对应时刻。';return;}
    try{
      const c=bracket(frames,first,end);
      status.textContent='片中 '+at(frame)+' · 本次帧间范围 '+Math.floor(c.lowMs)+'–'+Math.ceil(c.highMs)+' ms';
    }catch{status.textContent='片中 '+at(frame)+' · 中间存在缺帧';}
  };
}
