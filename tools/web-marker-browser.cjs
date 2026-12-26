// A 100 px ruler represents one metre. Move the marker by two pixels every
// 40 ms of exercise time, encode at half speed and rotate the stored pixels.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const dir=mkdtempSync(join(tmpdir(),'rw-calibration-'));
const path=join(dir,'marker.mp4');
const base=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
async function main(){
  const frames=[];
  for(let i=0;i<40;i++){
    const frame=Buffer.alloc(420*300,220);
    for(let y=178-i*2;y<=182-i*2;y++)frame.fill(22,y*420+207,y*420+214);
    for(let y=258;y<=262;y++)frame.fill(22,y*420+70,y*420+171);
    frames.push(frame);
  }
  execFileSync(process.env.FFMPEG||'ffmpeg',['-loglevel','error','-f','rawvideo','-pix_fmt','gray','-s','420x300',
    '-r','25/2','-i','pipe:0','-vf','transpose=cclock','-vcodec','libx264','-pix_fmt','yuv420p','-an',path],
    {input:Buffer.concat(frames)});
  const browser=await (process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    const p=await browser.newPage({viewport:{width:768,height:940}});
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(base+'#home');
    await p.waitForFunction(()=>window.__app?.page==='home');
    await p.evaluate(()=>{
      const input=document.createElement('input');
      input.id='marker-fixture';input.type='file';
      document.body.append(input);
    });
    await p.setInputFiles('#marker-fixture',path);
    const gap=process.env.TEST_MARKER_GAP==='1';
    const result=await p.evaluate(async gap=>{
      const {bench}=await import('./js/ui/bench.js');
      const {drawContained}=await import('./js/core/orientation.js');
      const file=document.querySelector('#marker-fixture').files[0];
      const box=document.createElement('div'),c=document.createElement('canvas'),v=document.createElement('video');
      box.innerHTML='<div class="reps"></div>';
      box.style='position:fixed;inset:0;z-index:9999;overflow:auto;background:white';
      c.width=420;c.height=300;c.style='width:420px;height:300px';
      // Native playback is mounted under the overlay, as on the exercise page.
      v.style='position:absolute;pointer-events:none;opacity:0;width:300px;height:420px';
      box.prepend(c);box.append(v);
      document.body.append(box);
      v.muted=true;v.playsInline=true;
      const url=URL.createObjectURL(file);
      const started=new Promise((ok,fail)=>{
        v.onerror=()=>fail(Error('fixture decoder'));
        // Some decoders submit a first frame before exposing readable
        // pixels. Match the application's videoReady check before tapping.
        const timer=setTimeout(()=>fail(Error('first frame did not appear')),8000);
        const readable=()=>{
          if(v.seeking || v.readyState<2 || !v.videoWidth)return requestAnimationFrame(readable);
          clearTimeout(timer);
          ok();
        };
        if(v.requestVideoFrameCallback)v.requestVideoFrameCallback(readable);
        else v.onloadeddata=()=>requestAnimationFrame(readable);
      });
      const frameTimes=Array.from({length:40},(_,k)=>({t:k*40}));
      const t={frames:frameTimes,mediaUrl:url,idx:0,playing:false,capture:{kind:'video',turn:1,slowFactor:2},
        result:{reps:[{start:0,end:39,up:1,down:0,hold:0,arc:60}],chart:{series:[{values:[1]},{values:[1]}]}}};
      let restarts=0;
      if(gap){
        // Miss four consecutive native callbacks while the media clock
        // keeps moving. The first new speed must use only post-gap samples.
        const subscribe=v.requestVideoFrameCallback.bind(v);
        v.requestVideoFrameCallback=fn=>{
          const forward=(time,meta)=>{
            if(meta.mediaTime>=1.2 && meta.mediaTime<1.52)return subscribe(forward);
            fn(time,meta);
          };
          return subscribe(forward);
        };
      }
      const speeds=[],notices=[];
      const paint=()=>{
        drawContained(c.getContext('2d'),v,420,300,1);
        panel.draw(t.idx,v);
      };
      const panel=bench(t,v,c,box,m=>notices.push(m),paint);
      v.src=url;
      await started;
      paint();
      const $=s=>box.querySelector(s);
      const marker=$('[data-track]');
      $('[data-cal]').click();
      $('[data-length]').value='100';
      $('[data-cal]').click();
      for(const [x,y] of [[70,260],[170,260],[210,180]]){
        const rc=c.getBoundingClientRect();
        c.dispatchEvent(new MouseEvent('click',{clientX:rc.left+x,clientY:rc.top+y}));
      }
      if(!marker.textContent.includes('已标定'))throw Error(marker.textContent+JSON.stringify(notices));
      new MutationObserver(()=>{
        if(marker.textContent.includes('跳过缺帧'))restarts++;
        const num=marker.textContent.match(/([0-9.]+) m\/s/);
        if(num)speeds.push(Number(num[1]));
      }).observe(marker,{childList:true});
      await v.play();
      await new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error('marker playback timeout')),10000);
        const tick=()=>{
          t.idx=Math.min(39,Math.floor(v.currentTime*12.5));
          paint();
          if(v.ended){clearTimeout(timer);ok();}
          else requestAnimationFrame(tick);
        };
        tick();
      });
      const msg=marker.textContent;
      $('[data-length]').value='50';
      $('[data-length]').dispatchEvent(new Event('input'));
      const cleared=marker.textContent;
      panel.stop();URL.revokeObjectURL(url);
      return {speeds,notices,msg,cleared,restarts};
    },gap);
    if(gap)assert.ok(result.restarts>0,'interrupted track must restart');
    assert.deepEqual(errors,[]);
    assert.match(result.notices[0],/参照长度/);
    assert.match(result.cleared,/重新标定/);
    const sorted=result.speeds.sort((a,b)=>a-b), med=sorted[Math.floor(sorted.length/2)];
    console.log(result.msg,'samples',sorted.length,'median',med,'min',sorted.at(0),'max',sorted.at(-1));
    assert.ok(sorted.length>=25 && Math.abs(med-.5)<.03);
    assert.ok(sorted.filter(n=>Math.abs(n-.5)<.05).length>=sorted.length*.9);
    console.log('PASS rotated half-speed source, known scale 0.50 m/s, pause and calibration reset');
  }finally{await browser.close();}
}
main().finally(()=>rmSync(dir,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
