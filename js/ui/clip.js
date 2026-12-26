import { SLOW_FACTORS, clipWindow } from '../core/clip.js';
import { drawOriented, turnedAspect, turnOf } from '../core/orientation.js';

const seconds=ms=>String(Number((ms/1000).toFixed(3)));
const fixed=ms=>(ms/1000).toFixed(2);

// Optional entry. Ordinary imports never wait for this dialog. A single File
// is held for preview and passed to the scanner only on explicit acceptance.
export function chooseClip(file, { clip, duration, turn=0, crop, accept, cancel, whole }) {
  const dialog=document.createElement('dialog');
  dialog.className='scan-focus clip-editor';
  dialog.setAttribute('aria-labelledby','clip-title');
  dialog.innerHTML=`<header><b id="clip-title">选段与慢动作</b><button type="button" data-close aria-label="关闭">×</button></header>
    <div class="clip-preview"><canvas width="420" height="240"></canvas><span data-progress role="status">读取预览…</span>
      <output data-clock></output></div>
    <div class="clip-range">
      <button type="button" data-play disabled aria-label="播放预览">▶</button>
      <div class="clip-seek"><i></i><input type="range" min="0" max="1" value="0" step="1" aria-label="预览原片时间" disabled></div>
    </div>
    <fieldset disabled>
      <div class="clip-endpoints">
        <label>起点 · 秒<input data-first type="number" min="0" step=".001" inputmode="decimal" required></label>
        <label>终点 · 秒<input data-last type="number" min="0" step=".001" inputmode="decimal" required></label>
        <button data-in type="button">设为起点</button><button data-out type="button">设为终点</button>
      </div>
      <div class="clip-tools">
        <button data-take type="button">从此处取 10 秒</button><button data-reset type="button">恢复整段</button>
      </div>
      <label class="clip-speed">原片播放速度<select aria-label="原片播放速度"></select></label>
      <p class="clip-hint">仅匀速慢放需要校正。原速高帧率视频选原速，变速视频请单独选取匀速段。</p>
    </fieldset>
    <div data-selection role="status"></div>
    <button data-apply type="button" class="scan-primary" disabled>分析所选片段</button>
    <button data-whole type="button" hidden>按原速分析整段</button>`;
  document.body.append(dialog);
  const $=sel=>dialog.querySelector(sel);
  const first=$('[data-first]'),last=$('[data-last]'),factor=$('select');
  const bar=$('[type=range]'),play=$('[data-play]'),apply=$('[data-apply]');
  const canvas=$('canvas'),ctx=canvas.getContext('2d'),note=$('[data-progress]');
  const msg=$('[data-selection]'),clock=$('[data-clock]');
  const media=document.createElement('video');
  const url=URL.createObjectURL(file);
  const controller=new AbortController();
  const closed=()=>controller.signal.aborted;
  const externalClose=()=>finish(false);
  const q=turnOf(turn);
  let total=0,choice,timer,reader,fetching=false,ready=false,fallback=false,raf=0;
  for(const n of SLOW_FACTORS)factor.add(new Option(n===1?'原速 · 1×':('1/'+n+' 速 · '+n+' 倍慢放'),String(n)));
  factor.value=String(clip?.slowFactor||1);
  function pause(){
    media.pause();
    cancelAnimationFrame(raf);
    play.textContent='▶';
    play.setAttribute('aria-label','播放预览');
  }
  function finish(ok,full=false){
    if(closed())return;
    clearTimeout(timer);
    controller.abort();
    pause();
    window.removeEventListener('pagehide',externalClose);
    window.removeEventListener('hashchange',externalClose);
    media.onloadeddata=media.onseeked=media.onerror=null;
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
    dialog.close();
    dialog.remove();
    if(ok) { if(full)whole(); else accept(choice); }
    else cancel?.();
  }
  $('[data-close]').onclick=externalClose;
  dialog.oncancel=e=>{e.preventDefault();externalClose();};
  dialog.onclose=externalClose;
  window.addEventListener('pagehide',externalClose);
  window.addEventListener('hashchange',externalClose);
  function validate(){
    if(!total)return;
    choice=null;
    try{
      if(!first.checkValidity()||!last.checkValidity())throw Error('请填写原片内的时间，最多保留三位小数');
      choice=clipWindow(Math.round(first.valueAsNumber*1000),Math.round(last.valueAsNumber*1000),total,Number(factor.value));
      const span=choice.last-choice.first;
      msg.textContent='片段 '+fixed(span)+' 秒'+(choice.slowFactor>1?'　·　动作时间约 '+fixed(span/choice.slowFactor)+' 秒':'');
      $('.clip-seek i').style.left=100*choice.first/total+'%';
      $('.clip-seek i').style.width=100*span/total+'%';
    }catch(e){
      msg.textContent=e.message;
      $('.clip-seek i').style.width='0';
    }
    msg.classList.toggle('clip-error',!choice);
    apply.disabled=!choice;
  }
  function setRange(a,b){
    first.value=seconds(a);
    last.value=seconds(b);
    validate();
  }
  function position(ms){
    bar.value=String(Math.min(total,Math.max(0,Math.round(ms))));
    clock.textContent=fixed(Number(bar.value))+' / '+fixed(total)+' 秒';
    bar.setAttribute('aria-valuetext',clock.textContent);
  }
  function paint(source){
    if(closed())return;
    const aspect=turnedAspect((source.videoWidth||source.width)/(source.videoHeight||source.height),q);
    const width=Math.max(2,Math.round(Math.min(960,960*aspect))),height=Math.max(2,Math.round(width/aspect));
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    drawOriented(ctx,source,0,0,width,height,q);
    if(crop){
      ctx.strokeStyle='#bafa73';
      ctx.lineWidth=Math.max(2,width/160);
      ctx.strokeRect(crop.x*width,crop.y*height,crop.w*width,crop.h*height);
    }
    note.hidden=true;
  }
  function setup(end){
    if(closed())return;
    total=duration||Math.round(end*1000);
    if(!Number.isSafeInteger(total)||total<1)throw Error('时长不可用');
    bar.max=String(total);
    first.max=last.max=seconds(total);
    bar.disabled=$('fieldset').disabled=false;
    setRange(clip?.first??0,Math.min(clip?.last??total,total));
    position(clip?.first||0);
    ready=true;
  }
  function seek(){
    pause();
    position(Number(bar.value));
    if(reader)return showFrame();
    if(!ready||fallback)return;
    media.currentTime=Math.min(Number(bar.value)/1000,Math.max(0,media.duration-.001));
  }
  bar.oninput=seek;
  first.oninput=last.oninput=factor.onchange=validate;
  $('[data-in]').onclick=()=>{pause();first.value=seconds(Number(bar.value));validate();};
  $('[data-out]').onclick=()=>{pause();last.value=seconds(Number(bar.value));validate();};
  $('[data-reset]').onclick=()=>{setRange(0,total);position(0);seek();};
  $('[data-take]').onclick=()=>{pause();const t=Number(bar.value);setRange(t,Math.min(total,t+10000));};
  apply.onclick=()=>{validate();if(choice)finish(true);};
  $('[data-whole]').onclick=()=>finish(true,true);
  function tick(){
    if(closed()||fallback||!ready)return;
    if(media.readyState>=2)paint(media);
    position(media.currentTime*1000);
    if(media.ended||media.paused||Number(bar.value)>=(choice?.last||total))pause();
    else raf=requestAnimationFrame(tick);
  }
  play.onclick=async()=>{
    if(!media.paused)return pause();
    if(choice && (Number(bar.value)<choice.first || Number(bar.value)>=choice.last-1))
      media.currentTime=choice.first/1000;
    try{
      await media.play();
      if(closed()||fallback)return;
      play.textContent='Ⅱ';
      play.setAttribute('aria-label','暂停预览');
      tick();
    }catch{pause();}
  };
  const buffer=document.createElement('canvas');
  async function showFrame(){
    if(fetching||closed())return;
    fetching=true;
    try{
      let target;
      do{
        target=Number(bar.value);
        note.hidden=false;note.textContent='正在定位…';
        await reader.show(Math.min(target/1000,Math.max(0,reader.end-.001)),buffer);
      }while(!closed()&&target!==Number(bar.value));
      paint(buffer);
    }catch{
      note.hidden=false;note.textContent='此处无法预览，请拖动时间条';
    }finally{fetching=false;}
  }
  async function software(){
    if(closed()||fallback)return;
    fallback=true;
    pause();
    clearTimeout(timer);
    play.hidden=true;
    note.hidden=false;
    note.textContent='正在读取兼容预览…';
    media.onloadeddata=media.onerror=media.onseeked=null;
    media.removeAttribute('src');
    media.load();
    try{
      const {previewTrack}=await import('../io/mediaFrames.js');
      if(closed())return;
      reader=await previewTrack(file,controller.signal);
      if(closed())return;
      setup(reader.end);
      await showFrame();
    }catch{
      if(closed())return;
      note.textContent='原片预览暂不可用';
      if(duration){setup(duration/1000);bar.disabled=true;}
      else{
        msg.textContent='可以直接分析整段，或关闭后重新选择本机视频。';
        apply.hidden=true;
        $('[data-whole]').hidden=false;
      }
    }
  }
  media.onloadeddata=()=>{
    if(closed()||fallback)return;
    clearTimeout(timer);
    if(!Number.isFinite(media.duration)||!media.videoWidth)return software();
    try {
      setup(media.duration);
      play.disabled=false;
      paint(media);
      if(clip?.first)seek();
    }catch{software();}
  };
  media.onseeked=()=>{if(ready&&media.readyState>=2)paint(media);};
  media.onerror=software;
  media.muted=media.playsInline=true;
  media.preload='auto';
  timer=setTimeout(software,4500);
  dialog.showModal();
  media.src=url;
}
